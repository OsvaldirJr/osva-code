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
  return `${names} ${verb} neste projeto agora${branch ? ` · branch ${branch}` : ''}`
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
    <div className="team-chat-strip" title={peers.map((peer) => `${peer.name}: ${peer.branch ?? 'sem branch'}`).join('\n')}>
      <Users size={13} />
      <span>{peersLine(peers)}</span>
    </div>
  )
}
