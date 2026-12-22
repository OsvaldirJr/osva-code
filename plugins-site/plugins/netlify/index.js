#!/usr/bin/env node
// Plugin da Netlify para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: NETLIFY_AUTH_TOKEN (e NETLIFY_SITE, opcional), preenchidos na tela de Plugins do app.
// O token fica só na memória e só vai para servidores da Netlify (API, logs de functions e logs de build).
// Nada além do protocolo sai no stdout.

import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.netlify.com/api/v1'
/** Os dois servidores de log que o CLI oficial da Netlify usa; a API pública não traz logs. */
const FUNCTION_LOGS = 'https://analytics.services.netlify.com/v2'
const BUILD_LOGS = 'https://socketeer.services.netlify.com/build/logs'
const TIMEOUT_MS = 30_000
const MAX_TEXT = 60_000
const MAX_FRAME = 10 * 1024 * 1024
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Falta o token da Netlify. O usuário deve criar um em https://app.netlify.com/user/applications#personal-access-tokens e colar em ' +
  'Plugins → Instalados → Netlify, no OsvaCode. Não peça o token ao usuário no chat.'

function getToken() {
  const token = (process.env.NETLIFY_AUTH_TOKEN || '').trim()
  if (!token) throw new Error(LOGIN_HELP)
  return token
}

// ---------------------------------------------------------------- API

function apiError(status, data) {
  const message = [data?.message, data?.msg, data?.error].find((v) => typeof v === 'string' && v) ?? 'sem detalhes'
  if (status === 401) return `A Netlify recusou o token (401): ${message}. Confira o token na tela de Plugins.`
  if (status === 403) return `Sem permissão na Netlify (403): ${message}`
  if (status === 404) return `Não encontrado na Netlify (404): ${message}`
  if (status === 429) return 'Limite de uso da API da Netlify atingido. Espere um minuto antes de tentar de novo.'
  return `A Netlify respondeu com erro ${status}: ${message}`
}

async function api(path, { method = 'GET', query, body, base = API } = {}) {
  const token = getToken()
  const url = new URL(base + path)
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
        'User-Agent': 'osvacode-plugin-netlify',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    raw = await res.text()
  } catch (err) {
    const unsure = method === 'GET' ? '' : ' A alteração pode ter sido feita: confira antes de repetir.'
    if (err.name === 'TimeoutError') throw new Error(`A Netlify demorou demais para responder.${unsure}`)
    if (err instanceof TypeError) throw new Error(`Não foi possível falar com a Netlify. Confira a internet.${unsure}`)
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

/**
 * Cliente WebSocket mínimo: manda uma mensagem e entrega os textos que chegam.
 * O app roda os plugins no Node 20 do Electron, que ainda não tem WebSocket pronto.
 */
function openSocket(address, first, { onText, onEnd }) {
  const req = request(address, {
    headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64') }
  })
  let socket
  let ended = false
  const end = (error) => {
    if (ended) return
    ended = true
    socket?.destroy()
    req.destroy()
    onEnd(error)
  }
  // Tudo o que o cliente envia vai mascarado, como o protocolo exige.
  const send = (opcode, data) => {
    const mask = randomBytes(4)
    const size = data.length < 126 ? Buffer.from([0x80 | data.length]) : Buffer.from([0x80 | 126, data.length >> 8, data.length & 255])
    socket.write(Buffer.concat([Buffer.from([0x80 | opcode]), size, mask, data.map((byte, i) => byte ^ mask[i % 4])]))
  }
  req.on('error', () => end(new Error('connection')))
  req.on('response', () => end(new Error('refused')))
  req.on('upgrade', (_res, opened, head) => {
    socket = opened
    let pending = head
    let parts = []
    const read = () => {
      while (!ended && pending.length >= 2) {
        const opcode = pending[0] & 15
        let size = pending[1] & 127
        let start = 2
        if (size === 126) {
          if (pending.length < 4) return
          size = pending.readUInt16BE(2)
          start = 4
        } else if (size === 127) {
          if (pending.length < 10) return
          size = Number(pending.readBigUInt64BE(2))
          start = 10
        }
        if (size > MAX_FRAME) return end(new Error('size'))
        if (pending.length < start + size) return
        const data = pending.subarray(start, start + size)
        const last = pending[0] & 0x80
        pending = pending.subarray(start + size)
        if (opcode === 8) return end()
        if (opcode === 9) send(10, data)
        if (opcode > 2) continue
        parts.push(data)
        if (last) {
          const text = Buffer.concat(parts).toString('utf8')
          parts = []
          onText(text)
        }
      }
    }
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk])
      read()
    })
    socket.on('error', () => end(new Error('connection')))
    socket.on('close', () => end())
    send(1, Buffer.from(first))
    read()
  })
  req.end()
  return () => end()
}

/** A Netlify repete o log inteiro e avisa no fim; num build em andamento, vale o que chegou até o prazo. */
function readBuildLog(siteId, deployId) {
  const token = getToken()
  return new Promise((resolve, reject) => {
    const lines = []
    let complete = false
    let quiet
    let close = () => {}
    const limit = setTimeout(() => close(), TIMEOUT_MS)
    // Depois da primeira linha, 5 s de silêncio já indicam que não vem mais nada por agora.
    const wait = (ms) => {
      clearTimeout(quiet)
      quiet = setTimeout(() => close(), ms)
    }
    wait(15_000)
    close = openSocket(BUILD_LOGS, JSON.stringify({ deploy_id: deployId, site_id: siteId, access_token: token }), {
      onText: (raw) => {
        let message
        try {
          message = JSON.parse(raw)
        } catch {
          return
        }
        const text = message?.log ?? message?.message
        if (typeof text === 'string') lines.push(text)
        complete = message?.type === 'report' && message.section === 'building'
        if (complete) close()
        else wait(5_000)
      },
      onEnd: (error) => {
        clearTimeout(limit)
        clearTimeout(quiet)
        if (error && !lines.length) reject(new Error('Não foi possível ler o log de build na Netlify. Veja o erro em get_deploy ou abra o deploy no painel.'))
        else resolve({ lines, complete })
      }
    })
  })
}

// ---------------------------------------------------------------- argumentos

/** A API aceita o ID ou o domínio do site no lugar do ID; um nome simples vira nome.netlify.app. */
const sitePath = (a) => {
  const raw = (a.site || process.env.NETLIFY_SITE || '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0]
  if (!raw) throw new Error('Informe "site" (veja em list_sites) ou defina o site padrão na tela de Plugins.')
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(raw)) throw new Error('"site" deve ser o nome, o domínio ou o ID do site.')
  const isId = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(raw)
  return `/sites/${isId || raw.includes('.') ? raw : `${raw}.netlify.app`}`
}
const getSite = (a) => api(sitePath(a))

const idOf = (value, what) => {
  const id = String(value).trim()
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) throw new Error(`"${what}" inválido: use o ID, como aparece na listagem.`)
  return id
}
const deployPath = (a) => `/deploys/${idOf(a.deploy_id, 'deploy_id')}`
const paging = (a) => ({ page: a.page ?? 1, per_page: a.limit ?? 20 })

async function zoneOf(a) {
  const domain = a.domain.trim().toLowerCase().replace(/\.$/, '')
  const zone = (await api('/dns_zones')).find((z) => z.name === domain)
  if (!zone) throw new Error(`O DNS de "${domain}" não é gerenciado pela Netlify. Veja em list_dns_zones.`)
  return { domain, path: `/dns_zones/${zone.id}/dns_records` }
}

// ---------------------------------------------------------------- resumo das respostas

const opt = (value) => value || undefined

/** Só campos escolhidos: o site completo traz a senha de acesso e o endereço secreto que dispara builds. */
const siteView = (s) => ({
  id: s.id, name: s.name, url: s.ssl_url || s.url, custom_domain: opt(s.custom_domain), team: s.account_slug, repo: opt(s.build_settings?.repo_path),
  branch: opt(s.build_settings?.repo_branch), updated_at: s.updated_at
})

const deployView = (d) => ({
  id: d.id, state: d.state, context: d.context, branch: opt(d.branch), commit: opt(d.commit_ref?.slice(0, 8)), title: opt(d.title), error: opt(d.error_message),
  locked: opt(d.locked), url: d.deploy_ssl_url || d.deploy_url, created_at: d.created_at, published_at: opt(d.published_at)
})

const submissionView = (s) => ({ id: s.id, created_at: s.created_at, data: s.data })
const recordView = (r) => ({ hostname: r.hostname, type: r.type, value: r.value, ttl: r.ttl, priority: r.priority ?? undefined, managed: opt(r.managed) })
/** Log grande demais perde o começo, nunca o fim: é lá que fica o erro. */
const tail = (text) => (text.length > MAX_TEXT - 500 ? `[começo cortado]\n${text.slice(500 - MAX_TEXT)}` : text)
const clean = (text) => String(text).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').trimEnd()

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const bool = (description) => ({ type: 'boolean', description })
const SITE = str('Nome, domínio ou ID do site (veja em list_sites). Vazio = o site padrão da tela de Plugins.')
const DEPLOY = str('ID do deploy (veja em list_deploys).')
const DOMAIN = str('Domínio, ex.: exemplo.com (veja em list_dns_zones).')
const LIMIT = int('Quantos itens trazer (padrão 20).', { maximum: 100 })
const PAGE = int('Página (padrão 1).')

/** [nome, descrição, propriedades, obrigatórios, execução, escrita: undefined | 'write' | 'destructive'] */
const DEFINITIONS = [
  ['get_me', 'Mostra qual conta da Netlify está conectada.', {}, [], async () => {
    const u = await api('/user')
    return { name: u.full_name, email: u.email, sites: u.site_count }
  }],
  ['list_teams', 'Lista os times da conta.', {}, [], async () =>
    (await api('/accounts')).map((t) => ({ slug: t.slug, name: t.name, plan: t.type_name }))],
  ['list_sites', 'Lista os sites.', { team: str('Só deste time (slug, veja em list_teams).'), search: str('Parte do nome.'), limit: LIMIT, page: PAGE }, [], async (a) =>
    (await api(a.team ? `/${encodeURIComponent(a.team)}/sites` : '/sites', { query: { ...paging(a), name: a.search } })).map(siteView)],
  ['get_site', 'Mostra um site: domínios, repositório, comando de build e o deploy publicado.', { site: SITE }, [], async (a) => {
    const s = await getSite(a)
    const b = s.build_settings ?? {}
    return {
      ...siteView(s), state: s.state, domain_aliases: s.domain_aliases, https: s.ssl, force_https: s.force_ssl, netlify_dns: s.managed_dns, build_command: opt(b.cmd),
      publish_directory: opt(b.dir), functions_directory: opt(b.functions_dir), builds_stopped: opt(b.stop_builds), admin_url: s.admin_url,
      published_deploy: s.published_deploy ? deployView(s.published_deploy) : undefined
    }
  }],
  ['list_deploys', 'Lista os deploys de um site, do mais novo para o mais antigo.',
    {
      site: SITE, production: bool('Só os de produção.'), branch: str('Só desta branch.'),
      state: str('Só neste estado.', { enum: ['enqueued', 'building', 'processing', 'ready', 'error'] }), limit: LIMIT, page: PAGE
    }, [], async (a) =>
      (await api(`${sitePath(a)}/deploys`, { query: { ...paging(a), production: a.production || undefined, branch: a.branch, state: a.state } })).map(deployView)],
  ['get_deploy', 'Mostra um deploy: estado, erro, commit e endereços.', { deploy_id: DEPLOY }, ['deploy_id'], async (a) => {
    const d = await api(deployPath(a))
    return { ...deployView(d), site: d.name, framework: opt(d.framework), commit_url: opt(d.commit_url), review_url: opt(d.review_url), admin_url: d.admin_url }
  }],
  ['get_build_log', 'Mostra o log do build de um deploy. Use para descobrir por que ele falhou.',
    { deploy_id: DEPLOY, lines: int('Quantas linhas finais trazer (padrão 200).', { maximum: 2000 }) }, ['deploy_id'], async (a) => {
      const d = await api(deployPath(a))
      const { lines, complete } = await readBuildLog(d.site_id, d.id)
      if (!lines.length) return 'A Netlify não devolveu log para este deploy. Deploys enviados prontos (pelo CLI ou arrastando a pasta) não têm build.'
      const text = tail(lines.map(clean).join('\n').split('\n').slice(-(a.lines ?? 200)).join('\n'))
      return complete ? text : `${text}\n\n[a Netlify não avisou o fim do log: o build pode estar em andamento]`
    }],
  ['list_functions', 'Lista as functions de um site.', { site: SITE }, [], async (a) => {
    const data = await api(`${sitePath(a)}/functions`)
    const groups = Array.isArray(data) ? data : [data]
    return groups.flatMap((g) => g?.functions ?? []).map((f) => ({ name: f.n ?? f.name, runtime: f.r, created_at: f.c }))
  }],
  ['get_function_logs', 'Mostra os logs recentes de uma function.',
    {
      site: SITE, function: str('Nome da function (veja em list_functions).'), minutes: int('Quantos minutos para trás (padrão 60).', { maximum: 10_080 }),
      limit: int('Quantas linhas recentes trazer (padrão 100).', { maximum: 500 })
    }, ['function'], async (a) => {
      const { id } = await getSite(a)
      const to = Date.now()
      const logs = []
      let cursor
      // Vem em páginas; 20 bastam para qualquer uso normal e impedem uma leitura sem fim.
      for (let page = 0; page < 20; page++) {
        const data = await api(`/sites/${id}/function_logs/${encodeURIComponent(a.function)}`, { base: FUNCTION_LOGS, query: { from: to - (a.minutes ?? 60) * 60_000, to, cursor } })
        logs.push(...(data?.logs ?? []))
        if (!data?.next || data.next === cursor) break
        cursor = data.next
      }
      if (!logs.length) return 'Nenhum log neste período.'
      return tail(logs.sort((x, y) => x.ts - y.ts).slice(-(a.limit ?? 100)).map((l) => `${new Date(l.ts).toISOString()} ${l.level || 'INFO'} ${clean(l.message)}`).join('\n'))
    }],
  ['list_env_vars', 'Lista os nomes das variáveis de ambiente de um site e onde valem. Os valores não são mostrados.', { site: SITE }, [], async (a) => {
    const s = await getSite(a)
    const vars = await api(`/accounts/${s.account_id}/env`, { query: { site_id: s.id } })
    return vars.map((v) => ({ key: v.key, secret: v.is_secret, scopes: v.scopes, contexts: v.values?.map((x) => x.context_parameter || x.context), updated_at: v.updated_at }))
  }],
  ['list_forms', 'Lista os formulários de um site.', { site: SITE }, [], async (a) =>
    (await api(`${sitePath(a)}/forms`)).map((f) => ({ id: f.id, name: f.name, paths: f.paths, submissions: f.submission_count }))],
  ['list_submissions', 'Lista as respostas de um formulário. Podem ter dados pessoais de quem preencheu.', { form_id: str('ID do formulário (veja em list_forms).'), limit: LIMIT, page: PAGE }, ['form_id'],
    async (a) => (await api(`/forms/${idOf(a.form_id, 'form_id')}/submissions`, { query: paging(a) })).map(submissionView)],
  ['get_certificate', 'Mostra o certificado HTTPS de um site e quando vence.', { site: SITE }, [], async (a) => {
    const c = await api(`${sitePath(a)}/ssl`)
    return c ? { state: c.state, domains: c.domains, expires_at: c.expires_at } : 'Este site não tem certificado.'
  }],
  ['list_dns_zones', 'Lista os domínios com DNS na Netlify.', {}, [], async () =>
    (await api('/dns_zones')).map((z) => ({ domain: z.name, team: z.account_slug, nameservers: z.dns_servers }))],
  ['list_dns_records', 'Lista os registros DNS de um domínio.', { domain: DOMAIN }, ['domain'], async (a) => (await api((await zoneOf(a)).path)).map(recordView)],
  ['trigger_build', 'Inicia um build. Sem "branch", ou com a branch principal, PUBLICA EM PRODUÇÃO quando termina. Confirme com o usuário.',
    { site: SITE, branch: str('Branch (vazio = a de produção).'), clear_cache: bool('Limpar o cache de build antes.') }, [], async (a) => {
      const b = await api(`${sitePath(a)}/builds`, { method: 'POST', query: { branch: a.branch, clear_cache: a.clear_cache || undefined } })
      return { result: 'Build iniciado. Acompanhe com get_deploy.', deploy_id: b.deploy_id, error: opt(b.error) }
    }, 'destructive'],
  ['cancel_deploy', 'Cancela um deploy que ainda está em andamento.', { deploy_id: DEPLOY }, ['deploy_id'], async (a) => deployView(await api(`${deployPath(a)}/cancel`, { method: 'POST' })), 'destructive'],
  ['publish_deploy', 'Coloca em produção um deploy que já existe. Serve para voltar a uma versão anterior. Muda o site no ar: confirme com o usuário.',
    { deploy_id: DEPLOY }, ['deploy_id'], async (a) => {
      const d = await api(deployPath(a))
      return deployView(await api(`/sites/${d.site_id}/deploys/${d.id}/restore`, { method: 'POST' }))
    }, 'destructive'],
  ['set_auto_publish', 'Trava a produção em um deploy, para os próximos não irem ao ar sozinhos, ou destrava. Travar um deploy que não está publicado também o publica.',
    { deploy_id: DEPLOY, enabled: bool('true = publicar sozinho (destrava); false = travar neste deploy.') }, ['deploy_id', 'enabled'],
    async (a) => deployView(await api(`${deployPath(a)}/${a.enabled ? 'unlock' : 'lock'}`, { method: 'POST' })), 'destructive'],
  ['purge_cache', 'Limpa o cache da CDN de um site.', { site: SITE, tags: { type: 'array', items: { type: 'string' }, description: 'Só estas cache tags (vazio = tudo).' } }, [], async (a) => {
    const { id } = await getSite(a)
    await api('/purge', { method: 'POST', body: { site_id: id, ...(a.tags?.length ? { cache_tags: a.tags } : {}) } })
    return 'Limpeza do cache pedida. Leva alguns segundos.'
  }, 'write'],
  ['add_dns_record', 'Cria um registro DNS em um domínio da Netlify. Não altera nem apaga os que existem.',
    {
      domain: DOMAIN, type: str('Tipo.', { enum: ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'] }), name: str('Subdomínio, ex.: www. Use @ para o próprio domínio.'),
      value: str('Valor do registro.'), ttl: int('Segundos (padrão 3600).', { minimum: 60, maximum: 86_400 }), priority: { type: 'integer', minimum: 0, maximum: 65_535, description: 'Prioridade, obrigatória em MX.' }
    }, ['domain', 'type', 'name', 'value'], async (a) => {
      if (a.type === 'MX' && a.priority === undefined) throw new Error('Registros MX precisam de "priority".')
      const { domain, path } = await zoneOf(a)
      const name = a.name.trim().toLowerCase().replace(/\.$/, '')
      const hostname = name === '@' || name === domain ? domain : name.endsWith(`.${domain}`) ? name : `${name}.${domain}`
      return recordView(await api(path, { method: 'POST', body: { type: a.type, hostname, value: a.value, ttl: a.ttl ?? 3600, priority: a.type === 'MX' ? a.priority : undefined } }))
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
        serverInfo: { name: 'osvacode-plugin-netlify', version: VERSION }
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
