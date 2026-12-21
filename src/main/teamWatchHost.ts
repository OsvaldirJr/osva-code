// Sessão compartilhada só leitura, lado de quem compartilha: abre uma sala no /watch do relay,
// aceita só colegas escolhidos e de chave confirmada, e manda a cada um, cifrado com a chave
// guardada dele, o snapshot e as mudanças da conversa.
//
// Deste módulo nada chega ao chat, às aprovações nem ao terminal: ele só recebe a conversa pela
// função publish e só envia. Do espectador, entende apenas "resync" e "bye".

import { randomBytes } from 'crypto'
import { WebSocket, type RawData } from 'ws'
import type { RemoteMessage } from '../shared/remote'
import { fromBase64 } from '../shared/remoteCrypto'
import { isKeyConfirmed, type TeamMember } from '../shared/team'
import {
  buildSnapshot,
  diffMessages,
  openViewerUp,
  relayWatchUrl,
  sealFrame,
  watchMessages,
  type WatchEndReason,
  type WatchHostFrame,
  type WatchHostState,
  type WatchInvite
} from '../shared/teamWatch'
import type { WorkItemRef } from '../shared/workItems'

const PUBLISH_INTERVAL_MS = 250

export interface WatchHostDeps {
  relayUrl: () => string | null
  keys: () => { publicKey: Uint8Array; secretKey: Uint8Array }
  members: () => TeamMember[]
  /** Liga/desliga o convite no aviso de presença, por colega. */
  setInvite: (invite: ((code: string) => WatchInvite | null) | null) => void
  onChange: () => void
  onWarn: (text: string) => void
}

export interface WatchContent {
  conversationId: string
  title: string
  workItem: WorkItemRef | null
  running: boolean
  messages: RemoteMessage[]
}

export interface WatchStartOptions extends WatchContent {
  /** Códigos dos colegas escolhidos (só os confirmados entram). */
  allowed: string[]
  minutes: number
}

interface Viewer {
  vid: number
  code: string
  name: string
  pub: Uint8Array
}

interface Session {
  room: string
  ws: WebSocket
  conversationId: string
  title: string
  workItem: WorkItemRef | null
  running: boolean
  expiresAt: string
  allowed: string[]
  viewers: Map<number, Viewer>
  /** O que os espectadores já têm (base das mudanças). */
  sent: RemoteMessage[]
  seq: number
  pending: WatchContent | null
  flushTimer: ReturnType<typeof setTimeout> | null
  lastFlush: number
  expireTimer: ReturnType<typeof setTimeout>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseRelayMessage(data: RawData): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(data.toString())
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

export class TeamWatchHost {
  private session: Session | null = null

  constructor(private readonly deps: WatchHostDeps) {}

  state(): WatchHostState | null {
    const session = this.session
    if (!session) return null
    const members = this.deps.members()
    return {
      conversationId: session.conversationId,
      title: session.title,
      expiresAt: session.expiresAt,
      allowed: session.allowed.map((code) => ({ code, name: members.find((member) => member.code === code)?.name ?? code })),
      viewers: [...session.viewers.values()].map((viewer) => ({ code: viewer.code, name: viewer.name }))
    }
  }

  /** Abre a sala e manda o convite (na presença) só aos escolhidos com chave confirmada. */
  async start(options: WatchStartOptions): Promise<void> {
    this.stop()
    const base = this.deps.relayUrl()
    if (!base) throw new Error('Ligue o relay da equipe para compartilhar.')
    const members = this.deps.members()
    const allowed = options.allowed.filter((code) => {
      const member = members.find((item) => item.code === code)
      return member !== undefined && isKeyConfirmed(member)
    })
    if (allowed.length === 0) throw new Error('Escolha pelo menos um colega com a chave confirmada.')
    const room = randomBytes(16).toString('base64url')
    const ws = new WebSocket(relayWatchUrl(base))
    await new Promise<void>((resolvePromise, reject) => {
      const timer = setTimeout(() => reject(new Error('O relay da equipe não respondeu.')), 15_000)
      ws.once('open', () => {
        clearTimeout(timer)
        resolvePromise()
      })
      ws.once('error', () => {
        clearTimeout(timer)
        reject(new Error('Não deu para falar com o relay da equipe.'))
      })
    })
    ws.send(JSON.stringify({ t: 'open', v: 1, room }))
    const expiresAt = new Date(Date.now() + options.minutes * 60_000).toISOString()
    const session: Session = {
      room,
      ws,
      conversationId: options.conversationId,
      title: options.title,
      workItem: options.workItem,
      running: options.running,
      expiresAt,
      allowed,
      viewers: new Map(),
      sent: watchMessages(options.messages),
      seq: 1,
      pending: null,
      flushTimer: null,
      lastFlush: 0,
      expireTimer: setTimeout(() => this.stop('expired'), Math.max(0, options.minutes * 60_000))
    }
    this.session = session
    ws.on('message', (data: RawData) => {
      const msg = parseRelayMessage(data)
      if (msg && this.session === session) this.handle(session, msg)
    })
    ws.on('close', (code: number) => {
      if (this.session !== session) return
      this.end(session)
      this.deps.onWarn(
        code === 4409 || code === 4429
          ? 'O relay recusou a sessão compartilhada. Tente de novo em instantes.'
          : 'A conexão com o relay caiu e a sessão compartilhada foi encerrada.'
      )
    })
    ws.on('error', () => ws.close())
    this.updateInvite()
    this.deps.onChange()
  }

  /** A conversa mudou: junta as mudanças e manda no máximo a cada 250 ms. */
  publish(content: WatchContent): void {
    const session = this.session
    if (!session || content.conversationId !== session.conversationId) return
    session.pending = content
    if (session.flushTimer) return
    const wait = Math.max(0, session.lastFlush + PUBLISH_INTERVAL_MS - Date.now())
    session.flushTimer = setTimeout(() => {
      session.flushTimer = null
      this.flush(session)
    }, wait)
  }

  /** Tira o colega da sessão: derruba agora e some o convite dele. */
  revoke(code: string): void {
    const session = this.session
    if (!session) return
    session.allowed = session.allowed.filter((item) => item !== code)
    for (const viewer of [...session.viewers.values()]) {
      if (viewer.code !== code) continue
      this.send(session, viewer, { t: 'end', reason: 'revoked' })
      this.kick(session, viewer.vid)
    }
    this.updateInvite()
    this.deps.onChange()
  }

  stop(reason: WatchEndReason = 'stopped'): void {
    const session = this.session
    if (!session) return
    for (const viewer of session.viewers.values()) this.send(session, viewer, { t: 'end', reason })
    this.end(session)
    session.ws.close()
  }

  // -------------------------------------------------------------------------

  private end(session: Session): void {
    if (this.session !== session) return
    this.session = null
    clearTimeout(session.expireTimer)
    if (session.flushTimer) clearTimeout(session.flushTimer)
    this.deps.setInvite(null)
    this.deps.onChange()
  }

  private updateInvite(): void {
    const session = this.session
    if (!session) return
    const allowed = new Set(session.allowed)
    const invite: WatchInvite = { room: session.room, title: session.title, expiresAt: session.expiresAt }
    this.deps.setInvite((code) => (allowed.has(code) ? invite : null))
  }

  private handle(session: Session, msg: Record<string, unknown>): void {
    if (msg.t === 'viewer' && typeof msg.vid === 'number' && typeof msg.code === 'string') {
      const member = this.deps.members().find((item) => item.code === msg.code)
      const ok =
        member !== undefined &&
        member.publicKey !== undefined &&
        isKeyConfirmed(member) &&
        session.allowed.includes(member.code) &&
        Date.now() < Date.parse(session.expiresAt)
      if (!ok || !member?.publicKey) return this.kick(session, msg.vid)
      // a cifra usa a chave guardada e confirmada, nunca algo dito pelo relay
      const viewer: Viewer = { vid: msg.vid, code: member.code, name: member.name, pub: fromBase64(member.publicKey) }
      session.viewers.set(viewer.vid, viewer)
      this.sendSnapshot(session, viewer)
      this.deps.onChange()
      return
    }
    if (msg.t === 'gone' && typeof msg.vid === 'number') {
      if (session.viewers.delete(msg.vid)) this.deps.onChange()
      return
    }
    if (msg.t === 'up' && typeof msg.vid === 'number' && typeof msg.nonce === 'string' && typeof msg.box === 'string') {
      const viewer = session.viewers.get(msg.vid)
      if (!viewer) return
      const frame = openViewerUp(msg.nonce, msg.box, viewer.pub, this.deps.keys().secretKey)
      if (frame?.t === 'resync') this.sendSnapshot(session, viewer)
      // 'bye': o relay avisa "gone" logo depois; qualquer outra coisa foi descartada
    }
  }

  private flush(session: Session): void {
    const content = session.pending
    session.pending = null
    session.lastFlush = Date.now()
    if (!content || this.session !== session) return
    const next = watchMessages(content.messages)
    const ops = diffMessages(session.sent, next)
    const changed = content.running !== session.running || content.title !== session.title || JSON.stringify(content.workItem) !== JSON.stringify(session.workItem)
    session.title = content.title
    session.workItem = content.workItem
    session.running = content.running
    if (ops && ops.length === 0 && !changed) return
    session.sent = next
    session.seq += 1
    for (const viewer of session.viewers.values()) {
      if (ops && !changed) this.send(session, viewer, { t: 'patch', seq: session.seq, running: session.running, ops })
      else this.sendSnapshot(session, viewer)
    }
  }

  private sendSnapshot(session: Session, viewer: Viewer): void {
    this.send(
      session,
      viewer,
      buildSnapshot({
        seq: session.seq,
        title: session.title,
        workItem: session.workItem,
        expiresAt: session.expiresAt,
        running: session.running,
        messages: session.sent
      })
    )
  }

  private send(session: Session, viewer: Viewer, frame: WatchHostFrame): void {
    if (session.ws.readyState !== WebSocket.OPEN) return
    const sealed = sealFrame(frame, viewer.pub, this.deps.keys().secretKey)
    session.ws.send(JSON.stringify({ t: 'to', vid: viewer.vid, nonce: sealed.nonce, box: sealed.box }))
  }

  private kick(session: Session, vid: number): void {
    session.viewers.delete(vid)
    if (session.ws.readyState === WebSocket.OPEN) session.ws.send(JSON.stringify({ t: 'kick', vid }))
  }
}
