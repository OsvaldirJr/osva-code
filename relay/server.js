// @ts-check
// Relay do OsvaCode: endereço fixo para acessar um computador de qualquer lugar.
//
// - O OsvaCode do computador (host) abre /host e se registra com um ID fixo de 9 dígitos
//   e um segredo. O primeiro registro de um ID guarda o hash do segredo; depois, só quem
//   tem o mesmo segredo usa aquele ID.
// - Quem quer acessar (celular ou outro desktop) abre /connect?id=<ID>. O relay avisa o
//   host ('incoming'), o host abre /accept para aquele acesso e o relay passa a repassar
//   os quadros nos dois sentidos.
// - Tudo o que passa depois disso é cifrado de ponta a ponta pelo OsvaCode (NaCl): o relay
//   não vê o token de acesso, as chaves nem as conversas. Ver src/shared/remote.ts.
// - Com BILLING=1, só entra computador com o código de uma assinatura paga no endereço:
//   /<código>/host. Quem acessa (/connect) não precisa de código. Ver billing.js.
//
// Configuração por variáveis de ambiente (veja o README.md desta pasta).

import { createServer } from 'node:http'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer, WebSocket } from 'ws'
import { createBilling } from './billing.js'
import { createTeamHub } from './team.js'
import { createWatchHub } from './watch.js'

const PORT = Number(process.env.PORT || 8787)
/** Por padrão só escuta localmente: o Caddy/Nginx na frente cuida do HTTPS. */
const HOST = process.env.HOST || '127.0.0.1'
const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), 'data')
/** Atrás de proxy, o IP real vem no X-Forwarded-For. Use TRUST_PROXY=0 sem proxy. */
const TRUST_PROXY = process.env.TRUST_PROXY !== '0'
/** IDs sem aparecer há mais tempo que isso são esquecidos (dias). */
const FORGET_AFTER_DAYS = Number(process.env.FORGET_AFTER_DAYS || 365)

const PROTOCOL_VERSION = 1
const MAX_PAYLOAD = 16 * 1024 * 1024
const FIRST_FRAME_TIMEOUT_MS = 10_000
const ACCEPT_TIMEOUT_MS = 15_000
const HEARTBEAT_MS = 30_000
const MAX_CLIENTS_PER_HOST = 16
const MAX_BUFFERED_FRAMES = 64
/** Tentativas de acesso por IP por minuto (o token tem 80 bits: chutar é inviável mesmo sem limite). */
const CONNECT_PER_MINUTE = 30
const REGISTER_PER_MINUTE = 20
/** Conexões /team (equipe) por IP por minuto. */
const TEAM_PER_MINUTE = 20
/** Quadro máximo do /team: recados pequenos e cifrados. */
const TEAM_MAX_FRAME = 32 * 1024
/** Conexões /watch (sessão compartilhada) por IP por minuto. */
const WATCH_PER_MINUTE = 30
/** Quadro máximo do /watch: a caixa vai até 256 KB, mais o envelope JSON. */
const WATCH_MAX_FRAME = 260 * 1024

const UNPAID_MESSAGE = 'A assinatura do relay deste computador não está em dia. O dono precisa regularizar a assinatura.'
const OFFLINE_MESSAGE = 'O computador está desligado, sem internet ou com o OsvaCode fechado.'

// ---------------------------------------------------------------------------
// Registro dos IDs (hash do segredo de cada computador)
// ---------------------------------------------------------------------------

/** @typedef {{ hash: string, createdAt: number, lastSeenAt: number }} Registration */

const registryFile = join(DATA_DIR, 'hosts.json')
/** @type {Map<string, Registration>} */
const registry = new Map()
let saveTimer = /** @type {NodeJS.Timeout | null} */ (null)

function loadRegistry() {
  mkdirSync(DATA_DIR, { recursive: true })
  if (!existsSync(registryFile)) return
  const raw = JSON.parse(readFileSync(registryFile, 'utf8'))
  const cutoff = Date.now() - FORGET_AFTER_DAYS * 86_400_000
  for (const [id, item] of Object.entries(raw)) {
    if (typeof item?.hash !== 'string' || typeof item?.lastSeenAt !== 'number') continue
    if (item.lastSeenAt < cutoff) continue
    registry.set(id, { hash: item.hash, createdAt: item.createdAt ?? item.lastSeenAt, lastSeenAt: item.lastSeenAt })
  }
}

function saveRegistrySoon() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    const temp = `${registryFile}.tmp`
    writeFileSync(temp, JSON.stringify(Object.fromEntries(registry), null, 2), { mode: 0o600 })
    renameSync(temp, registryFile)
  }, 1_000)
}

/** @param {string} secret */
function hashSecret(secret) {
  return createHash('sha256').update(`osvacode-relay-v1:${secret}`).digest('hex')
}

/** @param {string} a @param {string} b */
function sameHash(a, b) {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  return left.length === right.length && timingSafeEqual(left, right)
}

// ---------------------------------------------------------------------------
// Estado em memória
// ---------------------------------------------------------------------------

/**
 * @typedef {{ client: WebSocket, buffer: Array<{ data: import('ws').RawData, isBinary: boolean }>, timer: NodeJS.Timeout, address: string }} PendingClient
 * @typedef {{ control: WebSocket, pending: Map<string, PendingClient>, clients: Set<WebSocket>, code: string }} OnlineHost
 */

/** @type {Map<string, OnlineHost>} */
const online = new Map()
/** @type {Map<string, number[]>} */
const attempts = new Map()

/** Limite simples por IP e por tipo de pedido, em janela de 1 minuto. */
function rateLimited(/** @type {string} */ key, /** @type {number} */ max) {
  const now = Date.now()
  const list = (attempts.get(key) ?? []).filter((at) => now - at < 60_000)
  list.push(now)
  attempts.set(key, list)
  return list.length > max
}

setInterval(() => {
  const now = Date.now()
  for (const [key, list] of attempts) {
    if (list.every((at) => now - at >= 60_000)) attempts.delete(key)
  }
}, 60_000).unref()

/** @param {import('node:http').IncomingMessage} request */
function clientAddress(request) {
  const forwarded = request.headers['x-forwarded-for']
  if (TRUST_PROXY && typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim()
  return request.socket.remoteAddress ?? ''
}

/** @param {WebSocket} ws @param {unknown} frame */
function sendJson(ws, frame) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame))
}

/** Fecha com um código que o WebSocket aceita repassar. @param {WebSocket} ws @param {number} code @param {string} reason */
function closeWith(ws, code, reason) {
  const safe = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000
  try {
    ws.close(safe, reason.slice(0, 120))
  } catch {
    // já fechado
  }
  setTimeout(() => ws.terminate(), 2_000).unref()
}

/** Primeiro quadro JSON de uma conexão, com tempo-limite. @param {WebSocket} ws */
function firstFrame(ws) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), FIRST_FRAME_TIMEOUT_MS)
    ws.once('message', (data, isBinary) => {
      clearTimeout(timer)
      if (isBinary) return resolve(null)
      try {
        resolve(JSON.parse(data.toString()))
      } catch {
        resolve(null)
      }
    })
    ws.once('close', () => {
      clearTimeout(timer)
      resolve(null)
    })
  })
}

/** @param {unknown} frame @returns {frame is { id: string, secret: string, v: number }} */
function validHostFrame(frame) {
  if (!frame || typeof frame !== 'object') return false
  const value = /** @type {Record<string, unknown>} */ (frame)
  return (
    typeof value.id === 'string' &&
    /^[1-9]\d{8}$/.test(value.id) &&
    typeof value.secret === 'string' &&
    value.secret.length >= 32 &&
    value.secret.length <= 256
  )
}

// ---------------------------------------------------------------------------
// /host: conexão de controle do computador
// ---------------------------------------------------------------------------

/** @param {WebSocket} ws @param {string} address @param {string} code código da assinatura, do endereço */
async function handleHost(ws, address, code) {
  if (rateLimited(`register:${address}`, REGISTER_PER_MINUTE)) {
    sendJson(ws, { t: 'error', code: 'invalid', message: 'Tentativas demais. Espere um minuto.' })
    return closeWith(ws, 4429, 'rate')
  }
  const frame = await firstFrame(ws)
  if (!validHostFrame(frame) || /** @type {any} */ (frame).t !== 'register') {
    sendJson(ws, { t: 'error', code: 'invalid', message: 'Registro inválido.' })
    return closeWith(ws, 4400, 'invalid')
  }
  if (frame.v !== PROTOCOL_VERSION) {
    sendJson(ws, { t: 'error', code: 'version', message: 'Versão do relay diferente. Atualize o OsvaCode ou o relay.' })
    return closeWith(ws, 4400, 'version')
  }
  const hash = hashSecret(frame.secret)
  const known = registry.get(frame.id)
  if (known && !sameHash(known.hash, hash)) {
    sendJson(ws, { t: 'error', code: 'id-taken', message: 'Este ID já pertence a outro computador neste relay.' })
    return closeWith(ws, 4409, 'id-taken')
  }
  // o próprio computador reconectando não conta duas vezes no limite
  const reconnecting = online.get(frame.id)?.code === billing.plainCode(code) && billing.allowed(code)
  const refusal = reconnecting ? null : billing.refusal(code)
  if (refusal) {
    // Apps antigos não conhecem 'payment' e tentariam para sempre sem explicar; 'version' eles mostram.
    sendJson(ws, { t: 'error', code: /** @type {any} */ (frame).billing === true ? 'payment' : 'version', message: refusal })
    return closeWith(ws, 4402, 'payment')
  }
  const now = Date.now()
  registry.set(frame.id, { hash, createdAt: known?.createdAt ?? now, lastSeenAt: now })
  saveRegistrySoon()
  unpaidHosts.delete(frame.id)

  const previous = online.get(frame.id)
  if (previous) {
    // o mesmo computador reconectou (rede caiu e voltou): a conexão nova vale
    sendJson(previous.control, { t: 'error', code: 'replaced', message: 'Outra conexão deste computador assumiu.' })
    closeWith(previous.control, 4001, 'replaced')
  }
  /** @type {OnlineHost} */
  const entry = { control: ws, pending: previous?.pending ?? new Map(), clients: previous?.clients ?? new Set(), code: billing.plainCode(code) }
  online.set(frame.id, entry)
  sendJson(ws, { t: 'registered', id: frame.id })
  log('host online', frame.id, address)

  const id = frame.id
  ws.on('message', () => {
    // o controle não recebe nada depois do registro; ignorado
  })
  ws.on('close', () => {
    if (online.get(id)?.control !== ws) return
    online.delete(id)
    const registration = registry.get(id)
    if (registration) {
      registration.lastSeenAt = Date.now()
      saveRegistrySoon()
    }
    for (const [, pending] of entry.pending) {
      clearTimeout(pending.timer)
      sendJson(pending.client, { t: 'denied', reason: 'offline', message: OFFLINE_MESSAGE })
      closeWith(pending.client, 4404, 'offline')
    }
    entry.pending.clear()
    log('host offline', id)
  })
}

// ---------------------------------------------------------------------------
// /connect?id=…: quem quer acessar o computador
// ---------------------------------------------------------------------------

/** @param {WebSocket} client @param {string} id @param {string} address */
function handleConnect(client, id, address) {
  if (rateLimited(`connect:${address}`, CONNECT_PER_MINUTE)) {
    sendJson(client, { t: 'denied', reason: 'invalid', message: 'Tentativas demais. Espere um minuto e tente de novo.' })
    return closeWith(client, 4429, 'rate')
  }
  const host = /^[1-9]\d{8}$/.test(id) ? online.get(id) : undefined
  if (!host) {
    sendJson(client, { t: 'denied', reason: 'offline', message: unpaidHosts.has(id) ? UNPAID_MESSAGE : OFFLINE_MESSAGE })
    return closeWith(client, 4404, 'offline')
  }
  if (host.clients.size + host.pending.size >= MAX_CLIENTS_PER_HOST) {
    sendJson(client, { t: 'denied', reason: 'invalid', message: 'Acessos demais a este computador ao mesmo tempo.' })
    return closeWith(client, 4429, 'busy')
  }
  const conn = randomUUID()
  /** @type {PendingClient} */
  const pending = {
    client,
    buffer: [],
    address,
    timer: setTimeout(() => {
      host.pending.delete(conn)
      sendJson(client, { t: 'denied', reason: 'offline', message: 'O computador não respondeu ao pedido de acesso.' })
      closeWith(client, 4408, 'timeout')
    }, ACCEPT_TIMEOUT_MS)
  }
  host.pending.set(conn, pending)
  client.on('message', (data, isBinary) => {
    if (pending.buffer.length >= MAX_BUFFERED_FRAMES) return closeWith(client, 4400, 'flood')
    pending.buffer.push({ data, isBinary })
  })
  client.on('close', () => {
    if (host.pending.get(conn) !== pending) return
    clearTimeout(pending.timer)
    host.pending.delete(conn)
  })
  sendJson(host.control, { t: 'incoming', conn, address })
}

// ---------------------------------------------------------------------------
// /accept: o computador atende um acesso; daí em diante é só repasse
// ---------------------------------------------------------------------------

/** @param {WebSocket} hostSide */
async function handleAccept(hostSide) {
  const frame = await firstFrame(hostSide)
  const conn = frame && typeof (/** @type {any} */ (frame).conn) === 'string' ? /** @type {any} */ (frame).conn : ''
  if (!validHostFrame(frame) || /** @type {any} */ (frame).t !== 'accept' || !conn) {
    sendJson(hostSide, { t: 'error', code: 'invalid', message: 'Atendimento inválido.' })
    return closeWith(hostSide, 4400, 'invalid')
  }
  const known = registry.get(frame.id)
  const host = online.get(frame.id)
  if (!known || !host || !sameHash(known.hash, hashSecret(frame.secret))) {
    sendJson(hostSide, { t: 'error', code: 'invalid', message: 'Computador não reconhecido.' })
    return closeWith(hostSide, 4403, 'invalid')
  }
  const pending = host.pending.get(conn)
  if (!pending) {
    sendJson(hostSide, { t: 'error', code: 'unknown-conn', message: 'Esse acesso não existe mais.' })
    return closeWith(hostSide, 4404, 'unknown-conn')
  }
  clearTimeout(pending.timer)
  host.pending.delete(conn)
  const { client } = pending
  if (client.readyState !== WebSocket.OPEN) return closeWith(hostSide, 1000, 'gone')

  host.clients.add(client)
  client.removeAllListeners('message')
  client.removeAllListeners('close')

  sendJson(hostSide, { t: 'ready' })
  for (const item of pending.buffer) hostSide.send(item.data, { binary: item.isBinary })
  pending.buffer = []

  client.on('message', (data, isBinary) => {
    if (hostSide.readyState === WebSocket.OPEN) hostSide.send(data, { binary: isBinary })
  })
  hostSide.on('message', (data, isBinary) => {
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary })
  })
  let closed = false
  /** @param {WebSocket} other @param {number} code @param {Buffer} reason */
  const finish = (other, code, reason) => {
    if (closed) return
    closed = true
    host.clients.delete(client)
    closeWith(other, code, reason.toString())
  }
  client.on('close', (code, reason) => finish(hostSide, code, reason))
  hostSide.on('close', (code, reason) => finish(client, code, reason))
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

/** @param {...unknown} args */
function log(...args) {
  console.log(new Date().toISOString(), ...args)
}

/** Computadores derrubados por falta de pagamento, para explicar a quem tenta acessar. @type {Set<string>} */
const unpaidHosts = new Set()

/** Derruba quem ficou sem assinatura em dia, com os acessos abertos. */
function dropUnpaid() {
  for (const [id, host] of online) {
    if (billing.allowed(host.code)) continue
    unpaidHosts.add(id)
    log('sem assinatura', id)
    sendJson(host.control, { t: 'error', code: 'payment', message: billing.refusal(host.code) ?? '' })
    closeWith(host.control, 4402, 'payment')
    for (const client of host.clients) closeWith(client, 4402, 'payment')
  }
}

loadRegistry()

const billing = createBilling({
  env: process.env,
  dataDir: DATA_DIR,
  log,
  rateLimited,
  computersOnline: (code) => [...online.values()].filter((host) => host.code === code).length,
  onChange: dropUnpaid
})

/** Ícone do OsvaCode na aba do navegador. Sem o arquivo, o relay funciona igual (404 no ícone). */
const faviconFile = join(dirname(fileURLToPath(import.meta.url)), 'favicon.ico')
const favicon = existsSync(faviconFile) ? readFileSync(faviconFile) : null

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://relay')
  if (billing.handleHttp(request, response, url, clientAddress(request))) return
  if (request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ ok: true, hostsOnline: online.size, registered: registry.size, billing: billing.enabled }))
    return
  }
  if (request.url === '/favicon.ico') {
    response.writeHead(favicon ? 200 : 404, favicon ? { 'Content-Type': 'image/x-icon', 'Cache-Control': 'public, max-age=86400' } : {})
    response.end(favicon ?? undefined)
    return
  }
  response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
  response.end('OsvaCode relay')
})

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
/** @type {WeakMap<WebSocket, boolean>} */
const alive = new WeakMap()

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url ?? '/', 'http://relay')
  const address = clientAddress(request)
  // O código da assinatura pode vir antes de qualquer rota: o app usa o mesmo endereço para todas.
  const [, code = '', route] = /^(?:\/([0-9A-Za-z-]{1,64}))?\/(host|accept|connect|team|watch)$/.exec(url.pathname) ?? []
  if (route === 'team') {
    if (rateLimited(`team:${address}`, TEAM_PER_MINUTE)) {
      socket.destroy()
      return
    }
    teamWss.handleUpgrade(request, socket, head, (ws) => {
      alive.set(ws, true)
      ws.on('pong', () => alive.set(ws, true))
      ws.on('error', () => ws.terminate())
      handleTeam(ws)
    })
    return
  }
  if (route === 'watch') {
    if (rateLimited(`watch:${address}`, WATCH_PER_MINUTE)) {
      socket.destroy()
      return
    }
    watchWss.handleUpgrade(request, socket, head, (ws) => {
      alive.set(ws, true)
      ws.on('pong', () => alive.set(ws, true))
      ws.on('error', () => ws.terminate())
      handleWatch(ws, address)
    })
    return
  }
  if (!route) {
    socket.destroy()
    return
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    alive.set(ws, true)
    ws.on('pong', () => alive.set(ws, true))
    ws.on('error', () => ws.terminate())
    if (route === 'host') void handleHost(ws, address, code)
    else if (route === 'accept') void handleAccept(ws)
    else handleConnect(ws, url.searchParams.get('id') ?? '', address)
  })
})

// Equipe: colegas se acham e trocam recados cifrados (ver team.js).
const teamHub = createTeamHub()
const teamWss = new WebSocketServer({ noServer: true, maxPayload: TEAM_MAX_FRAME })

/** @param {WebSocket} ws */
function handleTeam(ws) {
  const conn = teamHub.connect((msg) => {
    sendJson(ws, msg)
    // o mesmo código entrou por outra conexão: esta não serve mais
    if (msg && typeof msg === 'object' && 't' in msg && msg.t === 'replaced') ws.close(4000, 'substituída')
  })
  ws.on('message', (data) => {
    let parsed
    try {
      parsed = JSON.parse(data.toString())
    } catch {
      return
    }
    teamHub.message(conn, parsed)
    if (conn.code === null && parsed && typeof parsed === 'object' && parsed.t === 'hello') {
      // hello inválido: não fica conexão sem dono ocupando o relay
      ws.close(1008, 'hello inválido')
    }
  })
  ws.on('close', () => teamHub.close(conn))
}

// Sessão compartilhada só leitura entre colegas (ver watch.js).
const watchHub = createWatchHub()
const watchWss = new WebSocketServer({ noServer: true, maxPayload: WATCH_MAX_FRAME })

/** @param {WebSocket} ws @param {string} address */
function handleWatch(ws, address) {
  const conn = watchHub.connect({
    send: (msg) => sendJson(ws, msg),
    close: (code, reason) => closeWith(ws, code, reason),
    ip: address,
    buffered: () => ws.bufferedAmount
  })
  ws.on('message', (data) => {
    let parsed
    try {
      parsed = JSON.parse(data.toString())
    } catch {
      return
    }
    watchHub.message(conn, parsed)
  })
  ws.on('close', () => watchHub.close(conn))
  // quem não abre nem entra numa sala logo não fica ocupando o relay
  setTimeout(() => {
    if (conn.role === null && ws.readyState === WebSocket.OPEN) closeWith(ws, 1008, 'sem sala')
  }, FIRST_FRAME_TIMEOUT_MS).unref()
}

// Derruba conexões mortas (rede caiu sem fechar) e mantém proxies sem cortar por ociosidade.
setInterval(() => {
  for (const ws of [...wss.clients, ...teamWss.clients, ...watchWss.clients]) {
    if (!alive.get(ws)) {
      ws.terminate()
      continue
    }
    alive.set(ws, false)
    ws.ping()
  }
}, HEARTBEAT_MS).unref()

server.listen(PORT, HOST, () =>
  log(`relay ouvindo em ${HOST}:${PORT} (dados em ${DATA_DIR}, ${billing.enabled ? `assinatura de R$ ${billing.price}/mês` : 'sem cobrança'})`)
)

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    log('encerrando')
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
      writeFileSync(registryFile, JSON.stringify(Object.fromEntries(registry), null, 2), { mode: 0o600 })
    }
    // 4503: os apps tratam como queda e tentam de novo sozinhos
    for (const ws of wss.clients) closeWith(ws, 4503, 'relay reiniciando')
    server.close()
    setTimeout(() => process.exit(0), 500).unref()
  })
}
