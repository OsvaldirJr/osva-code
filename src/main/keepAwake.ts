// Mantém o monitor ligado (e, com isso, a tela sem bloquear por inatividade) enquanto
// houver algum motivo ativo, como um túnel aberto: quem acessa de fora precisa do
// computador acordado e desbloqueado.
//
// Usa o powerSaveBlocker 'prevent-display-sleep' do Electron (no Windows,
// SetThreadExecutionState com ES_DISPLAY_REQUIRED): o monitor não apaga, o descanso de
// tela não entra e o computador não suspende. Não desbloqueia uma tela já bloqueada e
// não vence o bloqueio forçado por política da empresa ou o Win+L.

import { powerSaveBlocker } from 'electron'

/** Túnel do acesso remoto, túnel dos webhooks e acesso por código pelo relay. */
export type KeepAwakeReason = 'remote-tunnel' | 'hooks-tunnel' | 'relay'

const reasons = new Set<KeepAwakeReason>()
let blockerId: number | null = null

/** Liga ou desliga um motivo; a tela fica acordada enquanto houver pelo menos um. */
export function setKeepAwake(reason: KeepAwakeReason, on: boolean): void {
  if (on) reasons.add(reason)
  else reasons.delete(reason)

  if (reasons.size > 0 && blockerId === null) {
    blockerId = powerSaveBlocker.start('prevent-display-sleep')
  } else if (reasons.size === 0 && blockerId !== null) {
    if (powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
    blockerId = null
  }
}
