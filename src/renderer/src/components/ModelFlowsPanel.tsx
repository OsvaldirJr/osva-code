import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, PointerEvent as ReactPointerEvent, SetStateAction } from 'react'
import { Copy, FileDown, FileUp, Maximize2, Minimize2, Plus, Split, Trash2, Users, Workflow, X } from 'lucide-react'
import type { AppSettings, CliAgentId, CliAuthStatus, CliSubagent, DecisionProviderConfig, FlowEdge, FlowNode, FlowWorker, ModelFlow, ProviderConfig } from '../../../shared/types'
import { CLI_AGENT_LABEL, CLI_AGENT_MODELS, cliAgentLabel, cliChoiceValue, parseCliChoice } from '../../../shared/types'
import { decisionProblem } from '../../../shared/flowChecks'
import { exportFlowFile, flowFileName, importFlowFile } from '../../../shared/flowShare'

/** Executores que não são modelos cadastrados: os CLIs de agente, com os modelos que cada um aceita. */
const CLI_CHOICES: { value: string; label: string }[] = (Object.keys(CLI_AGENT_LABEL) as CliAgentId[]).flatMap((agent) => [
  { value: cliChoiceValue(agent), label: `${CLI_AGENT_LABEL[agent]} (CLI)` },
  ...(CLI_AGENT_MODELS[agent] ?? []).map((model) => ({
    value: cliChoiceValue(agent, model.id),
    label: `${cliAgentLabel(agent, model.id)} (CLI)`
  }))
])

type CliStatusMap = Partial<Record<CliAgentId, CliAuthStatus>>

/** Por que este executor não pode rodar, ou null quando está tudo certo. */
function executorProblem(providerId: string, providers: ProviderConfig[], cliStatus: CliStatusMap): string | null {
  if (!providerId) return 'Escolha quem executa este bloco.'
  const cli = parseCliChoice(providerId)
  if (cli) {
    const label = CLI_AGENT_LABEL[cli]
    const status = cliStatus[cli]
    if (!status) return null
    if (!status.installed) return `O ${label} não está instalado neste computador.`
    if (status.loggedIn === false) return `O ${label} está instalado, mas sem login. Faça o login dele antes de usar.`
    return null
  }
  const provider = providers.find((item) => item.id === providerId)
  if (!provider) return 'Esse modelo não está mais cadastrado. Escolha outro.'
  const missing = [!provider.baseURL.trim() && 'a URL', !provider.model.trim() && 'o nome do modelo'].filter(Boolean)
  if (missing.length > 0) {
    return `“${provider.name || 'Modelo'}” não está configurado: falta ${missing.join(' e ')} em Configurações → Modelos.`
  }
  return null
}

const WORLD = { w: 2400, h: 1600 }

type Point = { x: number; y: number }
type PortOffsets = Record<string, { inn: Point | null; out: Point | null }>

/** Orquestração nova: só o bloco de entrada; o resto o usuário monta. */
function blankFlow(): ModelFlow {
  return {
    id: crypto.randomUUID(),
    name: 'Nova orquestração',
    nodes: [{ id: crypto.randomUUID(), kind: 'entry', name: 'Entrada', x: 48, y: 250, providerId: '', instruction: '' }],
    edges: []
  }
}

function blankWorker(providerId: string, index: number, role = ''): FlowWorker {
  return { id: crypto.randomUUID(), name: `Agente ${index}`, providerId, role }
}

function blankNode(kind: 'decide' | 'model' | 'split', providerId: string, x: number, y: number): FlowNode {
  if (kind === 'split') {
    return {
      id: crypto.randomUUID(),
      kind,
      name: 'Multiagentes',
      x,
      y,
      providerId,
      instruction: 'Quebre a tarefa em partes que possam ser feitas separadamente, uma por agente.',
      workers: [blankWorker(providerId, 1), blankWorker(providerId, 2)],
      parallel: false
    }
  }
  return {
    id: crypto.randomUUID(),
    kind,
    name: kind === 'decide' ? 'Decisão' : 'Modelo',
    x,
    y,
    providerId,
    instruction: kind === 'decide' ? 'Escolha a rota que melhor descreve o pedido.' : 'Cumpra a sua parte do pedido.'
  }
}

function reaches(flow: ModelFlow, start: string, goal: string): boolean {
  const stack = [start]
  const seen = new Set<string>()
  while (stack.length > 0) {
    const id = stack.pop() as string
    if (id === goal) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const edge of flow.edges) {
      if (edge.from === id) stack.push(edge.to)
    }
  }
  return false
}

function curve(from: Point, to: Point): string {
  const dx = Math.max(56, Math.abs(to.x - from.x) * 0.45)
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`
}

function curveMid(from: Point, to: Point): Point {
  const dx = Math.max(56, Math.abs(to.x - from.x) * 0.45)
  const c1 = { x: from.x + dx, y: from.y }
  const c2 = { x: to.x - dx, y: to.y }
  const t = 0.5
  const u = 1 - t
  return {
    x: u ** 3 * from.x + 3 * u ** 2 * t * c1.x + 3 * u * t ** 2 * c2.x + t ** 3 * to.x,
    y: u ** 3 * from.y + 3 * u ** 2 * t * c1.y + 3 * u * t ** 2 * c2.y + t ** 3 * to.y
  }
}

function flowIssues(
  flow: ModelFlow,
  providers: ProviderConfig[],
  cliStatus: CliStatusMap,
  apis: DecisionProviderConfig[]
): string[] {
  const outgoing = new Map<string, FlowEdge[]>()
  for (const edge of flow.edges) {
    const list = outgoing.get(edge.from) ?? []
    list.push(edge)
    outgoing.set(edge.from, list)
  }
  const found: string[] = []
  const entry = flow.nodes.find((node) => node.kind === 'entry')
  if (!entry) found.push('Falta o bloco de entrada.')
  else if ((outgoing.get(entry.id) ?? []).length !== 1) found.push('A entrada precisa de uma saída.')
  for (const node of flow.nodes) {
    if (node.kind === 'entry') continue
    const label = node.name.trim() || 'Bloco'
    const edges = outgoing.get(node.id) ?? []
    const problem =
      node.kind === 'decide'
        ? decisionProblem(node, edges, apis)
        : executorProblem(node.providerId, providers, cliStatus)
    if (problem) found.push(node.kind === 'decide' ? problem : `“${label}”: ${problem}`)
    if (node.kind === 'decide' && edges.some((edge) => !edge.when.trim())) {
      found.push(`Escreva a condição em cada rota de “${label}”.`)
    }
    if ((node.kind === 'model' || node.kind === 'split') && edges.length > 1) found.push(`“${label}” só pode ter uma saída.`)
    if (node.kind === 'split') {
      const workers = node.workers ?? []
      if (workers.length === 0) found.push(`“${label}” precisa de pelo menos um agente.`)
      workers.forEach((worker, i) => {
        const problem = executorProblem(worker.providerId, providers, cliStatus)
        if (problem) found.push(`“${label}” · ${worker.name.trim() || `agente ${i + 1}`}: ${problem}`)
      })
    }
  }
  const finals = flow.nodes.filter(
    (node) => (node.kind === 'model' || node.kind === 'split') && (outgoing.get(node.id) ?? []).length === 0
  )
  if (flow.nodes.some((node) => node.kind === 'model' || node.kind === 'split') && finals.length === 0) {
    found.push('O caminho precisa terminar num modelo sem saída: é ele quem responde.')
  }
  return found
}

export function ModelFlowsPanel({
  draft,
  setDraft,
  expanded = false,
  onToggleExpanded,
  draftNote,
  onDiscardDraft,
  onDismissDraftNote,
  unsaved = false
}: {
  draft: AppSettings
  setDraft: Dispatch<SetStateAction<AppSettings>>
  /** Tela ampliada: o editor ocupa a janela inteira. */
  expanded?: boolean
  onToggleExpanded?: () => void
  /** Aviso de rascunho restaurado. */
  draftNote?: string | null
  onDiscardDraft?: () => void
  onDismissDraftNote?: () => void
  /** Há alterações nas orquestrações ainda não salvas. */
  unsaved?: boolean
}): JSX.Element {
  const flows = draft.flows ?? []
  const providers = draft.providers
  const providerId = draft.activeProviderId ?? providers[0]?.id ?? ''
  const decisionApis = draft.decisions?.providers ?? []
  const decisionId = draft.decisions?.activeProviderId ?? decisionApis[0]?.id ?? ''
  const [openId, setOpenId] = useState<string | null>(flows[0]?.id ?? null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pan, setPan] = useState({ x: 36, y: 28 })
  const [zoom, setZoom] = useState(1)
  const [offsets, setOffsets] = useState<PortOffsets>({})
  const [cursor, setCursor] = useState<Point | null>(null)
  const [linkingFrom, setLinkingFrom] = useState<string | null>(null)
  const [linkNote, setLinkNote] = useState('')
  const [shareNote, setShareNote] = useState<{ text: string; warn: boolean } | null>(null)
  const [subagents, setSubagents] = useState<CliSubagent[]>([])
  const [cliStatus, setCliStatus] = useState<CliStatusMap>({})
  const worldRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const draftRef = useRef(draft)
  const openRef = useRef(openId)
  const panRef = useRef(pan)
  const zoomRef = useRef(zoom)
  draftRef.current = draft
  openRef.current = openId
  panRef.current = pan
  zoomRef.current = zoom

  const flow = flows.find((item) => item.id === openId) ?? flows[0] ?? null

  useEffect(() => {
    if (typeof window.api.listSubagents !== 'function') return
    void window.api.listSubagents(null).then(setSubagents).catch(() => setSubagents([]))
  }, [])

  // instalação e login de cada CLI, para avisar no card antes de rodar
  useEffect(() => {
    for (const agent of Object.keys(CLI_AGENT_LABEL) as CliAgentId[]) {
      void window.api
        .cliAuth(agent)
        .then((status) => setCliStatus((current) => ({ ...current, [agent]: status })))
        .catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (flow && flow.id !== openId) setOpenId(flow.id)
  }, [flow, openId])

  useEffect(() => {
    setPan({ x: 36, y: 28 })
    setZoom(1)
    setSelectedId(null)
    setLinkNote('')
  }, [flow?.id])

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        setZoom((value) => Math.min(1.6, Math.max(0.5, value * (event.deltaY > 0 ? 0.92 : 1.08))))
        return
      }
      setPan((value) => ({ x: value.x - event.deltaX, y: value.y - event.deltaY }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [flow?.id])

  const measureKey = flow
    ? flow.nodes.map((node) => `${node.id}|${node.kind}|${node.name}|${node.instruction}|${node.providerId}|${node.subagent ?? ''}|${JSON.stringify(node.workers ?? [])}|${node.questionType ?? ''}`).join('~') +
      `#${flow.edges.map((edge) => `${edge.id}|${edge.when}|${edge.criteria ?? ''}`).join('~')}`
    : ''

  useLayoutEffect(() => {
    const world = worldRef.current
    if (!world || !flow) return
    const next: PortOffsets = {}
    for (const el of world.querySelectorAll<HTMLElement>('[data-node]')) {
      const id = el.dataset.node
      if (!id) continue
      const base = el.getBoundingClientRect()
      const read = (selector: string): Point | null => {
        const port = el.querySelector(selector) as HTMLElement | null
        if (!port) return null
        const rect = port.getBoundingClientRect()
        return {
          x: (rect.left + rect.width / 2 - base.left) / zoomRef.current,
          y: (rect.top + rect.height / 2 - base.top) / zoomRef.current
        }
      }
      next[id] = { inn: read('[data-port="in"]'), out: read('[data-port="out"]') }
    }
    setOffsets(next)
  }, [measureKey, flow])

  const replaceFlow = (next: ModelFlow): void => {
    setDraft((current) => ({
      ...current,
      flows: (current.flows ?? []).map((item) => (item.id === next.id ? next : item))
    }))
  }

  const patchNode = (nodeId: string, patch: Partial<FlowNode>): void => {
    if (!flow) return
    replaceFlow({
      ...flow,
      nodes: flow.nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node))
    })
  }

  const addFlow = (): void => {
    const next = blankFlow()
    setDraft((current) => ({ ...current, flows: [...(current.flows ?? []), next] }))
    setOpenId(next.id)
  }

  const duplicateFlow = (source: ModelFlow): void => {
    const map = new Map<string, string>()
    const nodes = source.nodes.map((node) => {
      const id = crypto.randomUUID()
      map.set(node.id, id)
      return { ...node, id, x: node.x + 40, y: node.y + 40 }
    })
    const edges = source.edges.map((edge) => ({
      ...edge,
      id: crypto.randomUUID(),
      from: map.get(edge.from) ?? edge.from,
      to: map.get(edge.to) ?? edge.to
    }))
    const next: ModelFlow = {
      id: crypto.randomUUID(),
      name: `${source.name || 'Orquestração'} cópia`,
      nodes,
      edges
    }
    setDraft((current) => ({ ...current, flows: [...(current.flows ?? []), next] }))
    setOpenId(next.id)
  }

  const exportFlow = async (source: ModelFlow): Promise<void> => {
    try {
      const file = exportFlowFile(source, providers, decisionApis)
      const saved = await window.api.exportFlowFile(flowFileName(source), JSON.stringify(file, null, 2))
      if (saved) {
        setShareNote({
          text: `“${source.name.trim() || 'Orquestração'}” exportada. Quem receber usa “Importar” nesta tela. Chaves de API não vão no arquivo.`,
          warn: false
        })
      }
    } catch (err) {
      setShareNote({ text: `Não consegui exportar: ${err instanceof Error ? err.message : String(err)}`, warn: true })
    }
  }

  const importFlow = async (): Promise<void> => {
    try {
      const raw = await window.api.importFlowFile()
      if (raw === null) return
      const { flow: next, missing } = importFlowFile(raw, providers, decisionApis, () => crypto.randomUUID())
      setDraft((current) => ({ ...current, flows: [...(current.flows ?? []), next] }))
      setOpenId(next.id)
      setShareNote(
        missing.length === 0
          ? { text: `“${next.name}” importada. Salve as configurações para mantê-la.`, warn: false }
          : {
              text:
                `“${next.name}” importada, mas não achei aqui: ` +
                missing.map((item) => `${item.name} (${item.model})`).join(', ') +
                '. Escolha quem executa os blocos marcados e salve as configurações.',
              warn: true
            }
      )
    } catch (err) {
      setShareNote({ text: err instanceof Error ? err.message : String(err), warn: true })
    }
  }

  const removeFlow = (id: string): void => {
    setDraft((current) => ({
      ...current,
      flows: (current.flows ?? []).filter((item) => item.id !== id),
      activeFlowId: current.activeFlowId === id ? null : current.activeFlowId
    }))
    if (openId === id) setOpenId(null)
  }

  const addNode = (kind: 'decide' | 'model' | 'split'): void => {
    if (!flow) return
    const spot = {
      x: Math.round((140 - pan.x) / zoom + (flow.nodes.length % 4) * 24),
      y: Math.round((120 - pan.y) / zoom + (flow.nodes.length % 3) * 28)
    }
    const node = blankNode(kind, kind === 'decide' ? decisionId : providerId, spot.x, spot.y)
    replaceFlow({ ...flow, nodes: [...flow.nodes, node] })
    setSelectedId(node.id)
  }

  const removeNode = (nodeId: string): void => {
    if (!flow) return
    const node = flow.nodes.find((item) => item.id === nodeId)
    if (!node || node.kind === 'entry') return
    replaceFlow({
      ...flow,
      nodes: flow.nodes.filter((item) => item.id !== nodeId),
      edges: flow.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId)
    })
    if (selectedId === nodeId) setSelectedId(null)
  }

  const linkNodes = (fromId: string, toId: string): void => {
    const current = (draftRef.current.flows ?? []).find((item) => item.id === openRef.current)
    if (!current || fromId === toId) return
    const source = current.nodes.find((node) => node.id === fromId)
    const target = current.nodes.find((node) => node.id === toId)
    if (!source || !target || target.kind === 'entry') {
      setLinkNote('Solte a ligação na entrada de um bloco de decisão ou de modelo.')
      return
    }
    if (current.edges.some((edge) => edge.from === fromId && edge.to === toId)) return
    if (reaches(current, toId, fromId)) {
      setLinkNote('Essa ligação fecharia um ciclo.')
      return
    }
    setLinkNote('')
    const kept =
      source.kind === 'entry' || source.kind === 'model' || source.kind === 'split'
        ? current.edges.filter((edge) => edge.from !== fromId)
        : current.edges
    const when =
      source.kind === 'decide' ? `rota ${kept.filter((edge) => edge.from === fromId).length + 1}` : ''
    replaceFlow({
      ...current,
      edges: [...kept, { id: crypto.randomUUID(), from: fromId, to: toId, when }]
    })
  }

  const beginLink = (fromId: string, event: ReactPointerEvent<HTMLButtonElement>): void => {
    event.stopPropagation()
    event.preventDefault()
    setLinkingFrom(fromId)
    const move = (pointer: PointerEvent): void => {
      const world = worldRef.current
      if (!world) return
      const box = world.getBoundingClientRect()
      setCursor({
        x: (pointer.clientX - box.left) / zoomRef.current,
        y: (pointer.clientY - box.top) / zoomRef.current
      })
    }
    const up = (pointer: PointerEvent): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setLinkingFrom(null)
      setCursor(null)
      const el = document.elementFromPoint(pointer.clientX, pointer.clientY)
      const host = el?.closest('[data-node]') as HTMLElement | null
      const toId = host?.dataset.node ?? ''
      if (toId) linkNodes(fromId, toId)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const beginDrag = (node: FlowNode, event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    setSelectedId(node.id)
    const world = worldRef.current
    if (!world) return
    const box = world.getBoundingClientRect()
    const origin = {
      x: (event.clientX - box.left) / zoomRef.current - node.x,
      y: (event.clientY - box.top) / zoomRef.current - node.y
    }
    const move = (pointer: PointerEvent): void => {
      const live = worldRef.current?.getBoundingClientRect()
      if (!live) return
      const x = Math.round((pointer.clientX - live.left) / zoomRef.current - origin.x)
      const y = Math.round((pointer.clientY - live.top) / zoomRef.current - origin.y)
      setDraft((current) => ({
        ...current,
        flows: (current.flows ?? []).map((item) =>
          item.id !== openRef.current
            ? item
            : {
                ...item,
                nodes: item.nodes.map((entry) => (entry.id === node.id ? { ...entry, x, y } : entry))
              }
        )
      }))
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const beginPan = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement
    if (target.closest('.flow-node, .flow-edge-label, .flow-port')) return
    setSelectedId(null)
    const start = { x: event.clientX, y: event.clientY, panX: panRef.current.x, panY: panRef.current.y }
    const move = (pointer: PointerEvent): void => {
      setPan({
        x: start.panX + (pointer.clientX - start.x),
        y: start.panY + (pointer.clientY - start.y)
      })
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const portOf = (nodeId: string, side: 'out' | 'inn'): Point | null => {
    const node = flow?.nodes.find((item) => item.id === nodeId)
    const offset = offsets[nodeId]?.[side]
    if (!node || !offset) return null
    return { x: node.x + offset.x, y: node.y + offset.y }
  }

  const issues = flow ? flowIssues(flow, providers, cliStatus, decisionApis) : []

  return (
    <div className={`flow-editor ${expanded ? 'expanded' : ''}`}>
      <aside className="flow-list">
        <p className="flow-list-title">Orquestrações</p>
        {draftNote && (
          <div className="flow-draft-note">
            <p>{draftNote}</p>
            <div>
              {onDiscardDraft && (
                <button type="button" className="ghost" onClick={onDiscardDraft}>
                  Descartar rascunho
                </button>
              )}
              <button type="button" className="ghost" onClick={onDismissDraftNote}>
                Ok
              </button>
            </div>
          </div>
        )}
        {unsaved && !draftNote && <p className="flow-unsaved">Rascunho guardado · falta salvar</p>}
        {flows.map((item) => (
          <div key={item.id} className={`flow-list-item ${flow?.id === item.id ? 'active' : ''}`}>
            <button type="button" onClick={() => setOpenId(item.id)}>
              <Workflow size={14} />
              <span>{item.name.trim() || 'Orquestração sem nome'}</span>
              {draft.activeFlowId === item.id && <em>ativo</em>}
            </button>
            <button type="button" className="ghost icon" title="Exportar para compartilhar" onClick={() => void exportFlow(item)}>
              <FileDown size={14} />
            </button>
            <button type="button" className="ghost icon" title="Duplicar orquestração" onClick={() => duplicateFlow(item)}>
              <Copy size={14} />
            </button>
            <button type="button" className="ghost icon" title="Remover orquestração" onClick={() => removeFlow(item.id)}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <button type="button" className="add" onClick={() => addFlow()}>
          <Plus size={15} /> Nova orquestração
        </button>
        <button type="button" className="add ghost" onClick={() => void importFlow()}>
          <FileUp size={15} /> Importar
        </button>
        {shareNote && (
          <p className={`help ${shareNote.warn ? 'warn' : ''}`}>
            {shareNote.text}
          </p>
        )}
      </aside>

      {!flow ? (
        <div className="flow-empty">
          <Workflow size={28} />
          <h3>Nenhuma orquestração ainda</h3>
          <p>
            Uma orquestração escolhe o modelo conforme o pedido. Por exemplo: um modelo classifica, outro escreve o código
            simples, outro o código difícil, e um último confere a resposta.
          </p>
          <button type="button" className="add" onClick={() => addFlow()}>
            <Plus size={15} /> Nova orquestração
          </button>
          <button type="button" className="add ghost" onClick={() => void importFlow()}>
            <FileUp size={15} /> Importar orquestração
          </button>
          {providers.length === 0 && <p className="help warn">Cadastre um modelo na aba Modelos antes.</p>}
        </div>
      ) : (
        <div className="flow-stage">
          <div className="flow-toolbar">
            <label>
              Nome da orquestração
              <input
                value={flow.name}
                onChange={(event) => replaceFlow({ ...flow, name: event.target.value })}
              />
            </label>
            <button type="button" className="ghost" onClick={() => addNode('decide')}>
              <Split size={14} /> Decisão
            </button>
            <button type="button" className="ghost" onClick={() => addNode('split')}>
              <Users size={14} /> Multiagentes
            </button>
            <button type="button" className="ghost" onClick={() => addNode('model')}>
              <Plus size={14} /> Modelo
            </button>
            <button
              type="button"
              className={`flow-use ${draft.activeFlowId === flow.id ? 'on' : ''}`}
              onClick={() =>
                setDraft((current) => ({
                  ...current,
                  activeFlowId: current.activeFlowId === flow.id ? null : flow.id
                }))
              }
            >
              {draft.activeFlowId === flow.id ? 'Orquestração ativa' : 'Usar esta orquestração'}
            </button>
            {onToggleExpanded && (
              <button
                type="button"
                className="ghost icon"
                title={expanded ? 'Voltar ao tamanho normal (Esc)' : 'Ampliar a área de criação'}
                onClick={onToggleExpanded}
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
            )}
          </div>
          <p className="flow-help">
            Arraste da bolinha da direita até outro bloco. Numa decisão, escreva a condição em cima do fio
            (código simples, código difícil). Aponte Classificar e Verificar para o modelo que decide, e cada bloco
            de código para o modelo daquela dificuldade. Salve: a orquestração entra na lista de modelos.
          </p>
          {providers.length === 0 && (
            <p className="help warn">Cadastre pelo menos um modelo na aba Modelos para ligar os blocos.</p>
          )}
          {linkNote && <p className="help warn">{linkNote}</p>}
          {issues.length > 0 && (
            <ul className="flow-issues">
              {issues.map((issue, index) => (
                <li key={`${index}-${issue}`}>{issue}</li>
              ))}
            </ul>
          )}
          <div
            className="flow-canvas"
            ref={canvasRef}
            onPointerDown={beginPan}
            style={{
              backgroundSize: `${22 * zoom}px ${22 * zoom}px`,
              backgroundPosition: `${pan.x}px ${pan.y}px`
            }}
          >
            <div
              className="flow-world"
              ref={worldRef}
              style={{
                width: WORLD.w,
                height: WORLD.h,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
              }}
            >
              <svg className="flow-svg" width={WORLD.w} height={WORLD.h}>
                <defs>
                  <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
                  </marker>
                </defs>
                {flow.edges.map((edge) => {
                  const from = portOf(edge.from, 'out')
                  const to = portOf(edge.to, 'inn')
                  if (!from || !to) return null
                  const source = flow.nodes.find((node) => node.id === edge.from)
                  return (
                    <path
                      key={edge.id}
                      d={curve(from, to)}
                      className={source?.kind === 'decide' ? 'decide' : ''}
                      markerEnd="url(#flow-arrow)"
                    />
                  )
                })}
                {linkingFrom && cursor && portOf(linkingFrom, 'out') && (
                  <path d={curve(portOf(linkingFrom, 'out') as Point, cursor)} className="rubber" />
                )}
              </svg>

              {flow.edges.map((edge) => {
                const from = portOf(edge.from, 'out')
                const to = portOf(edge.to, 'inn')
                if (!from || !to) return null
                const source = flow.nodes.find((node) => node.id === edge.from)
                const mid = curveMid(from, to)
                return (
                  <div key={edge.id} className="flow-edge-label" style={{ left: mid.x, top: mid.y }}>
                    {source?.kind === 'decide' && (
                      <input
                        value={edge.when}
                        aria-label="Condição da rota"
                        onChange={(event) =>
                          replaceFlow({
                            ...flow,
                            edges: flow.edges.map((item) =>
                              item.id === edge.id ? { ...item, when: event.target.value } : item
                            )
                          })
                        }
                      />
                    )}
                    <button
                      type="button"
                      title="Remover ligação"
                      onClick={() => replaceFlow({ ...flow, edges: flow.edges.filter((item) => item.id !== edge.id) })}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )
              })}

              {flow.nodes.map((node) => (
                <article
                  key={node.id}
                  data-node={node.id}
                  className={`flow-node ${node.kind} ${selectedId === node.id ? 'selected' : ''}`}
                  style={{ left: node.x, top: node.y }}
                  onPointerDownCapture={() => setSelectedId(node.id)}
                >
                  {node.kind !== 'entry' && (
                    <button type="button" className="flow-port in" data-port="in" data-node-id={node.id} tabIndex={-1} />
                  )}
                  <button
                    type="button"
                    className="flow-port out"
                    data-port="out"
                    data-node-id={node.id}
                    title="Arraste até outro bloco"
                    onPointerDown={(event) => beginLink(node.id, event)}
                  />
                  <div className="flow-node-head" onPointerDown={(event) => beginDrag(node, event)}>
                    <span className="flow-kind">
                      {node.kind === 'entry' ? 'Entrada' : node.kind === 'decide' ? 'Decisão' : node.kind === 'split' ? 'Multiagentes' : 'Modelo'}
                    </span>
                    {node.kind !== 'entry' && (
                      <button
                        type="button"
                        className="ghost icon"
                        title="Remover bloco"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => removeNode(node.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                  <div className="flow-node-body" onPointerDown={(event) => event.stopPropagation()}>
                    {node.kind === 'entry' ? (
                      <p>O pedido entra aqui e segue pelo fio.</p>
                    ) : (
                      <>
                        <label>
                          Nome
                          <input value={node.name} onChange={(event) => patchNode(node.id, { name: event.target.value })} />
                        </label>
                        {node.kind === 'decide' ? (
                          <DecisionFields
                            node={node}
                            edges={flow.edges.filter((edge) => edge.from === node.id)}
                            apis={decisionApis}
                            onChange={(patch) => patchNode(node.id, patch)}
                            onEdge={(edgeId, patch) =>
                              replaceFlow({
                                ...flow,
                                edges: flow.edges.map((edge) =>
                                  edge.id === edgeId
                                    ? { ...edge, ...patch }
                                    : patch.yes && edge.from === node.id
                                      ? { ...edge, yes: false }
                                      : edge
                                )
                              })
                            }
                          />
                        ) : (
                          <>
                            <ExecutorFields
                              label={node.kind === 'split' ? 'Quem divide a tarefa' : 'Modelo'}
                              value={node}
                              providers={providers}
                              subagents={subagents}
                              problem={executorProblem(node.providerId, providers, cliStatus)}
                              onChange={(patch) => patchNode(node.id, patch)}
                            />
                            <label>
                              {node.kind === 'split' ? 'Como dividir' : 'O que este modelo faz'}
                              <textarea
                                rows={2}
                                value={node.instruction}
                                onChange={(event) => patchNode(node.id, { instruction: event.target.value })}
                              />
                            </label>
                          </>
                        )}
                        {node.kind === 'split' && (
                          <WorkersFields
                            node={node}
                            providers={providers}
                            subagents={subagents}
                            cliStatus={cliStatus}
                            fallbackProvider={providerId}
                            onChange={(patch) => patchNode(node.id, patch)}
                          />
                        )}
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Quem executa: um modelo cadastrado ou um CLI de agente, com o agente do Claude/Cursor quando houver. */
function ExecutorFields({
  label,
  value,
  providers,
  subagents,
  problem,
  onChange
}: {
  label: string
  value: { providerId: string; subagent?: string }
  providers: ProviderConfig[]
  subagents: CliSubagent[]
  /** Erro mostrado no próprio card quando o executor não pode rodar. */
  problem?: string | null
  onChange: (patch: { providerId?: string; subagent?: string }) => void
}): JSX.Element {
  const cli = parseCliChoice(value.providerId)
  const options = cli === 'claude' || cli === 'cursor' ? subagents.filter((item) => item.agent === cli) : []
  const missing = value.subagent && !options.some((item) => item.name === value.subagent)
  return (
    <>
      <label>
        {label}
        <select
          value={value.providerId}
          onChange={(event) => {
            const next = event.target.value
            const keep = parseCliChoice(next) === cli
            onChange({ providerId: next, subagent: keep ? value.subagent : undefined })
          }}
        >
          <option value="">Escolher modelo</option>
          {providers.length > 0 && (
            <optgroup label="Modelos cadastrados">
              {providers.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.model}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Agentes de CLI (rodam neste computador)">
            {CLI_CHOICES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </optgroup>
          {value.providerId && !cli && !providers.some((item) => item.id === value.providerId) && (
            <option value={value.providerId}>Modelo removido</option>
          )}
        </select>
      </label>
      {problem && (
        <p className="flow-error" role="alert">
          {problem}
        </p>
      )}
      {(cli === 'claude' || cli === 'cursor') && (
        <label>
          Agente do {CLI_AGENT_LABEL[cli]}
          <select value={value.subagent ?? ''} onChange={(event) => onChange({ subagent: event.target.value || undefined })}>
            <option value="">Padrão, sem agente</option>
            {options.map((item) => (
              <option key={item.path} value={item.name} title={item.description}>
                {item.name}
              </option>
            ))}
            {missing && <option value={value.subagent}>{value.subagent}</option>}
          </select>
        </label>
      )}
    </>
  )
}

/** Quantos e quais agentes atacam a tarefa no bloco Multiagentes. */
function WorkersFields({
  node,
  providers,
  subagents,
  cliStatus,
  fallbackProvider,
  onChange
}: {
  node: FlowNode
  providers: ProviderConfig[]
  subagents: CliSubagent[]
  cliStatus: CliStatusMap
  fallbackProvider: string
  onChange: (patch: Partial<FlowNode>) => void
}): JSX.Element {
  const workers = node.workers ?? []
  const patchWorker = (id: string, patch: Partial<FlowWorker>): void =>
    onChange({ workers: workers.map((worker) => (worker.id === id ? { ...worker, ...patch } : worker)) })
  return (
    <div className="flow-workers">
      <div className="flow-workers-head">
        <strong>
          {workers.length} {workers.length === 1 ? 'agente' : 'agentes'}
        </strong>
        <label className="flow-check">
          <input
            type="checkbox"
            checked={node.parallel === true}
            onChange={(event) => onChange({ parallel: event.target.checked })}
          />
          Em paralelo
        </label>
      </div>
      <p className="flow-workers-help">
        {node.parallel
          ? 'Todos ao mesmo tempo, cada um numa aba. Evite dois agentes que editam os mesmos arquivos.'
          : 'Um depois do outro, cada um numa aba; cada agente recebe o que os anteriores entregaram.'}
      </p>
      {workers.map((worker, index) => (
        <div key={worker.id} className="flow-worker">
          <div className="flow-worker-head">
            <span>{index + 1}</span>
            <input
              aria-label="Nome do agente"
              value={worker.name}
              onChange={(event) => patchWorker(worker.id, { name: event.target.value })}
            />
            <button
              type="button"
              className="ghost icon"
              title="Remover agente"
              onClick={() => onChange({ workers: workers.filter((item) => item.id !== worker.id) })}
            >
              <Trash2 size={13} />
            </button>
          </div>
          <ExecutorFields
            label="Executa"
            value={worker}
            providers={providers}
            subagents={subagents}
            problem={executorProblem(worker.providerId, providers, cliStatus)}
            onChange={(patch) => patchWorker(worker.id, patch)}
          />
          <label>
            Parte que ele ataca
            <textarea
              rows={2}
              placeholder="Ex.: backend e API"
              value={worker.role}
              onChange={(event) => patchWorker(worker.id, { role: event.target.value })}
            />
          </label>
        </div>
      ))}
      <button
        type="button"
        className="ghost"
        onClick={() =>
          onChange({
            workers: [...workers, blankWorker(workers[workers.length - 1]?.providerId || fallbackProvider, workers.length + 1)]
          })
        }
      >
        <Plus size={13} /> Agente
      </button>
    </div>
  )
}

/** Card de decisão: pergunta fechada à API de decisão, nos termos da documentação dela. */
function DecisionFields({
  node,
  edges,
  apis,
  onChange,
  onEdge
}: {
  node: FlowNode
  edges: FlowEdge[]
  apis: DecisionProviderConfig[]
  onChange: (patch: Partial<FlowNode>) => void
  onEdge: (edgeId: string, patch: Partial<FlowEdge>) => void
}): JSX.Element {
  const problem = decisionProblem(node, edges, apis)
  const type = node.questionType ?? 'choice'
  const noul = type === 'noul'
  const yesId = noul ? (edges.find((edge) => edge.yes) ?? edges[0])?.id : undefined
  const min = Math.round((node.minConfidence ?? 0) * 100)
  const known = apis.some((api) => api.id === node.providerId)
  return (
    <>
      <label>
        API de decisão
        <select value={known ? node.providerId : ''} onChange={(event) => onChange({ providerId: event.target.value })}>
          <option value="">{apis.length === 0 ? 'Nenhuma cadastrada' : 'Escolher API de decisão'}</option>
          {apis.map((api) => (
            <option key={api.id} value={api.id}>
              {api.name} · {api.model}
            </option>
          ))}
        </select>
      </label>
      {problem && (
        <p className="flow-error" role="alert">
          {problem}
        </p>
      )}
      <label>
        Tipo da pergunta
        <select
          value={type}
          onChange={(event) => onChange({ questionType: event.target.value as 'choice' | 'noul' })}
        >
          <option value="choice">Escolha entre as rotas (choice)</option>
          <option value="noul" disabled={edges.length !== 2 && !noul}>
            Sim ou não (noul){edges.length !== 2 ? ' · precisa de 2 rotas' : ''}
          </option>
        </select>
      </label>
      <label>
        Pergunta (instructions)
        <textarea
          rows={2}
          placeholder="Por qual rota este pedido deve seguir?"
          value={node.instruction}
          onChange={(event) => onChange({ instruction: event.target.value })}
        />
      </label>
      <div className="flow-routes">
        <span className="flow-routes-title">Rotas (criteria)</span>
        {edges.length === 0 && <p className="flow-workers-help">Ligue a bolinha da direita a outros blocos para criar as rotas.</p>}
        {edges.map((edge, index) => (
          <div key={edge.id} className="flow-route">
            <div className="flow-route-head">
              {noul ? (
                <button
                  type="button"
                  className={`flow-yes ${edge.id === yesId ? 'on' : ''}`}
                  title="Marcar como a rota do sim"
                  onClick={() => onEdge(edge.id, { yes: true })}
                >
                  {edge.id === yesId ? 'Sim' : 'Não'}
                </button>
              ) : (
                <span className="flow-route-index">{index + 1}</span>
              )}
              <input
                aria-label="Nome da rota"
                placeholder="nome da rota"
                value={edge.when}
                onChange={(event) => onEdge(edge.id, { when: event.target.value })}
              />
            </div>
            <input
              aria-label="Quando seguir por esta rota"
              placeholder="Quando seguir por aqui"
              value={edge.criteria ?? ''}
              onChange={(event) => onEdge(edge.id, { criteria: event.target.value })}
            />
          </div>
        ))}
      </div>
      <label>
        Confiança mínima: {min}%
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={min}
          onChange={(event) => onChange({ minConfidence: Number(event.target.value) / 100 })}
        />
      </label>
      <label>
        Abaixo do mínimo ou sem resposta
        <select value={node.fallbackEdgeId ?? ''} onChange={(event) => onChange({ fallbackEdgeId: event.target.value || undefined })}>
          <option value="">Parar e mostrar o erro</option>
          {edges.map((edge) => (
            <option key={edge.id} value={edge.id}>
              Seguir por “{edge.when.trim() || 'rota sem nome'}”
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
