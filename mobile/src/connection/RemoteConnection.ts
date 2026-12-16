import type {
  RemoteClearFrame,
  RemoteClientMessage,
  RemoteDeniedReason,
  RemoteHostMessage,
  RemotePairRequest,
  RemotePairingPayload
} from '../../../src/shared/remote'
import { REMOTE_PROTOCOL_VERSION, REMOTE_TUNNEL_BYPASS_HEADER } from '../../../src/shared/remote'
import { fromBase64, toBase64, type RemoteChannel } from '../../../src/shared/remoteCrypto'
import { remoteCrypto } from '../crypto'
import type { StoredHost } from '../store/hostStore'
import { Emitter } from './emitter'

export type ConnectionState = 'idle' | 'connecting' | 'online' | 'offline' | 'paused'

export interface ConnectionEvents {
  state: { state: ConnectionState; detail: string | null }
  /** Mensagem do host já decifrada. */
  message: RemoteHostMessage
  latency: number
  /** Pareamento concluído: guardar no armazenamento seguro. */
  paired: StoredHost
  /** Nome ou endereços do host mudaram (o túnel muda a cada abertura): guardar de novo. */
  hostUpdated: StoredHost
  /** O host revogou ou não reconhece este aparelho: esquecer e voltar ao pareamento. */
  forget: string
  /** O pareamento não deu certo (mensagem para a tela). */
  pairFailed: string
  /** Erro que não adianta tentar de novo (versão do protocolo). */
  fatal: string
}

/** WebSocket do React Native: aceita cabeçalhos no terceiro argumento. */
interface NativeSocket {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: (() => void) | null
  onmessage: ((event: { data?: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onclose: ((event: unknown) => void) | null
}
type NativeSocketCtor = new (
  url: string,
  protocols?: string | string[] | null,
  options?: { headers: Record<string, string> } | null
) => NativeSocket
const SocketCtor = (globalThis as unknown as { WebSocket: NativeSocketCtor }).WebSocket
const OPEN = 1

type Mode = { kind: 'idle' } | { kind: 'pair'; payload: RemotePairingPayload } | { kind: 'host'; host: StoredHost }

type Phase = 'hello' | 'pairing' | 'session'

interface SocketContext {
  gen: number
  phase: Phase
  challenge: Uint8Array
  clientNonce: Uint8Array
  /** Canal com a chave do QR, só durante o pareamento. */
  pairChannel: RemoteChannel | null
  /** Já chegou o primeiro quadro da sessão (prova que o host aceitou). */
  established: boolean
}

const CONNECT_TIMEOUT_MS = 4_000
const HANDSHAKE_TIMEOUT_MS = 10_000
const PING_INTERVAL_MS = 5_000
const STALE_AFTER_MS = 20_000
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000]
const PAUSED_RETRY_MS = 30_000
/** Computador fora da tela e desligado: insiste menos, para poupar bateria. */
const BACKGROUND_RETRY_MS = 30_000

const PAUSED_MESSAGE = 'Acesso remoto pausado no computador'
const EXPIRED_MESSAGE = 'QR vencido, gere outro no computador'

/**
 * Conexão com o OsvaCode do computador: aperto de mão (pareamento ou reconexão),
 * canal cifrado, ping/latência e reconexão automática.
 */
export class RemoteConnection extends Emitter<ConnectionEvents> {
  state: ConnectionState = 'idle'
  detail: string | null = null

  private mode: Mode = { kind: 'idle' }
  private active = true
  /** É o computador que está na tela. */
  private focused = true
  private gen = 0
  private ws: NativeSocket | null = null
  private pendingWs: NativeSocket | null = null
  private channel: RemoteChannel | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private attempt = 0
  private lastFrameAt = 0
  /** Conversa assinada e terminais anexados, reenviados a cada reconexão. */
  private subscription: string | null = null
  private attached = new Set<string>()

  constructor(private readonly device: { name: string; platform: string }) {
    super()
  }

  /** Pareia com o host do QR (uma tentativa por endereço, sem reconexão automática). */
  pair(payload: RemotePairingPayload): void {
    this.mode = { kind: 'pair', payload }
    this.resetTracking()
    this.attempt = 0
    this.restart()
  }

  /** Conecta a um host já pareado e mantém a conexão viva. */
  connect(host: StoredHost): void {
    this.mode = { kind: 'host', host }
    this.attempt = 0
    this.restart()
  }

  disconnect(): void {
    this.mode = { kind: 'idle' }
    this.teardown()
    this.resetTracking()
    this.setState('idle', null)
  }

  /** App em primeiro plano (true) ou em segundo plano (false). */
  setActive(active: boolean): void {
    if (this.active === active) return
    this.active = active
    if (!active) {
      this.teardown()
      if (this.mode.kind === 'host') this.setState('offline', null)
    } else if (this.mode.kind === 'host') {
      this.attempt = 0
      this.restart()
    }
  }

  /** O computador entrou (true) ou saiu (false) da tela. A conexão continua aberta nos dois casos. */
  setFocused(focused: boolean): void {
    this.focused = focused
    if (focused && this.retryTimer) this.retryNow()
  }

  /** Tenta de novo agora, sem esperar o próximo intervalo. */
  retryNow(): void {
    if (this.mode.kind !== 'host') return
    this.attempt = 0
    this.restart()
  }

  get isOnline(): boolean {
    return this.state === 'online'
  }

  send(message: RemoteClientMessage): boolean {
    this.track(message)
    const ws = this.ws
    if (!ws || !this.channel || ws.readyState !== OPEN) return false
    try {
      ws.send(JSON.stringify(this.channel.seal(message)))
      return true
    } catch {
      return false
    }
  }

  // -------------------------------------------------------------------------

  private track(message: RemoteClientMessage): void {
    switch (message.type) {
      case 'subscribe':
        this.subscription = message.conversationId
        break
      case 'term-attach':
        this.attached.add(message.sessionId)
        break
      case 'term-detach':
      case 'term-close':
        this.attached.delete(message.sessionId)
        break
      default:
        break
    }
  }

  private resetTracking(): void {
    this.subscription = null
    this.attached.clear()
  }

  private setState(state: ConnectionState, detail: string | null): void {
    if (this.state === state && this.detail === detail) return
    this.state = state
    this.detail = detail
    this.emit('state', { state, detail })
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.retryTimer = null
    this.handshakeTimer = null
    this.pingTimer = null
  }

  /** Fecha o socket atual (se houver) e invalida todos os callbacks pendentes. */
  private teardown(): void {
    this.gen += 1
    this.clearTimers()
    for (const ws of [this.ws, this.pendingWs]) {
      if (!ws) continue
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      try {
        ws.close()
      } catch {
        // já fechado
      }
    }
    this.ws = null
    this.pendingWs = null
    this.channel = null
  }

  private urlsForMode(): string[] {
    if (this.mode.kind === 'pair') return this.mode.payload.urls
    if (this.mode.kind === 'host') return this.mode.host.urls
    return []
  }

  private restart(): void {
    this.teardown()
    if (!this.active || this.mode.kind === 'idle') return
    const urls = this.urlsForMode()
    if (urls.length === 0) {
      this.fail('Nenhum endereço do computador conhecido.')
      return
    }
    this.setState('connecting', null)
    this.tryUrl(urls, 0, this.gen)
  }

  /** Tenta os endereços em ordem, com tempo-limite de conexão em cada um. */
  private tryUrl(urls: string[], index: number, gen: number): void {
    if (gen !== this.gen) return
    if (index >= urls.length) {
      this.fail('Não consegui conectar ao computador.')
      return
    }
    let ws: NativeSocket
    try {
      ws = new SocketCtor(urls[index], undefined, { headers: { [REMOTE_TUNNEL_BYPASS_HEADER]: '1' } })
    } catch {
      this.tryUrl(urls, index + 1, gen)
      return
    }
    this.pendingWs = ws
    let settled = false
    const next = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      ws.onopen = null
      ws.onerror = null
      ws.onclose = null
      try {
        ws.close()
      } catch {
        // ignorado
      }
      if (this.pendingWs === ws) this.pendingWs = null
      this.tryUrl(urls, index + 1, gen)
    }
    const timer = setTimeout(next, CONNECT_TIMEOUT_MS)
    ws.onerror = next
    ws.onclose = next
    ws.onopen = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (this.pendingWs === ws) this.pendingWs = null
      if (gen !== this.gen) {
        ws.close()
        return
      }
      this.adopt(ws, gen)
    }
  }

  private adopt(ws: NativeSocket, gen: number): void {
    this.ws = ws
    const ctx: SocketContext = {
      gen,
      phase: 'hello',
      challenge: new Uint8Array(0),
      clientNonce: new Uint8Array(0),
      pairChannel: null,
      established: false
    }
    this.handshakeTimer = setTimeout(() => this.drop(gen, 'O computador não respondeu.'), HANDSHAKE_TIMEOUT_MS)
    ws.onmessage = (event) => {
      if (gen !== this.gen) return
      if (typeof event.data !== 'string') {
        this.drop(gen, 'Quadro inesperado do computador.')
        return
      }
      this.onFrame(event.data, ctx)
    }
    ws.onerror = () => {
      // o 'close' vem em seguida
    }
    ws.onclose = () => {
      if (gen !== this.gen) return
      this.drop(gen, ctx.established ? 'Conexão perdida.' : 'O computador recusou a conexão.')
    }
  }

  /** Socket caiu ou ficou inválido: fecha e decide se tenta de novo. */
  private drop(gen: number, reason: string): void {
    if (gen !== this.gen) return
    this.teardown()
    this.fail(reason)
  }

  private fail(reason: string): void {
    if (this.mode.kind === 'pair') {
      this.mode = { kind: 'idle' }
      this.setState('idle', null)
      this.emit('pairFailed', reason)
      return
    }
    if (this.mode.kind !== 'host') return
    const last = this.attempt >= BACKOFF_MS.length - 1
    const delay = last && !this.focused ? BACKGROUND_RETRY_MS : BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)]
    this.attempt += 1
    this.setState('offline', reason)
    this.scheduleRetry(delay)
  }

  private scheduleRetry(delay: number): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.restart()
    }, delay)
  }

  private sendClear(frame: RemoteClearFrame): void {
    this.ws?.send(JSON.stringify(frame))
  }

  private onFrame(raw: string, ctx: SocketContext): void {
    let frame: RemoteClearFrame
    try {
      frame = JSON.parse(raw) as RemoteClearFrame
    } catch {
      this.drop(ctx.gen, 'Quadro inválido do computador.')
      return
    }
    if (!frame || typeof frame !== 'object' || typeof frame.t !== 'string') {
      this.drop(ctx.gen, 'Quadro inválido do computador.')
      return
    }

    if (frame.t === 'denied') {
      this.onDenied(frame.reason, frame.message)
      return
    }

    switch (ctx.phase) {
      case 'hello':
        if (frame.t !== 'hello') {
          this.drop(ctx.gen, 'Aperto de mão inesperado.')
          return
        }
        this.onHello(frame, ctx)
        return
      case 'pairing':
        if (frame.t !== 'enc') {
          this.drop(ctx.gen, 'Resposta inesperada no pareamento.')
          return
        }
        this.onPaired(frame, ctx)
        return
      case 'session':
        if (frame.t !== 'enc') {
          this.drop(ctx.gen, 'Quadro sem criptografia recebido.')
          return
        }
        this.onEncrypted(frame, ctx)
        return
    }
  }

  private onHello(frame: Extract<RemoteClearFrame, { t: 'hello' }>, ctx: SocketContext): void {
    if (frame.v !== REMOTE_PROTOCOL_VERSION) {
      this.fatal(
        frame.v > REMOTE_PROTOCOL_VERSION
          ? 'O OsvaCode do computador é mais novo. Atualize o app.'
          : 'O OsvaCode do computador é antigo. Atualize o desktop.'
      )
      return
    }
    try {
      ctx.challenge = fromBase64(frame.challenge)
    } catch {
      this.drop(ctx.gen, 'Desafio inválido do computador.')
      return
    }
    ctx.clientNonce = remoteCrypto.random(16)

    if (this.mode.kind === 'pair') {
      const { payload } = this.mode
      if (Date.now() > payload.expiresAt) {
        this.teardown()
        this.mode = { kind: 'idle' }
        this.setState('idle', null)
        this.emit('pairFailed', EXPIRED_MESSAGE)
        return
      }
      let qrKey: Uint8Array
      try {
        qrKey = fromBase64(payload.key)
      } catch {
        this.teardown()
        this.mode = { kind: 'idle' }
        this.setState('idle', null)
        this.emit('pairFailed', 'QR inválido.')
        return
      }
      const request: RemotePairRequest = {
        challenge: frame.challenge,
        deviceName: this.device.name,
        platform: this.device.platform,
        clientNonce: toBase64(ctx.clientNonce)
      }
      ctx.pairChannel = remoteCrypto.channel(qrKey)
      ctx.phase = 'pairing'
      this.sendClear({ t: 'pair', offerId: payload.offerId, ...remoteCrypto.sealJson(qrKey, request) })
      return
    }

    if (this.mode.kind === 'host') {
      const { host } = this.mode
      let deviceKey: Uint8Array
      try {
        deviceKey = fromBase64(host.deviceKey)
      } catch {
        this.forget('Dados do pareamento corrompidos. Pareie de novo.')
        return
      }
      this.channel = remoteCrypto.channel(remoteCrypto.sessionKey(deviceKey, ctx.challenge, ctx.clientNonce))
      ctx.phase = 'session'
      this.sendClear({
        t: 'auth',
        deviceId: host.deviceId,
        clientNonce: toBase64(ctx.clientNonce),
        ...remoteCrypto.sealJson(deviceKey, { challenge: frame.challenge })
      })
    }
  }

  private onPaired(frame: { n: string; b: string }, ctx: SocketContext): void {
    if (this.mode.kind !== 'pair' || !ctx.pairChannel) return
    let message: RemoteHostMessage
    try {
      message = ctx.pairChannel.open<RemoteHostMessage>(frame)
    } catch {
      this.drop(ctx.gen, 'Resposta do pareamento inválida.')
      return
    }
    if (message.type !== 'paired') {
      this.drop(ctx.gen, 'Resposta do pareamento inesperada.')
      return
    }
    let deviceKey: Uint8Array
    try {
      deviceKey = fromBase64(message.deviceKey)
    } catch {
      this.drop(ctx.gen, 'Chave do dispositivo inválida.')
      return
    }
    const host: StoredHost = {
      hostName: message.hostName,
      deviceId: message.deviceId,
      deviceKey: message.deviceKey,
      urls: this.mode.payload.urls
    }
    this.mode = { kind: 'host', host }
    ctx.pairChannel = null
    // Daí em diante, canal novo com a chave da sessão (sequência recomeça em 1).
    this.channel = remoteCrypto.channel(remoteCrypto.sessionKey(deviceKey, ctx.challenge, ctx.clientNonce))
    ctx.phase = 'session'
    this.emit('paired', host)
  }

  private onEncrypted(frame: { n: string; b: string }, ctx: SocketContext): void {
    if (!this.channel) return
    let message: RemoteHostMessage
    try {
      message = this.channel.open<RemoteHostMessage>(frame)
    } catch {
      this.drop(ctx.gen, 'Quadro cifrado inválido.')
      return
    }
    this.lastFrameAt = Date.now()
    if (!ctx.established) {
      ctx.established = true
      this.onEstablished(ctx.gen)
    }

    if (message.type === 'pong') {
      this.emit('latency', Math.max(0, Date.now() - message.at))
    } else if (message.type === 'status') {
      this.updateHostFromStatus(message.status.hostName, message.status.urls)
    }
    this.emit('message', message)
  }

  private onEstablished(gen: number): void {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    this.handshakeTimer = null
    this.attempt = 0
    this.setState('online', null)
    this.send({ type: 'ping', at: Date.now() })
    this.pingTimer = setInterval(() => {
      if (gen !== this.gen) return
      if (Date.now() - this.lastFrameAt > STALE_AFTER_MS) {
        this.drop(gen, 'O computador parou de responder.')
        return
      }
      this.send({ type: 'ping', at: Date.now() })
    }, PING_INTERVAL_MS)
    // Restaura o que a tela estava acompanhando antes de cair.
    if (this.subscription) this.send({ type: 'subscribe', conversationId: this.subscription, views: true })
    for (const sessionId of this.attached) this.send({ type: 'term-attach', sessionId })
  }

  private updateHostFromStatus(hostName: string, urls: string[]): void {
    if (this.mode.kind !== 'host') return
    const current = this.mode.host
    const nextUrls = urls.length > 0 ? urls : current.urls
    const sameUrls = nextUrls.length === current.urls.length && nextUrls.every((url, i) => url === current.urls[i])
    const nextName = hostName || current.hostName
    if (sameUrls && nextName === current.hostName) return
    const host: StoredHost = { ...current, hostName: nextName, urls: nextUrls }
    this.mode = { kind: 'host', host }
    this.emit('hostUpdated', host)
  }

  private onDenied(reason: RemoteDeniedReason, message: string): void {
    this.teardown()
    const pairing = this.mode.kind === 'pair'
    switch (reason) {
      case 'revoked':
      case 'invalid':
        if (pairing) {
          this.endPairing(message || 'O computador recusou o pareamento.')
        } else {
          this.forget(message || 'Este aparelho não está mais autorizado.')
        }
        return
      case 'expired':
        if (pairing) this.endPairing(EXPIRED_MESSAGE)
        else this.fail(message || 'Acesso recusado.')
        return
      case 'paused':
        if (pairing) {
          this.endPairing(PAUSED_MESSAGE)
        } else {
          this.setState('paused', PAUSED_MESSAGE)
          this.scheduleRetry(PAUSED_RETRY_MS)
        }
        return
      case 'version':
        this.fatal(message || 'Versões incompatíveis. Atualize o app e o desktop.')
        return
      default:
        this.fail(message || 'Acesso recusado.')
    }
  }

  private endPairing(message: string): void {
    this.mode = { kind: 'idle' }
    this.setState('idle', null)
    this.emit('pairFailed', message)
  }

  private forget(message: string): void {
    this.teardown()
    this.mode = { kind: 'idle' }
    this.resetTracking()
    this.setState('idle', null)
    this.emit('forget', message)
  }

  private fatal(message: string): void {
    this.teardown()
    const pairing = this.mode.kind === 'pair'
    this.mode = pairing ? { kind: 'idle' } : this.mode
    this.setState(pairing ? 'idle' : 'offline', message)
    this.emit(pairing ? 'pairFailed' : 'fatal', message)
  }
}
