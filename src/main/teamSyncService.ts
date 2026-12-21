// Sessão ao vivo: um Host ou um participante por computador. Liga as classes ao IPC, junta a
// presença da Equipe (quem está no mesmo projeto) e gera os acontecimentos que viram cartões no chat.

import { randomUUID } from 'crypto'
import { spawn } from 'child_process'
import type { SyncAuthor, TeamSyncClientState, TeamSyncState } from '../shared/teamSync'
import type { TeamPeer } from '../shared/teamPresence'
import type { WorkItemRef } from '../shared/workItems'
import type { WatchInvite } from '../shared/teamWatch'
import { pushEvent, type PeerRef, type TeamChatEvent } from '../shared/teamSyncFeed'
import { TeamSyncClient } from './teamSyncClient'
import { TeamSyncHost, type TeamSyncHostOptions } from './teamSyncHost'
import { readProjectInfo, TeamPresence, type TeamPresenceDeps } from './teamPresence'

const BUSY = 'Saia da sessão atual antes.'
const PULL_TIMEOUT_MS = 120_000
/** Servidor que o Host sobe na worktree de integração quando não há comando detectado. */
const DEFAULT_DEV_COMMAND = 'npm run dev'

export type PresenceSource = Omit<TeamPresenceDeps, 'onChange' | 'onWarn'>

type EventInput = TeamChatEvent extends infer E ? (E extends TeamChatEvent ? Omit<E, 'id' | 'at'> : never) : never

function gitPull(folder: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', ['pull', '--ff-only'], { cwd: folder, windowsHide: true })
    let output = ''
    const collect = (chunk: Buffer): void => {
      output = (output + chunk.toString('utf8')).slice(-8000)
    }
    const timer = setTimeout(() => child.kill(), PULL_TIMEOUT_MS)
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', (err) => {
      clearTimeout(timer)
      resolvePromise({ ok: false, output: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ ok: code === 0, output: output.trim() })
    })
  })
}

export class TeamSyncService {
  private host: TeamSyncHost | null = null
  private client: TeamSyncClient | null = null
  private readonly presence: TeamPresence | null
  private events: TeamChatEvent[] = []
  /** Lotes já transformados em cartão (aplicados e pendentes). */
  private readonly seenBatches = new Set<string>()
  /** Convite que cada colega anunciava na última vez (para avisar só quando ele passa a servir). */
  private readonly servingSeen = new Map<string, string>()
  private lastClientResult: TeamSyncClientState['lastResult'] = null
  private lastClientStatus: TeamSyncClientState['myStatus'] | null = null
  private servingKey = ''
  /** Servidores (pasta|endereço) com "Agora não": não perguntam de novo nesta execução. */
  private readonly muted = new Set<string>()

  constructor(
    private readonly identity: () => SyncAuthor,
    private readonly publish: (state: TeamSyncState) => void,
    private readonly presenceSource?: PresenceSource
  ) {
    this.presence = presenceSource
      ? new TeamPresence({
          ...presenceSource,
          onChange: () => this.peersChanged(),
          onWarn: (text) => this.addEvent({ kind: 'warn', text })
        })
      : null
  }

  state(): TeamSyncState {
    return {
      host: this.host?.state() ?? null,
      client: this.client?.state() ?? null,
      peers: this.focusPeers(),
      team: this.presence?.allPeers() ?? [],
      events: [...this.events]
    }
  }

  // ---------------------------------------------------------------------------
  // Presença da Equipe

  /** Liga a presença (ou reconecta com a Equipe/relay novos). */
  restartPresence(): void {
    this.presence?.restart()
    this.emit()
  }

  async focus(folder: string | null, workItem: WorkItemRef | null = null): Promise<void> {
    if (!this.presence) return
    this.presence.setWorkItem(workItem)
    if (this.presence.focus().folder === folder) return
    await this.presence.setFocus(folder)
    this.servingSeen.clear()
    // quem já está servindo o projeto aparece como cartão ao abrir a conversa
    this.peersChanged()
  }

  /** Aviso no chat (cartão efêmero), usado pela sessão compartilhada. */
  warn(text: string): void {
    this.addEvent({ kind: 'warn', text })
  }

  /** Convite da sessão compartilhada só leitura, por colega (null = ninguém). */
  setWatchInvite(invite: ((code: string) => WatchInvite | null) | null): void {
    this.presence?.setWatchInvite(invite)
  }

  /** Colega online (qualquer projeto), com o convite que ele me mandou. */
  teamPeer(code: string): TeamPeer | null {
    return this.presence?.allPeers().find((peer) => peer.code === code) ?? null
  }

  /** Um servidor local subiu nesta pasta (terminal ou ferramenta do agente). */
  async devSeen(folder: string, url: string): Promise<void> {
    if (!this.teamReady()) return
    // já em sessão: o servidor é do próprio Host ou o participante já usa o do time
    if (this.host || this.client || this.muted.has(`${folder}|${url}`)) return
    const info = await readProjectInfo(folder)
    if (!info) return
    const serving = this.presence?.peersOn(info.project).find((peer) => peer.serving) ?? null
    this.addEvent({
      kind: 'dev-seen',
      folder,
      url,
      servingPeer: serving ? this.peerRef(serving, info.head) : null
    })
  }

  dismiss(eventId: string): void {
    const event = this.events.find((item) => item.id === eventId)
    if (!event) return
    // "Agora não" vale até reiniciar o app para esse servidor
    if (event.kind === 'dev-seen') this.muted.add(`${event.folder}|${event.url}`)
    this.events = this.events.filter((item) => item.id !== eventId)
    this.emit()
  }

  /** "Disponibilizar para o time": abre a sessão como Host, com túnel, e anuncia aos colegas. */
  async serve(folder: string, devCommand = ''): Promise<TeamSyncState> {
    const state = await this.hostStart({ folder, devCommand: devCommand.trim() || DEFAULT_DEV_COMMAND, useTunnel: true })
    this.dropFolderCards(folder)
    this.emit()
    return state
  }

  /** "Usar o do time": entra na sessão do colega com o convite do recado dele. */
  async usePeer(folder: string, peerCode: string): Promise<TeamSyncState> {
    const peer = this.presence?.peers().find((item) => item.code === peerCode)
    if (!peer?.serving) throw new Error('Esse colega não está mais disponibilizando o projeto.')
    const state = await this.join(peer.serving.invite, folder)
    this.dropFolderCards(folder)
    return state
  }

  async pull(folder: string): Promise<{ ok: boolean; output: string }> {
    const result = await gitPull(folder)
    if (result.ok && this.presence?.focus().folder === folder) {
      // o commit mudou: refaz o "mesmo commit" dos cartões
      await this.presence.setFocus(folder)
      this.refreshSameHead(folder)
    }
    return result
  }

  // ---------------------------------------------------------------------------
  // Sessão

  async hostStart(opts: Omit<TeamSyncHostOptions, 'worktreeRoot'>): Promise<TeamSyncState> {
    if (this.host || this.client) throw new Error(BUSY)
    const host = new TeamSyncHost(() => this.emit(), this.identity())
    this.host = host
    try {
      await host.start(opts)
    } catch (err) {
      this.host = null
      throw err
    }
    this.emit()
    return this.state()
  }

  hostStop(removeWorktree: boolean): void {
    this.host?.stop({ removeWorktree })
    this.host = null
    this.emit()
  }

  hostApprove(batchId: string): void {
    this.host?.approve(batchId)
  }

  hostDiscard(batchId: string): void {
    this.host?.discard(batchId)
  }

  hostRevert(): { result: string; message: string } {
    return this.host?.revertLast() ?? { result: 'rejected', message: 'Nenhuma sessão aberta.' }
  }

  hostSetPreview(url: string | null): void {
    this.host?.setPreviewUrl(url)
  }

  async join(invite: string, folder: string): Promise<TeamSyncState> {
    if (this.host || this.client) throw new Error(BUSY)
    const client = new TeamSyncClient(() => this.emit(), this.identity())
    this.client = client
    this.lastClientResult = null
    this.lastClientStatus = null
    const state = await client.join(invite, folder)
    if (state.status === 'denied') {
      client.leave()
      this.client = null
      throw new Error(state.message ?? 'Não foi possível entrar na sessão.')
    }
    this.emit()
    return this.state()
  }

  leave(): void {
    this.client?.leave()
    this.client = null
    this.emit()
  }

  /** Envia: participante → Host; no Host, da pasta dele para a worktree de integração. */
  async sync(opts: { auto: boolean; allowNoGate: boolean }): Promise<{ state: TeamSyncState; message: string | null }> {
    if (this.client) {
      const state = await this.client.sync(opts)
      return { state: this.state(), message: state.lastResult?.message ?? state.message }
    }
    if (this.host) {
      const result = await this.host.syncSelf(opts)
      if (result.kind === 'blocked' && result.gate) {
        this.addEvent({
          kind: 'sent',
          ok: false,
          text: `Não enviei: o ${result.gate.failed ?? 'teste'} falhou.`,
          gateOutput: result.gate.output.slice(-4000)
        })
      }
      this.emit()
      return { state: this.state(), message: 'message' in result ? result.message : this.describeGate(result) }
    }
    return { state: this.state(), message: 'Nenhuma sessão aberta.' }
  }

  setAutoSync(on: boolean): void {
    this.client?.setAutoSync(on)
  }

  shutdown(): void {
    this.host?.stop({ removeWorktree: false })
    this.client?.leave()
    this.presence?.stop()
    this.host = null
    this.client = null
  }

  // ---------------------------------------------------------------------------

  private teamReady(): boolean {
    const source = this.presenceSource
    return !!source && source.relayUrl() !== null && source.members().length > 0
  }

  private focusPeers(): TeamPeer[] {
    const project = this.presence?.focus().info?.project
    return project && this.presence ? this.presence.peersOn(project) : []
  }

  private peerRef(peer: TeamPeer, myHead: string): PeerRef {
    return { code: peer.code, name: peer.name, sameHead: peer.head === myHead }
  }

  private peersChanged(): void {
    const focus = this.presence?.focus()
    const info = focus?.info
    if (focus?.folder && info && !this.host && !this.client) {
      const online = new Set<string>()
      for (const peer of this.focusPeers()) {
        online.add(peer.code)
        const invite = peer.serving?.invite ?? ''
        if (invite && this.servingSeen.get(peer.code) !== invite) {
          this.addEvent({ kind: 'peer-serving', folder: focus.folder, peer: this.peerRef(peer, info.head) }, false)
        }
        this.servingSeen.set(peer.code, invite)
        if (!invite) this.dropPeerCards(peer.code)
      }
      for (const code of [...this.servingSeen.keys()]) {
        if (online.has(code)) continue
        this.servingSeen.delete(code)
        this.dropPeerCards(code)
      }
    }
    this.emit()
  }

  private refreshSameHead(folder: string): void {
    const head = this.presence?.focus().info?.head
    if (!head) return
    const peers = new Map(this.focusPeers().map((peer) => [peer.code, peer]))
    this.events = this.events.map((event) => {
      if (event.kind === 'peer-serving' && event.folder === folder) {
        const peer = peers.get(event.peer.code)
        return peer ? { ...event, peer: this.peerRef(peer, head) } : event
      }
      if (event.kind === 'dev-seen' && event.folder === folder && event.servingPeer) {
        const peer = peers.get(event.servingPeer.code)
        return peer ? { ...event, servingPeer: this.peerRef(peer, head) } : event
      }
      return event
    })
    this.emit()
  }

  /** Cartões de pergunta de uma pasta somem quando a pessoa já escolheu. */
  private dropFolderCards(folder: string): void {
    this.events = this.events.filter(
      (event) => !((event.kind === 'dev-seen' || event.kind === 'peer-serving') && event.folder === folder)
    )
  }

  /** O colega saiu ou parou de servir: o cartão "usar o dele" perde o sentido. */
  private dropPeerCards(code: string): void {
    this.events = this.events.flatMap((event): TeamChatEvent[] => {
      if (event.kind === 'peer-serving' && event.peer.code === code) return []
      if (event.kind === 'dev-seen' && event.servingPeer?.code === code) return [{ ...event, servingPeer: null }]
      return [event]
    })
  }

  private addEvent(input: EventInput, publish = true): void {
    const event: TeamChatEvent = { ...input, id: randomUUID(), at: new Date().toISOString() }
    this.events = pushEvent(this.events, event)
    if (publish) this.emit()
  }

  /** Compara o estado novo com o anterior e gera os cartões da sessão. */
  private collectSessionEvents(state: TeamSyncState): void {
    const self = this.identity().code
    const host = state.host
    if (host) {
      for (const batch of host.pending) {
        if (this.seenBatches.has(`p:${batch.id}`)) continue
        this.seenBatches.add(`p:${batch.id}`)
        this.addEvent(
          { kind: 'pending', batchId: batch.id, author: batch.author.name, files: batch.files.map((file) => file.path) },
          false
        )
      }
      const pendingIds = new Set(host.pending.map((batch) => batch.id))
      this.events = this.events.filter((event) => event.kind !== 'pending' || pendingIds.has(event.batchId))
      for (const entry of host.history) {
        if (this.seenBatches.has(`h:${entry.batchId}`)) continue
        this.seenBatches.add(`h:${entry.batchId}`)
        if (entry.author.code === self) continue
        this.addEvent(
          { kind: 'received', batchId: entry.batchId, author: entry.author.name, files: entry.files.map((file) => file.path) },
          false
        )
      }
    }
    const client = state.client
    if (client) {
      if (client.lastResult && client.lastResult !== this.lastClientResult) {
        const result = client.lastResult
        if (result.result !== 'pending') this.addEvent({ kind: 'sent', ok: result.result === 'applied', text: result.message }, false)
      }
      if (client.myStatus === 'blocked' && this.lastClientStatus !== 'blocked' && client.gate) {
        this.addEvent(
          {
            kind: 'sent',
            ok: false,
            text: `Não enviei: o ${client.gate.failed ?? 'teste'} falhou.`,
            gateOutput: client.gate.output.slice(-4000)
          },
          false
        )
      }
      this.lastClientResult = client.lastResult
      this.lastClientStatus = client.myStatus
    }
  }

  /** O Host anuncia aos colegas que está servindo (convite e prévia); para ao encerrar. */
  private syncServing(state: TeamSyncState): void {
    if (!this.presence) return
    const invite = state.host?.invite ?? null
    const previewUrl = state.host?.previewUrl ?? null
    const key = invite ? `${invite}|${previewUrl ?? ''}` : ''
    if (key === this.servingKey) return
    this.servingKey = key
    void this.presence.setServing(invite ? { invite, previewUrl } : null, state.host?.folder ?? null)
    if (!state.host) this.seenBatches.clear()
  }

  private describeGate(result: { kind: string; gate?: { failed: string | null; output: string } }): string {
    if (result.kind === 'blocked' && result.gate) {
      return `A checagem "${result.gate.failed ?? ''}" falhou: nada foi enviado.\n${result.gate.output.slice(-4000)}`
    }
    return ''
  }

  private emit(): void {
    const session = { host: this.host?.state() ?? null, client: this.client?.state() ?? null, peers: [], team: [], events: [] }
    this.collectSessionEvents(session)
    this.syncServing(session)
    this.publish(this.state())
  }
}
