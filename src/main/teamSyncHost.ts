// Sessão ao vivo, Host: servidor WebSocket próprio (separado do acesso remoto, que dá shell e
// conversas), worktree de integração, servidor de desenvolvimento, prévia e presença.

import { createServer, type Server } from 'http'
import { networkInterfaces } from 'os'
import { randomUUID } from 'crypto'
import { WebSocketServer, WebSocket, type RawData } from 'ws'
import {
  encodeInvite,
  isTeamSyncClientMsg,
  TEAM_SYNC_BASE_MISMATCH,
  TEAM_SYNC_DEFAULT_PORT,
  TEAM_SYNC_MAX_BYTES,
  TEAM_SYNC_WS_PATH,
  type BatchResultKind,
  type PresenceEntry,
  type SyncAuthor,
  type SyncBatch,
  type TeamSyncClientMsg,
  type TeamSyncHostMsg,
  type TeamSyncHostState
} from '../shared/teamSync'
import type { RemoteChannel } from '../shared/remoteCrypto'
import { SyncApplier } from './teamSyncApply'
import { DevServer } from './teamSyncDevServer'
import { LocalSender, type PrepareResult } from './teamSyncSender'
import { createTunnel } from './tunnel'
import { acceptHello, isEncFrame, makeChallenge, newRoomKey, parseFrame } from './teamSyncWire'
import { createIntegrationWorktree, removeIntegrationWorktree } from './workspaceActions'

const MAX_FRAME = Math.ceil(TEAM_SYNC_MAX_BYTES * 3) // conteúdo em base64, cifrado e em base64 de novo
const HELLO_TIMEOUT_MS = 15_000
const DEV_LOG_LIMIT = 200
const SELF_PRESENCE_MS = 10_000

export interface TeamSyncHostOptions {
  folder: string
  devCommand: string
  port?: number
  useTunnel: boolean
  /** Só para testes: onde criar a worktree de integração. */
  worktreeRoot?: string
}

interface Peer {
  ws: WebSocket
  code: string
  name: string
  channel: RemoteChannel
}

function lanAddresses(): string[] {
  const found: string[] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/^(utun|awdl|llw|bridge|docker|veth|vmnet|vboxnet|lo)/i.test(name)) continue
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) found.push(item.address)
    }
  }
  return found.sort((a, b) => Number(!/^(192\.168|10)\./.test(a)) - Number(!/^(192\.168|10)\./.test(b)))
}

function portOf(url: string): number | null {
  try {
    const port = Number(new URL(url).port)
    return Number.isInteger(port) && port > 0 ? port : null
  } catch {
    return null
  }
}

export class TeamSyncHost {
  private server: Server | null = null
  private wss: WebSocketServer | null = null
  private port: number | null = null
  private sessionId: string | null = null
  private roomKey: { bytes: Uint8Array; text: string } | null = null
  private baseCommit = ''
  private branch: string | null = null
  private folder = ''
  private worktree: string | null = null
  private applier: SyncApplier | null = null
  private dev: DevServer | null = null
  private devLog: string[] = []
  private previewLocal: string | null = null
  private previewOverride: string | null = null
  private useTunnel = false
  private readonly sessionTunnel = createTunnel()
  private readonly previewTunnel = createTunnel()
  private previewTunnelUrl: string | null = null
  private readonly peers = new Map<string, Peer>()
  private readonly presence = new Map<string, PresenceEntry>()
  /** Lote → código do autor, para avisar o resultado de aprovação e reversão. */
  private readonly batchAuthor = new Map<string, string>()
  private selfSender: LocalSender | null = null
  private presenceTimer: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly onChange: (state: TeamSyncHostState) => void,
    private readonly self: SyncAuthor
  ) {}

  async start(opts: TeamSyncHostOptions): Promise<TeamSyncHostState> {
    if (this.server) throw new Error('A sessão já está aberta.')
    const sessionId = randomUUID().replace(/-/g, '')
    const created = createIntegrationWorktree(opts.folder, sessionId, ...(opts.worktreeRoot ? [opts.worktreeRoot] : []))
    this.sessionId = sessionId
    this.folder = opts.folder
    this.worktree = created.path
    this.baseCommit = created.baseCommit
    this.branch = created.branch
    this.applier = new SyncApplier(created.path)
    this.roomKey = newRoomKey()
    this.useTunnel = opts.useTunnel
    this.selfSender = new LocalSender(opts.folder, created.baseCommit, this.self)
    this.presence.set(this.self.code, {
      code: this.self.code,
      name: this.self.name,
      status: 'coding',
      files: [],
      lastSyncAt: null
    })

    try {
      await this.listen(opts.port ?? TEAM_SYNC_DEFAULT_PORT)
    } catch (err) {
      this.stop({ removeWorktree: true })
      throw err
    }

    if (opts.devCommand.trim()) {
      this.dev = new DevServer(
        created.path,
        opts.devCommand.trim(),
        (line) => this.log(line),
        (url) => void this.previewFound(url)
      )
      this.dev.start()
    }
    if (opts.useTunnel && this.port) {
      this.sessionTunnel
        .start(this.port, () => this.emit())
        .then(() => this.emit())
        .catch((err: unknown) => this.log(err instanceof Error ? err.message : String(err)))
    }
    this.refreshSelfPresence()
    this.presenceTimer = setInterval(() => this.refreshSelfPresence(), SELF_PRESENCE_MS)
    this.emit()
    return this.state()
  }

  stop(opts: { removeWorktree: boolean }): void {
    if (this.presenceTimer) clearInterval(this.presenceTimer)
    this.presenceTimer = null
    for (const peer of this.peers.values()) peer.ws.close()
    this.peers.clear()
    this.wss?.close()
    this.server?.close()
    this.server = null
    this.wss = null
    this.port = null
    this.dev?.stop()
    this.dev = null
    this.sessionTunnel.stop()
    this.previewTunnel.stop()
    this.previewTunnelUrl = null
    if (opts.removeWorktree && this.worktree) removeIntegrationWorktree(this.folder, this.worktree)
    this.worktree = null
    this.applier = null
    this.sessionId = null
    this.roomKey = null
    this.presence.clear()
    this.batchAuthor.clear()
    this.previewLocal = null
    this.previewOverride = null
    this.devLog = []
    this.selfSender = null
    this.emit()
  }

  approve(batchId: string): void {
    if (!this.applier) return
    const result = this.applier.approve(batchId)
    this.notifyResult(batchId, result.result, result.message)
    this.emit()
  }

  discard(batchId: string): void {
    if (!this.applier) return
    this.applier.discard(batchId)
    this.notifyResult(batchId, 'rejected', 'O Host descartou o envio.')
    this.emit()
  }

  revertLast(): { result: BatchResultKind; message: string } {
    if (!this.applier) return { result: 'rejected', message: 'Nenhuma sessão aberta.' }
    const target = this.applier.history().find((entry) => !entry.reverted)
    const result = this.applier.revertLast()
    if (result.result === 'applied' && target) {
      const paths = target.files.map((file) => file.path)
      if (target.author.code === this.self.code) this.selfSender?.reverted(paths)
      else this.sendTo(target.author.code, { t: 'reverted', id: target.batchId, paths })
    }
    this.emit()
    return result
  }

  /** Derruba a conexão de um participante (ele tenta voltar sozinho). */
  disconnect(code: string): void {
    this.peers.get(code)?.ws.close()
  }

  setPreviewUrl(url: string | null): void {
    this.previewOverride = url?.trim() || null
    this.broadcast({ t: 'preview', url: this.previewUrl() })
    this.emit()
  }

  /** O Host envia as próprias alterações para a worktree de integração, com a mesma checagem. */
  async syncSelf(opts: { auto: boolean; allowNoGate: boolean }): Promise<PrepareResult | { kind: 'result'; result: BatchResultKind; message: string }> {
    const sender = this.selfSender
    const applier = this.applier
    if (!sender || !applier) return { kind: 'error', message: 'Nenhuma sessão aberta.' }
    this.setSelfStatus('validating')
    const prepared = await sender.prepare(opts)
    if (prepared.kind !== 'batch') {
      this.setSelfStatus(prepared.kind === 'blocked' ? 'blocked' : 'coding')
      return prepared
    }
    const result = applier.submit(prepared.batch)
    if (result.result === 'applied') sender.accepted(prepared.batch)
    this.batchAuthor.set(prepared.batch.id, this.self.code)
    this.setSelfStatus(result.result === 'applied' ? 'synced' : 'coding', result.result === 'applied')
    return { kind: 'result', result: result.result, message: result.message }
  }

  /** Atualiza os arquivos que o Host está mexendo na própria pasta (presença). */
  refreshSelfPresence(): void {
    const sender = this.selfSender
    if (!sender) return
    void sender.changedFiles().then((files) => {
      const entry = this.presence.get(this.self.code)
      if (!entry || this.selfSender !== sender) return
      if (entry.files.join('\n') === files.join('\n')) return
      entry.files = files
      this.broadcastPresence()
    })
  }

  state(): TeamSyncHostState {
    const running = this.server !== null
    return {
      running,
      sessionId: this.sessionId,
      invite: running ? this.invite() : null,
      lanUrls: this.port ? lanAddresses().map((ip) => `ws://${ip}:${this.port}${TEAM_SYNC_WS_PATH}`) : [],
      tunnelUrl: this.sessionTunnel.url(),
      previewUrl: this.previewUrl(),
      worktree: this.worktree,
      folder: running ? this.folder : null,
      presence: [...this.presence.values()],
      history: this.applier?.history() ?? [],
      pending: this.applier?.pending() ?? [],
      devLog: [...this.devLog]
    }
  }

  // -------------------------------------------------------------------------

  private invite(): string | null {
    if (!this.sessionId || !this.roomKey || !this.port) return null
    const urls = [
      ...lanAddresses().map((ip) => `ws://${ip}:${this.port}${TEAM_SYNC_WS_PATH}`),
      ...(this.sessionTunnel.url() ? [`${this.sessionTunnel.url()?.replace(/^http/, 'ws')}${TEAM_SYNC_WS_PATH}`] : []),
      `ws://127.0.0.1:${this.port}${TEAM_SYNC_WS_PATH}`
    ]
    return encodeInvite({
      v: 1,
      sessionId: this.sessionId,
      urls,
      key: this.roomKey.text,
      baseCommit: this.baseCommit,
      branch: this.branch
    })
  }

  private previewUrl(): string | null {
    if (this.previewOverride) return this.previewOverride
    if (this.previewTunnelUrl) return this.previewTunnelUrl
    if (!this.previewLocal) return null
    // na rede local, o endereço do Host no lugar de localhost (o servidor precisa aceitar conexões externas)
    const ip = lanAddresses()[0]
    return ip ? this.previewLocal.replace(/localhost|127\.0\.0\.1|\[::1\]/, ip) : this.previewLocal
  }

  private async previewFound(url: string): Promise<void> {
    this.previewLocal = url
    this.broadcast({ t: 'preview', url: this.previewUrl() })
    this.emit()
    const port = portOf(url)
    if (!this.useTunnel || !port) return
    try {
      this.previewTunnelUrl = await this.previewTunnel.start(port, () => {
        this.previewTunnelUrl = null
        this.emit()
      })
      this.broadcast({ t: 'preview', url: this.previewUrl() })
      this.emit()
    } catch (err) {
      this.log(err instanceof Error ? err.message : String(err))
    }
  }

  private listen(port: number): Promise<void> {
    const server = createServer((_req, res) => {
      res.writeHead(404)
      res.end()
    })
    const wss = new WebSocketServer({ server, path: TEAM_SYNC_WS_PATH, maxPayload: MAX_FRAME })
    wss.on('connection', (ws) => this.handleConnection(ws))
    this.server = server
    this.wss = wss
    return new Promise((resolvePromise, reject) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        reject(err.code === 'EADDRINUSE' ? new Error(`A porta ${port} já está em uso.`) : err)
      })
      server.listen(port, '0.0.0.0', () => {
        const address = server.address()
        this.port = typeof address === 'object' && address ? address.port : port
        resolvePromise()
      })
    })
  }

  private handleConnection(ws: WebSocket): void {
    const key = this.roomKey
    if (!key) {
      ws.close()
      return
    }
    const challenge = makeChallenge()
    let peer: Peer | null = null
    const timer = setTimeout(() => {
      if (!peer) ws.close()
    }, HELLO_TIMEOUT_MS)
    ws.on('error', () => ws.close())
    ws.send(JSON.stringify(challenge.frame))

    ws.on('message', (data: RawData) => {
      const frame = parseFrame(data)
      if (!peer) {
        const accepted = acceptHello(key.bytes, challenge.bytes, frame)
        clearTimeout(timer)
        if (!accepted) {
          ws.close()
          return
        }
        const { hello, channel } = accepted
        const send = (msg: TeamSyncHostMsg): void => ws.send(JSON.stringify(channel.seal(msg)))
        if (hello.baseCommit !== this.baseCommit) {
          send({ t: 'denied', reason: TEAM_SYNC_BASE_MISMATCH })
          ws.close()
          return
        }
        if (hello.code === this.self.code) {
          send({ t: 'denied', reason: 'Você já é o Host desta sessão.' })
          ws.close()
          return
        }
        this.peers.get(hello.code)?.ws.close()
        peer = { ws, code: hello.code, name: hello.name.slice(0, 60), channel }
        this.peers.set(peer.code, peer)
        const previous = this.presence.get(peer.code)
        this.presence.set(peer.code, {
          code: peer.code,
          name: peer.name,
          status: 'coding',
          files: [],
          lastSyncAt: previous?.lastSyncAt ?? null
        })
        send({ t: 'welcome', previewUrl: this.previewUrl(), presence: [...this.presence.values()] })
        this.broadcastPresence()
        return
      }
      if (!isEncFrame(frame)) {
        ws.close()
        return
      }
      let msg: unknown
      try {
        msg = peer.channel.open(frame)
      } catch {
        ws.close()
        return
      }
      if (!isTeamSyncClientMsg(msg)) return
      this.handleMessage(peer, msg)
    })

    ws.on('close', () => {
      clearTimeout(timer)
      if (!peer || this.peers.get(peer.code) !== peer) return
      this.peers.delete(peer.code)
      const entry = this.presence.get(peer.code)
      if (entry) {
        entry.status = 'offline'
        entry.files = []
      }
      this.broadcastPresence()
    })
  }

  private handleMessage(peer: Peer, msg: TeamSyncClientMsg): void {
    switch (msg.t) {
      case 'presence': {
        const entry = this.presence.get(peer.code)
        // "offline" é só o Host quem marca, quando a conexão cai
        if (!entry || msg.status === 'offline') return
        entry.status = msg.status
        entry.files = msg.files.slice(0, 500)
        this.broadcastPresence()
        return
      }
      case 'batch':
        this.receiveBatch(peer, msg.batch)
        return
      case 'hello':
        return
    }
  }

  private receiveBatch(peer: Peer, incoming: SyncBatch): void {
    const applier = this.applier
    if (!applier) return
    // o autor é quem está na conexão, não o que veio escrito no lote
    const batch: SyncBatch = { ...incoming, author: { code: peer.code, name: peer.name } }
    if (batch.baseCommit !== this.baseCommit) {
      this.notifyResult(batch.id, 'rejected', TEAM_SYNC_BASE_MISMATCH, peer.code)
      return
    }
    this.batchAuthor.set(batch.id, peer.code)
    const result = applier.submit(batch)
    this.notifyResult(batch.id, result.result, result.message, peer.code)
    if (result.result === 'applied') {
      const entry = this.presence.get(peer.code)
      if (entry) {
        entry.status = 'synced'
        entry.lastSyncAt = new Date().toISOString()
      }
      this.broadcastPresence()
    }
    this.emit()
  }

  private notifyResult(batchId: string, result: BatchResultKind, message: string, code = this.batchAuthor.get(batchId)): void {
    if (!code || code === this.self.code) return
    this.sendTo(code, { t: 'batch-result', id: batchId, result, message })
    if (result === 'applied') {
      const entry = this.presence.get(code)
      if (entry) entry.lastSyncAt = new Date().toISOString()
    }
  }

  private setSelfStatus(status: PresenceEntry['status'], synced = false): void {
    const entry = this.presence.get(this.self.code)
    if (!entry) return
    entry.status = status
    if (synced) entry.lastSyncAt = new Date().toISOString()
    this.broadcastPresence()
    this.refreshSelfPresence()
  }

  private sendTo(code: string, msg: TeamSyncHostMsg): void {
    const peer = this.peers.get(code)
    if (peer && peer.ws.readyState === WebSocket.OPEN) peer.ws.send(JSON.stringify(peer.channel.seal(msg)))
  }

  private broadcast(msg: TeamSyncHostMsg): void {
    for (const code of this.peers.keys()) this.sendTo(code, msg)
  }

  private broadcastPresence(): void {
    this.broadcast({ t: 'presence', presence: [...this.presence.values()] })
    this.emit()
  }

  private log(line: string): void {
    this.devLog.push(line)
    if (this.devLog.length > DEV_LOG_LIMIT) this.devLog.splice(0, this.devLog.length - DEV_LOG_LIMIT)
    this.emit()
  }

  private emit(): void {
    this.onChange(this.state())
  }
}
