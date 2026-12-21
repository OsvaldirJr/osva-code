/**
 * Acontecimentos da sessão ao vivo que viram linhas e cartões no chat. São da tela: não entram
 * no histórico da conversa nem vão para o modelo.
 */

export interface PeerRef {
  code: string
  name: string
  /** Mesmo commit que a pasta desta conversa (dá para entrar sem atualizar). */
  sameHead: boolean
}

export type TeamChatEvent =
  | { id: string; at: string; kind: 'dev-seen'; folder: string; url: string; servingPeer: PeerRef | null }
  | { id: string; at: string; kind: 'peer-serving'; folder: string; peer: PeerRef }
  | { id: string; at: string; kind: 'sent'; text: string; ok: boolean; gateOutput?: string }
  | { id: string; at: string; kind: 'received'; batchId: string; author: string; files: string[] }
  | { id: string; at: string; kind: 'pending'; batchId: string; author: string; files: string[] }
  | { id: string; at: string; kind: 'warn'; text: string }

export const TEAM_FEED_LIMIT = 30

/** Cartão que um evento novo substitui (mesma pergunta para a mesma pasta), ou null. */
function sameSlot(a: TeamChatEvent, b: TeamChatEvent): boolean {
  if (a.kind === 'dev-seen' && b.kind === 'dev-seen') return a.folder === b.folder
  if (a.kind === 'peer-serving' && b.kind === 'peer-serving') return a.folder === b.folder && a.peer.code === b.peer.code
  return false
}

export function pushEvent(list: TeamChatEvent[], event: TeamChatEvent, max = TEAM_FEED_LIMIT): TeamChatEvent[] {
  const next = [...list.filter((item) => !sameSlot(item, event)), event]
  return next.length > max ? next.slice(next.length - max) : next
}
