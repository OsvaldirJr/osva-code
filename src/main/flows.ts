import { randomUUID } from 'crypto'
import type { ChatMessage, CliAgentId, DecisionProviderConfig, DecisionQuestion, DecisionRequest, DecisionResult, FlowEdge, FlowNode, FlowWorker, ModelFlow, ProviderConfig, StreamEvent, TerminalCliConfig } from '../shared/types'
import { cliAgentLabel, parseCliChoice, parseCliModel } from '../shared/types'
import { decisionProblem } from '../shared/flowChecks'
import { runChat, type PermissionRequest } from './chat'
import { runCliAgent } from './cliAgents'
import type { McpManager } from './mcp'

const HANDOFF_LIMIT = 8000

/** Onde os blocos com CLI de agente rodam. */
export interface FlowCliContext {
  cwd: string
  folder: string | null
  config?: TerminalCliConfig
}

/** Quem executa o bloco: um modelo cadastrado ou um CLI de agente. */
type Executor =
  | { kind: 'provider'; provider: ProviderConfig; label: string }
  | { kind: 'cli'; agent: CliAgentId; model: string | null; subagent: string | null; label: string }

/** Pede permissão de uma ferramenta; `via` manda o pedido para a aba de um agente. */
type AskPermission = (request: PermissionRequest, via?: (event: StreamEvent) => void) => Promise<'allow' | 'deny'>

function executorOf(node: Pick<FlowNode, 'providerId' | 'subagent'>, providers: ProviderConfig[]): Executor | null {
  const agent = parseCliChoice(node.providerId)
  if (agent) {
    const model = parseCliModel(node.providerId)
    const subagent = (agent === 'claude' || agent === 'cursor') && node.subagent?.trim() ? node.subagent.trim() : null
    const label = `${cliAgentLabel(agent, model)}${subagent ? ` · ${subagent}` : ''}`
    return { kind: 'cli', agent, model, subagent, label }
  }
  const provider = providers.find((item) => item.id === node.providerId)
  return provider ? { kind: 'provider', provider, label: `${provider.name} · ${provider.model}` } : null
}

/**
 * Roda um bloco num CLI de agente. O texto é guardado para a próxima etapa e só
 * chega à tela quando `showText` (bloco final). Ferramentas e permissões passam direto.
 */
async function runCliStep(options: {
  exec: Extract<Executor, { kind: 'cli' }>
  cli: FlowCliContext
  systemPrompt: string
  history: ChatMessage[]
  emit: (event: StreamEvent) => void
  requestPermission: AskPermission
  signal: AbortSignal
  allowFileWrites: boolean
  showText: boolean
}): Promise<{ ok: boolean; text: string; error: string }> {
  let text = ''
  let error = ''
  await runCliAgent({
    agent: options.exec.agent,
    config: options.cli.config,
    cwd: options.cli.cwd,
    folder: options.cli.folder,
    systemPrompt: options.systemPrompt,
    model: options.exec.model,
    history: options.history,
    resume: null,
    subagent: options.exec.subagent,
    allowFileWrites: options.allowFileWrites,
    requestPermission: options.requestPermission,
    signal: options.signal,
    emit: (event) => {
      if (event.type === 'token') {
        text += event.text
        if (options.showText) options.emit(event)
      } else if (event.type === 'error') error = event.message
      // a orquestração encerra sozinha, e a sessão do CLI não é a da conversa
      else if (event.type !== 'done' && event.type !== 'cli-session') options.emit(event)
    }
  })
  return { ok: !error && !options.signal.aborted, text, error }
}

/**
 * Percorre o fluxo a partir da entrada. Uma decisão escolhe a rota;
 * um modelo no fim do caminho escreve a resposta visível.
 */
export async function runFlow(options: {
  flow: ModelFlow
  providers: ProviderConfig[]
  systemPrompt: string
  history: ChatMessage[]
  mcp: McpManager
  emit: (event: StreamEvent) => void
  requestPermission: AskPermission
  signal: AbortSignal
  allowFileWrites?: boolean
  /** Necessário para os blocos que rodam num CLI de agente. */
  cli?: FlowCliContext
  /** APIs de decisão cadastradas: o bloco de decisão só fala com elas. */
  decisionProviders?: DecisionProviderConfig[]
  /** Faz a pergunta fechada à API de decisão escolhida. */
  decide?: (request: DecisionRequest) => Promise<DecisionResult>
}): Promise<void> {
  const { flow, providers, emit, signal } = options
  const nodes = flow.nodes ?? []
  const edges = flow.edges ?? []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const outgoing = (id: string) => edges.filter((edge) => edge.from === id)
  const entry = nodes.find((node) => node.kind === 'entry')
  if (!entry) {
    emit({ type: 'error', message: `A orquestração “${flow.name}” não tem bloco de entrada.` })
    return
  }
  if (outgoing(entry.id).length !== 1) {
    emit({
      type: 'error',
      message: `Na orquestração “${flow.name}”, a entrada precisa de uma única saída.`
    })
    return
  }

  const reachable = new Set<string>()
  const stack = [entry.id]
  while (stack.length > 0) {
    const id = stack.pop() as string
    if (reachable.has(id)) continue
    reachable.add(id)
    for (const edge of outgoing(id)) stack.push(edge.to)
  }

  for (const node of nodes) {
    if (!reachable.has(node.id) || node.kind === 'entry') continue
    if (node.kind === 'decide') {
      const problem = decisionProblem(node, outgoing(node.id), options.decisionProviders ?? [])
      if (problem) {
        emit({ type: 'error', message: problem })
        return
      }
      continue
    }
    const exec = executorOf(node, providers)
    if (!exec) {
      emit({
        type: 'error',
        message:
          `O bloco “${node.name || 'sem nome'}” da orquestração “${flow.name}” está sem modelo. ` +
          'Abra Configurações → Orquestração e escolha um modelo nesse bloco.'
      })
      return
    }
    if (exec.kind === 'provider' && (!exec.provider.baseURL.trim() || !exec.provider.model.trim())) {
      emit({
        type: 'error',
        message:
          `O modelo “${exec.provider.name || 'sem nome'}” do bloco “${node.name || 'sem nome'}” não está configurado ` +
          '(falta a URL ou o nome do modelo). Abra Configurações → Modelos.'
      })
      return
    }
    if (node.kind === 'split') {
      const workers = node.workers ?? []
      const label = node.name || 'Multiagentes'
      const problem =
        workers.length === 0
          ? `O bloco “${label}” precisa de pelo menos um agente.`
          : workers.some((worker) => !executorOf(worker, providers))
            ? `Escolha quem executa cada agente do bloco “${label}”.`
            : workers.some((worker) => {
                  const item = executorOf(worker, providers)
                  return item?.kind === 'provider' && (!item.provider.baseURL.trim() || !item.provider.model.trim())
                })
              ? `Um agente do bloco “${label}” usa um modelo sem URL ou sem nome. Abra Configurações → Modelos.`
            : outgoing(node.id).length > 1
              ? `O bloco “${label}” só pode ter uma saída. Para ramificar, use uma decisão.`
              : ''
      if (problem) {
        emit({ type: 'error', message: problem })
        return
      }
    }
    if (node.kind === 'model' && outgoing(node.id).length > 1) {
      emit({
        type: 'error',
        message: `O bloco “${node.name || 'Modelo'}” só pode ter uma saída. Para ramificar, use uma decisão.`
      })
      return
    }
  }

  let current = entry
  let handoff = ''
  const seen = new Set<string>()
  const total = Math.max(
    1,
    nodes
      .filter((node) => node.kind !== 'entry' && reachable.has(node.id))
      .reduce((sum, node) => sum + 1 + (node.kind === 'split' ? (node.workers ?? []).length : 0), 0)
  )
  let index = 0

  for (let guard = 0; guard < 16; guard++) {
    if (signal.aborted) return
    const nextEdges = outgoing(current.id)

    if (current.kind === 'entry') {
      const target = byId.get(nextEdges[0].to)
      if (!target) {
        emit({ type: 'error', message: 'A saída da entrada aponta para um bloco que não existe.' })
        return
      }
      current = target
      continue
    }

    if (seen.has(current.id)) {
      emit({ type: 'error', message: `A orquestração “${flow.name}” entrou em ciclo no bloco “${current.name}”.` })
      return
    }
    seen.add(current.id)
    index += 1

    const who = current.name.trim() || (current.kind === 'decide' ? 'Decisão' : current.kind === 'split' ? 'Multiagentes' : 'Modelo')
    if (current.kind === 'decide') {
      const edge = await runDecide({ node: current, who, routes: nextEdges, handoff, index, total, options })
      if (!edge) return
      const target = byId.get(edge.to)
      if (!target) {
        emit({ type: 'error', message: `A rota “${edge.when.trim()}” aponta para um bloco que não existe.` })
        return
      }
      current = target
      continue
    }

    const exec = executorOf(current, providers)
    if (!exec) {
      emit({ type: 'error', message: `O bloco “${who}” ficou sem modelo.` })
      return
    }
    if (exec.kind === 'cli' && !options.cli) {
      emit({ type: 'error', message: `O bloco “${who}” usa o ${exec.label}, que precisa de uma pasta de trabalho.` })
      return
    }
    const modelLabel = exec.label

    emit({
      type: 'agent-start',
      agentId: current.id,
      name: who,
      modelLabel,
      role: current.instruction,
      index,
      total
    })

    if (current.kind === 'split') {
      const split = await runSplit({
        node: current,
        who,
        planner: exec,
        flowName: flow.name,
        providers,
        handoff,
        startIndex: index,
        total,
        options
      })
      if (!split) return
      index += (current.workers ?? []).length
      handoff = `${handoff ? `${handoff}\n\n` : ''}${split}`.slice(-HANDOFF_LIMIT * 2)
      if (nextEdges.length === 0) {
        emit({ type: 'token', text: split })
        emit({ type: 'done' })
        return
      }
      const target = byId.get(nextEdges[0].to)
      if (!target) {
        emit({ type: 'error', message: `A saída de “${who}” aponta para um bloco que não existe.` })
        return
      }
      current = target
      continue
    }

    const isFinal = nextEdges.length === 0
    const role = current.instruction.trim() || 'Cumpra o pedido.'
    const prior = handoff ? `\n\nRESULTADO DA ETAPA ANTERIOR:\n${handoff}` : ''
    const rolePrompt = isFinal
      ? `\n\nVocê é “${who}”, na orquestração “${flow.name}”. Seu papel: ${role}. ` +
        'Responda ao usuário. Não descreva a mecânica da orquestração, a menos que perguntem.' +
        prior
      : `\n\nVocê é “${who}”, uma etapa intermediária da orquestração “${flow.name}”. ` +
        `Seu papel: ${role}. Não fale com o usuário final. ` +
        'Entregue só o resultado objetivo que a próxima etapa precisa.' +
        prior

    const result =
      exec.kind === 'provider'
        ? await runChat({
            provider: exec.provider,
            systemPrompt: options.systemPrompt + rolePrompt,
            history: options.history,
            mcp: options.mcp,
            emit,
            requestPermission: options.requestPermission,
            signal,
            allowFileWrites: options.allowFileWrites,
            emitTokens: isFinal,
            emitDone: false
          })
        : await runCliStep({
            exec,
            cli: options.cli!,
            systemPrompt: options.systemPrompt + rolePrompt,
            history: options.history,
            emit,
            requestPermission: options.requestPermission,
            signal,
            allowFileWrites: options.allowFileWrites !== false,
            showText: isFinal
          })
    if (exec.kind === 'cli' && !result.ok && !signal.aborted) {
      const message = (result as { error?: string }).error || `O ${exec.label} parou sem responder.`
      emit({ type: 'agent-end', agentId: current.id, ok: false, summary: message })
      emit({ type: 'error', message })
      return
    }

    const text = result.text.trim()
    emit({
      type: 'agent-end',
      agentId: current.id,
      ok: result.ok && !signal.aborted,
      summary: isFinal
        ? result.ok
          ? 'Resposta entregue.'
          : 'Esta etapa parou antes de concluir a resposta.'
        : text.slice(0, 280) || (result.ok ? 'Etapa concluída, sem texto adicional.' : 'A etapa parou antes de entregar um resultado.')
    })
    if (!result.ok || signal.aborted) return
    if (isFinal) {
      emit({ type: 'done' })
      return
    }

    const target = byId.get(nextEdges[0].to)
    if (!target) {
      emit({ type: 'error', message: `A saída de “${who}” aponta para um bloco que não existe.` })
      return
    }
    const piece = `### ${who} (${modelLabel})\n${text.slice(0, HANDOFF_LIMIT)}`
    handoff = `${handoff ? `${handoff}\n\n` : ''}${piece}`.slice(-HANDOFF_LIMIT)
    current = target
  }

  emit({ type: 'error', message: `A orquestração “${flow.name}” não chegou a um modelo final.` })
}

type FlowOptions = Parameters<typeof runFlow>[0]

/** Texto do último pedido do usuário. */
function lastRequest(history: ChatMessage[]): string {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === 'user') return history[i].content
  }
  return ''
}

/** Lê a divisão do planejador: um JSON com uma tarefa por agente. */
function parseParts(raw: string, count: number): string[] | null {
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start < 0 || end <= start) return null
  try {
    const items = JSON.parse(raw.slice(start, end + 1)) as unknown[]
    if (!Array.isArray(items)) return null
    const parts: string[] = new Array(count).fill('')
    items.forEach((item, position) => {
      const entry = (item ?? {}) as Record<string, unknown>
      const text = typeof item === 'string' ? item : String(entry.tarefa ?? entry.task ?? '').trim()
      const slot = Number(entry.agente ?? entry.agent ?? position + 1) - 1
      const at = Number.isInteger(slot) && slot >= 0 && slot < count && !parts[slot] ? slot : parts.indexOf('')
      if (text && at >= 0) parts[at] = text
    })
    return parts.some(Boolean) ? parts : null
  } catch {
    return null
  }
}

/**
 * Bloco Multiagentes: o executor do bloco divide a tarefa, cada agente ataca a
 * sua parte numa aba própria e o resultado de todos segue como handoff.
 * Devolve o handoff, ou null quando a orquestração deve parar.
 */
async function runSplit(input: {
  node: FlowNode
  who: string
  planner: Executor
  flowName: string
  providers: ProviderConfig[]
  handoff: string
  startIndex: number
  total: number
  options: FlowOptions
}): Promise<string | null> {
  const { node, who, planner, options } = input
  const { emit, signal } = options
  const workers = node.workers ?? []
  const parallel = node.parallel === true
  const request = lastRequest(options.history)

  // 1. dividir a tarefa
  let parts: string[] | null = null
  if (workers.length > 1) {
    const roster = workers
      .map((worker, i) => `${i + 1}. ${worker.name.trim() || `Agente ${i + 1}`}: ${worker.role.trim() || 'parte livre'}`)
      .join('\n')
    const prompt =
      `Você coordena ${workers.length} agentes na orquestração “${input.flowName}”. ` +
      `Divida o pedido do usuário em exatamente ${workers.length} partes, uma para cada agente, na ordem abaixo. ` +
      `${node.instruction.trim()}\n\nAgentes:\n${roster}\n\n` +
      'Cada parte precisa ser autocontida: o que fazer, o que entregar e o que não é com aquele agente. ' +
      (parallel
        ? 'Eles trabalham ao mesmo tempo: evite que dois mexam no mesmo arquivo. '
        : 'Eles trabalham em sequência, e cada um recebe o resultado dos anteriores. ') +
      'Não execute nada nem altere arquivos. Responda somente com JSON, sem texto em volta: ' +
      '[{"agente": 1, "tarefa": "..."}]' +
      (input.handoff ? `\n\nTrabalho já feito antes desta etapa:\n${input.handoff.slice(0, HANDOFF_LIMIT)}` : '')
    let raw = ''
    try {
      if (planner.kind === 'provider') {
        const result = await runChat({
          provider: planner.provider,
          systemPrompt: prompt,
          history: options.history,
          mcp: options.mcp,
          emit,
          requestPermission: (request) => options.requestPermission(request),
          signal,
          allowFileWrites: false,
          emitTokens: false,
          emitDone: false
        })
        raw = result.text
      } else {
        const step = await runCliStep({
          exec: planner,
          cli: options.cli!,
          systemPrompt: prompt,
          history: options.history,
          emit,
          requestPermission: options.requestPermission,
          signal,
          allowFileWrites: false,
          showText: false
        })
        raw = step.text
      }
    } catch {
      // sem divisão: cada agente recebe o pedido inteiro com o seu papel
      raw = ''
    }
    if (signal.aborted) return null
    parts = parseParts(raw, workers.length)
  }
  const tasks = workers.map((worker, i) => {
    const part = parts?.[i]?.trim()
    if (part) return part
    const role = worker.role.trim()
    return role ? `${request}\n\nSua parte: ${role}` : request
  })
  emit({
    type: 'agent-end',
    agentId: node.id,
    ok: true,
    summary:
      workers.length === 1
        ? 'Um agente só: ele recebe o pedido inteiro.'
        : `${parts ? 'Tarefa dividida' : 'Não consegui dividir; cada agente recebe o pedido com o seu papel'} em ${workers.length} partes${parallel ? ', em paralelo' : ', em sequência'}.`
  })

  // 2. cada agente na sua aba
  const results: string[] = new Array(workers.length).fill('')
  const runOne = async (worker: FlowWorker, i: number, prior: string): Promise<boolean> => {
    const name = worker.name.trim() || `Agente ${i + 1}`
    const exec = executorOf(worker, input.providers)!
    const agentId = `${node.id}:${worker.id}`
    emit({
      type: 'agent-start',
      agentId,
      name,
      modelLabel: exec.label,
      role: tasks[i],
      index: input.startIndex + i + 1,
      total: input.total
    })
    if (exec.kind === 'cli' && !options.cli) {
      emit({ type: 'agent-end', agentId, ok: false, summary: `O ${exec.label} precisa de uma pasta de trabalho.` })
      return false
    }
    const subId = randomUUID()
    emit({
      type: 'subsession-start',
      subId,
      title: `${who} · ${name}`,
      task: tasks[i],
      cliAgent: exec.kind === 'cli' ? exec.agent : null,
      cliModel: exec.kind === 'cli' ? exec.model : null
    })
    const sub = (event: StreamEvent): void => emit({ type: 'subsession', subId, event })
    const systemPrompt =
      `${options.systemPrompt}\n\nVocê é “${name}”, um de ${workers.length} agentes da orquestração “${input.flowName}”. ` +
      `Seu papel: ${worker.role.trim() || 'cumprir a parte que recebeu'}. Faça só a sua parte. ` +
      'Ao terminar, resuma o que fez e o que entregou, para os próximos agentes continuarem.' +
      `\n\nPEDIDO ORIGINAL DO USUÁRIO:\n${request.slice(0, HANDOFF_LIMIT)}` +
      (prior ? `\n\nRESULTADOS DOS AGENTES ANTERIORES:\n${prior}` : '')
    const result = await runWorker({ exec, systemPrompt, task: tasks[i], sub, options })
    const text = result.text.trim()
    results[i] = `### ${name} (${exec.label})\n${(result.ok ? text : `Não concluiu: ${result.error || 'parou antes de terminar.'}`).slice(0, HANDOFF_LIMIT)}`
    emit({
      type: 'agent-end',
      agentId,
      ok: result.ok,
      summary: result.ok ? text.slice(0, 280) || 'Concluído, sem texto.' : result.error || 'Parou antes de terminar.'
    })
    return result.ok
  }

  let okCount = 0
  if (parallel) {
    const done = await Promise.all(workers.map((worker, i) => runOne(worker, i, input.handoff)))
    okCount = done.filter(Boolean).length
  } else {
    for (let i = 0; i < workers.length; i++) {
      if (signal.aborted) return null
      const prior = [input.handoff, ...results.slice(0, i)].filter(Boolean).join('\n\n').slice(-HANDOFF_LIMIT)
      if (await runOne(workers[i], i, prior)) okCount += 1
    }
  }
  if (signal.aborted) return null
  if (okCount === 0) {
    emit({ type: 'error', message: `Nenhum agente do bloco “${who}” concluiu a sua parte. Veja as abas de cada um.` })
    return null
  }
  return `## ${who}: resultado dos agentes\n\n${results.join('\n\n')}`
}

/** Roda um agente do Multiagentes mandando tudo para a aba dele. */
async function runWorker(input: {
  exec: Executor
  systemPrompt: string
  task: string
  sub: (event: StreamEvent) => void
  options: FlowOptions
}): Promise<{ ok: boolean; text: string; error: string }> {
  const { exec, sub, options } = input
  const history: ChatMessage[] = [{ role: 'user', content: input.task }]
  const allowFileWrites = options.allowFileWrites !== false
  const ask = (request: PermissionRequest): Promise<'allow' | 'deny'> => options.requestPermission(request, sub)
  let text = ''
  let error = ''
  const forward = (event: StreamEvent): void => {
    if (event.type === 'token') text += event.text
    if (event.type === 'error') error = event.message
    sub(event)
  }
  if (exec.kind === 'cli') {
    await runCliAgent({
      agent: exec.agent,
      config: options.cli!.config,
      cwd: options.cli!.cwd,
      folder: options.cli!.folder,
      systemPrompt: input.systemPrompt,
      model: exec.model,
      history,
      resume: null,
      subagent: exec.subagent,
      allowFileWrites,
      emit: forward,
      requestPermission: ask,
      signal: options.signal
    })
  } else {
    const result = await runChat({
      provider: exec.provider,
      systemPrompt: input.systemPrompt,
      history,
      mcp: options.mcp,
      emit: forward,
      requestPermission: ask,
      signal: options.signal,
      allowFileWrites,
      emitTokens: true,
      emitDone: true
    })
    if (!result.ok && !error) error = 'O modelo parou antes de terminar.'
    if (result.text && !text) text = result.text
  }
  if (options.signal.aborted) sub({ type: 'done' })
  return { ok: !error && !options.signal.aborted, text, error }
}

/** Últimas mensagens da conversa, que a API de decisão avalia. */
function transcriptOf(history: ChatMessage[], handoff: string): string {
  const text = history
    .slice(-6)
    .map((message) => `${message.role === 'assistant' ? 'Assistente' : 'Usuário'}: ${message.content.slice(0, 4000)}`)
    .join('\n\n')
  return text + (handoff ? `\n\nTrabalho já feito:\n${handoff.slice(0, HANDOFF_LIMIT)}` : '')
}

/**
 * Bloco de decisão: pergunta fechada à API de decisão (escolha entre as rotas
 * ou sim/não) e segue a rota respondida. Abaixo da confiança mínima, vai pela
 * rota reserva; sem ela, para com erro. Devolve a ligação escolhida ou null.
 */
async function runDecide(input: {
  node: FlowNode
  who: string
  routes: FlowEdge[]
  handoff: string
  index: number
  total: number
  options: FlowOptions
}): Promise<FlowEdge | null> {
  const { node, who, options } = input
  const { emit, signal } = options
  const apis = options.decisionProviders ?? []
  const routes = input.routes.filter((edge) => edge.when.trim())
  const problem = decisionProblem(node, input.routes, apis)
  const api = apis.find((item) => item.id === node.providerId)
  emit({
    type: 'agent-start',
    agentId: node.id,
    name: who,
    modelLabel: api ? `${api.name} · ${api.model}` : 'API de decisão ausente',
    role: node.instruction,
    index: input.index,
    total: input.total
  })
  const fail = (message: string): null => {
    emit({ type: 'agent-end', agentId: node.id, ok: false, summary: message })
    emit({ type: 'error', message })
    return null
  }
  if (problem || !api) return fail(problem ?? 'API de decisão ausente.')
  if (!options.decide) return fail('A API de decisão não está disponível nesta versão do app. Reinicie o aplicativo.')

  const instructions = node.instruction.trim() || 'Por qual rota este pedido deve seguir?'
  const noul = node.questionType === 'noul' && routes.length === 2
  const yesEdge = noul ? (routes.find((edge) => edge.yes) ?? routes[0]) : null
  const noEdge = noul ? routes.find((edge) => edge !== yesEdge)! : null
  const describe = (edge: FlowEdge): string => `${edge.when.trim()}${edge.criteria?.trim() ? `: ${edge.criteria.trim()}` : ''}`
  const keys = routes.map((_, i) => `rota_${i + 1}`)
  const question: DecisionQuestion = noul
    ? { type: 'noul', instructions, criteria: { yes: describe(yesEdge!), no: describe(noEdge!) } }
    : { type: 'choice', instructions, criteria: Object.fromEntries(routes.map((edge, i) => [keys[i], describe(edge)])) }

  let result: DecisionResult
  try {
    result = await options.decide({
      providerId: api.id,
      input: transcriptOf(options.history, input.handoff),
      questions: { rota: question }
    })
  } catch (err) {
    if (signal.aborted) return null
    const fallback = routes.find((edge) => edge.id === node.fallbackEdgeId)
    const message = err instanceof Error ? err.message : String(err)
    if (!fallback) return fail(message)
    emit({ type: 'agent-end', agentId: node.id, ok: true, summary: `${message} Seguiu a rota reserva: ${fallback.when.trim()}.` })
    return fallback
  }
  if (signal.aborted) return null

  const answer = result.answers.rota
  let picked: FlowEdge | null = null
  let confidence = 0
  if (answer?.type === 'noul') {
    picked = answer.yes >= 0.5 ? yesEdge : noEdge
    confidence = answer.confidence
  } else if (answer?.type === 'choice') {
    picked = routes[keys.indexOf(answer.choice)] ?? null
    confidence = answer.confidence
  }
  const percent = (value: number): string => `${Math.round(value * 100)}%`
  const min = typeof node.minConfidence === 'number' ? node.minConfidence : 0
  if (picked && confidence >= min) {
    emit({ type: 'agent-end', agentId: node.id, ok: true, summary: `Rota: ${picked.when.trim()} · confiança ${percent(confidence)}` })
    return picked
  }
  const reason = picked
    ? `A API escolheu “${picked.when.trim()}” com confiança ${percent(confidence)}, abaixo do mínimo de ${percent(min)}.`
    : 'A API de decisão não escolheu nenhuma rota.'
  const fallback = routes.find((edge) => edge.id === node.fallbackEdgeId)
  if (!fallback) return fail(`${reason} Defina uma rota reserva no bloco “${who}” ou baixe a confiança mínima.`)
  emit({ type: 'agent-end', agentId: node.id, ok: true, summary: `${reason} Seguiu a rota reserva: ${fallback.when.trim()}.` })
  return fallback
}
