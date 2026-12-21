// Sessão compartilhada só leitura, lado de quem assiste: entra na sala do colega pelo /watch do
// relay e abre os quadros só com a chave guardada e confirmada dele. Mostra mensagens e resumos
// das ferramentas; não manda nada além de "resync" e "bye".

import { WebSocket, type RawData } from 'ws'
import { fromBase64 } from '../shared/remoteCrypto'
import { isKeyConfirmed, type TeamMember } from '../shared/team'
import {
  applyOps,
  openHostFrame,
  relayWatchUrl,
  sealFrame,
  type WatchHostFrame,
  type WatchInvite,
  type WatchViewerFrame,
  type WatchViewerState
} from '../shared/teamWatch'
import { parseRelayMessage } from './teamWatchHost'

export interface WatchViewerDeps {
  relayUrl: () => string | null
  me: () => { code: string }
  keys: () => { publicKey: Uint8Array; secretKey: Uint8Array }
  members: () => TeamMember[]
  /** Convite que o colega me mandou no aviso de presença (null = não fui escolhido). */
  invite: (peerCode: string) => WatchInvite | null
  onChange: () => void
}

const CLOSE_TEXT: Record<number, string> = {
  4403: 'O acesso foi revogado.',
  4404: 'A sessão não existe mais.',
  4408: 'Sua conexão ficou lenta demais e saiu da sessão.',
  4410: 'A sessão terminou.',
  4429: 'A sessão está cheia ou recebendo pedidos demais.'
}

const END_TEXT: Record<string, string> = {
  revoked: 'O acesso foi revogado.',
  expired: 'O prazo da sessão compartilhada venceu.',
  stopped: 'A sessão terminou.'
}

export class TeamWatchViewer {
  private ws: WebSocket | null = null
  private current: WatchViewerState | null = null
  private peerPub: Uint8Array | null = null
  private seq = -1
  private expireTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: WatchViewerDeps) {}

  state(): WatchViewerState | null {
    return this.current
  }

  /** Entra na sessão que o colega compartilhou comigo. */
  watch(peerCode: string): void {
    this.leave()
    const member = this.deps.members().find((item) => item.code === peerCode)
    if (!member?.publicKey || !isKeyConfirmed(member)) {
      throw new Error('Confirme a chave desse colega na Equipe antes de assistir.')
    }
    const invite = this.deps.invite(peerCode)
    if (!invite || Date.parse(invite.expiresAt) <= Date.now()) throw new Error('Essa pessoa não está compartilhando uma sessão com você agora.')
    const base = this.deps.relayUrl()
    if (!base) throw new Error('Ligue o relay da equipe para assistir.')
    this.peerPub = fromBase64(member.publicKey)
    this.seq = -1
    this.current = {
      peerCode,
      name: member.name,
      title: invite.title,
      workItem: null,
      expiresAt: invite.expiresAt,
      running: false,
      messages: [],
      status: 'connecting',
      endedText: null
    }
    const ws = new WebSocket(relayWatchUrl(base))
    this.ws = ws
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', v: 1, room: invite.room, code: this.deps.me().code })))
    ws.on('message', (data: RawData) => {
      if (this.ws !== ws) return
      const msg = parseRelayMessage(data)
      if (msg?.t === 'frame' && typeof msg.nonce === 'string' && typeof msg.box === 'string') this.onFrame(msg.nonce, msg.box)
    })
    ws.on('close', (code: number) => {
      if (this.ws !== ws) return
      this.ws = null
      this.finish(this.current?.endedText ?? CLOSE_TEXT[code] ?? 'A conexão com a sessão caiu.')
    })
    ws.on('error', () => ws.close())
    this.expireTimer = setTimeout(() => this.finish(END_TEXT.expired, true), Math.max(0, Date.parse(invite.expiresAt) - Date.now()))
    this.deps.onChange()
  }

  /** Sai da sessão (e fecha a aba). */
  leave(): void {
    const ws = this.ws
    this.ws = null
    if (ws?.readyState === WebSocket.OPEN) this.sendUp(ws, { t: 'bye' })
    ws?.close()
    if (this.expireTimer) clearTimeout(this.expireTimer)
    this.expireTimer = null
    const had = this.current !== null
    this.current = null
    this.peerPub = null
    if (had) this.deps.onChange()
  }

  // -------------------------------------------------------------------------

  private finish(text: string, close = false): void {
    if (this.expireTimer) clearTimeout(this.expireTimer)
    this.expireTimer = null
    if (close) {
      const ws = this.ws
      this.ws = null
      ws?.close()
    }
    if (!this.current || this.current.status === 'ended') return
    this.current = { ...this.current, status: 'ended', running: false, endedText: text }
    this.deps.onChange()
  }

  private onFrame(nonce: string, box: string): void {
    if (!this.peerPub || !this.current) return
    const frame = openHostFrame(nonce, box, this.peerPub, this.deps.keys().secretKey)
    if (frame) this.apply(frame)
  }

  private apply(frame: WatchHostFrame): void {
    const state = this.current
    if (!state || state.status === 'ended') return
    if (frame.t === 'end') {
      this.current = { ...state, endedText: END_TEXT[frame.reason] }
      this.finish(END_TEXT[frame.reason], true)
      return
    }
    if (frame.t === 'snapshot') {
      this.seq = frame.seq
      this.current = {
        ...state,
        title: frame.title,
        workItem: frame.workItem,
        expiresAt: frame.expiresAt,
        running: frame.running,
        messages: frame.messages,
        status: 'live'
      }
      this.deps.onChange()
      return
    }
    // patch fora de ordem (quadro perdido): pede tudo de novo
    if (this.seq < 0 || frame.seq !== this.seq + 1) {
      if (this.ws) this.sendUp(this.ws, { t: 'resync' })
      return
    }
    this.seq = frame.seq
    this.current = { ...state, running: frame.running, messages: applyOps(state.messages, frame.ops) }
    this.deps.onChange()
  }

  private sendUp(ws: WebSocket, frame: WatchViewerFrame): void {
    if (!this.peerPub || ws.readyState !== WebSocket.OPEN) return
    const sealed = sealFrame(frame, this.peerPub, this.deps.keys().secretKey)
    ws.send(JSON.stringify({ t: 'up', nonce: sealed.nonce, box: sealed.box }))
  }
}
