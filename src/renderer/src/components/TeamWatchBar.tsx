import { useEffect, useState } from 'react'
import { Eye, X } from 'lucide-react'
import { isKeyConfirmed, type TeamMember } from '../../../shared/team'
import { errorText, useTeamSync } from '../teamSyncStore'
import { useTeamWatch, watchPeer } from '../teamWatchStore'
import { joinNames } from './TeamChatStrip'

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Topo do chat: "Compartilhando" (quem assiste, revogar, parar) quando esta janela compartilha
 * uma conversa, e "Ana está compartilhando · Assistir" quando um colega compartilhou comigo.
 */
export function TeamWatchBar(): JSX.Element | null {
  const { host, viewer } = useTeamWatch()
  const { team } = useTeamSync()
  const [error, setError] = useState('')
  const [members, setMembers] = useState<TeamMember[]>([])
  const inviteKey = team.map((peer) => `${peer.code}:${peer.watch?.room ?? ''}`).join('|')
  // a confirmação de chave fica no main: relê a lista quando muda quem compartilha comigo
  useEffect(() => {
    let alive = true
    void window.api
      .teamGet()
      .then((state) => alive && setMembers(state.members))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [inviteKey])
  const invites = team.filter((peer) => peer.watch && members.some((member) => member.code === peer.code && isKeyConfirmed(member)))
  if (!host && (invites.length === 0 || viewer)) return null

  return (
    <div className="team-watch-bar">
      {host && (
        <div className="team-watch-row">
          <Eye size={13} />
          <span className="team-watch-text">
            Compartilhando “{host.title}” · vence {timeOf(host.expiresAt)} ·{' '}
            {host.viewers.length === 0 ? 'ninguém assistindo ainda' : 'Assistindo:'}
          </span>
          {host.viewers.map((person) => (
            <span key={person.code} className="team-watch-viewer">
              {person.name}
              <button type="button" title={`Revogar o acesso de ${person.name}`} onClick={() => void window.api.teamWatchRevoke(person.code)}>
                <X size={11} />
              </button>
            </span>
          ))}
          <button type="button" className="ghost small" onClick={() => void window.api.teamWatchStop()}>
            Parar
          </button>
        </div>
      )}
      {!viewer &&
        invites.map((peer) => (
          <div key={peer.code} className="team-watch-row">
            <Eye size={13} />
            <span className="team-watch-text">
              {joinNames([peer.name])} está compartilhando “{peer.watch?.title}” com você
            </span>
            <button
              type="button"
              className="send small"
              onClick={() => {
                setError('')
                watchPeer(peer.code).catch((err: unknown) => setError(errorText(err, 'Não deu para assistir.')))
              }}
            >
              Assistir
            </button>
          </div>
        ))}
      {error && <p className="cli-account-error">{error}</p>}
    </div>
  )
}
