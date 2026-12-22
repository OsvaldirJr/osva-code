// Site de plugins do OsvaCode.
// - GET /plugins (e /plugins.json): catálogo no formato que o app lê (src/main/plugins.ts).
// - Página pública em / com busca e formulário de envio.
// - Envios ficam pendentes até o admin aprovar em /admin (ADMIN_TOKEN).
// Sem dependências: só módulos do Node.

import { createServer } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 8788)
const HOST = process.env.HOST || '127.0.0.1'
const DATA_DIR = process.env.DATA_DIR || join(ROOT, 'data')
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || ''
const TRUST_PROXY = process.env.TRUST_PROXY !== '0'
const STORE_FILE = join(DATA_DIR, 'store.json')

const MAX_BODY = 64 * 1024 // cabe a logo em base64
const MAX_LOGO = 44_000 // caracteres da data URI: cerca de 32 KB de imagem. O app usa o mesmo limite.
const SUBMIT_LIMIT = 5 // envios por IP
const SUBMIT_WINDOW_MS = 60 * 60 * 1000 // por hora

export const CATEGORIES = ['Desenvolvimento', 'Dados', 'Produtividade', 'Design', 'Integrações', 'Outros']
/** O que um plugin fornece ao app além das ferramentas (`provides`); o resto é ignorado. */
const CAPABILITIES = ['workItems']
const KNOWN_COMMANDS = new Set(['npx', 'node', 'uvx', 'uv', 'python', 'python3', 'bunx', 'pnpm', 'deno', 'docker'])

// ---------------------------------------------------------------- armazenamento

/**
 * store.json:
 * { plugins: { [id]: Plugin }, submissions: Submission[] }
 * Plugin = manifesto + downloads, createdAt, updatedAt, editKeyHash, contact
 * Submission = { sid, status: 'pending'|'approved'|'rejected', kind: 'new'|'update',
 *                receivedAt, decidedAt?, reason?, plugin, editKeyHash?, contact? }
 */
function loadStore() {
  mkdirSync(DATA_DIR, { recursive: true })
  if (!existsSync(STORE_FILE)) return { plugins: {}, submissions: [] }
  try {
    const data = JSON.parse(readFileSync(STORE_FILE, 'utf8'))
    return {
      plugins: data && typeof data.plugins === 'object' && data.plugins ? data.plugins : {},
      submissions: Array.isArray(data?.submissions) ? data.submissions : []
    }
  } catch (err) {
    console.error('store.json ilegível; abortando para não sobrescrever:', err.message)
    process.exit(1)
  }
}

const store = loadStore()

function saveStore() {
  // Gravação atômica: escreve no .tmp e troca, para não corromper se o processo cair.
  const tmp = `${STORE_FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
  renameSync(tmp, STORE_FILE)
}

// ---------------------------------------------------------------- validação

const ID_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,20})?$/
const COMMAND_RE = /^[A-Za-z0-9._@:/\\-]{1,100}$/
const LOGO_RE = /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max + 1) : ''
}

function httpsUrl(value) {
  const raw = text(value, 300)
  if (!raw) return ''
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

/** Valida o corpo de um envio. Retorna { plugin, contact } ou { error }. */
function validateSubmission(body) {
  if (!body || typeof body !== 'object') return { error: 'Envio vazio.' }

  const id = text(body.id, 40).toLowerCase()
  if (!ID_RE.test(id)) {
    return { error: 'O id deve ter de 2 a 40 caracteres: letras minúsculas, números e hífen (ex.: meu-plugin).' }
  }
  const name = text(body.name, 60)
  if (name.length < 2 || name.length > 60) return { error: 'O nome deve ter de 2 a 60 caracteres.' }
  const description = text(body.description, 500)
  if (description.length < 10 || description.length > 500) {
    return { error: 'A descrição deve ter de 10 a 500 caracteres.' }
  }
  const version = text(body.version, 30) || '1.0.0'
  if (!VERSION_RE.test(version)) return { error: 'A versão deve seguir o formato 1.2.3.' }
  const author = text(body.author, 60)
  if (author.length < 2 || author.length > 60) return { error: 'Informe o autor (2 a 60 caracteres).' }
  const category = text(body.category, 30)
  if (!CATEGORIES.includes(category)) return { error: 'Escolha uma categoria da lista.' }

  const homepage = httpsUrl(body.homepage)
  if (homepage === null) return { error: 'A página do projeto precisa ser um endereço https://.' }

  // A logo vai embutida (data URI): ninguém baixa imagem de servidor de terceiros.
  const logo = typeof body.logo === 'string' ? body.logo.trim() : ''
  if (logo.length > MAX_LOGO) return { error: 'A logo deve ter no máximo 32 KB.' }
  if (logo && !LOGO_RE.test(logo)) return { error: 'A logo deve ser uma imagem PNG, JPG, WebP ou SVG.' }

  const mcpRaw = body.mcp && typeof body.mcp === 'object' ? body.mcp : null
  const command = text(mcpRaw?.command, 100)
  if (!COMMAND_RE.test(command)) {
    return { error: 'Informe o comando do servidor MCP (ex.: npx), sem espaços nem símbolos de shell.' }
  }
  const argsRaw = Array.isArray(mcpRaw?.args) ? mcpRaw.args : []
  if (argsRaw.length > 20) return { error: 'No máximo 20 argumentos.' }
  const args = []
  for (const arg of argsRaw) {
    if (typeof arg !== 'string' || arg.length > 300 || /[\r\n\0]/.test(arg)) {
      return { error: 'Cada argumento deve ser um texto de uma linha com até 300 caracteres.' }
    }
    if (arg.trim()) args.push(arg.trim())
  }

  const settingsResult = validateSettings(body.settings)
  if (settingsResult.error) return { error: settingsResult.error }
  const settings = settingsResult.settings
  const provides = [...new Set(Array.isArray(body.provides) ? body.provides : [])].filter((item) => CAPABILITIES.includes(item))

  const contactRaw = text(body.contact, 200)
  if (contactRaw && !EMAIL_RE.test(contactRaw)) return { error: 'O e-mail de contato parece inválido.' }

  const plugin = {
    id,
    name,
    description,
    version,
    author,
    category,
    ...(homepage ? { homepage } : {}),
    ...(logo ? { logo } : {}),
    mcp: { command, args },
    ...(settings.length > 0 ? { settings } : {}),
    ...(provides.length > 0 ? { provides } : {})
  }
  return { plugin, contact: contactRaw || undefined }
}

const SETTING_KEY_RE = /^[A-Z][A-Z0-9_]{1,59}$/
// Variáveis que mudam como o processo roda: não podem virar campo de plugin.
const RESERVED_KEYS = new Set(['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE', 'OSVACODE_DATA_DIR'])

/**
 * Campos que o app pede ao usuário (token, ids…); viram variáveis de ambiente do MCP.
 * `required` faz o app só ligar o plugin depois de preenchido.
 */
function validateSettings(raw) {
  if (raw === undefined || raw === null) return { settings: [] }
  if (!Array.isArray(raw)) return { error: 'Os campos de configuração devem ser uma lista.' }
  if (raw.length > 10) return { error: 'No máximo 10 campos de configuração.' }
  const settings = []
  const seen = new Set()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return { error: 'Campo de configuração inválido.' }
    const key = text(entry.key, 60)
    if (!SETTING_KEY_RE.test(key) || RESERVED_KEYS.has(key)) {
      return { error: `Nome de variável inválido em configuração: "${key}" (use MAIÚSCULAS e _, ex.: MEU_TOKEN).` }
    }
    if (seen.has(key)) return { error: `Campo de configuração repetido: ${key}.` }
    seen.add(key)
    const label = text(entry.label, 80) || key
    const placeholder = text(entry.placeholder, 80)
    const help = text(entry.help, 300)
    settings.push({
      key,
      label: label.slice(0, 80),
      ...(entry.secret === true ? { secret: true } : {}),
      ...(entry.required === true ? { required: true } : {}),
      ...(placeholder ? { placeholder: placeholder.slice(0, 80) } : {}),
      ...(help ? { help: help.slice(0, 300) } : {})
    })
  }
  return { settings }
}

// ---------------------------------------------------------------- utilidades HTTP

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
}

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body)
  const payload = isJson ? JSON.stringify(body) : body
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    ...headers
  })
  res.end(payload)
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const forwarded = req.headers['x-forwarded-for']
    if (typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0].trim()
  }
  return req.socket.remoteAddress || 'desconhecido'
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Envio grande demais.'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
      } catch {
        reject(Object.assign(new Error('JSON inválido.'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

const sha256 = (value) => createHash('sha256').update(value).digest()
const sha256Hex = (value) => createHash('sha256').update(value).digest('hex')

function safeEqual(a, b) {
  // Compara os hashes para ter tamanho fixo e tempo constante.
  return timingSafeEqual(sha256(a), sha256(b))
}

function isAdmin(req) {
  if (!ADMIN_TOKEN) return false
  const header = req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  return token.length > 0 && safeEqual(token, ADMIN_TOKEN)
}

const submitHits = new Map()
function allowSubmit(ip) {
  const now = Date.now()
  const recent = (submitHits.get(ip) || []).filter((t) => now - t < SUBMIT_WINDOW_MS)
  if (recent.length >= SUBMIT_LIMIT) {
    submitHits.set(ip, recent)
    return false
  }
  recent.push(now)
  submitHits.set(ip, recent)
  return true
}
setInterval(() => {
  const now = Date.now()
  for (const [ip, hits] of submitHits) {
    if (hits.every((t) => now - t >= SUBMIT_WINDOW_MS)) submitHits.delete(ip)
  }
}, 10 * 60 * 1000).unref()

// ---------------------------------------------------------------- visões dos dados

/** Formato que o app OsvaCode lê (PluginItem). */
function manifest(plugin) {
  return {
    id: plugin.id,
    name: plugin.name,
    description: plugin.description,
    version: plugin.version,
    author: plugin.author,
    category: plugin.category,
    ...(plugin.logo ? { logo: plugin.logo } : {}),
    mcp: { command: plugin.mcp.command, args: plugin.mcp.args },
    ...(Array.isArray(plugin.settings) && plugin.settings.length > 0 ? { settings: plugin.settings } : {}),
    ...(Array.isArray(plugin.provides) && plugin.provides.length > 0 ? { provides: plugin.provides } : {})
  }
}

/** O que a página pública mostra (sem contato nem hash da chave). */
function publicView(plugin) {
  return {
    ...manifest(plugin),
    ...(plugin.homepage ? { homepage: plugin.homepage } : {}),
    downloads: plugin.downloads || 0,
    createdAt: plugin.createdAt,
    updatedAt: plugin.updatedAt
  }
}

function approvedList() {
  return Object.values(store.plugins).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

function submissionView(sub) {
  const { editKeyHash, ...rest } = sub
  return {
    ...rest,
    knownCommand: KNOWN_COMMANDS.has(sub.plugin.mcp.command),
    current: sub.kind === 'update' && store.plugins[sub.plugin.id] ? manifest(store.plugins[sub.plugin.id]) : null
  }
}

// ---------------------------------------------------------------- arquivos estáticos

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/admin': ['admin.html', 'text/html; charset=utf-8'],
  '/google': ['google.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml']
}

function serveStatic(res, pathname) {
  const entry = STATIC[pathname]
  if (!entry) return false
  try {
    const body = readFileSync(join(ROOT, 'public', entry[0]))
    send(res, 200, body, { 'Content-Type': entry[1], 'Cache-Control': 'no-cache' })
  } catch {
    send(res, 404, { error: 'Arquivo não encontrado.' })
  }
  return true
}

// Pacotes dos plugins do próprio OsvaCode (npm pack), que o npx baixa pela URL.
// Cada versão tem o seu arquivo e nunca muda, por isso o cache longo.
const PACKAGE_RE = /^\/pacotes\/([a-z0-9][a-z0-9-]*-\d+\.\d+\.\d+\.tgz)$/

function servePackage(res, pathname) {
  const match = PACKAGE_RE.exec(pathname)
  if (!match) return false
  const file = join(ROOT, 'public', 'pacotes', match[1])
  if (!existsSync(file)) return false
  send(res, 200, readFileSync(file), {
    'Content-Type': 'application/gzip',
    'Cache-Control': 'public, max-age=31536000, immutable'
  })
  return true
}

// ---------------------------------------------------------------- rotas

async function handle(req, res) {
  const url = new URL(req.url || '/', 'http://localhost')
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const method = req.method || 'GET'

  // Catálogo lido pelo app: CORS aberto, só leitura.
  if (method === 'GET' && (path === '/plugins' || path === '/plugins.json')) {
    return send(res, 200, { plugins: approvedList().map(manifest) }, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=60'
    })
  }

  if (method === 'GET' && path === '/health') {
    return send(res, 200, { ok: true, plugins: Object.keys(store.plugins).length })
  }

  // Download do manifesto de um plugin (conta como download).
  const manifestMatch = /^\/plugins\/([a-z0-9-]{2,40})\.json$/.exec(path)
  if (method === 'GET' && manifestMatch) {
    const plugin = store.plugins[manifestMatch[1]]
    if (!plugin) return send(res, 404, { error: 'Plugin não encontrado.' })
    plugin.downloads = (plugin.downloads || 0) + 1
    saveStore()
    return send(res, 200, JSON.stringify(manifest(plugin), null, 2), {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${plugin.id}.osvaplugin.json"`,
      'Access-Control-Allow-Origin': '*'
    })
  }

  if (method === 'GET' && path === '/api/catalog') {
    return send(res, 200, { categories: CATEGORIES, plugins: approvedList().map(publicView) })
  }

  if (method === 'POST' && path === '/api/submissions') {
    if (!allowSubmit(clientIp(req))) {
      return send(res, 429, { error: 'Muitos envios seguidos. Tente de novo em uma hora.' })
    }
    const body = await readJson(req)
    const result = validateSubmission(body)
    if (result.error) return send(res, 400, { error: result.error })
    const { plugin, contact } = result
    const editKey = text(body.editKey, 100)

    if (store.submissions.some((s) => s.status === 'pending' && s.plugin.id === plugin.id)) {
      return send(res, 409, { error: 'Já existe um envio com esse id aguardando revisão.' })
    }

    const existing = store.plugins[plugin.id]
    const sub = {
      sid: randomBytes(8).toString('hex'),
      status: 'pending',
      kind: existing ? 'update' : 'new',
      receivedAt: new Date().toISOString(),
      plugin,
      ...(contact ? { contact } : {})
    }
    let newKey
    if (existing) {
      if (!editKey || sha256Hex(editKey) !== existing.editKeyHash) {
        return send(res, 403, {
          error: 'Esse id já está publicado. Para enviar uma nova versão, informe a chave de edição recebida na primeira publicação.'
        })
      }
    } else {
      newKey = randomBytes(18).toString('base64url')
      sub.editKeyHash = sha256Hex(newKey)
    }
    store.submissions.push(sub)
    saveStore()
    return send(res, 201, {
      ok: true,
      sid: sub.sid,
      status: 'pending',
      kind: sub.kind,
      ...(newKey ? { editKey: newKey } : {})
    })
  }

  // ------------------------------------------------ admin
  if (path.startsWith('/api/admin/')) {
    if (!ADMIN_TOKEN) return send(res, 503, { error: 'Admin desligado: defina ADMIN_TOKEN no servidor.' })
    if (!isAdmin(req)) return send(res, 401, { error: 'Token de admin inválido.' })

    if (method === 'GET' && path === '/api/admin/submissions') {
      const pending = store.submissions.filter((s) => s.status === 'pending').map(submissionView)
      const recent = store.submissions
        .filter((s) => s.status !== 'pending')
        .slice(-30)
        .reverse()
        .map(submissionView)
      const plugins = approvedList().map((p) => ({ ...publicView(p), contact: p.contact }))
      return send(res, 200, { pending, recent, plugins })
    }

    const decide = /^\/api\/admin\/submissions\/([a-f0-9]{16})\/(approve|reject)$/.exec(path)
    if (method === 'POST' && decide) {
      const sub = store.submissions.find((s) => s.sid === decide[1])
      if (!sub) return send(res, 404, { error: 'Envio não encontrado.' })
      if (sub.status !== 'pending') return send(res, 409, { error: 'Esse envio já foi decidido.' })
      const body = await readJson(req)
      const now = new Date().toISOString()
      if (decide[2] === 'reject') {
        sub.status = 'rejected'
        sub.reason = text(body.reason, 300) || undefined
      } else {
        const previous = store.plugins[sub.plugin.id]
        if (sub.kind === 'new' && previous) {
          return send(res, 409, { error: 'Outro plugin com esse id foi publicado antes. Recuse este envio.' })
        }
        store.plugins[sub.plugin.id] = {
          ...sub.plugin,
          downloads: previous?.downloads || 0,
          createdAt: previous?.createdAt || now,
          updatedAt: now,
          editKeyHash: previous?.editKeyHash || sub.editKeyHash,
          ...(sub.contact || previous?.contact ? { contact: sub.contact || previous.contact } : {})
        }
        sub.status = 'approved'
      }
      sub.decidedAt = now
      delete sub.editKeyHash
      saveStore()
      return send(res, 200, { ok: true })
    }

    const remove = /^\/api\/admin\/plugins\/([a-z0-9-]{2,40})$/.exec(path)
    if (method === 'DELETE' && remove) {
      if (!store.plugins[remove[1]]) return send(res, 404, { error: 'Plugin não encontrado.' })
      delete store.plugins[remove[1]]
      saveStore()
      return send(res, 200, { ok: true })
    }

    return send(res, 404, { error: 'Rota de admin desconhecida.' })
  }

  if (method === 'OPTIONS' && (path === '/plugins' || path === '/plugins.json')) {
    return send(res, 204, '', {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Allow-Headers': 'Accept'
    })
  }

  if (method === 'GET' && (serveStatic(res, path) || servePackage(res, path))) return
  return send(res, 404, { error: 'Não encontrado.' })
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err && err.status ? err.status : 500
    if (status === 500) console.error(err)
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Erro interno.' : err.message })
  })
})

server.listen(PORT, HOST, () => {
  console.log(`Site de plugins do OsvaCode em http://${HOST}:${PORT}`)
  if (!ADMIN_TOKEN) console.log('Aviso: ADMIN_TOKEN não definido, a página /admin fica desligada.')
})
