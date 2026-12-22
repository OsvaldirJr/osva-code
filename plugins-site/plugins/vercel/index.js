#!/usr/bin/env node
// Plugin da Vercel para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: VERCEL_TOKEN (e VERCEL_TEAM, opcional), preenchidos na tela de Plugins do app.
// O token fica só na memória e só vai para api.vercel.com. Nada além do protocolo sai no stdout.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.vercel.com'
const TIMEOUT_MS = 30_000
/** Os logs de execução chegam por um fluxo que pode não terminar: lê por este tempo e para. */
const STREAM_MS = 10_000
const MAX_TEXT = 60_000
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Falta o token da Vercel. O usuário deve criar um em https://vercel.com/account/settings/tokens e colar em ' +
  'Plugins → Instalados → Vercel, no OsvaCode. Não peça o token ao usuário no chat.'

// ---------------------------------------------------------------- API

function apiError(status, data) {
  const message = [data?.error?.message ?? data?.message, data?.error?.code].filter((v) => typeof v === 'string' && v).join(' — ') || 'sem detalhes'
  if (status === 401 || data?.error?.invalidToken) return 'A Vercel recusou o token: inválido ou vencido. Crie outro em https://vercel.com/account/settings/tokens e troque na tela de Plugins.'
  if (status === 403) return `Sem permissão na Vercel (403): ${message}. Se o projeto é de um time, informe "team" (veja em list_teams).`
  if (status === 404) return `Não encontrado na Vercel (404): ${message}. Se o projeto é de um time, informe "team" (veja em list_teams).`
  if (status === 429) return 'Limite de uso da API da Vercel atingido. Espere um pouco antes de tentar de novo.'
  return `A Vercel respondeu com erro ${status}: ${message}`
}

const parse = (raw) => {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    return raw
  }
}

/** Com `stream`, devolve a lista de linhas JSON recebidas até o fim, o limite ou STREAM_MS. */
async function api(path, { method = 'GET', query, body, stream } = {}) {
  const token = (process.env.VERCEL_TOKEN || '').trim()
  if (!token) throw new Error(LOGIN_HELP)
  const url = new URL(API + path)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }
  const signal = AbortSignal.timeout(stream ? STREAM_MS : TIMEOUT_MS)
  const lines = []
  try {
    const res = await fetch(url, {
      method,
      headers: {
        Accept: stream ? 'application/stream+json' : 'application/json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'osvacode-plugin-vercel',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal
    })
    if (!res.ok) throw new Error(apiError(res.status, parse(await res.text())))
    if (!stream) return parse(await res.text())
    const decoder = new TextDecoder()
    let rest = ''
    for await (const chunk of res.body ?? []) {
      rest += decoder.decode(chunk, { stream: true })
      const parts = rest.split('\n')
      rest = parts.pop()
      lines.push(...parts)
      if (lines.length > stream) lines.splice(0, lines.length - stream)
    }
    lines.push(rest)
  } catch (err) {
    const unsure = method === 'GET' ? '' : ' A alteração pode ter sido feita: confira antes de repetir.'
    if (err.name === 'TimeoutError') {
      if (!stream) throw new Error(`A Vercel demorou demais para responder.${unsure}`)
    } else if (err instanceof TypeError) {
      throw new Error(`Não foi possível falar com a Vercel. Confira a internet.${unsure}`)
    } else throw err
  }
  return lines.map(parse).filter((line) => line && typeof line === 'object')
}

// ---------------------------------------------------------------- argumentos

/** Time da chamada ou o padrão da tela de Plugins; sem nenhum, a conta pessoal (ou o time padrão do token). */
function scope(a) {
  const team = (a.team || process.env.VERCEL_TEAM || '').trim()
  if (!team) return {}
  return team.startsWith('team_') ? { teamId: team } : { slug: team }
}

const DOMAIN_RE = /^(?=.{3,253}$)(?:\*\.)?(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/

function domainOf(value) {
  const domain = String(value).trim().toLowerCase().replace(/\.$/, '')
  if (!DOMAIN_RE.test(domain)) throw new Error('Informe o domínio sem http:// nem caminho (ex.: exemplo.com).')
  return domain
}

function nameOf(value, what) {
  const name = String(value).trim()
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || /^\.+$/.test(name)) throw new Error(`"${what}" inválido: use o nome ou o ID.`)
  return name
}

const projectPath = (a, version) => `/${version}/projects/${nameOf(a.project, 'project')}`

/** Aceita o ID (dpl_…) ou o endereço do deploy, com ou sem https://. */
const deploymentRef = (a) =>
  /^dpl_[A-Za-z0-9]+$/.test(String(a.deployment).trim())
    ? String(a.deployment).trim()
    : domainOf(String(a.deployment).trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))

const getDeployment = (a) => api(`/v13/deployments/${deploymentRef(a)}`, { query: scope(a) })

async function ownDeployment(a) {
  const deployment = await getDeployment(a)
  if (!deployment.projectId) throw new Error('Este deploy não é da conta conectada. Se é de um time, informe "team" (veja em list_teams).')
  return deployment
}

const limitOf = (a) => Math.min(a.limit ?? 20, 100)

// ---------------------------------------------------------------- resumo das respostas

const iso = (ms) => (ms ? new Date(Number(ms)).toISOString() : undefined)

const gitView = (meta = {}) => {
  const pick = (name) => meta[`github${name}`] ?? meta[`gitlab${name}`] ?? meta[`bitbucket${name}`]
  const view = { branch: pick('CommitRef'), commit: pick('CommitSha')?.slice(0, 10), message: pick('CommitMessage')?.split('\n')[0] }
  return view.branch || view.commit ? view : undefined
}

const deploymentView = (d) => ({
  id: d.id ?? d.uid,
  project: d.name,
  url: d.url && `https://${d.url}`,
  state: d.readyState ?? d.state,
  target: d.target ?? 'preview',
  ...(d.errorMessage ? { error: d.errorMessage } : {}),
  git: gitView(d.meta),
  creator: d.creator?.username,
  created_at: iso(d.createdAt ?? d.created),
  inspect: d.inspectorUrl ?? undefined
})

const projectView = (p) => ({
  id: p.id,
  name: p.name,
  framework: p.framework ?? undefined,
  repo: p.link?.repo ? [p.link.org, p.link.repo].filter(Boolean).join('/') : undefined,
  production_branch: p.link?.productionBranch,
  node: p.nodeVersion,
  updated_at: iso(p.updatedAt)
})

const projectDomainView = (d) => ({
  name: d.name, verified: d.verified, redirect: d.redirect ?? undefined, branch: d.gitBranch ?? undefined,
  ...(d.verification ? { verification: d.verification } : {})
})

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const TEAM = str('Slug ou ID do time (veja em list_teams). Vazio = o padrão da tela de Plugins ou, sem ele, o da conta.')
const PROJECT = str('Nome ou ID do projeto (veja em list_projects).')
const DEPLOYMENT = str('ID (dpl_…) ou endereço do deploy (veja em list_deployments).')
const DOMAIN = str('Domínio, ex.: exemplo.com.')
const LIMIT = int('Quantos itens trazer (padrão 20).', { maximum: 100 })
const BEFORE = int('Para a página seguinte: o valor de "next" da resposta anterior.')
const LINES = int('Quantas linhas recentes trazer (padrão 200).', { maximum: 2000 })

/** [nome, descrição, propriedades, obrigatórios, execução, escrita: undefined | 'write' | 'destructive'] */
const DEFINITIONS = [
  ['get_me', 'Mostra qual conta da Vercel está conectada.', {}, [], async () => {
    const { user } = await api('/v2/user')
    return { username: user.username, name: user.name, email: user.email }
  }],
  ['list_teams', 'Lista os times da conta.', {}, [], async () =>
    (await api('/v2/teams', { query: { limit: 100 } })).teams.map((t) => ({ id: t.id, slug: t.slug, name: t.name }))],
  ['list_projects', 'Lista os projetos, dos alterados há menos tempo para os mais antigos.',
    { team: TEAM, search: str('Parte do nome.'), limit: LIMIT, page: str('Para a página seguinte: o valor de "next" da resposta anterior.') }, [], async (a) => {
      const data = await api('/v10/projects', { query: { ...scope(a), search: a.search, limit: limitOf(a), from: a.page } })
      const projects = Array.isArray(data) ? data : data.projects
      return { next: data.pagination?.next ? String(data.pagination.next) : undefined, projects: projects.map(projectView) }
    }],
  ['get_project', 'Mostra um projeto: repositório, comandos de build e o deploy que está em produção.', { team: TEAM, project: PROJECT }, ['project'],
    async (a) => {
      const p = await api(projectPath(a, 'v9'), { query: scope(a) })
      const live = p.targets?.production
      return {
        ...projectView(p), root_directory: p.rootDirectory ?? undefined, install_command: p.installCommand ?? undefined,
        build_command: p.buildCommand ?? undefined, output_directory: p.outputDirectory ?? undefined,
        production: live ? { ...deploymentView(live), aliases: live.alias } : undefined
      }
    }],
  ['list_deployments', 'Lista os deploys mais recentes.',
    {
      team: TEAM, project: PROJECT, target: str('Só deste ambiente.', { enum: ['production', 'preview'] }),
      state: str('Só neste estado.', { enum: ['BUILDING', 'ERROR', 'INITIALIZING', 'QUEUED', 'READY', 'CANCELED'] }),
      branch: str('Só desta branch.'), limit: LIMIT, before: BEFORE
    }, [], async (a) => {
      const data = await api('/v7/deployments', {
        query: {
          ...scope(a), projectId: a.project && nameOf(a.project, 'project'), target: a.target, state: a.state, branch: a.branch,
          limit: limitOf(a), until: a.before
        }
      })
      return { next: data.pagination?.next ?? undefined, deployments: data.deployments.map(deploymentView) }
    }],
  ['get_deployment', 'Mostra um deploy: estado, erro, commit e endereços.', { team: TEAM, deployment: DEPLOYMENT }, ['deployment'], async (a) => {
    const d = await getDeployment(a)
    return { ...deploymentView(d), error_code: d.errorCode ?? undefined, aliases: d.alias, ready_at: iso(d.ready) }
  }],
  ['get_build_logs', 'Mostra o log do build de um deploy. Use para descobrir por que ele falhou.',
    { team: TEAM, deployment: DEPLOYMENT, limit: LINES }, ['deployment'], async (a) => {
      const events = await api(`/v3/deployments/${deploymentRef(a)}/events`, {
        query: { ...scope(a), direction: 'backward', follow: 0, limit: a.limit ?? 200 }
      })
      const at = (e) => e.created ?? e.payload?.date ?? e.date ?? 0
      const lines = (events ?? [])
        .map((e) => ({ at: at(e), serial: String(e.serial ?? e.payload?.serial ?? ''), text: e.text ?? e.payload?.text }))
        .filter((e) => e.text)
        .sort((x, y) => x.at - y.at || x.serial.localeCompare(y.serial))
        .map((e) => String(e.text).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').trimEnd())
      return tail(lines) || 'Nenhuma linha de log neste deploy.'
    }],
  ['get_runtime_logs', 'Mostra os logs de execução (funções e requisições) de um deploy. Leva até 10 segundos; a Vercel guarda só os recentes.',
    { team: TEAM, deployment: DEPLOYMENT, limit: LINES }, ['deployment'], async (a) => {
      const d = await ownDeployment(a)
      const logs = await api(`/v1/projects/${d.projectId}/deployments/${d.id}/runtime-logs`, { query: scope(a), stream: a.limit ?? 200 })
      const lines = logs
        .filter((l) => l.source !== 'delimiter')
        .map((l) => [iso(l.timestampInMs), l.level, l.requestMethod, l.requestPath, l.responseStatusCode || '', l.message].filter(Boolean).join(' '))
      return tail(lines) || 'Nenhum log de execução recente neste deploy.'
    }],
  ['redeploy', 'Refaz o build de um deploy e publica de novo, no mesmo ambiente ou no informado em "target". Em produção, confirme com o usuário antes.',
    { team: TEAM, deployment: DEPLOYMENT, target: str('Ambiente (padrão: o mesmo do deploy original).', { enum: ['production', 'preview'] }) }, ['deployment'],
    async (a) => {
      const d = await ownDeployment(a)
      const target = a.target ?? d.target
      return deploymentView(await api('/v13/deployments', {
        method: 'POST', query: { ...scope(a), forceNew: 1 },
        // Sem "target", a Vercel publica como preview.
        body: { name: d.name, project: d.projectId, deploymentId: d.id, ...(target && target !== 'preview' ? { target } : {}) }
      }))
    }, 'destructive'],
  ['cancel_deployment', 'Cancela um deploy que ainda está em andamento.', { team: TEAM, deployment: DEPLOYMENT }, ['deployment'], async (a) => {
    const d = await ownDeployment(a)
    return deploymentView(await api(`/v12/deployments/${d.id}/cancel`, { method: 'PATCH', query: scope(a) }))
  }, 'destructive'],
  ['promote_deployment', 'Passa a servir em produção, sem novo build, um deploy que já foi feito para produção. Para um preview, use redeploy com target "production". Confirme com o usuário antes.',
    { team: TEAM, deployment: DEPLOYMENT }, ['deployment'], async (a) => {
      const d = await ownDeployment(a)
      await api(`/v10/projects/${d.projectId}/promote/${d.id}`, { method: 'POST', query: scope(a) })
      return { result: 'Promoção pedida. Confira em get_project.', deployment: d.id }
    }, 'destructive'],
  ['rollback', 'Volta a produção para um deploy anterior, sem novo build. Depois disso, os próximos deploys podem não ir sozinhos para a produção até promover um. Confirme com o usuário antes.',
    { team: TEAM, deployment: DEPLOYMENT, reason: str('Motivo.') }, ['deployment'], async (a) => {
      const d = await ownDeployment(a)
      await api(`/v1/projects/${d.projectId}/rollback/${d.id}`, { method: 'POST', query: { ...scope(a), description: a.reason } })
      return { result: 'Volta pedida. Confira em get_project.', deployment: d.id }
    }, 'destructive'],
  ['list_env_vars', 'Lista os nomes das variáveis de ambiente de um projeto e onde valem. Os valores não são mostrados.',
    { team: TEAM, project: PROJECT }, ['project'], async (a) => {
      const data = await api(`${projectPath(a, 'v10')}/env`, { query: scope(a) })
      return (Array.isArray(data) ? data : data.envs).map((e) => ({
        key: e.key, type: e.type, target: e.target, branch: e.gitBranch ?? undefined, updated_at: iso(e.updatedAt)
      }))
    }],
  ['list_project_domains', 'Lista os domínios de um projeto e se estão verificados.', { team: TEAM, project: PROJECT }, ['project'], async (a) =>
    (await api(`${projectPath(a, 'v9')}/domains`, { query: { ...scope(a), limit: 100 } })).domains.map(projectDomainView)],
  ['add_project_domain', 'Liga um domínio a um projeto. Não compra o domínio.',
    { team: TEAM, project: PROJECT, domain: DOMAIN, redirect: str('Redirecionar para este outro domínio do projeto.') }, ['project', 'domain'],
    async (a) => projectDomainView(await api(`${projectPath(a, 'v10')}/domains`, {
      method: 'POST', query: scope(a), body: { name: domainOf(a.domain), ...(a.redirect ? { redirect: domainOf(a.redirect) } : {}) }
    })), 'write'],
  ['check_domain_config', 'Mostra se o DNS de um domínio aponta certo para a Vercel e quais valores usar.', { team: TEAM, domain: DOMAIN }, ['domain'],
    async (a) => {
      const c = await api(`/v6/domains/${domainOf(a.domain)}/config`, { query: scope(a) })
      return { misconfigured: c.misconfigured, configured_by: c.configuredBy, recommended_a: c.recommendedIPv4, recommended_cname: c.recommendedCNAME }
    }],
  ['list_domains', 'Lista os domínios da conta ou do time, com vencimento e nameservers.', { team: TEAM, limit: LIMIT, before: BEFORE }, [], async (a) => {
    const data = await api('/v5/domains', { query: { ...scope(a), limit: limitOf(a), until: a.before } })
    return {
      next: data.pagination?.next ?? undefined,
      domains: data.domains.map((d) => ({ name: d.name, verified: d.verified, service: d.serviceType, expires_at: iso(d.expiresAt), auto_renew: d.renew, nameservers: d.nameservers }))
    }
  }],
  ['list_dns_records', 'Lista os registros DNS de um domínio que usa os nameservers da Vercel.', { team: TEAM, domain: DOMAIN, limit: LIMIT, before: BEFORE }, ['domain'],
    async (a) => {
      const data = await api(`/v5/domains/${domainOf(a.domain)}/records`, { query: { ...scope(a), limit: limitOf(a), until: a.before } })
      return {
        next: data.pagination?.next ?? undefined,
        records: data.records.map((r) => ({ id: r.id, name: r.name || '@', type: r.type ?? r.recordType, value: r.value, ttl: r.ttl, mx_priority: r.mxPriority }))
      }
    }],
  ['add_dns_record', 'Acrescenta um registro DNS a um domínio que usa os nameservers da Vercel.',
    {
      team: TEAM, domain: DOMAIN, name: str('Nome do registro: @ para o próprio domínio, ou o subdomínio (ex.: www).'),
      type: str('Tipo do registro.', { enum: ['A', 'AAAA', 'ALIAS', 'CAA', 'CNAME', 'MX', 'TXT', 'NS'] }), value: str('Valor do registro.'),
      ttl: int('TTL em segundos (padrão 60).', { minimum: 60, maximum: 86400 }), mx_priority: int('Prioridade, obrigatória em MX.', { minimum: 0, maximum: 65535 })
    }, ['domain', 'name', 'type', 'value'], async (a) => {
      if (a.type === 'MX' && a.mx_priority === undefined) throw new Error('Registro MX precisa de "mx_priority".')
      return api(`/v2/domains/${domainOf(a.domain)}/records`, {
        method: 'POST', query: scope(a),
        body: { name: a.name === '@' ? '' : a.name, type: a.type, value: a.value, ttl: a.ttl, ...(a.type === 'MX' ? { mxPriority: a.mx_priority } : {}) }
      })
    }, 'write']
]

/** Em logs, o que interessa fica no fim: corta o começo. */
function tail(lines) {
  const text = lines.join('\n')
  return text.length > MAX_TEXT ? `[início cortado]\n${text.slice(-MAX_TEXT + 100)}` : text
}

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
        serverInfo: { name: 'osvacode-plugin-vercel', version: VERSION }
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
