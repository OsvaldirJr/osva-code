#!/usr/bin/env node
// Plugin do Notion para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: NOTION_TOKEN, preenchido na tela de Plugins do app.
// O token fica só na memória e só vai para api.notion.com. Nada além do protocolo sai no stdout.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.notion.com'
const NOTION_VERSION = '2026-12-01'
const TIMEOUT_MS = 60_000
const MAX_TEXT = 60_000
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Falta o token do Notion. O usuário deve criar uma integração em https://www.notion.so/profile/integrations, copiar o token e colar em ' +
  'Plugins → Instalados → Notion, no OsvaCode. Não peça o token ao usuário no chat.'
const SHARE_HELP = 'O Notion só mostra à integração as páginas ligadas a ela: na página, ••• → Conexões → escolher a integração.'

// ---------------------------------------------------------------- API

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function apiError(status, headers, data) {
  const message = typeof data?.message === 'string' ? data.message : 'sem detalhes'
  if (status === 401) return `O Notion recusou o token (401): ${message} Confira o token na tela de Plugins.`
  if (status === 403) return `Sem permissão no Notion (403): ${message} Confira os recursos liberados para a integração.`
  if (status === 404) return `Não encontrado no Notion (404). ${SHARE_HELP}`
  if (status === 429) return `Limite de uso da API do Notion atingido. Tente de novo em ${headers.get('retry-after') || 'alguns'} segundos.`
  return `O Notion respondeu com erro ${status}: ${message}`
}

async function api(path, { method = 'GET', query, body, changes = false } = {}) {
  const token = (process.env.NOTION_TOKEN || '').trim()
  if (!token) throw new Error(LOGIN_HELP)
  const url = new URL(API + path)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }
  let res
  let raw
  try {
    res = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Notion-Version': NOTION_VERSION,
        'User-Agent': 'osvacode-plugin-notion',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    raw = await res.text()
  } catch (err) {
    const unsure = changes ? ' A alteração pode ter sido feita: confira antes de repetir.' : ''
    if (err.name === 'TimeoutError') throw new Error(`O Notion demorou demais para responder.${unsure}`)
    if (err instanceof TypeError) throw new Error(`Não foi possível falar com o Notion. Confira a internet.${unsure}`)
    throw err
  }
  let data = raw
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    // resposta sem JSON: segue como texto
  }
  if (!res.ok) throw new ApiError(res.status, apiError(res.status, res.headers, data))
  return data
}

// ---------------------------------------------------------------- argumentos

/** Aceita o ID ou o link. No link, o ID é o fim do caminho; o "?v=" é só a visualização. */
function idOf(value, what) {
  const path = String(value).trim().split(/[?#]/)[0]
  const match = /([0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})\/?$/i.exec(path)
  if (!match) throw new Error(`Informe "${what}" com o link do Notion ou o ID.`)
  return match[1].replace(/-/g, '').toLowerCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** Uma base tem uma ou mais fontes de dados, que guardam as colunas e as linhas. Aceita o ID de qualquer uma das duas. */
async function dataSource(value) {
  const id = idOf(value, 'database')
  let database
  try {
    database = await api(`/v1/databases/${id}`)
  } catch (err) {
    if (err.status !== 404 && err.status !== 400) throw err
    return api(`/v1/data_sources/${id}`)
  }
  const sources = database.data_sources ?? []
  if (sources.length > 1) {
    throw new Error(`Esta base tem várias fontes de dados. Use o ID de uma delas em "database": ${sources.map((s) => `${s.name} (${s.id})`).join(', ')}.`)
  }
  if (!sources.length) throw new Error(`Esta base não tem fontes de dados visíveis. ${SHARE_HELP}`)
  return api(`/v1/data_sources/${sources[0].id}`)
}

/** Cada trecho de texto aceita até 2000 caracteres. */
const richText = (text) => (String(text).match(/[\s\S]{1,2000}/g) ?? []).map((content) => ({ type: 'text', text: { content } }))
const asList = (value) => (Array.isArray(value) ? value : [value])

function columnOf(schema, name) {
  const column = schema[name]
  if (!column) throw new Error(`A coluna "${name}" não existe. Colunas: ${Object.keys(schema).join(', ')}.`)
  return column
}

const numberOf = (value, name) => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error(`"${name}" deve ser um número.`)
  return n
}
const boolOf = (value, name) => {
  if (typeof value === 'boolean') return value
  if (value === 'true' || value === 'false') return value === 'true'
  throw new Error(`"${name}" deve ser true ou false.`)
}
const dateValue = (value, name) => {
  const [start, end] = String(value).split('/').map((part) => part.trim())
  const valid = (v) => /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(v)
  if (!valid(start) || (end !== undefined && !valid(end))) throw new Error(`"${name}" deve ser uma data AAAA-MM-DD, ou início/fim separados por barra.`)
  return { start, ...(end ? { end } : {}) }
}

/** Valores simples ({"Status": "Feito"}) → formato da API, conforme o tipo de cada coluna. null limpa a coluna. */
function encodeProperties(schema, values) {
  const result = {}
  for (const [name, value] of Object.entries(values)) {
    const { type } = columnOf(schema, name)
    const empty = value === null || value === ''
    switch (type) {
      case 'title': case 'rich_text': result[name] = { [type]: empty ? [] : richText(value) }; break
      case 'number': result[name] = { number: empty ? null : numberOf(value, name) }; break
      case 'select': case 'status': result[name] = { [type]: empty ? null : { name: String(value) } }; break
      case 'multi_select': result[name] = { multi_select: empty ? [] : asList(value).map((v) => ({ name: String(v) })) }; break
      case 'date': result[name] = { date: empty ? null : dateValue(value, name) }; break
      case 'checkbox': result[name] = { checkbox: empty ? false : boolOf(value, name) }; break
      case 'url': case 'email': case 'phone_number': result[name] = { [type]: empty ? null : String(value) }; break
      case 'people': result[name] = { people: empty ? [] : asList(value).map((id) => ({ object: 'user', id: idOf(id, name) })) }; break
      case 'relation': result[name] = { relation: empty ? [] : asList(value).map((id) => ({ id: idOf(id, name) })) }; break
      default: throw new Error(`A coluna "${name}" é do tipo ${type}, que não pode ser preenchido por aqui.`)
    }
  }
  return result
}

/** {"Status": "Em andamento"} → filtro da API. Textos casam por trecho; os outros tipos, por igualdade. */
function encodeFilter(schema, values) {
  const all = Object.entries(values).map(([property, value]) => {
    const { type } = columnOf(schema, property)
    if (value === null || value === '') return { property, [type]: { is_empty: true } }
    switch (type) {
      case 'title': case 'rich_text': case 'url': case 'email': case 'phone_number': return { property, [type]: { contains: String(value) } }
      case 'number': return { property, number: { equals: numberOf(value, property) } }
      case 'select': case 'status': return { property, [type]: { equals: String(value) } }
      case 'multi_select': return { property, multi_select: { contains: String(value) } }
      case 'checkbox': return { property, checkbox: { equals: boolOf(value, property) } }
      case 'date': {
        const { start, end } = dateValue(value, property)
        return end ? { and: [{ property, date: { on_or_after: start } }, { property, date: { on_or_before: end } }] } : { property, date: { equals: start } }
      }
      case 'people': case 'relation': return { property, [type]: { contains: idOf(value, property) } }
      default: throw new Error(`Não dá para filtrar pela coluna "${property}", do tipo ${type}.`)
    }
  })
  return all.length ? { and: all.flatMap((f) => f.and ?? [f]) } : undefined
}

// ---------------------------------------------------------------- resumo das respostas

const plain = (list) => (Array.isArray(list) ? list.map((t) => t.plain_text ?? t.text?.content ?? '').join('') : undefined)

/** Valor de uma coluna, sem a estrutura em volta. */
function decode(p) {
  const value = p?.[p?.type]
  if (value === null || value === undefined) return undefined
  switch (p.type) {
    case 'title': case 'rich_text': return plain(value) || undefined
    case 'select': case 'status': return value.name
    case 'multi_select': return value.length ? value.map((v) => v.name) : undefined
    case 'date': return value.end ? `${value.start}/${value.end}` : value.start
    case 'people': return value.length ? value.map((u) => u.name ?? u.id) : undefined
    case 'relation': return value.length ? value.map((r) => r.id) : undefined
    case 'files': return value.length ? value.map((f) => f.name) : undefined
    case 'formula': return value[value.type] ?? undefined
    case 'rollup': return value.type === 'array' ? value.array.map(decode) : (value[value.type] ?? undefined)
    case 'unique_id': return [value.prefix, value.number].filter((v) => v !== null && v !== undefined).join('-')
    case 'created_by': case 'last_edited_by': return value.name ?? value.id
    default: return typeof value === 'object' ? undefined : value
  }
}

const titleOf = (p) => {
  if (Array.isArray(p.title)) return plain(p.title)
  const title = Object.values(p.properties ?? {}).find((v) => v?.type === 'title')
  return title ? plain(title.title) : undefined
}

const properties = (p) => Object.fromEntries(Object.entries(p.properties ?? {}).filter(([, v]) => v?.type !== 'title').map(([name, v]) => [name, decode(v)]).filter(([, v]) => v !== undefined))

const pageView = (p) => ({ id: p.id, title: titleOf(p) || 'Sem título', url: p.url, last_edited: p.last_edited_time, properties: properties(p) })

const more = (data) => (data.has_more ? data.next_cursor : undefined)

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const obj = (description) => ({ type: 'object', description })
const PAGE = str('Link ou ID da página.')
const DATABASE = str('Link ou ID da base (veja em search).')
const LIMIT = int('Quantos itens trazer (padrão 20).', { maximum: 100 })
const CURSOR = str('Para a página seguinte: o valor de "next" da resposta anterior.')
const VALUES = 'Use os nomes das colunas vistos em get_database. Datas: AAAA-MM-DD ou início/fim. Pessoas e relações: IDs.'

/** [nome, descrição, propriedades, obrigatórios, execução, escrita: undefined | 'write' | 'destructive'] */
const DEFINITIONS = [
  ['get_me', 'Mostra a integração do Notion que está conectada.', {}, [], async () => {
    const u = await api('/v1/users/me')
    return { id: u.id, name: u.name, workspace: u.bot?.workspace_name }
  }],
  ['list_users', 'Lista as pessoas do workspace, com o ID usado em colunas de pessoa.', { limit: LIMIT, cursor: CURSOR }, [], async (a) => {
    const data = await api('/v1/users', { query: { page_size: a.limit ?? 20, start_cursor: a.cursor } })
    return { next: more(data), users: data.results.map((u) => ({ id: u.id, name: u.name, type: u.type, email: u.person?.email })) }
  }],
  ['search', 'Busca páginas e bases pelo título, das alteradas há menos tempo para as mais antigas. Não busca no texto das páginas.',
    { query: str('Parte do título. Vazio = tudo o que a integração vê.'), type: str('Só este tipo.', { enum: ['page', 'database'] }), limit: LIMIT, cursor: CURSOR }, [], async (a) => {
      const data = await api('/v1/search', {
        method: 'POST',
        body: {
          query: a.query, page_size: a.limit ?? 20, start_cursor: a.cursor, sort: { timestamp: 'last_edited_time', direction: 'descending' },
          ...(a.type ? { filter: { property: 'object', value: a.type === 'database' ? 'data_source' : 'page' } } : {})
        }
      })
      const items = data.results.map((r) => ({ type: r.object === 'data_source' ? 'database' : r.object, id: r.id, title: titleOf(r) || 'Sem título', url: r.url, last_edited: r.last_edited_time }))
      return { next: more(data), items, ...(items.length ? {} : { note: `Nada encontrado. ${SHARE_HELP}` }) }
    }],
  ['get_page', 'Mostra uma página: colunas e o conteúdo em Markdown.', { page: PAGE }, ['page'], async (a) => {
    const id = idOf(a.page, 'page')
    const [page, content] = await Promise.all([api(`/v1/pages/${id}`), api(`/v1/pages/${id}/markdown`)])
    return {
      ...pageView(page), markdown: content.markdown,
      ...(content.truncated || content.unknown_block_ids?.length ? { warning: 'O Notion não devolveu a página inteira: há blocos grandes demais ou sem versão em Markdown.' } : {})
    }
  }],
  ['get_database', 'Mostra as colunas de uma base, com os tipos e as opções. Veja antes de filtrar, criar ou alterar linhas.', { database: DATABASE }, ['database'], async (a) => {
    const d = await dataSource(a.database)
    return {
      id: d.id, title: plain(d.title), description: plain(d.description) || undefined, url: d.url,
      columns: Object.fromEntries(Object.entries(d.properties).map(([name, p]) => {
        const options = p[p.type]?.options?.map((o) => o.name)
        return [name, options ? { type: p.type, options } : p.type]
      }))
    }
  }],
  ['query_database', 'Lista as linhas de uma base, com filtros e ordem.',
    {
      database: DATABASE, filters: obj(`Condições que devem valer juntas, ex.: {"Status": "Em andamento"}. Textos casam por trecho; null = vazio. ${VALUES}`),
      sort_by: str('Coluna da ordem (padrão: alteradas há menos tempo primeiro).'), descending: { type: 'boolean', description: 'Ordem decrescente.' }, limit: LIMIT, cursor: CURSOR
    }, ['database'], async (a) => {
      const d = await dataSource(a.database)
      if (a.sort_by) columnOf(d.properties, a.sort_by)
      const data = await api(`/v1/data_sources/${d.id}/query`, {
        method: 'POST',
        body: {
          filter: a.filters && encodeFilter(d.properties, a.filters), page_size: a.limit ?? 20, start_cursor: a.cursor,
          sorts: [a.sort_by ? { property: a.sort_by, direction: a.descending ? 'descending' : 'ascending' } : { timestamp: 'last_edited_time', direction: 'descending' }]
        }
      })
      return { next: more(data), rows: data.results.map(pageView) }
    }],
  ['create_page', 'Cria uma página dentro de outra ou uma linha em uma base. Informe "parent_page" ou "database".',
    {
      parent_page: str('Link ou ID da página mãe.'), database: str('Link ou ID da base, para criar uma linha.'), title: str('Título.'),
      markdown: str('Conteúdo em Markdown.'), properties: obj(`Só em bases: colunas, ex.: {"Status": "A fazer", "Prazo": "2026-12-20"}. ${VALUES}`)
    }, ['title'], async (a) => {
      if (!a.parent_page === !a.database) throw new Error('Informe "parent_page" ou "database", um dos dois.')
      if (a.parent_page && a.properties) throw new Error('"properties" só vale em bases. Em uma página comum, use "markdown".')
      let parent = a.parent_page && { type: 'page_id', page_id: idOf(a.parent_page, 'parent_page') }
      let values = { title: { title: richText(a.title) } }
      if (a.database) {
        const d = await dataSource(a.database)
        parent = { type: 'data_source_id', data_source_id: d.id }
        const titleColumn = Object.keys(d.properties).find((name) => d.properties[name].type === 'title')
        values = encodeProperties(d.properties, { ...a.properties, [titleColumn]: a.title })
      }
      return pageView(await api('/v1/pages', { method: 'POST', body: { parent, properties: values, markdown: a.markdown }, changes: true }))
    }, 'write'],
  ['update_properties', 'Altera colunas de uma linha de base, ou o título de uma página comum.',
    { page: PAGE, title: str('Novo título.'), properties: obj(`Colunas a alterar, ex.: {"Status": "Feito"}; null limpa. ${VALUES}`) }, ['page'], async (a) => {
      if (!a.title && !Object.keys(a.properties ?? {}).length) throw new Error('Informe "title" ou "properties".')
      const id = idOf(a.page, 'page')
      // A própria página diz o tipo de cada coluna.
      const current = (await api(`/v1/pages/${id}`)).properties
      const titleColumn = Object.keys(current).find((name) => current[name].type === 'title')
      const values = encodeProperties(current, { ...a.properties, ...(a.title ? { [titleColumn]: a.title } : {}) })
      return pageView(await api(`/v1/pages/${id}`, { method: 'PATCH', body: { properties: values }, changes: true }))
    }, 'destructive'],
  ['append_content', 'Acrescenta conteúdo em Markdown no fim (ou no começo) de uma página, sem mexer no que já existe.',
    { page: PAGE, markdown: str('Conteúdo em Markdown.'), at_start: { type: 'boolean', description: 'Colocar no começo (padrão: no fim).' } }, ['page', 'markdown'], async (a) => {
      const id = idOf(a.page, 'page')
      await api(`/v1/pages/${id}/markdown`, {
        method: 'PATCH', body: { type: 'insert_content', insert_content: { content: a.markdown, position: { type: a.at_start ? 'start' : 'end' } } }, changes: true
      })
      return { result: 'Conteúdo acrescentado.', page_id: id }
    }, 'write'],
  ['replace_text', 'Troca um trecho do conteúdo de uma página por outro. Leia a página com get_page antes.',
    {
      page: PAGE, old_text: str('Trecho atual, copiado exatamente do Markdown de get_page. Precisa aparecer uma única vez.'),
      new_text: str('Trecho novo, em Markdown.')
    }, ['page', 'old_text', 'new_text'], async (a) => {
      const id = idOf(a.page, 'page')
      // allow_deleting_content fica desligado: uma troca nunca apaga subpáginas nem bases.
      await api(`/v1/pages/${id}/markdown`, {
        method: 'PATCH', body: { type: 'update_content', update_content: { content_updates: [{ old_str: a.old_text, new_str: a.new_text }] } }, changes: true
      })
      return { result: 'Trecho trocado.', page_id: id }
    }, 'destructive'],
  ['list_comments', 'Lista os comentários abertos de uma página.', { page: PAGE, cursor: CURSOR }, ['page'], async (a) => {
    const data = await api('/v1/comments', { query: { block_id: idOf(a.page, 'page'), page_size: 100, start_cursor: a.cursor } })
    return { next: more(data), comments: data.results.map((c) => ({ discussion_id: c.discussion_id, author: c.display_name?.resolved_name ?? c.created_by?.id, date: c.created_time, text: plain(c.rich_text) })) }
  }],
  ['add_comment', 'Comenta em uma página ou responde a uma conversa. Informe "page" ou "discussion_id".',
    { page: PAGE, discussion_id: str('ID da conversa (veja em list_comments).'), text: str('Comentário. Aceita negrito, itálico, código e links em Markdown.') }, ['text'], async (a) => {
      if (!a.page === !a.discussion_id) throw new Error('Informe "page" ou "discussion_id", um dos dois.')
      const c = await api('/v1/comments', {
        method: 'POST', changes: true,
        body: { markdown: a.text, ...(a.page ? { parent: { page_id: idOf(a.page, 'page') } } : { discussion_id: idOf(a.discussion_id, 'discussion_id') }) }
      })
      return { id: c.id, result: 'Comentário publicado.' }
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
    if (rule.type === 'object' && typeof value === 'string') {
      try {
        clean = JSON.parse(value)
      } catch {
        // segue como texto e cai no aviso de valor inválido
      }
    }
    const valid =
      rule.type === 'integer' ? Number.isInteger(clean) && clean >= rule.minimum && clean <= (rule.maximum ?? Infinity)
      : rule.type === 'object' ? clean !== null && typeof clean === 'object' && !Array.isArray(clean)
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
        serverInfo: { name: 'osvacode-plugin-notion', version: VERSION }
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
