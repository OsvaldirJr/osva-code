// Sessão ao vivo, participante: conecta ao Host pelo convite, publica presença, roda a checagem
// e envia os arquivos alterados. Reconecta sozinho se a conexão cair.

import { WebSocket, type RawData } from 'ws'
import {
  decodeInvite,
  isTeamSyncHostMsg,
  TEAM_SYNC_BASE_MISMATCH,
  type BatchResultKind,
  type SyncAuthor,
  type SyncBatch,
  type TeamSyncClientMsg,
  type TeamSyncClientState,
  type TeamSyncHostMsg,
  type TeamSyncInvite
} from '../shared/teamSync'
import type { RemoteChannel } from '../shared/remoteCrypto'
import { headCommit } from './teamSyncLocal'
import { LocalSender } from './teamSyncSender'
import { decodeKey, isChallengeFrame, isEncFrame, makeHello, parseFrame } from './teamSyncWire'

const CONNECT_TIMEOUT_MS = 6_000
const RECONNECT_MS = 5_000
const PRESENCE_MS = 10_000
const RESULT_TIMEOUT_MS = 60_000

interface SyncOptions {
  auto: boolean
  allowNoGate: boolean
}

function initialState(): TeamSyncClientState {
  return {
    connected: false,
    status: 'connecting',
    message: null,
    previewUrl: null,
    presence: [],
    myStatus: 'coding',
    gate: null,
    lastResult: null,
    autoSync: true,
    folder: null
  }
}

export class TeamSyncClient {
  private current: TeamSyncClientState = initialState()
  private invite: TeamSyncInvite | null = null
  private sender: LocalSender | null = null
  private ws: WebSocket | null = null
  private channel: RemoteChannel | null = null
  private leaving = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private presenceTimer: ReturnType<typeof setInterval> | null = null
  private queued: SyncOptions | null = null
  private syncing = false
  /** Envios esperando resposta do Host (inclusive os pendentes de aprovação). */
  private readonly inflight = new Map<string, { batch: SyncBatch; resolve?: (result: BatchResultKind) => void }>()

  constructor(
    private readonly onChange: (state: TeamSyncClientState) => void,
    private readonly self: SyncAuthor
  ) {}

  async join(inviteText: string, folder: string): Promise<TeamSyncClientState> {
    this.leave()
    this.leaving = false
    const invite = decodeInvite(inviteText)
    if (!invite) return this.fail('Convite inválido. Copie de novo o convite do Host.')
    const head = headCommit(folder)
    this.current = { ...initialState(), folder }
    if (!head) return this.fail('Esta pasta não é um repositório git com commits.')
    if (head !== invite.baseCommit) return this.fail(TEAM_SYNC_BASE_MISMATCH)
    this.invite = invite
    this.sender = new LocalSender(folder, invite.baseCommit, this.self)
    const ok = await this.connect()
    if (!ok && this.current.status !== 'denied') {
      this.update({ status: 'offline', message: 'Não consegui falar com o Host. Tentando de novo…' })
      this.scheduleReconnect()
    }
    this.presenceTimer = setInterval(() => this.refreshPresence(), PRESENCE_MS)
    return this.state()
  }

  leave(): void {
    this.leaving = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.presenceTimer) clearInterval(this.presenceTimer)
    this.reconnectTimer = null
    this.presenceTimer = null
    this.ws?.close()
    this.ws = null
    this.channel = null
    this.invite = null
    this.sender = null
    this.queued = null
    for (const item of this.inflight.values()) item.resolve?.('rejected')
    this.inflight.clear()
    if (this.current.folder) {
      this.current = { ...initialState(), status: 'offline', message: 'Você saiu da sessão.' }
      this.emit()
    }
  }

  setAutoSync(on: boolean): void {
    this.update({ autoSync: on })
  }

  /** Checa e envia. Sem conexão, guarda o pedido e envia quando voltar. */
  async sync(opts: SyncOptions): Promise<TeamSyncClientState> {
    const sender = this.sender
    if (!sender) return this.state()
    if (opts.auto && !this.current.autoSync) return this.state()
    if (!this.current.connected) {
      this.queued = opts
      this.update({ message: 'Sem conexão com o Host: o envio sai quando a conexão voltar.' })
      return this.state()
    }
    if (this.syncing) return this.state()
    this.syncing = true
    try {
      this.update({ myStatus: 'validating', message: null })
      this.sendPresence()
      const prepared = await sender.prepare({ ...opts, onGate: (gate) => this.update({ gate }) })
      if (prepared.kind === 'blocked') {
        this.update({ myStatus: 'blocked', gate: prepared.gate, message: `A checagem "${prepared.gate.failed ?? ''}" falhou: nada foi enviado.` })
        return this.state()
      }
      if (prepared.kind !== 'batch') {
        this.update({ myStatus: 'coding', message: prepared.message })
        return this.state()
      }
      this.update({ gate: prepared.gate })
      const result = await this.sendBatch(prepared.batch)
      if (result === 'pending') {
        this.update({ myStatus: 'coding' })
      } else {
        this.update({ myStatus: result === 'applied' ? 'synced' : 'coding' })
      }
      return this.state()
    } finally {
      this.syncing = false
      this.sendPresence()
    }
  }

  refreshPresence(): void {
    this.sendPresence()
  }

  state(): TeamSyncClientState {
    return { ...this.current, presence: [...this.current.presence] }
  }

  // -------------------------------------------------------------------------

  private fail(message: string): TeamSyncClientState {
    this.update({ status: 'denied', connected: false, message })
    return this.state()
  }

  private update(patch: Partial<TeamSyncClientState>): void {
    this.current = { ...this.current, ...patch }
    this.emit()
  }

  private emit(): void {
    this.onChange(this.state())
  }

  private async connect(): Promise<boolean> {
    const invite = this.invite
    if (!invite) return false
    for (const url of invite.urls) {
      if (this.leaving) return false
      const ok = await this.tryUrl(url, invite)
      if (ok || this.current.status === 'denied') return ok
    }
    return false
  }

  private tryUrl(url: string, invite: TeamSyncInvite): Promise<boolean> {
    return new Promise((resolvePromise) => {
      let settled = false
      let welcomed = false
      const settle = (ok: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolvePromise(ok)
      }
      const ws = new WebSocket(url, { handshakeTimeout: CONNECT_TIMEOUT_MS, maxPayload: 64 * 1024 * 1024 })
      const timer = setTimeout(() => {
        ws.terminate()
        settle(false)
      }, CONNECT_TIMEOUT_MS)
      let channel: RemoteChannel | null = null
      ws.on('error', () => settle(false))
      ws.on('message', (data: RawData) => {
        const frame = parseFrame(data)
        if (!channel) {
          if (!isChallengeFrame(frame)) return
          const made = makeHello(decodeKey(invite.key), frame.c, {
            t: 'hello',
            code: this.self.code,
            name: this.self.name,
            baseCommit: invite.baseCommit
          })
          channel = made.channel
          ws.send(JSON.stringify(made.frame))
          return
        }
        if (!isEncFrame(frame)) return
        let msg: unknown
        try {
          msg = channel.open(frame)
        } catch {
          ws.close()
          return
        }
        if (!isTeamSyncHostMsg(msg)) return
        if (msg.t === 'welcome' && !welcomed) {
          welcomed = true
          this.ws = ws
          this.channel = channel
          this.update({ connected: true, status: 'connected', message: null, previewUrl: msg.previewUrl, presence: msg.presence })
          this.sendPresence()
          settle(true)
          this.flushQueued()
          return
        }
        if (msg.t === 'denied') {
          this.update({ status: 'denied', connected: false, message: msg.reason })
          settle(false)
          return
        }
        this.handle(msg)
      })
      ws.on('close', () => {
        settle(false)
        if (this.ws !== ws) return
        this.ws = null
        this.channel = null
        if (this.leaving || this.current.status === 'denied') return
        this.update({ connected: false, status: 'offline', message: 'Conexão com o Host caiu. Tentando de novo…' })
        // respostas que não chegaram: o próximo envio manda de novo
        for (const item of this.inflight.values()) item.resolve?.('rejected')
        this.inflight.clear()
        this.scheduleReconnect()
      })
    })
  }

  private scheduleReconnect(): void {
    if (this.leaving || this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.leaving || this.current.connected) return
      void this.connect().then((ok) => {
        if (!ok && this.current.status !== 'denied') this.scheduleReconnect()
      })
    }, RECONNECT_MS)
  }

  private flushQueued(): void {
    const queued = this.queued
    if (!queued) return
    this.queued = null
    void this.sync(queued)
  }

  private handle(msg: TeamSyncHostMsg): void {
    switch (msg.t) {
      case 'presence':
        this.update({ presence: msg.presence })
        return
      case 'preview':
        this.update({ previewUrl: msg.url })
        return
      case 'batch-result': {
        const item = this.inflight.get(msg.id)
        if (msg.result === 'applied' && item) this.sender?.accepted(item.batch)
        if (msg.result !== 'pending') this.inflight.delete(msg.id)
        this.update({
          lastResult: { result: msg.result, message: msg.message },
          ...(msg.result === 'applied' && !item?.resolve ? { myStatus: 'synced' } : {})
        })
        item?.resolve?.(msg.result)
        if (item) item.resolve = undefined
        return
      }
      case 'reverted':
        this.sender?.reverted(msg.paths)
        this.update({ myStatus: 'coding', message: 'O Host reverteu o seu último envio.' })
        return
      case 'welcome':
      case 'denied':
        return
    }
  }

  private sendBatch(batch: SyncBatch): Promise<BatchResultKind> {
    return new Promise((resolvePromise) => {
      const timer = setTimeout(() => {
        const item = this.inflight.get(batch.id)
        if (item?.resolve) {
          item.resolve = undefined
          resolvePromise('rejected')
          this.update({ lastResult: { result: 'rejected', message: 'O Host não respondeu ao envio.' } })
        }
      }, RESULT_TIMEOUT_MS)
      this.inflight.set(batch.id, {
        batch,
        resolve: (result) => {
          clearTimeout(timer)
          resolvePromise(result)
        }
      })
      if (!this.send({ t: 'batch', batch })) {
        this.inflight.delete(batch.id)
        clearTimeout(timer)
        this.update({ lastResult: { result: 'rejected', message: 'Sem conexão com o Host.' } })
        resolvePromise('rejected')
      }
    })
  }

  private sendPresence(): void {
    const sender = this.sender
    if (!sender) return
    void sender.changedFiles().then((files) => {
      if (this.sender === sender) this.send({ t: 'presence', status: this.current.myStatus, files })
    })
  }

  private send(msg: TeamSyncClientMsg): boolean {
    const ws = this.ws
    const channel = this.channel
    if (!ws || !channel || ws.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(channel.seal(msg)))
    return true
  }
}
