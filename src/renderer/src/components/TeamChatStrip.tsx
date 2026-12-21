import { Users } from 'lucide-react'
import type { TeamPeer } from '../../../shared/teamPresence'
import { useTeamSync } from '../teamSyncStore'
import { TeamSyncBar } from './TeamSyncBar'

/** "Ana", "Ana e Bia", "Ana, Bia e Caio". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}

function peersLine(peers: TeamPeer[]): string {
  const names = joinNames(peers.map((peer) => peer.name))
  const verb = peers.length === 1 ? 'está' : 'estão'
  const branches = new Set(peers.map((peer) => peer.branch ?? ''))
  const branch = branches.size === 1 ? peers[0]?.branch : null
  const only = peers.length === 1 ? peers[0] : null
  const workItem = only?.workItem ? ` · WI ${only.workItem.id} · ${only.workItem.title}` : ''
  return `${names} ${verb} neste projeto agora${branch ? ` · branch ${branch}` : ''}${workItem}`
}

/** Uma linha por colega para a dica: branch e WI. */
export function peerDetail(peer: TeamPeer): string {
  const workItem = peer.workItem ? ` · WI ${peer.workItem.id} · ${peer.workItem.title}` : ''
  return `${peer.name}: ${peer.branch ?? 'sem branch'}${workItem}`
}

/**
 * Topo do chat: durante a sessão ao vivo, a barra da sessão; fora dela, quem da Equipe está
 * no mesmo projeto. Sem equipe (ou sem ninguém online), não mostra nada.
 */
export function TeamChatStrip({ onOpen }: { onOpen: () => void }): JSX.Element | null {
  const { host, client, peers } = useTeamSync()
  if (host?.running || client?.folder) return <TeamSyncBar onOpen={onOpen} />
  if (peers.length === 0) return null
  return (
    <div className="team-chat-strip" title={peers.map(peerDetail).join('\n')}>
      <Users size={13} />
      <span>{peersLine(peers)}</span>
    </div>
  )
}
