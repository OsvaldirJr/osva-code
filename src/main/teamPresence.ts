// Presença da equipe: conecta ao /team do relay, diz a cada colega (recado cifrado só para ele)
// em que projeto este app está e se está servindo o projeto, e junta o que os colegas dizem.
// Tudo assíncrono: roda periodicamente no processo principal.

import { spawn } from 'child_process'
import { WebSocket, type RawData } from 'ws'
import type { KeyVerdict, TeamMember } from '../shared/team'
import {
  normalizeRemote,
  openNote,
  projectId,
  sealNote,
  type PresenceNote,
  type PresenceServing,
  type TeamPeer
} from '../shared/teamPresence'
import { fromBase64, toBase64 } from '../shared/remoteCrypto'
import type { WorkItemRef } from '../shared/workItems'
import type { WatchInvite } from '../shared/teamWatch'

export type { TeamPeer }

const RECONNECT_MS = 30_000
const ANNOUNCE_MS = 60_000

export interface ProjectInfo {
  project: string
  repo: string
  branch: string | null
  head: string
}

export interface TeamPresenceDeps {
  /** Endereço base do relay (ws/wss); null = relay da equipe desligado. */
  relayUrl: () => string | null
  me: () => { code: string; name: string }
  keys: () => { publicKey: Uint8Array; secretKey: Uint8Array }
  members: () => TeamMember[]
  pin: (code: string, publicKey: string) => KeyVerdict
  onChange: () => void
  onWarn: (text: string) => void
}

function git(folder: string, args: string[]): Promise<string | null> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', args, { cwd: folder, windowsHide: true })
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
    })
    child.on('error', () => resolvePromise(null))
    child.on('close', (code) => resolvePromise(code === 0 ? out.trim() : null))
  })
}

/** Projeto da pasta pelo origin do git; null sem git ou sem origin. */
export async function readProjectInfo(folder: string): Promise<ProjectInfo | null> {
  const remote = await git(folder, ['remote', 'get-url', 'origin'])
  const project = remote ? projectId(remote) : null
  const repo = remote ? normalizeRemote(remote) : null
  if (!project || !repo) return null
  const [branch, head] = await Promise.all([git(folder, ['branch', '--show-current']), git(folder, ['rev-parse', 'HEAD'])])
  if (!head) return null
  return { project, repo, branch: branch || null, head }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parse(data: RawData): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(data.toString())
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function relayTeamUrl(base: string): string {
  return `${base.replace(/\/+$/, '').replace(/^http/, 'ws')}/team`
}

export class TeamPresence {
  private ws: WebSocket | null = null
  private running = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private announceTimer: ReturnType<typeof setInterval> | null = null
  private focusFolder: string | null = null
  private info: ProjectInfo | null = null
  private serving: PresenceServing | null = null
  private servingInfo: ProjectInfo | null = null
  private workItem: WorkItemRef | null = null
  /** Convite de sessão compartilhada para cada colega (null = esse colega não foi escolhido). */
  private watchInvite: (code: string) => WatchInvite | null = () => null
  /** Chave pública (base64) de cada colega online. */
  private readonly keysOnline = new Map<string, string>()
  private readonly notes = new Map<string, PresenceNote>()
  private readonly warned = new Set<string>()

  constructor(private readonly deps: TeamPresenceDeps) {}

  start(): void {
    if (this.running) return
    this.running = true
    this.connect()
    this.announceTimer = setInterval(() => void this.refreshInfo(), ANNOUNCE_MS)
  }

  stop(): void {
    this.running = false
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.announceTimer) clearInterval(this.announceTimer)
    this.reconnectTimer = null
    this.announceTimer = null
    const ws = this.ws
    this.ws = null
    ws?.close()
    this.clearPeers()
  }

  /** A lista da Equipe ou o relay mudou: reconecta com a vigia nova. */
  restart(): void {
    this.stop()
    this.start()
  }

  async setFocus(folder: string | null): Promise<void> {
    this.focusFolder = folder
    this.info = folder ? await readProjectInfo(folder) : null
    if (this.focusFolder !== folder) return
    this.announce()
  }

  /** WI da conversa aberta: vai no próximo aviso a cada colega. */
  setWorkItem(workItem: WorkItemRef | null): void {
    const same = JSON.stringify(workItem) === JSON.stringify(this.workItem)
    this.workItem = workItem
    if (!same) this.announce()
  }

  /** Troca quem recebe o convite da sessão compartilhada e avisa todos na hora. */
  setWatchInvite(invite: ((code: string) => WatchInvite | null) | null): void {
    this.watchInvite = invite ?? (() => null)
    this.announce()
  }

  /** Servindo uma pasta: enquanto durar, o recado fala do projeto dela, mesmo com outra conversa aberta. */
  async setServing(serving: PresenceServing | null, folder: string | null = null): Promise<void> {
    this.serving = serving
    this.servingInfo = serving && folder ? await readProjectInfo(folder) : null
    if (this.serving !== serving) return
    this.announce()
  }

  /** Colegas online com projeto em foco. */
  peers(): TeamPeer[] {
    return this.allPeers().filter((peer) => peer.project)
  }

  /** Todos os colegas online que mandaram aviso, com ou sem projeto (lista da Equipe). */
  allPeers(): TeamPeer[] {
    const members = this.deps.members()
    const list: TeamPeer[] = []
    for (const [code, note] of this.notes) {
      const member = members.find((item) => item.code === code)
      if (!member) continue
      list.push({
        code,
        name: member.name,
        project: note.project,
        repo: note.repo,
        branch: note.branch,
        head: note.head,
        serving: note.serving,
        workItem: note.workItem ?? null,
        watch: note.watch ?? null,
        at: note.at
      })
    }
    return list.sort((a, b) => b.at.localeCompare(a.at))
  }

  /** Pasta em foco e o projeto dela (null sem git/origin). */
  focus(): { folder: string | null; info: ProjectInfo | null } {
    return { folder: this.focusFolder, info: this.info }
  }

  peersOn(project: string): TeamPeer[] {
    return this.peers().filter((peer) => peer.project === project)
  }

  // -------------------------------------------------------------------------

  private clearPeers(): void {
    const had = this.notes.size > 0
    this.notes.clear()
    this.keysOnline.clear()
    if (had) this.deps.onChange()
  }

  private connect(): void {
    if (!this.running) return
    const base = this.deps.relayUrl()
    const members = this.deps.members()
    if (!base || members.length === 0) return
    const me = this.deps.me()
    const keys = this.deps.keys()
    let ws: WebSocket
    try {
      ws = new WebSocket(relayTeamUrl(base))
    } catch {
      this.scheduleReconnect()
      return
    }
    this.ws = ws
    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'hello', v: 1, code: me.code, pub: toBase64(keys.publicKey) }))
      ws.send(JSON.stringify({ t: 'watch', codes: members.map((member) => member.code) }))
    })
    ws.on('message', (data: RawData) => {
      const msg = parse(data)
      if (msg) this.handle(msg)
    })
    ws.on('error', () => ws.close())
    ws.on('close', () => {
      if (this.ws !== ws) return
      this.ws = null
      this.clearPeers()
      this.scheduleReconnect()
    })
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, RECONNECT_MS)
  }

  private trust(code: string, pub: string): boolean {
    const verdict = this.deps.pin(code, pub)
    if (verdict === 'pinned' || verdict === 'match') {
      this.warned.delete(code)
      return true
    }
    if (verdict === 'mismatch' && !this.warned.has(code)) {
      this.warned.add(code)
      const name = this.deps.members().find((member) => member.code === code)?.name ?? code
      this.deps.onWarn(`A chave de ${name} mudou: ela não aparece até você remover e adicionar de novo na Equipe.`)
    }
    return false
  }

  private handle(msg: Record<string, unknown>): void {
    if (msg.t === 'joined' && typeof msg.code === 'string' && typeof msg.pub === 'string') {
      if (!this.trust(msg.code, msg.pub)) return
      this.keysOnline.set(msg.code, msg.pub)
      this.postTo(msg.code)
      return
    }
    if (msg.t === 'post' && typeof msg.from === 'string' && typeof msg.pub === 'string' && typeof msg.nonce === 'string' && typeof msg.box === 'string') {
      if (!this.trust(msg.from, msg.pub)) return
      const note = openNote(msg.nonce, msg.box, fromBase64(msg.pub), this.deps.keys().secretKey)
      if (!note) return
      const firstContact = !this.keysOnline.has(msg.from)
      this.keysOnline.set(msg.from, msg.pub)
      this.notes.set(msg.from, note)
      // o colega chegou antes de mim: responde com o meu recado
      if (firstContact) this.postTo(msg.from)
      this.deps.onChange()
      return
    }
    if (msg.t === 'left' && typeof msg.from === 'string') {
      this.keysOnline.delete(msg.from)
      if (this.notes.delete(msg.from)) this.deps.onChange()
      return
    }
    if (msg.t === 'replaced') {
      // o mesmo usuário abriu o app em outro lugar: este para de anunciar
      this.stop()
    }
  }

  private note(code: string): PresenceNote {
    const info = (this.serving ? this.servingInfo : null) ?? this.info
    return {
      v: 1,
      name: this.deps.me().name,
      project: info?.project ?? '',
      repo: info?.repo ?? '',
      branch: info?.branch ?? null,
      head: info?.head ?? '',
      serving: info ? this.serving : null,
      workItem: this.workItem,
      watch: this.watchInvite(code),
      at: new Date().toISOString()
    }
  }

  private postTo(code: string): void {
    const ws = this.ws
    const pub = this.keysOnline.get(code)
    if (!ws || ws.readyState !== WebSocket.OPEN || !pub) return
    const sealed = sealNote(this.note(code), fromBase64(pub), this.deps.keys().secretKey)
    ws.send(JSON.stringify({ t: 'post', to: code, nonce: sealed.nonce, box: sealed.box }))
  }

  private announce(): void {
    for (const code of this.keysOnline.keys()) this.postTo(code)
  }

  private async refreshInfo(): Promise<void> {
    if (this.focusFolder) {
      const folder = this.focusFolder
      const info = await readProjectInfo(folder)
      if (this.focusFolder === folder) this.info = info
    }
    this.announce()
  }
}
