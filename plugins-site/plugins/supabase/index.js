#!/usr/bin/env node
// Plugin do Supabase para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: SUPABASE_ACCESS_TOKEN (e SUPABASE_PROJECT_REF, opcional), preenchidos na tela de Plugins do app.
// O token fica só na memória e só vai para api.supabase.com. Nada além do protocolo sai no stdout.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.supabase.com'
/** Consultas e migrações podem demorar mais que uma chamada comum. */
const TIMEOUT_MS = 60_000
const MAX_TEXT = 60_000
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
/** Sem esta opção ligada pelo usuário na tela de Plugins, nada altera o banco. */
const CAN_WRITE = /^(sim|s|yes|true|1)$/i.test((process.env.SUPABASE_ALLOW_WRITE || '').trim())

const LOGIN_HELP =
  'Falta o token do Supabase. O usuário deve criar um em https://supabase.com/dashboard/account/tokens e colar em ' +
  'Plugins → Instalados → Supabase, no OsvaCode. Não peça o token ao usuário no chat.'

// ---------------------------------------------------------------- API

function apiError(status, data) {
  const message = [data?.message ?? data?.error].filter((v) => typeof v === 'string' && v)[0] ?? 'sem detalhes'
  if (status === 401) return `O Supabase recusou o token (401): ${message}. Crie outro em https://supabase.com/dashboard/account/tokens e troque na tela de Plugins.`
  if (status === 403) return `Sem permissão no Supabase (403): ${message}`
  if (status === 404) return `Não encontrado no Supabase (404): ${message}`
  if (status === 429) return 'Limite de uso da API do Supabase atingido. Espere um minuto antes de tentar de novo.'
  return `O Supabase respondeu com erro ${status}: ${message}`
}

async function api(path, { method = 'GET', query, body, changes = false } = {}) {
  const token = (process.env.SUPABASE_ACCESS_TOKEN || '').trim()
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
        'User-Agent': 'osvacode-plugin-supabase',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    raw = await res.text()
  } catch (err) {
    const unsure = changes ? ' A migração pode ter sido aplicada: confira em list_migrations antes de repetir.' : ''
    if (err.name === 'TimeoutError') throw new Error(`O Supabase demorou demais para responder.${unsure}`)
    if (err instanceof TypeError) throw new Error(`Não foi possível falar com o Supabase. Confira a internet.${unsure}`)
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

const projectPath = (a) => {
  const ref = (a.project_ref || process.env.SUPABASE_PROJECT_REF || '').trim()
  if (!ref) throw new Error('Informe "project_ref" (veja em list_projects) ou defina o projeto padrão na tela de Plugins.')
  if (!/^[a-z]{20}$/.test(ref)) throw new Error('"project_ref" inválido: são 20 letras minúsculas, como aparece no endereço do projeto.')
  return `/v1/projects/${ref}`
}

const runQuery = (a, query) => api(`${projectPath(a)}/database/query/read-only`, { method: 'POST', body: { query } })

const identifier = (value) => {
  const name = String(value).trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name)) throw new Error(`Nome de schema inválido: "${value}".`)
  return name
}

// ---------------------------------------------------------------- consultas prontas

const tablesSql = (schemas) => `
select n.nspname as schema, c.relname as name,
  case c.relkind when 'r' then 'table' when 'p' then 'table' when 'v' then 'view' when 'm' then 'materialized view' else 'foreign table' end as kind,
  c.relrowsecurity as rls, greatest(c.reltuples, 0)::bigint as estimated_rows, obj_description(c.oid) as comment,
  (select json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'nullable', not a.attnotnull,
      'default', pg_get_expr(d.adbin, d.adrelid)) order by a.attnum)
    from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns,
  (select json_agg(pg_get_constraintdef(k.oid) order by k.contype desc) from pg_catalog.pg_constraint k
    where k.conrelid = c.oid and k.contype in ('p', 'f', 'u', 'c')) as constraints,
  (select json_agg(json_build_object('name', p.polname, 'command', case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end,
      'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid)))
    from pg_catalog.pg_policy p where p.polrelid = c.oid) as policies
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname in (${schemas.map((s) => `'${s}'`).join(', ')})
order by 1, 2`

/** Serviço → origem no fluxo único de logs e atributos que valem a pena mostrar. */
const LOGS = {
  api: ['edge_logs', { method: 'request.method', path: 'request.path', status: 'response.status_code' }],
  postgres: ['postgres_logs', { severity: 'parsed.error_severity' }],
  auth: ['auth_logs', { level: 'level', status: 'status', path: 'path', error: 'error' }],
  storage: ['storage_logs', {}],
  realtime: ['realtime_logs', {}],
  functions: ['function_logs', { level: 'level', function_id: 'function_id' }],
  function_requests: ['function_edge_logs', { method: 'request.method', status: 'response.status_code', function_id: 'function_id', time_ms: 'execution_time_ms' }]
}

const projectView = (p) => ({
  ref: p.ref, name: p.name, status: p.status, region: p.region, organization: p.organization_slug, postgres: p.database?.version, created_at: p.created_at
})

const iso = (ms) => (ms ? new Date(ms).toISOString() : undefined)

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const list = (description) => ({ type: 'array', items: { type: 'string' }, description })
const PROJECT = str('Ref do projeto, com 20 letras (veja em list_projects). Vazio = o projeto padrão da tela de Plugins.')

/** [nome, descrição, propriedades, obrigatórios, execução, escrita: undefined | 'write' | 'destructive'] */
const DEFINITIONS = [
  ['list_projects', 'Lista os projetos da conta, com o ref e a situação.', {}, [], async () => (await api('/v1/projects')).map(projectView)],
  ['get_project', 'Mostra um projeto e a saúde de cada serviço.', { project_ref: PROJECT }, [], async (a) => {
    const path = projectPath(a)
    const [project, health] = await Promise.all([
      api(path),
      // Projeto pausado não responde à saúde, mas ainda dá para mostrar o resto.
      api(`${path}/health`, { query: { services: 'auth,db,pooler,realtime,rest,storage' } }).catch((err) => err.message)
    ])
    return { ...projectView(project), health: Array.isArray(health) ? health.map((h) => ({ service: h.name, status: h.status, error: h.error })) : health }
  }],
  ['get_connection_info', 'Mostra a URL da API e as chaves públicas, para configurar um app. As chaves secretas não são mostradas.', { project_ref: PROJECT }, [], async (a) => {
    const path = projectPath(a)
    const keys = await api(`${path}/api-keys`)
    return {
      url: `https://${path.split('/').pop()}.supabase.co`,
      // Só o que pode ir para o navegador: service_role e secret passam por cima do RLS.
      public_keys: keys.filter((k) => k.type === 'publishable' || (k.type !== 'secret' && k.name === 'anon')).map((k) => ({ name: k.name, type: k.type, key: k.api_key }))
    }
  }],
  ['list_tables', 'Lista as tabelas e views com colunas, chaves, RLS e políticas.', { project_ref: PROJECT, schemas: list('Schemas (padrão: ["public"]).') }, [],
    async (a) => {
      const rows = await runQuery(a, tablesSql((a.schemas?.length ? a.schemas : ['public']).map(identifier)))
      return rows.length ? rows : 'Nenhuma tabela nestes schemas.'
    }],
  ['run_query', 'Roda uma consulta SQL somente leitura (select, explain…). Qualquer alteração é recusada pelo banco. Use o nome com o schema (public.clientes) e "limit".',
    { project_ref: PROJECT, sql: str('SQL do Postgres.') }, ['sql'], (a) => runQuery(a, a.sql)],
  ['list_migrations', 'Lista as migrações já aplicadas.', { project_ref: PROJECT }, [], (a) => api(`${projectPath(a)}/database/migrations`)],
  ['apply_migration', 'Aplica uma migração (create, alter, insert, drop…) e a guarda no histórico. ALTERA O BANCO e não tem desfazer: mostre o SQL e confirme com o usuário antes. Só funciona se o usuário ligou a escrita na tela de Plugins.',
    { project_ref: PROJECT, name: str('Nome curto em snake_case, ex.: cria_tabela_clientes.'), sql: str('SQL da migração.') }, ['name', 'sql'], async (a) => {
      if (!CAN_WRITE) {
        throw new Error('Alterar o banco está desligado. Se o usuário quiser, ele mesmo liga em Plugins → Instalados → Supabase → "Permitir alterar o banco". Enquanto isso, mostre o SQL para ele rodar.')
      }
      if (!/^[a-z0-9_]{1,80}$/.test(a.name)) throw new Error('"name" deve ter só letras minúsculas, números e _.')
      await api(`${projectPath(a)}/database/migrations`, { method: 'POST', body: { name: a.name, query: a.sql }, changes: true })
      return { result: 'Migração aplicada.', name: a.name }
    }, 'destructive'],
  ['get_advisors', 'Mostra os alertas de segurança (ex.: tabela sem RLS) ou de desempenho (ex.: falta de índice), com a correção sugerida.',
    { project_ref: PROJECT, type: str('Padrão: security.', { enum: ['security', 'performance'] }) }, [], async (a) =>
      (await api(`${projectPath(a)}/advisors/${a.type ?? 'security'}`)).lints.map((l) => ({ level: l.level, title: l.title, detail: l.detail, fix: l.remediation }))],
  ['get_logs', 'Mostra os logs recentes de um serviço, até as últimas 24 horas.',
    {
      project_ref: PROJECT, service: str('Serviço.', { enum: Object.keys(LOGS) }), minutes: int('Quantos minutos para trás (padrão 60).', { maximum: 1440 }),
      search: str('Só linhas com este texto.'), limit: int('Quantas linhas trazer (padrão 100).', { maximum: 500 })
    }, ['service'], async (a) => {
      const [source, fields] = LOGS[a.service]
      const columns = Object.entries(fields).map(([name, key]) => `, log_attributes['${key}'] as ${name}`).join('')
      // Aspas e barras escapadas como o ClickHouse pede: o texto da busca nunca vira SQL.
      const text = a.search && a.search.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
      const end = Date.now()
      const data = await api(`${projectPath(a)}/analytics/endpoints/logs`, {
        query: {
          sql: `select timestamp, event_message${columns} from logs where source = '${source}'${text ? ` and positionCaseInsensitive(event_message, '${text}') > 0` : ''} order by timestamp desc limit ${a.limit ?? 100}`,
          iso_timestamp_start: iso(end - (a.minutes ?? 60) * 60_000), iso_timestamp_end: iso(end)
        }
      })
      if (data.error) throw new Error(`O Supabase não leu os logs: ${typeof data.error === 'string' ? data.error : data.error.message}`)
      return data.result?.length ? data.result : 'Nenhum log neste período.'
    }],
  ['list_functions', 'Lista as Edge Functions.', { project_ref: PROJECT }, [], async (a) =>
    (await api(`${projectPath(a)}/functions`)).map((f) => ({ id: f.id, slug: f.slug, name: f.name, status: f.status, version: f.version, verify_jwt: f.verify_jwt, updated_at: iso(f.updated_at) }))],
  ['list_secrets', 'Lista os nomes dos segredos das Edge Functions. Os valores não são mostrados.', { project_ref: PROJECT }, [], async (a) =>
    (await api(`${projectPath(a)}/secrets`)).map((s) => ({ name: s.name, updated_at: s.updated_at }))],
  ['generate_types', 'Gera os tipos TypeScript das tabelas, para usar com supabase-js.', { project_ref: PROJECT, schemas: list('Schemas (padrão: ["public"]).') }, [],
    async (a) => (await api(`${projectPath(a)}/types/typescript`, { query: { included_schemas: (a.schemas?.length ? a.schemas : ['public']).map(identifier).join(',') } })).types],
  ['list_buckets', 'Lista os buckets do Storage e se são públicos.', { project_ref: PROJECT }, [], async (a) =>
    (await api(`${projectPath(a)}/storage/buckets`)).map((b) => ({ name: b.name, public: b.public, created_at: b.created_at }))],
  ['list_branches', 'Lista as branches de banco do projeto.', { project_ref: PROJECT }, [], async (a) =>
    (await api(`${projectPath(a)}/branches`)).map((b) => ({ name: b.name, project_ref: b.project_ref, default: b.is_default, git_branch: b.git_branch, status: b.status, updated_at: b.updated_at }))],
  ['list_backups', 'Lista os backups do banco.', { project_ref: PROJECT }, [], async (a) => {
    const b = await api(`${projectPath(a)}/database/backups`)
    return { point_in_time_recovery: b.pitr_enabled, backups: b.backups.map((x) => ({ created_at: x.inserted_at, status: x.status })) }
  }]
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
        serverInfo: { name: 'osvacode-plugin-supabase', version: VERSION }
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
