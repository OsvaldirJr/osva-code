// Sessão ao vivo: um Host ou um participante por computador. Liga as classes ao IPC.

import type { SyncAuthor, TeamSyncState } from '../shared/teamSync'
import { TeamSyncClient } from './teamSyncClient'
import { TeamSyncHost, type TeamSyncHostOptions } from './teamSyncHost'

const BUSY = 'Saia da sessão atual antes.'

export class TeamSyncService {
  private host: TeamSyncHost | null = null
  private client: TeamSyncClient | null = null

  constructor(
    private readonly identity: () => SyncAuthor,
    private readonly publish: (state: TeamSyncState) => void
  ) {}

  state(): TeamSyncState {
    return { host: this.host?.state() ?? null, client: this.client?.state() ?? null }
  }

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
    this.host = null
    this.client = null
  }

  private describeGate(result: { kind: string; gate?: { failed: string | null; output: string } }): string {
    if (result.kind === 'blocked' && result.gate) {
      return `A checagem "${result.gate.failed ?? ''}" falhou: nada foi enviado.\n${result.gate.output.slice(-4000)}`
    }
    return ''
  }

  private emit(): void {
    this.publish(this.state())
  }
}
