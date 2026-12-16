// Sessão ao vivo: quem envia (participante ou o próprio Host) — checagem, coleta e o registro
// do que já foi aceito. O transporte (WebSocket ou chamada direta) fica com quem usa.

import { randomUUID } from 'crypto'
import type { SyncAuthor, SyncBatch, TeamSyncGateState } from '../shared/teamSync'
import { changedPaths, collectChanges, gateCommandsFor, hashContent, runGate } from './teamSyncLocal'

export type PrepareResult =
  | { kind: 'batch'; batch: SyncBatch; gate: TeamSyncGateState }
  | { kind: 'blocked'; gate: TeamSyncGateState }
  | { kind: 'empty'; message: string }
  | { kind: 'nogate'; message: string }
  | { kind: 'error'; message: string }

export const NO_GATE_MESSAGE =
  'Este projeto não tem typecheck, lint nem test no package.json: o envio vai sem checagem.'

export class LocalSender {
  /** Caminho → hash do último conteúdo aceito pelo Host (null = apagado). */
  private readonly lastSent = new Map<string, string | null>()

  constructor(
    readonly folder: string,
    readonly baseCommit: string,
    private readonly author: SyncAuthor
  ) {}

  /** Arquivos alterados em relação ao commit base, para a presença. */
  changedFiles(): string[] {
    try {
      return changedPaths(this.folder, this.baseCommit)
    } catch {
      return []
    }
  }

  /**
   * Prepara um envio: roda a checagem e junta o que mudou. Sem checagem configurada, o envio
   * automático não sai e o manual só sai com allowNoGate (a tela pede confirmação).
   */
  async prepare(opts: { auto: boolean; allowNoGate: boolean; onGate?: (gate: TeamSyncGateState) => void }, signal?: AbortSignal): Promise<PrepareResult> {
    let files: SyncBatch['files']
    try {
      files = collectChanges(this.folder, this.baseCommit, this.lastSent)
    } catch (err) {
      return { kind: 'error', message: err instanceof Error ? err.message : String(err) }
    }
    if (files.length === 0) return { kind: 'empty', message: 'Nada novo para enviar.' }
    const commands = gateCommandsFor(this.folder)
    let gate: TeamSyncGateState = { running: false, failed: null, output: '' }
    if (commands.length === 0) {
      if (opts.auto || !opts.allowNoGate) return { kind: 'nogate', message: NO_GATE_MESSAGE }
    } else {
      opts.onGate?.({ running: true, failed: null, output: '' })
      const result = await runGate(this.folder, commands, signal)
      gate = { running: false, failed: result.failed, output: result.output }
      if (!result.ok) return { kind: 'blocked', gate }
      // a checagem leva tempo: junta de novo para enviar o que foi de fato checado agora
      try {
        files = collectChanges(this.folder, this.baseCommit, this.lastSent)
      } catch (err) {
        return { kind: 'error', message: err instanceof Error ? err.message : String(err) }
      }
      if (files.length === 0) return { kind: 'empty', message: 'Nada novo para enviar.' }
    }
    return {
      kind: 'batch',
      gate,
      batch: { id: randomUUID(), author: this.author, baseCommit: this.baseCommit, files, createdAt: new Date().toISOString() }
    }
  }

  /** O Host aplicou o envio: esses conteúdos passam a ser a referência. */
  accepted(batch: SyncBatch): void {
    for (const file of batch.files) {
      this.lastSent.set(
        file.path,
        file.content === null ? null : hashContent(Buffer.from(file.content, file.encoding === 'base64' ? 'base64' : 'utf8'))
      )
    }
  }

  /** O Host reverteu: esses arquivos voltam a ser enviados no próximo envio. */
  reverted(paths: string[]): void {
    for (const path of paths) this.lastSent.delete(path)
  }
}
