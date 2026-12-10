// Ligação deste computador com o relay (endereço fixo + código de acesso).
// Mantém a conexão de controle registrada com o ID; a cada acesso avisado pelo relay,
// abre uma conexão de dados e entrega ao RemoteHost como se fosse uma conexão da rede.
// Protocolo do relay: src/shared/remote.ts e relay/server.js.

import { WebSocket, type RawData } from 'ws'
import {
  RELAY_PATH_ACCEPT,
  RELAY_PATH_HOST,
  RELAY_PROTOCOL_VERSION,
  type RelayErrorCode,
  type RelayHostFrame,
  type RelayServerFrame,
  type RemoteRelayStatus
} from '../shared/remote'

const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000]
const OPEN_TIMEOUT_MS = 15_000
/** Sem assinatura: confere de novo de vez em quando (o pagamento pode ter acabado de entrar). */
const UNPAID_RETRY_MS = 60_000
/** Sem resposta ao ping por este tempo = conexão morta (rede caiu sem avisar). */
const STALE_AFTER_MS = 75_000
const PING_INTERVAL_MS = 25_000

export interface RelayLinkOptions {
  url: string
  hostId: string
  secret: string
  /** Acesso pronto: o socket já é um canal direto com quem está acessando. */
  onIncoming: (socket: WebSocket, address: string) => void
  onStatus: (status: RemoteRelayStatus, error: string | null) => void
}

const noop = (): void => {}

const ERROR_CODES: readonly RelayErrorCode[] = ['id-taken', 'invalid', 'version', 'unknown-conn', 'replaced', 'payment']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isErrorCode(value: unknown): value is RelayErrorCode {
  return ERROR_CODES.some((code) => code === value)
}

/** Lê e valida um quadro do relay; null se não for um quadro conhecido. */
function parseFrame(data: RawData): RelayServerFrame | null {
  let value: unknown
  try {
    value = JSON.parse(data.toString())
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  const text = (field: unknown): string => (typeof field === 'string' ? field : '')
  switch (value.t) {
    case 'registered':
      return { t: 'registered', id: text(value.id) }
    case 'incoming':
      return typeof value.conn === 'string' ? { t: 'incoming', conn: value.conn, address: text(value.address) } : null
    case 'ready':
      return { t: 'ready' }
    case 'error':
      return isErrorCode(value.code) ? { t: 'error', code: value.code, message: text(value.message) } : null
    default:
      return null
  }
}

function discard(ws: WebSocket | null): void {
  if (!ws) return
  ws.removeAllListeners()
  ws.on('error', noop)
  try {
    ws.terminate()
  } catch {
    // já fechado
  }
}

export class RelayLink {
  private control: WebSocket | null = null
  private stopped = false
  private attempt = 0
  private unpaid = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private lastPong = 0
  private readonly data = new Set<WebSocket>()

  constructor(private readonly options: RelayLinkOptions) {}

  start(): void {
    this.stopped = false
    this.attempt = 0
    this.unpaid = false
    this.connect()
  }

  stop(): void {
    this.stopped = true
    this.clearTimers()
    discard(this.control)
    this.control = null
    for (const ws of this.data) discard(ws)
    this.data.clear()
    this.options.onStatus('off', null)
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.retryTimer = null
    this.pingTimer = null
  }

  private connect(): void {
    if (this.stopped) return
    this.clearTimers()
    discard(this.control)
    // conferindo a assinatura de novo: a tela não fica piscando entre os dois estados
    if (!this.unpaid) this.options.onStatus('connecting', null)
    let ws: WebSocket
    try {
      ws = new WebSocket(`${this.options.url}${RELAY_PATH_HOST}`, { handshakeTimeout: OPEN_TIMEOUT_MS })
    } catch (err) {
      this.retry(`Endereço do relay inválido (${err instanceof Error ? err.message : String(err)}).`, false)
      return
    }
    this.control = ws
    let registered = false
    let paymentRequired = false
    let fatal: string | null = null

    ws.on('open', () => {
      const frame: RelayHostFrame = {
        t: 'register',
        v: RELAY_PROTOCOL_VERSION,
        id: this.options.hostId,
        secret: this.options.secret,
        billing: true
      }
      ws.send(JSON.stringify(frame))
    })
    ws.on('pong', () => (this.lastPong = Date.now()))
    ws.on('message', (data: RawData) => {
      const frame = parseFrame(data)
      if (!frame) return
      switch (frame.t) {
        case 'registered':
          registered = true
          this.unpaid = false
          this.attempt = 0
          this.lastPong = Date.now()
          this.startPing(ws)
          this.options.onStatus('online', null)
          return
        case 'incoming':
          this.accept(frame.conn, frame.address)
          return
        case 'error':
          if (frame.code === 'payment') paymentRequired = true
          // ID de outro computador ou versão diferente: tentar de novo não resolve
          if (frame.code === 'id-taken' || frame.code === 'version') fatal = frame.message
          return
        default:
          return
      }
    })
    ws.on('error', noop) // o 'close' vem em seguida
    ws.on('close', () => {
      if (this.control !== ws) return
      this.control = null
      if (fatal) {
        this.clearTimers()
        this.options.onStatus('error', fatal)
        return
      }
      this.unpaid = paymentRequired
      if (paymentRequired) {
        this.clearTimers()
        this.options.onStatus('unpaid', null)
        this.retryTimer = setTimeout(() => this.connect(), UNPAID_RETRY_MS)
        return
      }
      this.retry(registered ? 'Conexão com o relay caiu. Reconectando…' : 'Não consegui falar com o relay.', registered)
    })
  }

  private retry(message: string, wasOnline: boolean): void {
    if (this.stopped) return
    this.clearTimers()
    const delay = wasOnline ? BACKOFF_MS[0] : BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)]
    this.attempt += 1
    this.options.onStatus('connecting', message)
    this.retryTimer = setTimeout(() => this.connect(), delay)
  }

  private startPing(ws: WebSocket): void {
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.pingTimer = setInterval(() => {
      if (this.control !== ws) return
      if (Date.now() - this.lastPong > STALE_AFTER_MS) {
        ws.terminate()
        return
      }
      try {
        ws.ping()
      } catch {
        ws.terminate()
      }
    }, PING_INTERVAL_MS)
  }

  /** Abre a conexão de dados para um acesso e, quando o relay confirma, entrega ao host. */
  private accept(conn: string, address: string): void {
    let ws: WebSocket
    try {
      ws = new WebSocket(`${this.options.url}${RELAY_PATH_ACCEPT}`, { handshakeTimeout: OPEN_TIMEOUT_MS })
    } catch {
      return
    }
    this.data.add(ws)
    const timer = setTimeout(() => {
      this.data.delete(ws)
      discard(ws)
    }, OPEN_TIMEOUT_MS)
    const fail = (): void => {
      clearTimeout(timer)
      this.data.delete(ws)
      discard(ws)
    }
    ws.on('open', () => {
      const frame: RelayHostFrame = {
        t: 'accept',
        v: RELAY_PROTOCOL_VERSION,
        id: this.options.hostId,
        secret: this.options.secret,
        conn
      }
      ws.send(JSON.stringify(frame))
    })
    ws.on('error', fail)
    ws.on('close', fail)
    ws.once('message', (data: RawData) => {
      clearTimeout(timer)
      this.data.delete(ws)
      const frame = parseFrame(data)
      if (frame?.t !== 'ready' || this.stopped) {
        discard(ws)
        return
      }
      // daí em diante o RemoteHost cuida (aperto de mão, criptografia, fechamento)
      ws.removeAllListeners()
      this.options.onIncoming(ws, address ? `relay:${address}` : 'relay')
    })
  }
}
