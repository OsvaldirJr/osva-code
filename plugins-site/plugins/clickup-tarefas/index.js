#!/usr/bin/env node
// Plugin ClickUp Tarefas para o OsvaCode: servidor MCP por stdio, sem dependências.
// Complementa o plugin "clickup" embutido no app, que registra as conversas do dia.
// Login: CLICKUP_API_TOKEN, preenchido na tela de Plugins do app.
// O token fica só na memória e só vai para api.clickup.com. Nada além do protocolo sai no stdout.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.clickup.com/api/v2'
const TIMEOUT_MS = 30_000
const MAX_TEXT = 60_000
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Falta o token do ClickUp. O usuário deve copiar o dele no ClickUp (avatar → Configurações → Apps → API Token) e colar em ' +
  'Plugins → Instalados → ClickUp Tarefas, no OsvaCode. Não peça o token ao usuário no chat.'

// ---------------------------------------------------------------- API

function apiError(status, data) {
  const message = [data?.err ?? data?.error ?? data?.message, data?.ECODE].filter((v) => typeof v === 'string' && v).join(' — ') || 'sem detalhes'
  if (status === 401) return `O ClickUp recusou o acesso (401): ${message}. Confira o token na tela de Plugins e se a conta tem acesso a esse item.`
  if (status === 403) return `Sem permissão no ClickUp (403): ${message}`
  if (status === 404) return `Não encontrado no ClickUp (404): ${message}`
  if (status === 429) return 'Limite de uso da API do ClickUp atingido. Espere um minuto antes de tentar de novo.'
  return `O ClickUp respondeu com erro ${status}: ${message}`
}

/** Em `query`, listas viram parâmetros repetidos (assignees[]=1&assignees[]=2). */
async function api(path, { method = 'GET', query, body } = {}) {
  const token = (process.env.CLICKUP_API_TOKEN || '').trim()
  if (!token) throw new Error(LOGIN_HELP)
  const url = new URL(API + path)
  for (const [key, value] of Object.entries(query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== '') url.searchParams.append(key, String(item))
    }
  }
  let res
  let raw
  try {
    res = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: token,
        'User-Agent': 'osvacode-plugin-clickup-tarefas',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    raw = await res.text()
  } catch (err) {
    // Sem resposta não dá para saber se uma alteração foi feita: repetir às cegas poderia duplicá-la.
    const unsure = method === 'GET' ? '' : ' A alteração pode ter sido feita: confira antes de repetir.'
    if (err.name === 'TimeoutError') throw new Error(`O ClickUp demorou demais para responder.${unsure}`)
    if (err instanceof TypeError) throw new Error(`Não foi possível falar com o ClickUp. Confira a internet.${unsure}`)
    throw err
  }
  let data = raw
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    // resposta sem JSON: segue como texto
  }
  if (!res.ok) throw new Error(apiError(res.status, data))
  return data
}

// ---------------------------------------------------------------- argumentos

const numericId = (value, name) => {
  const id = String(value).trim()
  if (!/^\d{1,20}$/.test(id)) throw new Error(`"${name}" deve ser só números.`)
  return id
}

async function workspaceId(a) {
  if (a.workspace_id) return numericId(a.workspace_id, 'workspace_id')
  const { teams } = await api('/team')
  if (teams.length === 1) return teams[0].id
  if (!teams.length) throw new Error('Este token não tem acesso a nenhum workspace.')
  throw new Error(`Informe "workspace_id". Disponíveis: ${teams.map((t) => `${t.name} (${t.id})`).join(', ')}.`)
}

/** Aceita o id normal (86abc123) e o personalizado (DEV-42), que só vale junto com o workspace. */
async function taskPath(a) {
  const id = String(a.task_id).trim()
  if (/^[a-z0-9]{1,30}$/i.test(id)) return { path: `/task/${id}`, query: {} }
  if (/^[a-z0-9_]+-\d+$/i.test(id)) return { path: `/task/${id}`, query: { custom_task_ids: true, team_id: await workspaceId(a) } }
  throw new Error('Informe "task_id" como 86abc123 ou DEV-42, sem o link.')
}

/** "AAAA-MM-DD" ou "AAAA-MM-DD HH:MM", no fuso deste computador. */
function dateOf(value, { endOfDay = false } = {}) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(String(value).trim())
  if (!match) throw new Error(`Data inválida: "${value}". Use AAAA-MM-DD ou AAAA-MM-DD HH:MM.`)
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  const hasTime = match[4] !== undefined
  const date = hasTime ? new Date(year, month, day, Number(match[4]), Number(match[5]))
    : endOfDay ? new Date(year, month, day, 23, 59, 59, 999) : new Date(year, month, day)
  // O Date "vira" dias e horas impossíveis (31/02 → março): recusa em vez de usar outra data.
  if (date.getMonth() !== month || date.getDate() !== day || (hasTime && Number(match[5]) > 59)) throw new Error(`Data inexistente: "${value}".`)
  return { ms: date.getTime(), hasTime }
}

async function userIds(values) {
  if (!values) return undefined
  const ids = []
  for (const value of values) ids.push(Number(value === 'me' ? (await api('/user')).user.id : numericId(value, 'assignees')))
  return ids
}

const PRIORITIES = { urgent: 1, high: 2, normal: 3, low: 4 }

/** Campos comuns a criar e alterar. */
function taskBody(a) {
  const due = a.due_date ? dateOf(a.due_date) : null
  const start = a.start_date ? dateOf(a.start_date) : null
  return {
    name: a.name,
    markdown_content: a.description,
    status: a.status,
    priority: PRIORITIES[a.priority],
    ...(due ? { due_date: due.ms, due_date_time: due.hasTime } : {}),
    ...(start ? { start_date: start.ms, start_date_time: start.hasTime } : {}),
    ...(a.estimate_minutes ? { time_estimate: a.estimate_minutes * 60_000 } : {})
  }
}

// ---------------------------------------------------------------- resumo das respostas

const iso = (ms) => (ms ? new Date(Number(ms)).toISOString() : undefined)
const person = (u) => u?.username ?? u?.email ?? u?.id
const minutes = (ms) => (ms ? Math.round(Number(ms) / 60_000) : undefined)

const taskView = (t) => ({
  id: t.id,
  custom_id: t.custom_id ?? undefined,
  name: t.name,
  status: t.status?.status,
  priority: t.priority?.priority,
  assignees: (t.assignees ?? []).map(person),
  tags: (t.tags ?? []).map((tag) => tag.name),
  due_date: iso(t.due_date),
  start_date: iso(t.start_date),
  list: t.list && `${t.list.name} (${t.list.id})`,
  parent: t.parent ?? undefined,
  updated_at: iso(t.date_updated),
  url: t.url
})

const timeView = (e) => ({
  id: e.id,
  task: e.task?.name,
  task_id: e.task?.id,
  user: person(e.user),
  start: iso(e.start),
  // Duração negativa = cronômetro ainda rodando.
  minutes: Number(e.duration) < 0 ? 'em andamento' : minutes(e.duration),
  billable: e.billable,
  description: e.description || undefined
})

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const bool = (description) => ({ type: 'boolean', description })
const list = (description) => ({ type: 'array', items: { type: 'string' }, description })
const WORKSPACE = str('ID do workspace. Só é preciso se a conta tiver mais de um (veja em list_workspaces).')
const LIST_ID = str('ID da lista (veja em list_locations).')
const TASK = str('ID da tarefa: 86abc123 ou o personalizado, como DEV-42.')
const DATE = 'AAAA-MM-DD ou AAAA-MM-DD HH:MM, no fuso do computador.'
const PRIORITY = str('Prioridade.', { enum: Object.keys(PRIORITIES) })
const PEOPLE = 'IDs dos usuários (veja em list_members) ou "me" para a conta conectada.'

/** [nome, descrição, propriedades, obrigatórios, execução, escrita: undefined | 'write' | 'destructive'] */
const DEFINITIONS = [
  ['get_me', 'Mostra qual conta do ClickUp está conectada.', {}, [], async () => {
    const { user } = await api('/user')
    return { id: user.id, name: user.username, email: user.email }
  }],
  ['list_workspaces', 'Lista os workspaces da conta.', {}, [], async () =>
    (await api('/team')).teams.map((t) => ({ id: t.id, name: t.name }))],
  ['list_members', 'Lista as pessoas do workspace, com o ID usado em "assignees".', { workspace_id: WORKSPACE }, [], async (a) => {
    const id = await workspaceId(a)
    const team = (await api('/team')).teams.find((t) => t.id === id)
    if (!team) throw new Error(`Workspace ${id} não encontrado nesta conta.`)
    return team.members.map(({ user }) => ({ id: user.id, name: user.username, email: user.email }))
  }],
  ['list_locations', 'Lista os espaços, pastas e listas do workspace, com o ID de cada lista.', { workspace_id: WORKSPACE }, [], async (a) => {
    const query = { archived: false }
    const { spaces } = await api(`/team/${await workspaceId(a)}/space`, { query })
    const lists = (items) => items.map((l) => ({ list_id: l.id, name: l.name }))
    const result = []
    // Um espaço por vez: em contas grandes, tudo junto estoura o limite da API.
    for (const space of spaces) {
      const [loose, nested] = await Promise.all([
        api(`/space/${space.id}/list`, { query }), api(`/space/${space.id}/folder`, { query })
      ])
      result.push({
        space: space.name, space_id: space.id, lists: lists(loose.lists),
        folders: nested.folders.map((f) => ({ folder: f.name, folder_id: f.id, lists: lists(f.lists) }))
      })
    }
    return result
  }],
  ['get_list', 'Mostra uma lista e os status que ela aceita. Veja antes de definir o status de uma tarefa.', { list_id: LIST_ID }, ['list_id'],
    async (a) => {
      const l = await api(`/list/${numericId(a.list_id, 'list_id')}`)
      return {
        id: l.id, name: l.name, description: l.content || undefined, task_count: l.task_count,
        space: l.space?.name, folder: l.folder?.hidden ? undefined : l.folder?.name,
        statuses: (l.statuses ?? []).map((s) => ({ status: s.status, type: s.type }))
      }
    }],
  ['list_tasks', 'Lista tarefas do workspace, com filtros. Até 100 por página, das alteradas há menos tempo para as mais antigas.',
    {
      workspace_id: WORKSPACE, list_ids: list('Só destas listas.'), space_ids: list('Só destes espaços.'),
      assignees: list(`Só destas pessoas. ${PEOPLE}`), statuses: list('Só nestes status.'), tags: list('Só com estas etiquetas.'),
      due_after: str(`Vencem a partir de. ${DATE}`), due_before: str(`Vencem até. ${DATE}`), updated_after: str(`Alteradas desde. ${DATE}`),
      include_closed: bool('Trazer também as concluídas (padrão: não).'), subtasks: bool('Trazer também as subtarefas (padrão: sim).'),
      page: int('Página de resultados (padrão 1).')
    }, [], async (a) => {
      const data = await api(`/team/${await workspaceId(a)}/task`, {
        query: {
          page: (a.page ?? 1) - 1, order_by: 'updated', subtasks: a.subtasks ?? true, include_closed: a.include_closed,
          'list_ids[]': a.list_ids, 'space_ids[]': a.space_ids, 'assignees[]': await userIds(a.assignees),
          'statuses[]': a.statuses, 'tags[]': a.tags,
          // A API compara com "maior que" e "menor que": os limites entram um milissegundo para fora.
          due_date_gt: a.due_after && dateOf(a.due_after).ms - 1,
          due_date_lt: a.due_before && dateOf(a.due_before, { endOfDay: true }).ms + 1,
          date_updated_gt: a.updated_after && dateOf(a.updated_after).ms - 1
        }
      })
      return { page: a.page ?? 1, more: data.last_page === undefined ? data.tasks.length === 100 : !data.last_page, tasks: data.tasks.map(taskView) }
    }],
  ['get_task', 'Mostra uma tarefa com a descrição, subtarefas, checklists e os comentários mais recentes.',
    { task_id: TASK, workspace_id: WORKSPACE }, ['task_id'], async (a) => {
      const { path, query } = await taskPath(a)
      const [t, { comments }] = await Promise.all([
        api(path, { query: { ...query, include_subtasks: true, include_markdown_description: true } }), api(`${path}/comment`, { query })
      ])
      return {
        ...taskView(t),
        creator: person(t.creator),
        created_at: iso(t.date_created),
        estimate_minutes: minutes(t.time_estimate),
        spent_minutes: minutes(t.time_spent),
        description: t.markdown_description || t.description || t.text_content || '',
        custom_fields: (t.custom_fields ?? []).filter((f) => f.value !== undefined && f.value !== null).map((f) => ({ name: f.name, type: f.type, value: f.value })),
        checklists: (t.checklists ?? []).map((c) => ({ name: c.name, items: (c.items ?? []).map((i) => ({ name: i.name, done: i.resolved })) })),
        subtasks: (t.subtasks ?? []).map(taskView),
        attachments: (t.attachments ?? []).map((f) => ({ title: f.title, url: f.url })),
        comments: comments.map((c) => ({ author: person(c.user), date: iso(c.date), text: c.comment_text }))
      }
    }],
  ['create_task', 'Cria uma tarefa em uma lista ou, com "parent", uma subtarefa.',
    {
      list_id: LIST_ID, name: str('Título.'), description: str('Descrição em Markdown.'),
      status: str('Status inicial; precisa existir na lista (veja em get_list).'), priority: PRIORITY, assignees: list(`Responsáveis. ${PEOPLE}`),
      tags: list('Etiquetas.'), due_date: str(`Vencimento. ${DATE}`), start_date: str(`Início. ${DATE}`),
      estimate_minutes: int('Estimativa de tempo, em minutos.'), parent: str('ID normal da tarefa mãe, que deve estar na mesma lista.')
    }, ['list_id', 'name'], async (a) =>
      taskView(await api(`/list/${numericId(a.list_id, 'list_id')}/task`, {
        method: 'POST', body: { ...taskBody(a), assignees: await userIds(a.assignees), tags: a.tags, parent: a.parent }
      })), 'write'],
  ['update_task', 'Altera uma tarefa. "description" substitui o texto inteiro: leia a tarefa antes.',
    {
      task_id: TASK, workspace_id: WORKSPACE, name: str('Novo título.'), description: str('Nova descrição em Markdown.'),
      status: str('Novo status; precisa existir na lista (veja em get_list).'), priority: PRIORITY,
      due_date: str(`Novo vencimento. ${DATE}`), start_date: str(`Novo início. ${DATE}`), estimate_minutes: int('Estimativa de tempo, em minutos.'),
      add_assignees: list(`Responsáveis a incluir. ${PEOPLE}`), remove_assignees: list(`Responsáveis a tirar. ${PEOPLE}`)
    }, ['task_id'], async (a) => {
      const body = taskBody(a)
      if (a.add_assignees || a.remove_assignees) {
        body.assignees = { add: (await userIds(a.add_assignees)) ?? [], rem: (await userIds(a.remove_assignees)) ?? [] }
      }
      if (Object.values(body).every((value) => value === undefined)) throw new Error('Informe pelo menos um campo para alterar.')
      const { path, query } = await taskPath(a)
      return taskView(await api(path, { method: 'PUT', query, body }))
    }, 'destructive'],
  ['add_comment', 'Comenta em uma tarefa. Os responsáveis e quem acompanha são avisados.',
    { task_id: TASK, workspace_id: WORKSPACE, text: str('Comentário em Markdown.') }, ['task_id', 'text'], async (a) => {
      const { path, query } = await taskPath(a)
      const { id } = await api(`${path}/comment`, { method: 'POST', query, body: { comment_markdown: a.text, notify_all: false } })
      return { comment_id: id, result: 'Comentário publicado.' }
    }, 'write'],
  ['list_time_entries', 'Lista o tempo registrado. Sem datas, os últimos 30 dias; sem "assignee", só o da conta conectada.',
    {
      workspace_id: WORKSPACE, start_date: str(`De. ${DATE}`), end_date: str(`Até. ${DATE}`),
      assignee: str('ID de outra pessoa (só donos e administradores veem o dos outros).')
    }, [], async (a) => {
      const { data } = await api(`/team/${await workspaceId(a)}/time_entries`, {
        query: {
          start_date: a.start_date && dateOf(a.start_date).ms, end_date: a.end_date && dateOf(a.end_date, { endOfDay: true }).ms,
          assignee: a.assignee && numericId(a.assignee, 'assignee')
        }
      })
      return { total_minutes: minutes(data.reduce((sum, e) => sum + Math.max(0, Number(e.duration)), 0)) ?? 0, entries: data.map(timeView) }
    }],
  ['add_time_entry', 'Registra tempo trabalhado em uma tarefa, em nome da conta conectada.',
    {
      workspace_id: WORKSPACE, task_id: TASK, start: str('Início: AAAA-MM-DD HH:MM, no fuso do computador.'),
      minutes: int('Duração em minutos.', { maximum: 1440 }), description: str('O que foi feito.'), billable: bool('Tempo cobrável.')
    }, ['task_id', 'start', 'minutes'], async (a) => {
      const { ms, hasTime } = dateOf(a.start)
      if (!hasTime) throw new Error('Informe também a hora em "start": AAAA-MM-DD HH:MM.')
      const { query } = await taskPath(a)
      const team = query.team_id ?? (await workspaceId(a))
      await api(`/team/${team}/time_entries`, {
        method: 'POST', query,
        body: { tid: String(a.task_id).trim(), start: ms, duration: a.minutes * 60_000, description: a.description, billable: a.billable }
      })
      return { result: 'Tempo registrado.', task_id: a.task_id, start: iso(ms), minutes: a.minutes }
    }, 'write']
]

const TOOLS = new Map(
  DEFINITIONS.map(([name, description, properties, required, run, writes]) => [
    name,
    {
      run,
      spec: {
        name,
        description,
        inputSchema: { type: 'object', properties, required, additionalProperties: false },
        annotations: { readOnlyHint: !writes, destructiveHint: writes === 'destructive', openWorldHint: true }
      }
    }
  ])
)

/** Confere os argumentos: modelos menores erram tipos, e um número em texto ainda é aproveitado. */
function checkArgs(schema, raw) {
  const args = {}
  for (const [key, value] of Object.entries(raw ?? {})) {
    const rule = schema.properties[key]
    if (!rule) throw new Error(`Argumento desconhecido: ${key}.`)
    if (value === null || value === undefined) continue
    let clean = value
    if (rule.type === 'integer' && typeof value === 'string' && /^\d+$/.test(value)) clean = Number(value)
    const valid =
      rule.type === 'integer' ? Number.isInteger(clean) && clean >= rule.minimum && clean <= (rule.maximum ?? Infinity)
      : rule.type === 'array' ? Array.isArray(clean) && clean.every((item) => typeof item === 'string')
      : typeof clean === rule.type
    if (!valid) throw new Error(`Valor inválido em "${key}".`)
    if (rule.enum && !rule.enum.includes(clean)) throw new Error(`"${key}" deve ser: ${rule.enum.join(', ')}.`)
    args[key] = clean
  }
  for (const key of schema.required) {
    if (args[key] === undefined || args[key] === '') throw new Error(`Falta o argumento "${key}".`)
  }
  return args
}

async function callTool(params) {
  try {
    const tool = TOOLS.get(params?.name)
    if (!tool) throw new Error(`Ferramenta desconhecida: ${params?.name}`)
    const result = await tool.run(checkArgs(tool.spec.inputSchema, params.arguments))
    let text = typeof result === 'string' ? result : JSON.stringify(result, null, 2)
    if (text.length > MAX_TEXT) {
      text = `${text.slice(0, MAX_TEXT)}\n\n[cortado: ${text.length - MAX_TEXT} caracteres a mais]`
    }
    return { content: [{ type: 'text', text: text || '(vazio)' }] }
  } catch (err) {
    return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }
  }
}

// ---------------------------------------------------------------- protocolo MCP (uma mensagem JSON por linha)

const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

async function onMessage(message) {
  const { id, method, params } = message
  if (id === undefined || id === null || typeof method !== 'string') return // notificação ou resposta
  if (method === 'initialize') {
    const asked = params?.protocolVersion
    return write({
      id,
      result: {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'osvacode-plugin-clickup-tarefas', version: VERSION }
      }
    })
  }
  if (method === 'ping') return write({ id, result: {} })
  if (method === 'tools/list') return write({ id, result: { tools: [...TOOLS.values()].map((t) => t.spec) } })
  if (method === 'tools/call') return write({ id, result: await callTool(params) })
  return write({ id, error: { code: -32601, message: `Método não suportado: ${method}` } })
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return write({ id: null, error: { code: -32700, message: 'JSON inválido.' } })
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return write({ id: null, error: { code: -32600, message: 'Mensagem inválida.' } })
  }
  void onMessage(message)
})
