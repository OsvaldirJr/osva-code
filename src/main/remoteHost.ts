// Servidor do acesso remoto: o app do celular conecta por WebSocket (rede local ou túnel),
// pareia lendo um QR e passa a espelhar as conversas e a abrir shells neste computador.
// O protocolo e a criptografia estão descritos em src/shared/remote.ts.

import { createServer, type IncomingMessage, type Server } from 'http'
import { hostname, homedir, networkInterfaces, tmpdir } from 'os'
import { mkdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import type { Duplex } from 'stream'
import nacl from 'tweetnacl'
import QRCode from 'qrcode'
import { WebSocketServer, WebSocket, type RawData } from 'ws'
import { withoutChatViews } from '../shared/artifactView'
import {
  REMOTE_DEFAULT_PORT,
  REMOTE_MAX_AUDIO_CHARS,
  REMOTE_MAX_AUDIO_SECONDS,
  REMOTE_MAX_FRAME_BYTES,
  REMOTE_MAX_IMAGE_CHARS,
  REMOTE_MAX_IMAGES,
  REMOTE_PAIRING_TTL_MS,
  REMOTE_PROTOCOL_VERSION,
  REMOTE_TOKEN_OFFER_ID,
  REMOTE_WS_PATH,
  type RemoteClearFrame,
  type RemoteClientMessage,
  type RemoteConversation,
  type RemoteDeniedReason,
  type RemoteHostMessage,
  type RemoteHostState,
  type RemoteHostStatus,
  type RemotePairRequest,
  type RemotePairingOffer,
  type RemotePermissionDecision,
  type RemoteRelayState,
  type RemoteRelayStatus,
  type RemoteRendererCommand,
  type RemoteSnapshot,
  type RemoteTerminalInfo,
  REMOTE_DEFAULT_RELAY_URL
} from '../shared/remote'
import {
  createRemoteCrypto,
  encodePairingLink,
  fromBase64,
  generateAccessToken,
  generateHostId,
  normalizeRelayUrl,
  relayConnectUrl,
  toBase64,
  type RemoteChannel
} from '../shared/remoteCrypto'
import type { TerminalEvent, TerminalSessionInfo } from '../shared/types'
import { RelayLink } from './remoteRelay'
import { openMedia } from './media'
import type { MediaInfo } from '../shared/media'
import { loadRemoteStore, saveRemoteStore, type StoredDevice, type StoredRelay } from './remoteStore'
import { createTunnel } from './tunnel'

const crypto = createRemoteCrypto(nacl)

/** Tempo para o app concluir o aperto de mão. */
const HANDSHAKE_TIMEOUT_MS = 10_000
/** Maior quadro aceito do celular: um prompt com fotos e áudio. */
const MAX_PAYLOAD = REMOTE_MAX_FRAME_BYTES
/** Áudios do celular esperando transcrição; apagados depois deste tempo. */
const REMOTE_AUDIO_TTL_MS = 15 * 60_000
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const AUDIO_EXTENSIONS: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/3gpp': '3gp'
}
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/** Imagens do prompt do celular, validadas; null se alguma vier fora do formato. */
function remoteImages(value: unknown): { dataUrl: string }[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > REMOTE_MAX_IMAGES) return null
  const images: { dataUrl: string }[] = []
  for (const item of value) {
    if (!isRecord(item)) return null
    const mime = text(item.mime, 40)
    const data = text(item.data, REMOTE_MAX_IMAGE_CHARS)
    if (!mime || !IMAGE_MIMES.has(mime) || !data || !BASE64.test(data)) return null
    images.push({ dataUrl: `data:${mime};base64,${data}` })
  }
  return images
}

/** Grava o áudio do celular num arquivo temporário para a janela transcrever. */
function saveRemoteAudio(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const mime = text(value.mime, 40)
  const data = text(value.data, REMOTE_MAX_AUDIO_CHARS)
  const seconds = typeof value.seconds === 'number' ? value.seconds : NaN
  const extension = mime ? AUDIO_EXTENSIONS[mime] : undefined
  if (!extension || !data || !BASE64.test(data) || !(seconds >= 0 && seconds <= REMOTE_MAX_AUDIO_SECONDS + 5)) return null
  const dir = join(tmpdir(), 'osvacode-remote-audio')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${randomUUID()}.${extension}`)
  writeFileSync(path, Buffer.from(data, 'base64'))
  setTimeout(() => rmSync(path, { force: true }), REMOTE_AUDIO_TTL_MS).unref()
  return path
}
/** Quanto do histórico do terminal vai ao anexar. */
const TERMINAL_HISTORY_TAIL = 200_000
/** Tentativas de pareamento/autenticação erradas antes de travar por um tempo. */
const MAX_FAILURES = 8
const FAILURE_WINDOW_MS = 60_000
const PING_INTERVAL_MS = 10_000
/** Conexões ainda no aperto de mão ao mesmo tempo. */
const MAX_PENDING = 20

export interface RemoteTerminalBridge {
  start: (input: { sessionId: string; cwd: string; cols: number; rows: number }) => TerminalSessionInfo
  write: (sessionId: string, data: string) => void
  resize: (sessionId: string, cols: number, rows: number) => void
  stop: (sessionId: string) => void
  history: (sessionId: string) => { session: TerminalSessionInfo | null; buffer: string }
  list: () => TerminalSessionInfo[]
}

export interface RemoteHostDeps {
  appVersion: string
  terminals: RemoteTerminalBridge
  /** Manda um pedido para a janela do desktop (prompt, parar, conversas assinadas). */
  toRenderer: (command: RemoteRendererCommand) => void
  respondPermission: (permissionId: string, decision: RemotePermissionDecision) => void
  onState: (state: RemoteHostState) => void
  onPaired: (deviceName: string) => void
}

interface PendingOffer {
  offerId: string
  key: Uint8Array
  expiresAt: number
}

interface Client {
  socket: WebSocket
  address: string
  challenge: Uint8Array
  deviceId: string | null
  channel: RemoteChannel | null
  subscribed: string | null
  /** O app deste aparelho desenha as visualizações do chat. */
  views: boolean
  attached: Set<string>
  lastConversation: string
  lastSessions: string
  lastStatus: string
  latencyMs: number | null
  pingSentAt: number | null
  handshakeTimer: ReturnType<typeof setTimeout> | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function text(value: unknown, max = 200_000): string | null {
  return typeof value === 'string' && value.length <= max ? value : null
}

function size(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(500, Math.max(4, Math.round(value))) : fallback
}

/** Endereços IPv4 da rede local (Wi-Fi/cabo), sem loopback e sem interfaces virtuais comuns. */
function lanAddresses(): string[] {
  const found: string[] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/^(utun|awdl|llw|bridge|docker|veth|vmnet|vboxnet|lo)/i.test(name)) continue
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) found.push(item.address)
    }
  }
  // 192.168.x e 10.x primeiro: são as redes de casa e escritório mais comuns
  return found.sort((a, b) => Number(!/^(192\.168|10)\./.test(a)) - Number(!/^(192\.168|10)\./.test(b)))
}

export class RemoteHost {
  private readonly deps: RemoteHostDeps
  private enabled = false
  private devices: StoredDevice[] = []
  private server: Server | null = null
  private wss: WebSocketServer | null = null
  private port: number | null = null
  private readonly clients = new Set<Client>()
  private offer: PendingOffer | null = null
  private snapshot: RemoteSnapshot = { activeConversationId: null, cwd: null, sessions: [], conversations: [] }
  private readonly terminalOwners = new Map<string, { deviceId: string; name: string }>()
  /** Conversas pedidas com 'start', por ref: o celular reenvia ao reconectar e não pode duplicar. */
  private readonly starts = new Map<string, { deviceId: string; conversationId: string | null; at: number }>()
  private readonly tunnel = createTunnel()
  private tunnelBusy = false
  private error: string | null = null
  private failures: number[] = []
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private lastWatch = ''
  /** Acesso por código pelo relay (null até a primeira configuração). */
  private relay: StoredRelay | null = null
  private relayLink: RelayLink | null = null
  /** URL com que a ligação atual foi aberta, para reabrir quando o endereço muda. */
  private relayLinkUrl = ''
  private relayStatus: RemoteRelayStatus = 'off'
  private relayError: string | null = null
  private tokenKey: Uint8Array | null = null

  constructor(deps: RemoteHostDeps) {
    this.deps = deps
  }

  // -------------------------------------------------------------------------
  // Ciclo de vida
  // -------------------------------------------------------------------------

  async init(): Promise<void> {
    const stored = loadRemoteStore()
    this.devices = stored.devices
    this.enabled = stored.enabled
    this.relay = stored.relay
    this.tokenKey = this.relay ? crypto.tokenKey(this.relay.token) : null
    if (this.enabled) {
      try {
        await this.listen()
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
        this.enabled = false
      }
    }
    this.syncRelay()
    this.emitState()
  }

  state(): RemoteHostState {
    const connected = new Map<string, Client>()
    for (const client of this.clients) {
      if (client.deviceId && client.channel) connected.set(client.deviceId, client)
    }
    return {
      enabled: this.enabled,
      port: this.port,
      lanUrls: this.lanUrls(),
      tunnelUrl: this.tunnel.url(),
      tunnelBusy: this.tunnelBusy,
      error: this.error,
      relay: this.relayState(),
      devices: this.devices.map((device) => ({
        id: device.id,
        name: device.name,
        platform: device.platform,
        pairedAt: device.pairedAt,
        lastSeenAt: device.lastSeenAt,
        connected: connected.has(device.id),
        latencyMs: connected.get(device.id)?.latencyMs ?? null
      }))
    }
  }

  async setEnabled(on: boolean): Promise<RemoteHostState> {
    if (on === this.enabled && (!on || this.server)) return this.state()
    this.error = null
    if (on) {
      try {
        await this.listen()
        this.enabled = true
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err)
        this.enabled = false
      }
    } else {
      this.enabled = false
      this.offer = null
      this.closeServer('paused', 'O acesso remoto foi pausado no computador.')
    }
    this.persist()
    this.syncRelay()
    this.emitState()
    return this.state()
  }

  /** Liga/desliga o acesso por código e troca o endereço do relay. Ligar liga o acesso remoto. */
  async configureRelay(input: { enabled?: boolean; url?: string }): Promise<RemoteHostState> {
    const relay = this.ensureRelay()
    this.relayError = null
    if (typeof input.url === 'string') {
      const url = input.url.trim() ? normalizeRelayUrl(input.url) : ''
      if (url === null) {
        this.relayError = 'Endereço do relay inválido. Use algo como relay.seudominio.com.'
        this.emitState()
        return this.state()
      }
      relay.url = url
    }
    if (typeof input.enabled === 'boolean') relay.enabled = input.enabled
    if (relay.enabled && !relay.url) relay.url = REMOTE_DEFAULT_RELAY_URL
    if (relay.enabled && !relay.url) {
      relay.enabled = false
      this.relayError = 'Informe o endereço do relay antes de ligar.'
    }
    this.persist()
    if (relay.enabled && !this.enabled) await this.setEnabled(true)
    this.syncRelay()
    this.afterAddressChange()
    return this.state()
  }

  /** Gera outro token. Quem já pareou continua com a própria chave; o token antigo para de valer. */
  regenerateToken(): RemoteHostState {
    const relay = this.ensureRelay()
    relay.token = generateAccessToken(crypto.random)
    this.tokenKey = crypto.tokenKey(relay.token)
    this.persist()
    this.emitState()
    return this.state()
  }

  async startPairing(): Promise<RemotePairingOffer> {
    if (!this.enabled || !this.server) {
      await this.setEnabled(true)
      if (!this.server) throw new Error(this.error ?? 'Não foi possível ligar o acesso remoto.')
    }
    const urls = this.urls()
    if (urls.length === 0) {
      throw new Error('Este computador não está em nenhuma rede. Conecte-se ao Wi-Fi ou abra o túnel.')
    }
    const offer: PendingOffer = {
      offerId: randomUUID(),
      key: crypto.random(32),
      expiresAt: Date.now() + REMOTE_PAIRING_TTL_MS
    }
    this.offer = offer
    const link = encodePairingLink({
      v: REMOTE_PROTOCOL_VERSION,
      host: hostname(),
      urls,
      offerId: offer.offerId,
      key: toBase64(offer.key),
      expiresAt: offer.expiresAt
    })
    const qrDataUrl = await QRCode.toDataURL(link, { errorCorrectionLevel: 'M', margin: 1, width: 480 })
    return { offerId: offer.offerId, link, qrDataUrl, expiresAt: offer.expiresAt }
  }

  cancelPairing(): void {
    this.offer = null
  }

  revoke(deviceId: string, message = 'Este celular foi removido no computador.'): RemoteHostState {
    this.devices = this.devices.filter((device) => device.id !== deviceId)
    for (const client of [...this.clients]) {
      if (client.deviceId === deviceId) this.deny(client, 'revoked', message)
    }
    // shells abertos pelo aparelho revogado não ficam rodando sem dono
    for (const [sessionId, owner] of [...this.terminalOwners]) {
      if (owner.deviceId !== deviceId) continue
      this.terminalOwners.delete(sessionId)
      if (this.deps.terminals.history(sessionId).session?.running) this.deps.terminals.stop(sessionId)
    }
    this.persist()
    this.emitState()
    return this.state()
  }

  async setTunnel(on: boolean): Promise<RemoteHostState> {
    if (!on) {
      this.tunnel.stop()
      this.tunnelBusy = false
      this.afterAddressChange()
      return this.state()
    }
    if (!this.enabled || !this.port) await this.setEnabled(true)
    if (!this.port) return this.state()
    this.tunnelBusy = true
    this.error = null
    this.emitState()
    try {
      await this.tunnel.start(this.port, () => this.afterAddressChange())
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err)
    } finally {
      this.tunnelBusy = false
    }
    this.afterAddressChange()
    return this.state()
  }

  shutdown(): void {
    this.tunnel.stop()
    this.stopRelayLink()
    this.closeServer('paused', 'O OsvaCode foi fechado no computador.')
  }

  // -------------------------------------------------------------------------
  // Relay
  // -------------------------------------------------------------------------

  private ensureRelay(): StoredRelay {
    if (!this.relay) {
      this.relay = {
        enabled: false,
        url: '',
        hostId: generateHostId(crypto.random),
        secret: toBase64(crypto.random(32)),
        token: generateAccessToken(crypto.random)
      }
      this.tokenKey = crypto.tokenKey(this.relay.token)
    }
    return this.relay
  }

  private relayState(): RemoteRelayState {
    return {
      enabled: Boolean(this.relay?.enabled),
      url: this.relay?.url ?? '',
      hostId: this.relay?.hostId ?? '',
      token: this.relay?.token ?? '',
      status: this.relayStatus,
      error: this.relayError
    }
  }

  /** Liga a ligação com o relay quando deve estar ligada; reabre se o endereço mudou. */
  private syncRelay(): void {
    const relay = this.relay
    const shouldRun = Boolean(this.enabled && relay?.enabled && relay.url)
    if (!shouldRun || !relay) {
      this.stopRelayLink()
      return
    }
    if (this.relayLink && this.relayLinkUrl === relay.url) return
    this.stopRelayLink()
    this.relayLinkUrl = relay.url
    this.relayLink = new RelayLink({
      url: relay.url,
      hostId: relay.hostId,
      secret: relay.secret,
      onIncoming: (socket, address) => {
        if (!this.enabled) {
          socket.terminate()
          return
        }
        this.accept(socket, address)
      },
      onStatus: (status, error) => {
        if (status === this.relayStatus && error === this.relayError) return
        this.relayStatus = status
        this.relayError = error
        this.emitState()
      }
    })
    this.relayLink.start()
  }

  private stopRelayLink(): void {
    const link = this.relayLink
    this.relayLink = null
    this.relayLinkUrl = ''
    link?.stop()
    this.relayStatus = 'off'
  }

  // -------------------------------------------------------------------------
  // Dados vindos do desktop
  // -------------------------------------------------------------------------

  /** Estado das conversas publicado pela janela; vai para quem estiver conectado. */
  updateSnapshot(snapshot: RemoteSnapshot): void {
    if (!isRecord(snapshot) || !Array.isArray(snapshot.sessions) || !Array.isArray(snapshot.conversations)) return
    this.snapshot = snapshot
    for (const client of this.clients) {
      if (!client.channel) continue
      this.pushStatus(client)
      this.pushSessions(client)
      this.pushConversation(client)
    }
  }

  /** A janela não conseguiu pôr o prompt do celular na conversa: avisa quem está olhando. */
  promptRejected(conversationId: string, message: string): void {
    for (const client of this.clients) {
      if (client.channel && client.subscribed === conversationId) this.send(client, { type: 'error', message })
    }
  }

  /** A janela criou (ou não) a conversa pedida com 'start': avisa o aparelho que pediu. */
  startResult(ref: string, result: { conversationId: string } | { error: string }): void {
    const entry = this.starts.get(ref)
    if (!entry) return
    if ('error' in result) this.starts.delete(ref)
    else entry.conversationId = result.conversationId
    const message: RemoteHostMessage =
      'error' in result
        ? { type: 'error', message: result.error, ref }
        : { type: 'started', ref, conversationId: result.conversationId }
    for (const client of this.clients) {
      if (client.channel && client.deviceId === entry.deviceId) this.send(client, message)
    }
  }

  /** Eventos do terminal integrado (todos passam aqui; só os anexados seguem ao celular). */
  onTerminalEvent(event: TerminalEvent): void {
    if (this.clients.size === 0) return
    if (event.type === 'data') {
      for (const client of this.clients) {
        if (client.channel && client.attached.has(event.sessionId)) {
          this.send(client, { type: 'term-data', sessionId: event.sessionId, data: event.data })
        }
      }
      return
    }
    if (event.type === 'exit') {
      for (const client of this.clients) {
        if (client.channel && client.attached.has(event.sessionId)) {
          this.send(client, { type: 'term-exit', sessionId: event.sessionId, code: event.code })
        }
      }
    }
    if (event.type === 'exit' || event.type === 'status') this.broadcastTerminals()
  }

  // -------------------------------------------------------------------------
  // Servidor
  // -------------------------------------------------------------------------

  private lanUrls(): string[] {
    if (!this.port) return []
    return lanAddresses().map((ip) => `ws://${ip}:${this.port}${REMOTE_WS_PATH}`)
  }

  /** Endereços para conectar, em ordem: rede local, relay (fixo) e túnel. */
  private urls(): string[] {
    const tunnel = this.tunnel.url()
    const list = this.lanUrls()
    if (this.relay?.enabled && this.relay.url && this.enabled) list.push(relayConnectUrl(this.relay.url, this.relay.hostId))
    if (tunnel) list.push(`${tunnel.replace(/^http/, 'ws')}${REMOTE_WS_PATH}`)
    return list
  }

  private listen(): Promise<void> {
    if (this.server) return Promise.resolve()
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('OsvaCode')
    })
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const path = (request.url ?? '').split('?')[0]
      if (path !== REMOTE_WS_PATH || !this.enabled) {
        socket.destroy()
        return
      }
      wss.handleUpgrade(request, socket, head, (ws) => this.accept(ws, request.socket.remoteAddress ?? ''))
    })
    return new Promise((resolve, reject) => {
      const tryListen = (port: number): void => {
        server.once('error', (error: NodeJS.ErrnoException) => {
          if (error.code === 'EADDRINUSE' && port < REMOTE_DEFAULT_PORT + 10) {
            tryListen(port + 1)
            return
          }
          reject(new Error(`Não foi possível abrir a porta do acesso remoto (${error.code ?? error.message}).`))
        })
        server.listen(port, '0.0.0.0', () => {
          server.removeAllListeners('error')
          server.on('error', (error) => {
            this.error = error.message
            this.emitState()
          })
          this.server = server
          this.wss = wss
          this.port = port
          this.pingTimer = setInterval(() => this.pingAll(), PING_INTERVAL_MS)
          resolve()
        })
      }
      tryListen(REMOTE_DEFAULT_PORT)
    })
  }

  private closeServer(reason: RemoteDeniedReason, message: string): void {
    for (const client of [...this.clients]) this.deny(client, reason, message)
    this.clients.clear()
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.pingTimer = null
    this.tunnel.stop()
    this.tunnelBusy = false
    this.wss?.close()
    this.server?.close()
    this.wss = null
    this.server = null
    this.port = null
    this.syncWatch()
  }

  private persist(): void {
    try {
      saveRemoteStore(this.enabled, this.devices, this.relay)
    } catch (err) {
      this.error = `Não foi possível salvar os dispositivos: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  private emitState(): void {
    this.deps.onState(this.state())
  }

  private afterAddressChange(): void {
    for (const client of this.clients) if (client.channel) this.pushStatus(client)
    this.emitState()
  }

  /** Trava novas tentativas por um minuto depois de muitas falhas (força bruta, QR velho em loop). */
  private blocked(): boolean {
    const now = Date.now()
    this.failures = this.failures.filter((at) => now - at < FAILURE_WINDOW_MS)
    return this.failures.length >= MAX_FAILURES
  }

  private fail(client: Client, reason: RemoteDeniedReason, message: string): void {
    this.failures.push(Date.now())
    this.deny(client, reason, message)
  }

  // -------------------------------------------------------------------------
  // Conexões
  // -------------------------------------------------------------------------

  /** Conexão nova, da rede/túnel (servidor local) ou do relay (já repassada). */
  private accept(socket: WebSocket, address: string): void {
    const client: Client = {
      socket,
      address,
      challenge: crypto.random(32),
      deviceId: null,
      channel: null,
      subscribed: null,
      views: false,
      attached: new Set(),
      lastConversation: '',
      lastSessions: '',
      lastStatus: '',
      latencyMs: null,
      pingSentAt: null,
      handshakeTimer: null
    }
    this.clients.add(client)
    const pending = [...this.clients].filter((item) => !item.channel).length
    if (pending > MAX_PENDING) {
      this.deny(client, 'invalid', 'Conexões demais ao mesmo tempo. Tente de novo em instantes.')
      return
    }
    client.handshakeTimer = setTimeout(() => {
      if (!client.channel) this.deny(client, 'invalid', 'O aperto de mão demorou demais.')
    }, HANDSHAKE_TIMEOUT_MS)

    socket.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        this.fail(client, 'invalid', 'Quadro inesperado.')
        return
      }
      this.onFrame(client, data.toString())
    })
    socket.on('pong', () => {
      if (client.pingSentAt === null) return
      client.latencyMs = Date.now() - client.pingSentAt
      client.pingSentAt = null
    })
    socket.on('close', () => this.drop(client))
    socket.on('error', () => this.drop(client))

    this.sendClear(client, {
      t: 'hello',
      v: REMOTE_PROTOCOL_VERSION,
      challenge: toBase64(client.challenge),
      hostName: hostname()
    })
  }

  private drop(client: Client): void {
    if (!this.clients.delete(client)) return
    if (client.handshakeTimer) clearTimeout(client.handshakeTimer)
    if (client.deviceId && client.channel) {
      const device = this.devices.find((item) => item.id === client.deviceId)
      if (device) {
        device.lastSeenAt = Date.now()
        this.persist()
      }
    }
    this.syncWatch()
    this.emitState()
  }

  private deny(client: Client, reason: RemoteDeniedReason, message: string): void {
    this.sendClear(client, { t: 'denied', reason, message })
    try {
      client.socket.close(4000, reason)
    } catch {
      // já fechado
    }
    // terminate garante a saída mesmo se o outro lado não responder ao close
    setTimeout(() => client.socket.terminate(), 1000).unref()
    this.drop(client)
  }

  private sendClear(client: Client, frame: RemoteClearFrame): void {
    if (client.socket.readyState !== WebSocket.OPEN) return
    client.socket.send(JSON.stringify(frame))
  }

  private send(client: Client, message: RemoteHostMessage): void {
    if (!client.channel || client.socket.readyState !== WebSocket.OPEN) return
    client.socket.send(JSON.stringify(client.channel.seal(message)))
  }

  private pingAll(): void {
    for (const client of this.clients) {
      if (!client.channel || client.socket.readyState !== WebSocket.OPEN) continue
      if (client.pingSentAt !== null && Date.now() - client.pingSentAt > PING_INTERVAL_MS * 3) {
        client.socket.terminate()
        continue
      }
      client.pingSentAt = client.pingSentAt ?? Date.now()
      client.socket.ping()
    }
    this.emitState()
  }

  private onFrame(client: Client, raw: string): void {
    let frame: unknown
    try {
      frame = JSON.parse(raw)
    } catch {
      this.fail(client, 'invalid', 'Quadro ilegível.')
      return
    }
    if (!isRecord(frame) || typeof frame.t !== 'string') {
      this.fail(client, 'invalid', 'Quadro ilegível.')
      return
    }

    if (client.channel) {
      if (frame.t !== 'enc' || typeof frame.n !== 'string' || typeof frame.b !== 'string') {
        this.deny(client, 'invalid', 'Quadro sem criptografia.')
        return
      }
      let message: RemoteClientMessage
      try {
        message = client.channel.open<RemoteClientMessage>({ n: frame.n, b: frame.b })
      } catch {
        this.deny(client, 'invalid', 'Quadro cifrado inválido.')
        return
      }
      this.onMessage(client, message)
      return
    }

    if (frame.t === 'pair') this.onPair(client, frame)
    else if (frame.t === 'auth') this.onAuth(client, frame)
    else this.fail(client, 'invalid', 'Aperto de mão inesperado.')
  }

  private onPair(client: Client, frame: Record<string, unknown>): void {
    if (this.blocked()) {
      this.deny(client, 'invalid', 'Muitas tentativas de pareamento erradas. Espere um minuto e tente de novo.')
      return
    }
    // Pareamento por código (token fixo, pelo relay) ou pelo QR (oferta de uso único)
    const usingToken = frame.offerId === REMOTE_TOKEN_OFFER_ID
    let key: Uint8Array
    if (usingToken) {
      if (!this.relay?.enabled || !this.tokenKey) {
        this.fail(client, 'invalid', 'O acesso por código está desligado neste computador.')
        return
      }
      key = this.tokenKey
    } else {
      const offer = this.offer
      if (!offer || frame.offerId !== offer.offerId) {
        this.fail(client, 'expired', 'Este QR não vale mais. Gere outro no computador.')
        return
      }
      if (Date.now() > offer.expiresAt) {
        this.offer = null
        this.fail(client, 'expired', 'O QR venceu. Gere outro no computador.')
        return
      }
      key = offer.key
    }
    const request =
      typeof frame.nonce === 'string' && typeof frame.box === 'string'
        ? crypto.openJson<RemotePairRequest>(key, frame.nonce, frame.box)
        : null
    if (!request || request.challenge !== toBase64(client.challenge) || typeof request.clientNonce !== 'string') {
      this.fail(
        client,
        'invalid',
        usingToken ? 'Código de acesso errado. Confira o token no computador.' : 'O pareamento não confere.'
      )
      return
    }
    let clientNonce: Uint8Array
    try {
      clientNonce = fromBase64(request.clientNonce)
    } catch {
      this.fail(client, 'invalid', 'O pareamento não confere.')
      return
    }
    if (client.socket.readyState !== WebSocket.OPEN) return
    // a oferta do QR vale uma vez só; o token continua valendo até ser trocado
    if (!usingToken) this.offer = null

    const device: StoredDevice = {
      id: randomUUID(),
      name: (text(request.deviceName, 80) ?? '').trim() || 'Celular',
      platform: text(request.platform, 40) ?? '',
      pairedAt: Date.now(),
      lastSeenAt: Date.now(),
      key: toBase64(crypto.random(32))
    }
    this.devices = [...this.devices, device]
    this.persist()

    const pairing = crypto.channel(key)
    client.socket.send(
      JSON.stringify(pairing.seal({ type: 'paired', deviceId: device.id, deviceKey: device.key, hostName: hostname() }))
    )
    this.deps.onPaired(device.name)
    this.authenticated(client, device, clientNonce)
  }

  private onAuth(client: Client, frame: Record<string, unknown>): void {
    const device = this.devices.find((item) => item.id === frame.deviceId)
    if (!device) {
      this.deny(client, 'revoked', 'Este celular não está mais pareado com o computador. Pareie de novo.')
      return
    }
    const key = fromBase64(device.key)
    const body =
      typeof frame.nonce === 'string' && typeof frame.box === 'string'
        ? crypto.openJson<{ challenge?: string }>(key, frame.nonce, frame.box)
        : null
    if (!body || body.challenge !== toBase64(client.challenge) || typeof frame.clientNonce !== 'string') {
      this.deny(client, 'invalid', 'A chave deste celular não confere. Pareie de novo.')
      return
    }
    let clientNonce: Uint8Array
    try {
      clientNonce = fromBase64(frame.clientNonce)
    } catch {
      this.deny(client, 'invalid', 'A chave deste celular não confere. Pareie de novo.')
      return
    }
    device.lastSeenAt = Date.now()
    this.persist()
    this.authenticated(client, device, clientNonce)
  }

  private authenticated(client: Client, device: StoredDevice, clientNonce: Uint8Array): void {
    if (client.handshakeTimer) clearTimeout(client.handshakeTimer)
    client.handshakeTimer = null
    client.deviceId = device.id
    client.channel = crypto.channel(crypto.sessionKey(fromBase64(device.key), client.challenge, clientNonce))
    this.pushStatus(client)
    this.pushSessions(client)
    this.send(client, { type: 'terminals', items: this.terminalList() })
    this.emitState()
  }

  private deviceName(client: Client): string {
    return this.devices.find((item) => item.id === client.deviceId)?.name ?? 'Celular'
  }

  /** Conversa nova vinda do celular, já com a primeira mensagem. */
  private startConversation(client: Client, message: Extract<RemoteClientMessage, { type: 'start' }>): void {
    const ref = text(message.ref, 100)
    const body = text(message.text)
    if (!ref || !body?.trim() || !client.deviceId) return
    const fail = (error: string): void => this.send(client, { type: 'error', message: error, ref })

    const known = this.starts.get(ref)
    if (known) {
      // reenvio depois de cair a conexão: responde de novo se já criou; se ainda está criando, espera
      if (known.conversationId) this.send(client, { type: 'started', ref, conversationId: known.conversationId })
      return
    }
    const asked = message.folder == null ? null : text(message.folder, 4096)
    if (message.folder != null && !asked) return fail('Pasta inválida.')
    const folder = asked ?? this.snapshot.cwd
    if (!folder) return fail('Nenhuma conversa aberta no computador para usar a pasta. Escolha uma pasta.')
    // só pastas que o computador já usa em alguma conversa: o celular não abre pasta arbitrária
    const knownFolders = new Set([this.snapshot.cwd, ...this.snapshot.sessions.map((item) => item.folder)])
    if (!knownFolders.has(folder)) return fail('Essa pasta não está em nenhuma conversa do computador.')

    const cutoff = Date.now() - 60 * 60_000
    for (const [key, entry] of this.starts) if (entry.at < cutoff) this.starts.delete(key)
    this.starts.set(ref, { deviceId: client.deviceId, conversationId: null, at: Date.now() })
    this.deps.toRenderer({ type: 'start', ref, text: body, folder, deviceName: this.deviceName(client) })
    // janela travada ou ainda carregando: libera o celular em vez de deixá-lo esperando para sempre
    setTimeout(() => {
      if (this.starts.get(ref)?.conversationId === null) {
        this.startResult(ref, { error: 'O computador não respondeu a tempo. Tente enviar de novo.' })
      }
    }, 60_000)
  }

  // -------------------------------------------------------------------------
  // Mensagens do app
  // -------------------------------------------------------------------------

  private onMessage(client: Client, message: RemoteClientMessage): void {
    if (!isRecord(message) || typeof message.type !== 'string') return
    switch (message.type) {
      case 'ping':
        this.send(client, { type: 'pong', at: typeof message.at === 'number' ? message.at : 0, hostTime: Date.now() })
        return
      case 'subscribe': {
        const id = typeof message.conversationId === 'string' ? message.conversationId : null
        client.subscribed = id
        client.views = message.views === true
        client.lastConversation = ''
        this.syncWatch()
        this.pushConversation(client)
        return
      }
      case 'prompt': {
        const id = text(message.conversationId, 200)
        const body = text(message.text) ?? ''
        const images = remoteImages(message.images)
        if (!id || !images) return
        if (!body.trim() && images.length === 0 && message.audio === undefined) return
        const session = this.snapshot.sessions.find((item) => item.id === id)
        if (!session) {
          this.send(client, { type: 'error', message: 'Essa conversa não está mais aberta no computador.' })
          return
        }
        if (session.running) {
          this.send(client, { type: 'error', message: 'A conversa ainda está respondendo. Pare antes de mandar outra mensagem.' })
          return
        }
        const deviceName = this.deviceName(client)
        const forward = (audio?: MediaInfo): void =>
          this.deps.toRenderer({
            type: 'prompt',
            conversationId: id,
            text: body,
            deviceName,
            ...(images.length > 0 ? { images } : {}),
            ...(audio ? { audio } : {})
          })
        if (message.audio === undefined) {
          forward()
          return
        }
        let audioPath: string | null
        try {
          audioPath = saveRemoteAudio(message.audio) ?? null
        } catch {
          this.send(client, { type: 'error', message: 'O computador não conseguiu salvar o áudio.' })
          return
        }
        if (!audioPath) {
          this.send(client, { type: 'error', message: 'Áudio inválido ou longo demais (máximo de 5 minutos).' })
          return
        }
        openMedia(audioPath).then(forward, (err: unknown) => {
          rmSync(audioPath, { force: true })
          this.send(client, {
            type: 'error',
            message: `O computador não conseguiu ler o áudio: ${err instanceof Error ? err.message : String(err)}`
          })
        })
        return
      }
      case 'start':
        this.startConversation(client, message)
        return
      case 'abort': {
        const id = text(message.conversationId, 200)
        if (id) this.deps.toRenderer({ type: 'abort', conversationId: id })
        return
      }
      case 'permission': {
        const permissionId = text(message.permissionId, 200)
        const decision = message.decision
        if (!permissionId || (decision !== 'allow' && decision !== 'allow-always' && decision !== 'deny')) return
        this.deps.respondPermission(permissionId, decision)
        return
      }
      case 'term-open':
        this.openTerminal(client, message)
        return
      case 'term-attach': {
        const sessionId = text(message.sessionId, 200)
        if (!sessionId) return
        const { session, buffer } = this.deps.terminals.history(sessionId)
        if (!session) {
          this.send(client, { type: 'error', message: 'Esse terminal não existe mais.' })
          return
        }
        client.attached.add(sessionId)
        this.send(client, { type: 'term-history', sessionId, buffer: buffer.slice(-TERMINAL_HISTORY_TAIL) })
        if (!session.running) this.send(client, { type: 'term-exit', sessionId, code: session.exitCode ?? null })
        return
      }
      case 'term-detach': {
        const sessionId = text(message.sessionId, 200)
        if (sessionId) client.attached.delete(sessionId)
        return
      }
      case 'term-input': {
        const sessionId = text(message.sessionId, 200)
        const data = text(message.data, 64_000)
        if (sessionId && data && client.attached.has(sessionId)) this.deps.terminals.write(sessionId, data)
        return
      }
      case 'term-resize': {
        const sessionId = text(message.sessionId, 200)
        if (sessionId && client.attached.has(sessionId)) {
          this.deps.terminals.resize(sessionId, size(message.cols, 80), size(message.rows, 24))
        }
        return
      }
      case 'term-close': {
        const sessionId = text(message.sessionId, 200)
        if (sessionId && client.attached.has(sessionId)) {
          client.attached.delete(sessionId)
          this.deps.terminals.stop(sessionId)
        }
        return
      }
      case 'forget':
        if (client.deviceId) this.revoke(client.deviceId, 'Este celular esqueceu o computador.')
        return
      case 'term-list':
        this.send(client, { type: 'terminals', items: this.terminalList() })
        return
      default:
        return
    }
  }

  private openTerminal(client: Client, message: Extract<RemoteClientMessage, { type: 'term-open' }>): void {
    const ref = text(message.ref, 200) ?? ''
    const cwd = text(message.cwd, 4000) || this.snapshot.cwd || homedir()
    const sessionId = `remote-${randomUUID()}`
    try {
      this.terminalOwners.set(sessionId, { deviceId: client.deviceId ?? '', name: this.deviceName(client) })
      client.attached.add(sessionId)
      const info = this.deps.terminals.start({
        sessionId,
        cwd,
        cols: size(message.cols, 80),
        rows: size(message.rows, 24)
      })
      this.send(client, { type: 'term-opened', ref, session: this.toTerminalInfo(info) })
      this.broadcastTerminals()
    } catch (err) {
      client.attached.delete(sessionId)
      this.terminalOwners.delete(sessionId)
      this.send(client, {
        type: 'error',
        ref,
        message: `Não foi possível abrir o shell: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  // -------------------------------------------------------------------------
  // Envio de estado
  // -------------------------------------------------------------------------

  private status(): RemoteHostStatus {
    return {
      hostName: hostname(),
      platform: process.platform,
      cwd: this.snapshot.cwd || homedir(),
      activeConversationId: this.snapshot.activeConversationId,
      urls: this.urls(),
      appVersion: this.deps.appVersion
    }
  }

  private pushStatus(client: Client): void {
    const status = this.status()
    const key = JSON.stringify(status)
    if (key === client.lastStatus) return
    client.lastStatus = key
    this.send(client, { type: 'status', status })
  }

  private pushSessions(client: Client): void {
    const key = JSON.stringify(this.snapshot.sessions)
    if (key === client.lastSessions) return
    client.lastSessions = key
    this.send(client, { type: 'sessions', items: this.snapshot.sessions })
  }

  private pushConversation(client: Client): void {
    if (!client.subscribed) return
    const found = this.snapshot.conversations.find((item) => item.id === client.subscribed)
    if (!found) return
    const conversation: RemoteConversation = client.views
      ? found
      : {
          ...found,
          messages: found.messages.map((item) =>
            item.kind === 'assistant' ? { ...item, content: withoutChatViews(item.content) } : item
          )
        }
    const key = JSON.stringify(conversation)
    if (key === client.lastConversation) return
    client.lastConversation = key
    this.send(client, { type: 'conversation', conversation })
  }

  /** Diz à janela quais conversas precisam ir com mensagens no snapshot. */
  private syncWatch(): void {
    const ids = [...new Set([...this.clients].map((client) => client.subscribed).filter((id): id is string => !!id))]
    ids.sort()
    const key = ids.join('\n')
    if (key === this.lastWatch) return
    this.lastWatch = key
    this.deps.toRenderer({ type: 'watch', conversationIds: ids })
  }

  private toTerminalInfo(info: TerminalSessionInfo): RemoteTerminalInfo {
    return {
      sessionId: info.sessionId,
      target: info.target,
      cwd: info.cwd,
      command: info.command,
      running: info.running,
      owner: this.terminalOwners.get(info.sessionId)?.name ?? 'Computador'
    }
  }

  private terminalList(): RemoteTerminalInfo[] {
    return this.deps.terminals.list().map((info) => this.toTerminalInfo(info))
  }

  private broadcastTerminals(): void {
    const items = this.terminalList()
    for (const client of this.clients) if (client.channel) this.send(client, { type: 'terminals', items })
  }
}
