import type { DecisionProviderConfig, FlowEdge, FlowNode, FlowWorker, ModelFlow, ProviderConfig } from './types'
import { parseCliChoice } from './types'

/**
 * Arquivo .osvaflow: uma orquestração para mandar a outra pessoa que usa o Osva Code.
 * Os blocos guardam o id do modelo cadastrado, que não existe no computador de quem
 * recebe; por isso cada um leva também o nome e o modelo, para reencontrar ao importar.
 * Chaves de API e URLs nunca entram no arquivo.
 */
export const FLOW_FILE_FORMAT = 'osva-code/orquestracao'
export const FLOW_FILE_VERSION = 1
export const FLOW_FILE_EXTENSION = 'osvaflow'

/** Quem executava o bloco em quem exportou: só nome e modelo. */
export interface ExecutorHint {
  kind: 'model' | 'decision'
  name: string
  model: string
}

export interface FlowFile {
  format: typeof FLOW_FILE_FORMAT
  version: number
  exportedAt: string
  flow: ModelFlow
  /** providerId → nome e modelo, para os ids que não são CLI. */
  executors: Record<string, ExecutorHint>
}

export function exportFlowFile(
  flow: ModelFlow,
  providers: ProviderConfig[],
  decisionApis: DecisionProviderConfig[]
): FlowFile {
  const executors: Record<string, ExecutorHint> = {}
  const note = (providerId: string, decision: boolean): void => {
    if (!providerId || parseCliChoice(providerId) || executors[providerId]) return
    const item = decision
      ? decisionApis.find((api) => api.id === providerId)
      : providers.find((provider) => provider.id === providerId)
    if (item) executors[providerId] = { kind: decision ? 'decision' : 'model', name: item.name, model: item.model }
  }
  for (const node of flow.nodes) {
    note(node.providerId, node.kind === 'decide')
    for (const worker of node.workers ?? []) note(worker.providerId, false)
  }
  return {
    format: FLOW_FILE_FORMAT,
    version: FLOW_FILE_VERSION,
    exportedAt: new Date().toISOString(),
    flow: structuredClone(flow),
    executors
  }
}

export interface ImportedFlow {
  flow: ModelFlow
  /** Executores que não achei aqui: o bloco fica sem modelo até a pessoa escolher. */
  missing: ExecutorHint[]
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Lê o conteúdo de um .osvaflow. Lança erro com mensagem amigável se o arquivo não servir. */
export function importFlowFile(
  raw: string,
  providers: ProviderConfig[],
  decisionApis: DecisionProviderConfig[],
  newId: () => string
): ImportedFlow {
  let data: Partial<FlowFile>
  try {
    data = JSON.parse(raw) as Partial<FlowFile>
  } catch {
    throw new Error('O arquivo não é uma orquestração do Osva Code (JSON inválido).')
  }
  if (!data || data.format !== FLOW_FILE_FORMAT || !data.flow) {
    throw new Error('O arquivo não é uma orquestração exportada pelo Osva Code.')
  }
  if (typeof data.version === 'number' && data.version > FLOW_FILE_VERSION) {
    throw new Error('Esta orquestração foi exportada por uma versão mais nova do Osva Code. Atualize o app.')
  }
  const source = data.flow
  const hints = data.executors ?? {}
  if (!Array.isArray(source.nodes) || !Array.isArray(source.edges)) {
    throw new Error('O arquivo está incompleto: faltam os blocos ou as ligações.')
  }

  const missing = new Map<string, ExecutorHint>()
  const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
  const resolve = (providerId: string, decision: boolean): string => {
    const id = str(providerId)
    if (!id || parseCliChoice(id)) return id
    const list: { id: string; name: string; model: string }[] = decision ? decisionApis : providers
    if (list.some((item) => item.id === id)) return id
    const hint = hints[id]
    if (!hint) return ''
    const found =
      list.find((item) => same(item.model, hint.model) && same(item.name, hint.name)) ??
      list.find((item) => same(item.model, hint.model))
    if (found) return found.id
    missing.set(`${hint.kind}|${hint.name}|${hint.model}`, hint)
    return ''
  }

  // ids novos, para não colidir com uma orquestração que já existe aqui
  const nodeIds = new Map<string, string>()
  const edgeIds = new Map<string, string>()
  for (const node of source.nodes) nodeIds.set(str(node.id), newId())
  for (const edge of source.edges) edgeIds.set(str(edge.id), newId())

  const nodes: FlowNode[] = source.nodes.map((node) => {
    const decision = node.kind === 'decide'
    return {
      ...node,
      id: nodeIds.get(str(node.id))!,
      name: str(node.name),
      instruction: str(node.instruction),
      x: Number(node.x) || 0,
      y: Number(node.y) || 0,
      providerId: resolve(node.providerId, decision),
      workers: node.workers?.map(
        (worker): FlowWorker => ({
          ...worker,
          id: newId(),
          name: str(worker.name),
          role: str(worker.role),
          providerId: resolve(worker.providerId, false)
        })
      ),
      fallbackEdgeId: node.fallbackEdgeId ? edgeIds.get(node.fallbackEdgeId) : undefined
    }
  })
  const edges: FlowEdge[] = source.edges
    .filter((edge) => nodeIds.has(str(edge.from)) && nodeIds.has(str(edge.to)))
    .map((edge) => ({
      ...edge,
      id: edgeIds.get(str(edge.id))!,
      from: nodeIds.get(str(edge.from))!,
      to: nodeIds.get(str(edge.to))!,
      when: str(edge.when)
    }))

  return {
    flow: { id: newId(), name: str(source.name) || 'Orquestração importada', nodes, edges },
    missing: [...missing.values()]
  }
}

/** Nome de arquivo seguro a partir do nome da orquestração. */
export function flowFileName(flow: ModelFlow): string {
  const base = (flow.name.trim() || 'orquestracao')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9-_ ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
  return `${base || 'orquestracao'}.${FLOW_FILE_EXTENSION}`
}
