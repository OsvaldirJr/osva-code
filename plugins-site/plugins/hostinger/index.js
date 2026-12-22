#!/usr/bin/env node
// Plugin da Hostinger para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: HOSTINGER_API_TOKEN, preenchido na tela de Plugins do app.
// O token fica só na memória e só vai para developers.hostinger.com. Nada além do protocolo sai no stdout.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://developers.hostinger.com'
const TIMEOUT_MS = 30_000
const MAX_TEXT = 60_000
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Falta o token da Hostinger. O usuário deve gerar um em https://hpanel.hostinger.com/profile/api e colar em ' +
  'Plugins → Instalados → Hostinger, no OsvaCode. Não peça o token ao usuário no chat.'

// ---------------------------------------------------------------- API

function apiError(status, data) {
  const details = data?.errors && typeof data.errors === 'object' ? Object.values(data.errors).flat().join('; ') : ''
  const message = [data?.message ?? data?.error, details].filter((v) => typeof v === 'string' && v).join(' — ') || 'sem detalhes'
  if (status === 401) return 'A Hostinger recusou o token (401): inválido ou vencido. Gere outro em https://hpanel.hostinger.com/profile/api e troque na tela de Plugins.'
  if (status === 403) return `Sem permissão na Hostinger (403): ${message}`
  if (status === 404) return `Não encontrado na Hostinger (404): ${message}`
  if (status === 429) return 'Limite de uso da API da Hostinger atingido. Espere um pouco antes de tentar de novo.'
  return `A Hostinger respondeu com erro ${status}: ${message}`
}

async function api(path, { method = 'GET', query, body } = {}) {
  const token = (process.env.HOSTINGER_API_TOKEN || '').trim()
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
        'User-Agent': 'osvacode-plugin-hostinger',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    raw = await res.text()
  } catch (err) {
    // Sem resposta não dá para saber se uma alteração foi feita: repetir às cegas poderia duplicá-la.
    const unsure = method === 'GET' ? '' : ' A alteração pode ter sido feita: confira antes de repetir.'
    if (err.name === 'TimeoutError') throw new Error(`A Hostinger demorou demais para responder.${unsure}`)
    if (err instanceof TypeError) throw new Error(`Não foi possível falar com a Hostinger. Confira a internet.${unsure}`)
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

const DOMAIN_RE = /^(?=.{3,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/

function domainOf(value) {
  const domain = String(value).trim().toLowerCase().replace(/\.$/, '')
  if (!DOMAIN_RE.test(domain)) throw new Error('Informe o domínio sem http:// nem caminho (ex.: exemplo.com).')
  return domain
}

const vpsPath = (a) => `/api/vps/v1/virtual-machines/${a.vps_id}`
const zonePath = (a) => `/api/dns/v1/zones/${domainOf(a.domain)}`

/** As rotas de site pedem também o usuário da conta de hospedagem, que é descoberto pelo domínio. */
async function sitePath(a) {
  const domain = domainOf(a.domain)
  for (let page = 1; ; page++) {
    const found = await api('/api/hosting/v1/websites', { query: { domain, per_page: 100, page } })
    const site = found.data.find((s) => s.domain.toLowerCase() === domain)
    if (site?.username) return `/api/hosting/v1/accounts/${encodeURIComponent(site.username)}/websites/${domain}`
    if (site) throw new Error(`O site ${domain} não está em uma conta de hospedagem.`)
    if (!found.data.length || page * found.meta.per_page >= found.meta.total) {
      throw new Error(`O site ${domain} não está na hospedagem desta conta. Veja os disponíveis com list_websites.`)
    }
  }
}

// ---------------------------------------------------------------- resumo das respostas

const paged = (data, view = (item) => item) => ({
  total: data.meta?.total, page: data.meta?.current_page, items: data.data.map(view)
})

const vpsView = (v) => ({
  id: v.id,
  hostname: v.hostname,
  state: v.state,
  locked: v.actions_lock === 'locked',
  plan: v.plan,
  cpus: v.cpus,
  memory_mb: v.memory,
  disk_mb: v.disk,
  ipv4: (v.ipv4 ?? []).map((ip) => ip.address),
  ipv6: (v.ipv6 ?? []).map((ip) => ip.address),
  system: v.template?.name,
  firewall_id: v.firewall_group_id,
  created_at: v.created_at
})

/** Um mês de métricas são centenas de pontos: agrupa em até 24 trechos, sem perder os picos. */
function metricsView({ period, points }) {
  const size = Math.max(1, Math.ceil(points.length / 24))
  const max = (list) => list.reduce((top, n) => (n != null && (top === null || n > top) ? n : top), null)
  const avg = (list) => {
    const valid = list.filter((n) => n != null)
    return valid.length ? Math.round((valid.reduce((sum, n) => sum + n, 0) / valid.length) * 100) / 100 : null
  }
  const summary = (group) => ({
    cpu_avg_percent: avg(group.map((p) => p.cpu_usage?.avg)),
    cpu_max_percent: max(group.map((p) => p.cpu_usage?.max)),
    memory_avg_bytes: avg(group.map((p) => p.memory?.used_avg)),
    memory_max_bytes: max(group.map((p) => p.memory?.used_max)),
    disk_max_bytes: max(group.map((p) => p.disk?.used_max)),
    traffic_in_bytes: group.reduce((sum, p) => sum + (p.bandwidth?.in ?? 0), 0),
    traffic_out_bytes: group.reduce((sum, p) => sum + (p.bandwidth?.out ?? 0), 0)
  })
  if (!points.length) return { period, note: 'Sem métricas neste período.' }
  const series = []
  for (let i = 0; i < points.length; i += size) {
    const group = points.slice(i, i + size)
    series.push({ from: new Date(group[0].timestamp * 1000).toISOString(), ...summary(group) })
  }
  return { period, memory_total_bytes: points.at(-1).memory?.total, overall: summary(points), series }
}

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const list = (description) => ({ type: 'array', items: { type: 'string' }, description })
const VPS = int('ID da VPS (veja em list_vps).')
const DOMAIN = str('Domínio, ex.: exemplo.com.')
const SITE = str('Domínio do site hospedado, ex.: exemplo.com (veja em list_websites).')
const PAGE = int('Página de resultados (padrão 1).')
const LINES = int('Quantas linhas recentes trazer (padrão 100).', { maximum: 1000 })
const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'ALIAS', 'MX', 'TXT', 'NS', 'SRV', 'CAA']
const RECORD_NAME = str('Nome do registro: @ para o próprio domínio, ou o subdomínio (ex.: www).')
const RECORD_TYPE = str('Tipo do registro.', { enum: RECORD_TYPES })
const TTL = int('TTL em segundos (vale para todos os valores do mesmo nome e tipo).')

/** [nome, descrição, propriedades, obrigatórios, execução, escrita: undefined | 'write' | 'destructive'] */
const DEFINITIONS = [
  // VPS
  ['list_vps', 'Lista as VPS da conta, com estado, IPs e recursos.', {}, [], async () =>
    (await api('/api/vps/v1/virtual-machines')).map(vpsView)],
  ['get_vps', 'Mostra os dados de uma VPS.', { vps_id: VPS }, ['vps_id'], async (a) => vpsView(await api(vpsPath(a)))],
  ['get_vps_metrics', 'Mostra o uso de CPU, memória, disco e tráfego de uma VPS.',
    { vps_id: VPS, period: str('Padrão: daily.', { enum: ['daily', 'weekly', 'monthly', '6months'] }) }, ['vps_id'], async (a) =>
      metricsView(await api(`/api/vps/v2/virtual-machines/${a.vps_id}/metrics`, { query: { period: a.period ?? 'daily' } }))],
  ['list_vps_actions', 'Lista as ações feitas em uma VPS (ligar, reiniciar, snapshot…) e se já terminaram.',
    { vps_id: VPS, page: PAGE }, ['vps_id'], async (a) => paged(await api(`${vpsPath(a)}/actions`, { query: { page: a.page } }))],
  ['list_vps_backups', 'Lista os backups automáticos de uma VPS (size em KB, restore_time em segundos).',
    { vps_id: VPS, page: PAGE }, ['vps_id'], async (a) => paged(await api(`${vpsPath(a)}/backups`, { query: { page: a.page } }))],
  ['get_vps_snapshot', 'Mostra o snapshot atual de uma VPS (erro 404 = não há snapshot).', { vps_id: VPS }, ['vps_id'],
    (a) => api(`${vpsPath(a)}/snapshot`)],
  ['start_vps', 'Liga uma VPS. A ação segue em segundo plano: acompanhe com list_vps_actions.', { vps_id: VPS }, ['vps_id'],
    (a) => api(`${vpsPath(a)}/start`, { method: 'POST' }), 'write'],
  ['stop_vps', 'Desliga uma VPS: tudo o que roda nela sai do ar até ligar de novo. Confirme com o usuário antes.', { vps_id: VPS }, ['vps_id'],
    (a) => api(`${vpsPath(a)}/stop`, { method: 'POST' }), 'destructive'],
  ['restart_vps', 'Reinicia uma VPS: os serviços ficam fora do ar por alguns instantes. Confirme com o usuário antes.', { vps_id: VPS }, ['vps_id'],
    (a) => api(`${vpsPath(a)}/restart`, { method: 'POST' }), 'destructive'],
  ['create_vps_snapshot', 'Cria um snapshot de uma VPS. SUBSTITUI o snapshot existente: veja get_vps_snapshot e confirme com o usuário antes.',
    { vps_id: VPS }, ['vps_id'], (a) => api(`${vpsPath(a)}/snapshot`, { method: 'POST' }), 'destructive'],
  ['list_firewalls', 'Lista os firewalls de VPS com as regras. is_synced falso = há regras ainda não aplicadas.', { page: PAGE }, [],
    async (a) => paged(await api('/api/vps/v1/firewall', { query: { page: a.page } }))],
  ['add_firewall_rule', 'Libera uma porta em um firewall. A regra só vale depois de sync_firewall.',
    {
      firewall_id: int('ID do firewall (veja em list_firewalls).'),
      protocol: str('Protocolo.', { enum: ['TCP', 'UDP', 'ICMP', 'ICMPv6', 'GRE', 'ESP', 'AH', 'any', 'SSH', 'HTTP', 'HTTPS', 'MySQL', 'PostgreSQL'] }),
      port: str('Porta ou faixa, ex.: 443 ou 8000:8100.'),
      source: str('IP ou faixa CIDR de origem, ou "any" para liberar para toda a internet.')
    }, ['firewall_id', 'protocol', 'port', 'source'], (a) =>
      api(`/api/vps/v1/firewall/${a.firewall_id}/rules`, {
        method: 'POST',
        body: { protocol: a.protocol, port: a.port, source: a.source === 'any' ? 'any' : 'custom', source_detail: a.source }
      }), 'write'],
  ['sync_firewall', 'Aplica as regras atuais do firewall em todas as VPS ligadas a ele.',
    { firewall_id: int('ID do firewall.') }, ['firewall_id'],
    (a) => api(`/api/vps/v1/firewall/${a.firewall_id}/sync`, { method: 'POST' }), 'destructive'],

  // Domínios e DNS
  ['list_domains', 'Lista os domínios da conta, com situação e vencimento.', {}, [], async () =>
    (await api('/api/domains/v1/portfolio')).map((d) => ({
      domain: d.domain, type: d.type, status: d.status, expires_at: d.expires_at, ...(d.verification ? { verification: d.verification } : {})
    }))],
  ['get_domain', 'Mostra um domínio: nameservers, bloqueio, privacidade e vencimento.', { domain: DOMAIN }, ['domain'],
    (a) => api(`/api/domains/v1/portfolio/${domainOf(a.domain)}`)],
  ['check_domain_availability', 'Verifica se um nome está livre para registro. Não compra nada.',
    { name: str('Nome sem a extensão, ex.: minhaloja.'), tlds: list('Extensões sem ponto, ex.: ["com", "com.br"].') }, ['name', 'tlds'],
    (a) => api('/api/domains/v1/availability', { method: 'POST', body: { domain: a.name, tlds: a.tlds.map((t) => t.replace(/^\./, '')) } })],
  ['list_dns_records', 'Lista os registros DNS de um domínio.', { domain: DOMAIN }, ['domain'], (a) => api(zonePath(a))],
  ['check_dns_propagation', 'Mostra se um registro DNS já se propagou pelo mundo.',
    { domain: str('Domínio ou subdomínio, ex.: www.exemplo.com.'), type: RECORD_TYPE }, ['domain', 'type'], async (a) => {
      const data = await api(`/api/dns/v1/propagation/${domainOf(a.domain)}/${a.type}`)
      return {
        authoritative: data.authoritative,
        propagated: `${data.vantage_points.filter((v) => v.is_propagated).length} de ${data.vantage_points.length}`,
        pending: data.vantage_points.filter((v) => !v.is_propagated).map((v) => ({ location: v.location, country: v.country, records: v.records }))
      }
    }],
  ['add_dns_record', 'Acrescenta um registro DNS, sem mexer nos que já existem.',
    { domain: DOMAIN, name: RECORD_NAME, type: RECORD_TYPE, content: str('Valor do registro (ex.: o IP, em um registro A).'), ttl: TTL },
    ['domain', 'name', 'type', 'content'], (a) =>
      api(`${zonePath(a)}/records`, { method: 'POST', body: { name: a.name, type: a.type, content: a.content, ttl: a.ttl } }), 'write'],
  ['update_dns_record', 'Troca o valor de um registro DNS. Pode tirar site ou e-mail do ar: confirme com o usuário antes.',
    { domain: DOMAIN, name: RECORD_NAME, type: RECORD_TYPE, content: str('Valor atual, como aparece em list_dns_records.'), new_content: str('Valor novo.'), ttl: TTL },
    ['domain', 'name', 'type', 'content', 'new_content'], (a) =>
      api(`${zonePath(a)}/records`, {
        method: 'PATCH', body: { name: a.name, type: a.type, content: a.content, new_content: a.new_content, ttl: a.ttl }
      }), 'destructive'],

  // Hospedagem
  ['list_websites', 'Lista os sites da hospedagem, com o tipo (WordPress, Node.js…) e a conta.',
    { search: str('Parte do domínio.'), page: PAGE }, [], async (a) =>
      paged(await api('/api/hosting/v1/websites', { query: { domain: a.search, page: a.page, per_page: 50 } }), (s) => ({
        domain: s.domain, type: s.website_type, enabled: s.is_enabled, account: s.username, root_directory: s.root_directory, created_at: s.created_at
      }))],
  ['get_website_ssl', 'Mostra a situação do certificado SSL de um site.', { domain: SITE }, ['domain'],
    async (a) => api(`${await sitePath(a)}/ssl/status`)],
  ['get_website_error_logs', 'Mostra as últimas linhas do log de erros de um site (PHP e servidor web).',
    { domain: SITE, limit: LINES }, ['domain'], async (a) => {
      const { logs } = await api(`${await sitePath(a)}/error-logs`, { query: { limit: a.limit ?? 100 } })
      return logs.join('\n') || 'Nenhum erro registrado.'
    }],
  ['list_node_builds', 'Lista os builds de um site Node.js.', { domain: SITE, page: PAGE }, ['domain'], async (a) =>
    paged(await api(`${await sitePath(a)}/nodejs/builds`, { query: { page: a.page, per_page: 20 } }))],
  ['get_node_build_logs', 'Mostra a saída de um build de um site Node.js.',
    { domain: SITE, build_id: str('uuid do build (veja em list_node_builds).') }, ['domain', 'build_id'], async (a) => {
      const { logs } = await api(`${await sitePath(a)}/nodejs/builds/${encodeURIComponent(a.build_id)}/logs`)
      const clean = logs.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
      // O erro de um build fica no fim.
      return clean.length > MAX_TEXT ? `[início cortado]\n${clean.slice(-MAX_TEXT + 100)}` : clean
    }],
  ['get_node_runtime_logs', 'Mostra o console de um site Node.js em execução.',
    {
      domain: SITE, period: str('Padrão: 1d.', { enum: ['1h', '3h', '6h', '12h', '1d', '1w', '1m'] }),
      level: str('Só deste nível.', { enum: ['ERROR', 'WARN', 'LOG', 'INFO', 'DEBUG', 'TRACE'] }), limit: LINES
    }, ['domain'], async (a) => {
      const { logs } = await api(`${await sitePath(a)}/nodejs/runtime-logs`, {
        query: { period: a.period ?? '1d', levels: a.level, limit: a.limit ?? 100 }
      })
      return logs.map((l) => `${l.timestamp} ${l.level} ${l.message}`).join('\n') || 'Nada registrado no período.'
    }],
  ['restart_node_app', 'Reinicia a aplicação Node.js de um site, sem novo build.', { domain: SITE }, ['domain'],
    async (a) => api(`${await sitePath(a)}/nodejs/server/restart`, { method: 'POST' }), 'destructive'],
  ['clear_website_cache', 'Limpa o cache de um site (servidor e CDN), para o conteúdo novo aparecer.', { domain: SITE }, ['domain'],
    async (a) => api(`${await sitePath(a)}/cache/clear`, { method: 'DELETE' }), 'write'],

  // Conta
  ['list_subscriptions', 'Lista as assinaturas da conta, com preço e próxima cobrança. Valores em centavos.', {}, [], async () =>
    (await api('/api/billing/v1/subscriptions')).map((s) => ({
      name: s.name, status: s.status, period: `${s.billing_period} ${s.billing_period_unit}`, currency: s.currency_code,
      total_price_cents: s.total_price, renewal_price_cents: s.renewal_price, auto_renew: s.is_auto_renewed,
      expires_at: s.expires_at, next_billing_at: s.next_billing_at
    }))]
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
        serverInfo: { name: 'osvacode-plugin-hostinger', version: VERSION }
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
