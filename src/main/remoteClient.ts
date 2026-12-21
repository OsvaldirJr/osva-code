// Acesso a outro OsvaCode desktop: este computador faz o papel do app do celular.
// Pareia colando o link do QR do outro computador, conecta pela rede local ou pelo túnel
// e espelha as conversas e os terminais dele. Protocolo e criptografia: src/shared/remote.ts.
// O fluxo segue o do app (mobile/src/connection/RemoteConnection.ts), com o `ws` do Node.

import { hostname } from 'os'
import { randomUUID } from 'crypto'
import nacl from 'tweetnacl'
import { WebSocket, type RawData } from 'ws'
import {
  REMOTE_DEFAULT_RELAY_URL,
  REMOTE_PROTOCOL_VERSION,
  REMOTE_TUNNEL_BYPASS_HEADER,
  type RemoteClearFrame,
  type RemoteClientEvent,
  type RemoteClientMessage,
  type RemoteClientRequest,
  type RemoteClientState,
  type RemoteDeniedReason,
  type RemoteHostMessage,
  type RemotePairRequest,
  type RemotePairingPayload
} from '../shared/remote'
import {
  accessCodePairing,
  createRemoteCrypto,
  decodePairingLink,
  fromBase64,
  normalizeRelayUrl,
  parseAccessCode,
  toBase64,
  type RemoteChannel
} from '../shared/remoteCrypto'
import { loadRemoteHosts, saveRemoteHosts, type StoredRemoteHost } from './remoteHostsStore'

const crypto = createRemoteCrypto(nacl)

const CONNECT_TIMEOUT_MS = 6_000
const HANDSHAKE_TIMEOUT_MS = 10_000
const PING_INTERVAL_MS = 5_000
const STALE_AFTER_MS = 20_000
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000]
const PAUSED_RETRY_MS = 30_000
const PAUSED_MESSAGE = 'Acesso remoto pausado no outro computador.'
const EXPIRED_MESSAGE = 'O link de pareamento venceu. Gere outro no outro computador.'

/** Pedidos que a janela pode mandar; o resto (ping, forget) o cliente cuida sozinho. */
const ALLOWED_REQUESTS = new Set<RemoteClientRequest['type']>([
  'subscribe',
  'prompt',
  'abort',
  'permission',
  'term-open',
  'term-attach',
  'term-detach',
  'term-input',
  'term-resize',
  'term-close',
  'term-list'
])

type Mode = { kind: 'idle' } | { kind: 'pair'; payload: RemotePairingPayload } | { kind: 'host'; hostId: string }

interface SocketContext {
  gen: number
  phase: 'hello' | 'pairing' | 'session'
  challenge: Uint8Array
  clientNonce: Uint8Array
  pairChannel: RemoteChannel | null
  established: boolean
}

type View = Omit<RemoteClientState, 'hosts' | 'activeHostId' | 'relayUrl'>

const EMPTY_VIEW: View = {
  connection: 'idle',
  detail: null,
  latencyMs: null,
  pairingHost: null,
  pairError: null,
  status: null,
  sessions: [],
  terminals: [],
  conversation: null
}

export interface RemoteClientDeps {
  onState: (state: RemoteClientState) => void
  onEvent: (event: RemoteClientEvent) => void
}

const noop = (): void => {}

/** Larga um socket sem deixar o 'error' sem ouvinte (derrubaria o processo principal). */
function discard(ws: WebSocket | null, graceful: boolean): void {
  if (!ws) return
  ws.removeAllListeners()
  ws.on('error', noop)
  try {
    if (graceful && ws.readyState === WebSocket.OPEN) {
      ws.close()
      setTimeout(() => ws.terminate(), 1_000).unref()
    } else {
      ws.terminate()
    }
  } catch {
    // já fechado
  }
}

export class RemoteClient {
  private hosts: StoredRemoteHost[] = []
  private activeHostId: string | null = null
  /** Relay configurado aqui; vazio = o padrão embutido no app (se houver). */
  private relayUrl = ''
  private view: View = { ...EMPTY_VIEW }
  private mode: Mode = { kind: 'idle' }
  private gen = 0
  private ws: WebSocket | null = null
  private pendingWs: WebSocket | null = null
  private channel: RemoteChannel | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private attempt = 0
  private lastFrameAt = 0
  /** Conversa assinada e terminais anexados, reenviados a cada reconexão. */
  private subscription: string | null = null
  private readonly attached = new Set<string>()

  constructor(private readonly deps: RemoteClientDeps) {}

  init(): void {
    const stored = loadRemoteHosts()
    this.hosts = stored.hosts
    this.activeHostId = stored.activeHostId
    this.relayUrl = stored.relayUrl
    this.emitState()
  }

  state(): RemoteClientState {
    return {
      ...this.view,
      relayUrl: this.relayUrl,
      activeHostId: this.activeHostId,
      hosts: this.hosts.map(({ deviceId: _deviceId, deviceKey: _deviceKey, ...entry }) => entry)
    }
  }

  // -------------------------------------------------------------------------
  // Ações da janela
  // -------------------------------------------------------------------------

  /** Troca o relay usado para conectar por código. Vazio = volta ao padrão do app. */
  setRelayUrl(text: string): RemoteClientState {
    const clean = String(text ?? '').trim()
    const url = clean ? normalizeRelayUrl(clean) : ''
    if (url === null) return this.pairFailed('Endereço do relay inválido. Use algo como relay.seudominio.com.')
    this.relayUrl = url
    this.persist()
    this.set({ pairError: null })
    return this.state()
  }

  /**
   * Pareia com outro computador pelo código de acesso (ID + token, pelo relay) ou pelo
   * link osvacode://pair?p=… copiado na tela de Acesso remoto dele.
   */
  pair(input: string): RemoteClientState {
    const text = String(input ?? '')
    const code = decodePairingLink(text) ? null : parseAccessCode(text)
    if (code) {
      const relay = this.relayUrl || REMOTE_DEFAULT_RELAY_URL
      if (!relay) return this.pairFailed('Configure o endereço do relay para conectar por código.')
      return this.startPairing(accessCodePairing(crypto, relay, code))
    }
    const payload = decodePairingLink(text)
    if (!payload) {
      return this.pairFailed('Não reconheci. Cole o código de acesso (ID + token) ou o link de pareamento do outro computador.')
    }
    return this.startPairing(payload)
  }

  private startPairing(payload: RemotePairingPayload): RemoteClientState {
    if (payload.v !== REMOTE_PROTOCOL_VERSION) {
      return this.pairFailed('O outro computador usa outra versão do OsvaCode. Atualize os dois.')
    }
    if (Date.now() > payload.expiresAt) return this.pairFailed(EXPIRED_MESSAGE)
    if (payload.urls.length === 0) return this.pairFailed('O link não tem nenhum endereço do outro computador.')
    this.mode = { kind: 'pair', payload }
    this.attempt = 0
    this.set({ pairingHost: payload.host, pairError: null })
    this.restart()
    return this.state()
  }

  cancelPairing(): RemoteClientState {
    if (this.mode.kind !== 'pair') return this.state()
    this.backToActiveHost(null)
    return this.state()
  }

  connect(hostId: string): RemoteClientState {
    const host = this.hosts.find((item) => item.id === hostId)
    if (!host) return this.state()
    if (this.mode.kind === 'host' && this.mode.hostId === hostId && this.view.connection !== 'idle') {
      return this.state()
    }
    if (this.activeHostId !== hostId) {
      this.resetTracking()
      this.view = { ...EMPTY_VIEW }
    }
    this.activeHostId = hostId
    this.persist()
    this.mode = { kind: 'host', hostId }
    this.attempt = 0
    this.restart()
    return this.state()
  }

  disconnect(): RemoteClientState {
    this.mode = { kind: 'idle' }
    this.teardown()
    this.resetTracking()
    this.view = { ...EMPTY_VIEW }
    this.emitState()
    return this.state()
  }

  retryNow(): RemoteClientState {
    if (this.mode.kind === 'host') {
      this.attempt = 0
      this.restart()
    }
    return this.state()
  }

  /** Esquece o computador; se estiver conectado, pede para ele remover este desktop também. */
  async forget(hostId: string): Promise<RemoteClientState> {
    const connectedHere = this.mode.kind === 'host' && this.mode.hostId === hostId
    if (connectedHere) {
      if (this.sendMessage({ type: 'forget' })) await new Promise((resolve) => setTimeout(resolve, 300))
      this.disconnect()
    }
    this.hosts = this.hosts.filter((host) => host.id !== hostId)
    if (this.activeHostId === hostId) this.activeHostId = null
    this.persist()
    this.emitState()
    return this.state()
  }

  /** Mensagem da janela para o computador remoto. False se não está conectado. */
  send(request: RemoteClientRequest): boolean {
    if (!request || typeof request !== 'object' || !ALLOWED_REQUESTS.has(request.type)) return false
    if (request.type === 'subscribe' && request.conversationId !== this.subscription) {
      this.set({ conversation: null })
    }
    return this.sendMessage(request)
  }

  shutdown(): void {
    this.mode = { kind: 'idle' }
    this.teardown()
  }

  // -------------------------------------------------------------------------
  // Estado
  // -------------------------------------------------------------------------

  private set(patch: Partial<View>): void {
    this.view = { ...this.view, ...patch }
    this.emitState()
  }

  private emitState(): void {
    this.deps.onState(this.state())
  }

  private setConnection(connection: View['connection'], detail: string | null): void {
    if (this.view.connection === connection && this.view.detail === detail) return
    this.set({ connection, detail, latencyMs: connection === 'online' ? this.view.latencyMs : null })
  }

  private persist(): void {
    try {
      saveRemoteHosts(this.activeHostId, this.hosts, this.relayUrl)
    } catch (err) {
      this.deps.onEvent({
        type: 'notice',
        message: `Não foi possível salvar os computadores: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  private activeHost(): StoredRemoteHost | undefined {
    const mode = this.mode
    return mode.kind === 'host' ? this.hosts.find((host) => host.id === mode.hostId) : undefined
  }

  private pairFailed(message: string): RemoteClientState {
    this.set({ pairingHost: null, pairError: message })
    return this.state()
  }

  /** Fim do pareamento (deu certo ou não): volta a falar com o computador escolhido antes. */
  private backToActiveHost(pairError: string | null): void {
    this.teardown()
    this.set({ pairingHost: null, pairError })
    const previous = this.hosts.find((host) => host.id === this.activeHostId)
    if (previous) {
      this.mode = { kind: 'host', hostId: previous.id }
      this.attempt = 0
      this.restart()
    } else {
      this.mode = { kind: 'idle' }
      this.setConnection('idle', null)
    }
  }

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

  private sendMessage(message: RemoteClientMessage): boolean {
    this.track(message)
    const ws = this.ws
    if (!ws || !this.channel || ws.readyState !== WebSocket.OPEN) return false
    try {
      ws.send(JSON.stringify(this.channel.seal(message)))
      return true
    } catch {
      return false
    }
  }

  // -------------------------------------------------------------------------
  // Conexão
  // -------------------------------------------------------------------------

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
    discard(this.ws, true)
    discard(this.pendingWs, false)
    this.ws = null
    this.pendingWs = null
    this.channel = null
  }

  private urlsForMode(): string[] {
    if (this.mode.kind === 'pair') return this.mode.payload.urls
    return this.activeHost()?.urls ?? []
  }

  private restart(): void {
    this.teardown()
    if (this.mode.kind === 'idle') return
    const urls = this.urlsForMode()
    if (urls.length === 0) {
      this.fail('Nenhum endereço do outro computador conhecido.')
      return
    }
    this.setConnection('connecting', null)
    this.tryUrl(urls, 0, this.gen)
  }

  /** Tenta os endereços em ordem (rede local primeiro, túnel por último). */
  private tryUrl(urls: string[], index: number, gen: number): void {
    if (gen !== this.gen) return
    if (index >= urls.length) {
      this.fail('Não consegui conectar ao outro computador.')
      return
    }
    let ws: WebSocket
    try {
      ws = new WebSocket(urls[index], {
        headers: { [REMOTE_TUNNEL_BYPASS_HEADER]: '1' },
        handshakeTimeout: CONNECT_TIMEOUT_MS
      })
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
      discard(ws, false)
      if (this.pendingWs === ws) this.pendingWs = null
      this.tryUrl(urls, index + 1, gen)
    }
    const timer = setTimeout(next, CONNECT_TIMEOUT_MS)
    ws.on('error', next)
    ws.on('close', next)
    ws.on('open', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (this.pendingWs === ws) this.pendingWs = null
      ws.removeAllListeners()
      if (gen !== this.gen) {
        discard(ws, false)
        return
      }
      this.adopt(ws, gen)
    })
  }

  private adopt(ws: WebSocket, gen: number): void {
    this.ws = ws
    const ctx: SocketContext = {
      gen,
      phase: 'hello',
      challenge: new Uint8Array(0),
      clientNonce: new Uint8Array(0),
      pairChannel: null,
      established: false
    }
    this.handshakeTimer = setTimeout(() => this.drop(gen, 'O outro computador não respondeu.'), HANDSHAKE_TIMEOUT_MS)
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (gen !== this.gen) return
      if (isBinary) {
        this.drop(gen, 'Quadro inesperado do outro computador.')
        return
      }
      this.onFrame(data.toString(), ctx)
    })
    ws.on('error', noop) // o 'close' vem em seguida
    ws.on('close', () => {
      if (gen !== this.gen) return
      this.drop(gen, ctx.established ? 'Conexão perdida.' : 'O outro computador recusou a conexão.')
    })
  }

  private drop(gen: number, reason: string): void {
    if (gen !== this.gen) return
    this.teardown()
    this.fail(reason)
  }

  private fail(reason: string): void {
    if (this.mode.kind === 'pair') {
      this.backToActiveHost(reason)
      return
    }
    if (this.mode.kind !== 'host') return
    const delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)]
    this.attempt += 1
    this.setConnection('offline', reason)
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
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(frame))
  }

  private onFrame(raw: string, ctx: SocketContext): void {
    let frame: RemoteClearFrame
    try {
      frame = JSON.parse(raw) as RemoteClearFrame
    } catch {
      this.drop(ctx.gen, 'Quadro inválido do outro computador.')
      return
    }
    if (!frame || typeof frame !== 'object' || typeof frame.t !== 'string') {
      this.drop(ctx.gen, 'Quadro inválido do outro computador.')
      return
    }
    if (frame.t === 'denied') {
      this.onDenied(frame.reason, frame.message)
      return
    }
    switch (ctx.phase) {
      case 'hello':
        if (frame.t !== 'hello') this.drop(ctx.gen, 'Aperto de mão inesperado.')
        else this.onHello(frame, ctx)
        return
      case 'pairing':
        if (frame.t !== 'enc') this.drop(ctx.gen, 'Resposta inesperada no pareamento.')
        else this.onPaired(frame, ctx)
        return
      case 'session':
        if (frame.t !== 'enc') this.drop(ctx.gen, 'Quadro sem criptografia recebido.')
        else this.onEncrypted(frame, ctx)
        return
    }
  }

  private onHello(frame: Extract<RemoteClearFrame, { t: 'hello' }>, ctx: SocketContext): void {
    if (frame.v !== REMOTE_PROTOCOL_VERSION) {
      this.fatal(
        frame.v > REMOTE_PROTOCOL_VERSION
          ? 'O OsvaCode do outro computador é mais novo. Atualize este.'
          : 'O OsvaCode do outro computador é antigo. Atualize aquele.'
      )
      return
    }
    try {
      ctx.challenge = fromBase64(frame.challenge)
    } catch {
      this.drop(ctx.gen, 'Desafio inválido do outro computador.')
      return
    }
    ctx.clientNonce = crypto.random(16)

    if (this.mode.kind === 'pair') {
      const { payload } = this.mode
      if (Date.now() > payload.expiresAt) {
        this.backToActiveHost(EXPIRED_MESSAGE)
        return
      }
      let qrKey: Uint8Array
      try {
        qrKey = fromBase64(payload.key)
      } catch {
        this.backToActiveHost('Link de pareamento inválido.')
        return
      }
      const request: RemotePairRequest = {
        challenge: frame.challenge,
        deviceName: `${hostname()} (desktop)`,
        platform: `desktop-${process.platform}`,
        clientNonce: toBase64(ctx.clientNonce)
      }
      ctx.pairChannel = crypto.channel(qrKey)
      ctx.phase = 'pairing'
      this.sendClear({ t: 'pair', offerId: payload.offerId, ...crypto.sealJson(qrKey, request) })
      return
    }

    const host = this.activeHost()
    if (!host) {
      this.disconnect()
      return
    }
    let deviceKey: Uint8Array
    try {
      deviceKey = fromBase64(host.deviceKey)
    } catch {
      this.forgetLocally(host.id, 'Os dados do pareamento estão corrompidos. Pareie de novo.')
      return
    }
    this.channel = crypto.channel(crypto.sessionKey(deviceKey, ctx.challenge, ctx.clientNonce))
    ctx.phase = 'session'
    this.sendClear({
      t: 'auth',
      deviceId: host.deviceId,
      clientNonce: toBase64(ctx.clientNonce),
      ...crypto.sealJson(deviceKey, { challenge: frame.challenge })
    })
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
      this.drop(ctx.gen, 'Chave do pareamento inválida.')
      return
    }
    const host: StoredRemoteHost = {
      id: randomUUID(),
      hostName: message.hostName || this.mode.payload.host,
      urls: this.mode.payload.urls,
      pairedAt: Date.now(),
      lastConnectedAt: null,
      deviceId: message.deviceId,
      deviceKey: message.deviceKey
    }
    this.hosts = [...this.hosts, host]
    this.activeHostId = host.id
    this.mode = { kind: 'host', hostId: host.id }
    this.resetTracking()
    this.view = { ...EMPTY_VIEW, connection: 'connecting' }
    this.persist()
    ctx.pairChannel = null
    // Daí em diante, canal novo com a chave da sessão (sequência recomeça em 1).
    this.channel = crypto.channel(crypto.sessionKey(deviceKey, ctx.challenge, ctx.clientNonce))
    ctx.phase = 'session'
    this.emitState()
    this.deps.onEvent({ type: 'notice', message: `Pareado com ${host.hostName}.` })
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

    switch (message.type) {
      case 'pong':
        this.set({ latencyMs: Math.max(0, Date.now() - message.at) })
        return
      case 'status':
        this.updateHostFromStatus(message.status.hostName, message.status.urls)
        this.set({ status: message.status })
        return
      case 'sessions':
        this.set({ sessions: message.items })
        return
      case 'terminals':
        this.set({ terminals: message.items })
        return
      case 'conversation':
        if (message.conversation.id === this.subscription) this.set({ conversation: message.conversation })
        return
      case 'term-opened':
        // o outro computador já anexou este shell; guarda para reanexar se a conexão cair
        this.attached.add(message.session.sessionId)
        this.deps.onEvent(message)
        return
      case 'term-history':
      case 'term-data':
      case 'term-exit':
      case 'error':
        this.deps.onEvent(message)
        return
      default:
        return
    }
  }

  private onEstablished(gen: number): void {
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    this.handshakeTimer = null
    this.attempt = 0
    this.setConnection('online', null)
    const host = this.activeHost()
    if (host) {
      host.lastConnectedAt = Date.now()
      this.persist()
      this.emitState()
    }
    this.sendMessage({ type: 'ping', at: Date.now() })
    this.pingTimer = setInterval(() => {
      if (gen !== this.gen) return
      if (Date.now() - this.lastFrameAt > STALE_AFTER_MS) {
        this.drop(gen, 'O outro computador parou de responder.')
        return
      }
      this.sendMessage({ type: 'ping', at: Date.now() })
    }, PING_INTERVAL_MS)
    // Restaura o que a tela estava acompanhando antes de cair.
    if (this.subscription) this.sendMessage({ type: 'subscribe', conversationId: this.subscription })
    for (const sessionId of this.attached) this.sendMessage({ type: 'term-attach', sessionId })
  }

  /** O túnel muda de endereço a cada abertura: guarda os novos para a próxima reconexão. */
  private updateHostFromStatus(hostName: string, urls: string[]): void {
    const host = this.activeHost()
    if (!host) return
    const nextUrls = urls.length > 0 ? urls : host.urls
    const sameUrls = nextUrls.length === host.urls.length && nextUrls.every((url, i) => url === host.urls[i])
    const nextName = hostName || host.hostName
    if (sameUrls && nextName === host.hostName) return
    host.urls = nextUrls
    host.hostName = nextName
    this.persist()
  }

  private onDenied(reason: RemoteDeniedReason, message: string): void {
    this.teardown()
    const pairing = this.mode.kind === 'pair'
    switch (reason) {
      case 'revoked':
      case 'invalid':
        if (pairing) this.backToActiveHost(message || 'O outro computador recusou o pareamento.')
        else {
          const host = this.activeHost()
          if (host) this.forgetLocally(host.id, message || 'Este computador não está mais autorizado. Pareie de novo.')
        }
        return
      case 'expired':
        if (pairing) this.backToActiveHost(EXPIRED_MESSAGE)
        else this.fail(message || 'Acesso recusado.')
        return
      case 'paused':
        if (pairing) {
          this.backToActiveHost(PAUSED_MESSAGE)
        } else {
          this.setConnection('paused', PAUSED_MESSAGE)
          this.scheduleRetry(PAUSED_RETRY_MS)
        }
        return
      case 'version':
        this.fatal(message || 'Versões incompatíveis. Atualize os dois computadores.')
        return
      default:
        this.fail(message || 'Acesso recusado.')
    }
  }

  /** O outro computador não reconhece mais este desktop: tira da lista e avisa. */
  private forgetLocally(hostId: string, message: string): void {
    const name = this.hosts.find((host) => host.id === hostId)?.hostName ?? 'O outro computador'
    this.teardown()
    this.mode = { kind: 'idle' }
    this.resetTracking()
    this.hosts = this.hosts.filter((host) => host.id !== hostId)
    if (this.activeHostId === hostId) this.activeHostId = null
    this.persist()
    this.view = { ...EMPTY_VIEW }
    this.emitState()
    this.deps.onEvent({ type: 'notice', message: `${name}: ${message}` })
  }

  private fatal(message: string): void {
    if (this.mode.kind === 'pair') {
      this.backToActiveHost(message)
      return
    }
    this.teardown()
    this.setConnection('offline', message)
    this.deps.onEvent({ type: 'notice', message })
  }
}
