// Servidor MCP do plugin ClickUp. Roda num processo à parte, pelo próprio
// Electron em modo Node (ELECTRON_RUN_AS_NODE=1), falando MCP pelo stdio.
//
// Variáveis de ambiente (preenchidas pelo app a partir da tela de Plugins):
// - CLICKUP_API_TOKEN: token pessoal da API do ClickUp (pk_…).
// - CLICKUP_LIST_ID: lista padrão onde os cards são criados (opcional).
// - OSVACODE_DATA_DIR: pasta de dados do app (onde fica `conversations/`).

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'

const API = 'https://api.clickup.com/api/v2'
const TAG = 'osvacode'
/** Teto do texto devolvido por conversas_do_dia, para não estourar o contexto do modelo. */
const MAX_OUTPUT = 60_000

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

// ---------- Datas ----------

interface DayRange {
  label: string
  start: number
  end: number
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Aceita AAAA-MM-DD, "hoje" ou "ontem" (vazio = hoje), no fuso do computador. */
function dayRange(raw: string): DayRange {
  const text = raw.trim().toLowerCase()
  let base = new Date()
  if (text === 'ontem') base = new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1)
  else if (text && text !== 'hoje') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
    if (!match) throw new Error(`Data inválida: "${raw}". Use AAAA-MM-DD, "hoje" ou "ontem".`)
    base = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    // o Date "vira" dias impossíveis (2026-02-31 → março): recusa em vez de usar outro dia
    if (base.getMonth() !== Number(match[2]) - 1 || base.getDate() !== Number(match[3])) {
      throw new Error(`Data inexistente: "${raw}".`)
    }
  }
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate()).getTime()
  const end = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1).getTime()
  const label = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`
  return { label, start, end }
}

// ---------- Conversas do OsvaCode ----------

function conversationsDir(): string {
  const dataDir = process.env.OSVACODE_DATA_DIR
  if (!dataDir) throw new Error('OSVACODE_DATA_DIR não definido: o servidor deve ser iniciado pelo OsvaCode.')
  return join(dataDir, 'conversations')
}

/** Todas as conversas gravadas (um arquivo por usuário), sem repetir ids. */
function loadAllConversations(): Json[] {
  const dir = conversationsDir()
  if (!existsSync(dir)) return []
  const byId = new Map<string, Json>()
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue // ignora .bak e .tmp
    try {
      const data: unknown = JSON.parse(readFileSync(join(dir, name), 'utf-8'))
      if (!Array.isArray(data)) continue
      for (const conv of data) {
        if (!isRecord(conv)) continue
        const id = str(conv.id)
        if (!id) continue
        const previous = byId.get(id)
        if (!previous || (num(conv.updatedAt) ?? 0) > (num(previous.updatedAt) ?? 0)) byId.set(id, conv)
      }
    } catch {
      // arquivo sendo trocado ou corrompido: segue com os outros
    }
  }
  return [...byId.values()]
}

function toolTime(msg: Json): number | null {
  return num(msg.startedAt) ?? num(msg.endedAt)
}

/**
 * As mensagens não têm data própria; as chamadas de ferramenta têm. Usa as
 * ferramentas como marcos: o trecho do dia começa depois da última ferramenta
 * anterior ao dia e termina antes da primeira ferramenta posterior a ele.
 */
function messagesOfDay(messages: Json[], range: DayRange): Json[] {
  let from = 0
  let to = messages.length
  messages.forEach((msg, index) => {
    if (msg.kind !== 'tool') return
    const time = toolTime(msg)
    if (time === null) return
    if (time < range.start) from = index + 1
    else if (time >= range.end && to === messages.length) {
      // corta no pedido do usuário que levou a essa ferramenta
      let cut = index
      while (cut > from && messages[cut].kind !== 'user') cut -= 1
      to = cut
    }
  })
  return messages.slice(from, to)
}

function touchesDay(conv: Json, messages: Json[], range: DayRange): boolean {
  const updated = num(conv.updatedAt) ?? 0
  if (updated >= range.start && updated < range.end) return true
  return messages.some((msg) => {
    const time = msg.kind === 'tool' ? toolTime(msg) : null
    return time !== null && time >= range.start && time < range.end
  })
}

function describeConversation(conv: Json, range: DayRange): string | null {
  const all = Array.isArray(conv.messages) ? conv.messages.filter(isRecord) : []
  if (!touchesDay(conv, all, range)) return null
  const messages = messagesOfDay(all, range)
  if (!messages.some((msg) => msg.kind === 'user')) return null

  const title = str(conv.title) || 'Sem título'
  const folder = str(conv.folder)
  const agent = str(conv.cliAgent) || str(conv.modelChoice)
  const lines: string[] = [`## ${title}`]
  if (folder) lines.push(`Pasta: ${folder}`)
  if (agent) lines.push(`Modelo/agente: ${agent}`)

  const tools = new Map<string, number>()
  const actions: string[] = []
  let errors = 0
  const transcript: string[] = []
  for (const msg of messages) {
    if (msg.kind === 'user') transcript.push(`- Pedido: ${clip(str(msg.content), 600)}`)
    else if (msg.kind === 'assistant') {
      const text = str(msg.content)
      if (text.trim()) transcript.push(`- Resposta: ${clip(text, 800)}`)
    } else if (msg.kind === 'compact') transcript.push(`- Resumo anterior: ${clip(str(msg.summary), 800)}`)
    else if (msg.kind === 'error') errors += 1
    else if (msg.kind === 'tool') {
      const name = str(msg.toolName) || 'ferramenta'
      tools.set(name, (tools.get(name) ?? 0) + 1)
      const explanation = clip(str(msg.explanation), 160)
      if (explanation && msg.status !== 'denied' && !actions.includes(explanation)) actions.push(explanation)
    }
  }

  lines.push(...transcript)
  if (actions.length > 0) {
    lines.push('Ações executadas:')
    for (const action of actions.slice(0, 25)) lines.push(`  - ${action}`)
    if (actions.length > 25) lines.push(`  - … e mais ${actions.length - 25}`)
  }
  if (tools.size > 0) {
    const counts = [...tools.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ×${n}`)
    lines.push(`Ferramentas: ${counts.join(', ')}`)
  }
  if (errors > 0) lines.push(`Erros na conversa: ${errors}`)
  return lines.join('\n')
}

function conversationsOfDay(args: Json): string {
  const range = dayRange(str(args.data))
  const folderFilter = str(args.pasta).trim().toLowerCase()
  const conversations = loadAllConversations()
    .filter((conv) => !folderFilter || str(conv.folder).toLowerCase().includes(folderFilter))
    .sort((a, b) => (num(a.updatedAt) ?? 0) - (num(b.updatedAt) ?? 0))

  const blocks: string[] = []
  for (const conv of conversations) {
    const block = describeConversation(conv, range)
    if (block) blocks.push(block)
  }
  if (blocks.length === 0) return `Nenhuma conversa do OsvaCode em ${range.label}.`

  let output = `# Conversas do OsvaCode em ${range.label} (${blocks.length})\n\n${blocks.join('\n\n')}`
  if (output.length > MAX_OUTPUT) {
    output = `${output.slice(0, MAX_OUTPUT)}\n\n[texto cortado: use o filtro "pasta" para ver um projeto por vez]`
  }
  return output
}

// ---------- ClickUp ----------

function token(): string {
  const value = process.env.CLICKUP_API_TOKEN?.trim()
  if (!value) {
    throw new Error(
      'Token do ClickUp não configurado. Abra Plugins → Instalados → ClickUp no OsvaCode e cole o token da API (ClickUp → Configurações → Apps → API Token).'
    )
  }
  return value
}

async function clickup(path: string, init?: { method?: string; body?: Json }): Promise<Json> {
  const response = await fetch(`${API}${path}`, {
    method: init?.method ?? 'GET',
    headers: { Authorization: token(), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000)
  })
  const text = await response.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = null
  }
  if (!response.ok) {
    const detail = isRecord(data) ? str(data.err) || str(data.error) : text.slice(0, 300)
    if (response.status === 401) throw new Error(`O ClickUp recusou o token (401). Confira o token na tela de Plugins. ${detail}`)
    throw new Error(`ClickUp respondeu ${response.status}: ${detail || 'sem detalhes'}`)
  }
  return isRecord(data) ? data : {}
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

async function listPlaces(): Promise<string> {
  const lines: string[] = []
  const teams = records((await clickup('/team')).teams)
  for (const team of teams) {
    lines.push(`Workspace: ${str(team.name)} (team_id ${str(team.id)})`)
    const spaces = records((await clickup(`/team/${str(team.id)}/space?archived=false`)).spaces)
    for (const space of spaces) {
      lines.push(`  Espaço: ${str(space.name)}`)
      const [folders, loose] = await Promise.all([
        clickup(`/space/${str(space.id)}/folder?archived=false`),
        clickup(`/space/${str(space.id)}/list?archived=false`)
      ])
      for (const list of records(loose.lists)) lines.push(`    Lista: ${str(list.name)} → list_id ${str(list.id)}`)
      for (const folder of records(folders.folders)) {
        lines.push(`    Pasta: ${str(folder.name)}`)
        for (const list of records(folder.lists)) lines.push(`      Lista: ${str(list.name)} → list_id ${str(list.id)}`)
      }
    }
  }
  if (lines.length === 0) return 'Nenhum workspace encontrado para este token.'
  const defaultList = process.env.CLICKUP_LIST_ID?.trim()
  if (defaultList) lines.push('', `Lista padrão configurada: ${defaultList}`)
  return lines.join('\n')
}

function listIdFrom(args: Json): string {
  const id = str(args.list_id).trim() || process.env.CLICKUP_LIST_ID?.trim() || ''
  if (!id) {
    throw new Error(
      'Nenhuma lista informada. Passe list_id (descubra com clickup_listar_locais) ou configure a lista padrão na tela de Plugins.'
    )
  }
  if (!/^[\w-]+$/.test(id)) throw new Error(`list_id inválido: ${id}`)
  return id
}

async function createCard(args: Json): Promise<string> {
  const name = str(args.nome).trim()
  if (!name) throw new Error('O campo "nome" é obrigatório.')
  const description = str(args.descricao)
  const extraTags = Array.isArray(args.tags) ? args.tags.filter((t): t is string => typeof t === 'string') : []
  const tags = [...new Set([TAG, ...extraTags.map((t) => t.trim().toLowerCase()).filter(Boolean)])]
  const body: Json = {
    name,
    // versões da API aceitam nomes diferentes para a descrição em markdown
    markdown_content: description,
    markdown_description: description,
    tags
  }
  const status = str(args.status).trim()
  if (status) body.status = status
  const created = await clickup(`/list/${listIdFrom(args)}/task`, { method: 'POST', body })
  return `Card criado: ${str(created.name) || name}\nid: ${str(created.id)}\nlink: ${str(created.url)}`
}

async function findCards(args: Json): Promise<string> {
  const range = dayRange(str(args.data))
  const query = new URLSearchParams({
    'tags[]': TAG,
    date_created_gt: String(range.start - 1),
    date_created_lt: String(range.end),
    include_closed: 'true',
    subtasks: 'true'
  })
  const data = await clickup(`/list/${listIdFrom(args)}/task?${query.toString()}`)
  const tasks = records(data.tasks)
  if (tasks.length === 0) return `Nenhum card com a tag "${TAG}" criado em ${range.label} nesta lista.`
  return [
    `Cards com a tag "${TAG}" criados em ${range.label}:`,
    ...tasks.map((task) => `- ${str(task.name)} (id ${str(task.id)}) ${str(task.url)}`)
  ].join('\n')
}

// ---------- Work Items (contrato do OsvaCode) ----------

const MAX_WORK_ITEMS = 50

interface WorkItemOut {
  id: string
  title: string
  state: string
  assignee: string | null
  url: string
}

function workItemOf(task: Json): WorkItemOut {
  const status = isRecord(task.status) ? str(task.status.status) : ''
  const [first] = records(task.assignees)
  return {
    id: str(task.custom_id) || str(task.id),
    title: str(task.name),
    state: status,
    assignee: first ? str(first.username) || str(first.email) || null : null,
    url: str(task.url)
  }
}

/** Id numérico do usuário: o dono do token ou quem tem o e-mail/id/nome informado num dos workspaces. */
async function userIdFor(person: string, teams: Json[]): Promise<string> {
  if (!person) {
    const user = (await clickup('/user')).user
    const id = isRecord(user) ? (num(user.id) ?? str(user.id)) : ''
    if (!id) throw new Error('Não deu para descobrir o usuário do token do ClickUp.')
    return String(id)
  }
  const wanted = person.trim().toLowerCase()
  for (const team of teams) {
    for (const member of records(team.members)) {
      const user = isRecord(member.user) ? member.user : {}
      const id = String(num(user.id) ?? str(user.id))
      if ([id, str(user.email).toLowerCase(), str(user.username).toLowerCase()].includes(wanted)) return id
    }
  }
  throw new Error(`Ninguém com "${person}" nos workspaces deste token do ClickUp.`)
}

async function activeWorkItems(args: Json): Promise<string> {
  const teams = records((await clickup('/team')).teams)
  const userId = await userIdFor(str(args.pessoa), teams)
  const items: WorkItemOut[] = []
  for (const team of teams) {
    if (items.length >= MAX_WORK_ITEMS) break
    const query = new URLSearchParams({
      'assignees[]': userId,
      include_closed: 'false',
      subtasks: 'true',
      order_by: 'updated',
      reverse: 'false',
      page: '0'
    })
    const data = await clickup(`/team/${encodeURIComponent(str(team.id))}/task?${query.toString()}`)
    items.push(...records(data.tasks).map(workItemOf))
  }
  return JSON.stringify({ items: items.slice(0, MAX_WORK_ITEMS) })
}

/** Erro de "não existe" vira null; token recusado continua erro. */
async function taskOrNull(path: string): Promise<Json | null> {
  try {
    return await clickup(path)
  } catch (err) {
    if (err instanceof Error && err.message.includes('(401)')) throw err
    return null
  }
}

async function workItemById(args: Json): Promise<string> {
  const id = str(args.id).trim()
  // id da tarefa (com ou sem "CU-"): letras e números, com pelo menos uma letra
  const plain = /^(?:CU-)?([a-z0-9]{6,12})$/i.exec(id)
  if (plain && /[a-z]/i.test(plain[1])) {
    const task = await taskOrNull(`/task/${plain[1]}`)
    return JSON.stringify({ item: task && str(task.id) ? workItemOf(task) : null })
  }
  // id customizado (PROJ-12): precisa do workspace
  if (/^[A-Z][A-Z0-9]+-\d+$/i.test(id)) {
    for (const team of records((await clickup('/team')).teams)) {
      const task = await taskOrNull(`/task/${encodeURIComponent(id)}?custom_task_ids=true&team_id=${encodeURIComponent(str(team.id))}`)
      if (task && str(task.id)) return JSON.stringify({ item: workItemOf(task) })
    }
  }
  return JSON.stringify({ item: null })
}

// ---------- Servidor ----------

interface ToolDef {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Json; required?: string[] }
}

const TOOLS: ToolDef[] = [
  {
    name: 'workitems_ativos',
    description:
      'Work Items do OsvaCode: tarefas não fechadas atribuídas a uma pessoa nos workspaces do token (sem "pessoa", ao dono do token). Devolve JSON { items: [{ id, title, state, assignee, url }] }.',
    inputSchema: {
      type: 'object',
      properties: { pessoa: { type: 'string', description: 'E-mail, nome de usuário ou id no ClickUp (opcional).' } }
    }
  },
  {
    name: 'workitem_por_id',
    description:
      'Work Items do OsvaCode: busca uma tarefa pelo id (86abc12de, CU-86abc12de ou id customizado como PROJ-12). Devolve JSON { item: { id, title, state, assignee, url } | null }.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Id da tarefa.' },
        repo: { type: 'string', description: 'Repositório da pasta (ignorado pelo ClickUp).' }
      },
      required: ['id']
    }
  },
  {
    name: 'conversas_do_dia',
    description:
      'Lê as conversas do OsvaCode de um dia (pedidos, respostas, ações e ferramentas usadas), agrupadas por conversa e pasta de projeto. Use para resumir o que foi feito no dia.',
    inputSchema: {
      type: 'object',
      properties: {
        data: { type: 'string', description: 'AAAA-MM-DD, "hoje" ou "ontem". Vazio = hoje.' },
        pasta: { type: 'string', description: 'Filtra pelas conversas cuja pasta contém este texto (opcional).' }
      }
    }
  },
  {
    name: 'clickup_listar_locais',
    description: 'Lista workspaces, espaços, pastas e listas do ClickUp com o list_id de cada lista.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'clickup_buscar_cards',
    description: `Lista os cards com a tag "${TAG}" criados numa data, para não criar cards repetidos.`,
    inputSchema: {
      type: 'object',
      properties: {
        data: { type: 'string', description: 'AAAA-MM-DD, "hoje" ou "ontem". Vazio = hoje.' },
        list_id: { type: 'string', description: 'Lista do ClickUp. Vazio = a lista padrão do plugin.' }
      }
    }
  },
  {
    name: 'clickup_criar_card',
    description: `Cria um card (tarefa) no ClickUp com descrição em markdown. Recebe sempre a tag "${TAG}".`,
    inputSchema: {
      type: 'object',
      properties: {
        nome: { type: 'string', description: 'Título do card.' },
        descricao: { type: 'string', description: 'Descrição em markdown.' },
        list_id: { type: 'string', description: 'Lista do ClickUp. Vazio = a lista padrão do plugin.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags extras (opcional).' },
        status: { type: 'string', description: 'Status inicial, ex.: "complete" (opcional; precisa existir na lista).' }
      },
      required: ['nome', 'descricao']
    }
  }
]

async function runTool(name: string, args: Json): Promise<string> {
  switch (name) {
    case 'workitems_ativos':
      return activeWorkItems(args)
    case 'workitem_por_id':
      return workItemById(args)
    case 'conversas_do_dia':
      return conversationsOfDay(args)
    case 'clickup_listar_locais':
      return listPlaces()
    case 'clickup_buscar_cards':
      return findCards(args)
    case 'clickup_criar_card':
      return createCard(args)
    default:
      throw new Error(`Ferramenta desconhecida: ${name}`)
  }
}

async function main(): Promise<void> {
  const server = new Server({ name: 'osvacode-clickup', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = isRecord(request.params.arguments) ? request.params.arguments : {}
    try {
      const text = await runTool(request.params.name, args)
      return { content: [{ type: 'text' as const, text }] }
    } catch (err) {
      return { content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }], isError: true }
    }
  })
  await server.connect(new StdioServerTransport())
}

main().catch((err) => {
  process.stderr.write(`osvacode-clickup: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
