import { useEffect, useRef, useState } from 'react'
import { Eye, Loader2 } from 'lucide-react'
import { isKeyConfirmed, type TeamState } from '../../../shared/team'
import { WATCH_DEFAULT_MIN, WATCH_DURATIONS_MIN } from '../../../shared/teamWatch'
import type { Conversation } from '../App'
import { toRemoteMessage } from '../remoteMirror'
import { errorText } from '../teamSyncStore'
import { useTeamWatch } from '../teamWatchStore'

const DURATION_LABEL: Record<number, string> = { 30: '30 minutos', 60: '1 hora', 240: '4 horas' }

interface TeamShareButtonProps {
  conversation: Conversation
  running: boolean
}

/**
 * "Compartilhar com a equipe": colegas assistem a esta conversa, só leitura, pelo relay. Só quem
 * tem a chave confirmada pode ser escolhido. Sem relay ligado ou sem ninguém na Equipe, some.
 */
export function TeamShareButton({ conversation, running }: TeamShareButtonProps): JSX.Element | null {
  const { host } = useTeamWatch()
  const [team, setTeam] = useState<TeamState | null>(null)
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [minutes, setMinutes] = useState<number>(WATCH_DEFAULT_MIN)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)

  // Recarrega ao abrir: a chave pode ter sido confirmada depois que a tela montou. Ao abrir, a
  // escolha inicial (todos os confirmados) sai da lista recém-carregada, não da antiga.
  useEffect(() => {
    let alive = true
    void window.api
      .teamGet()
      .then((state) => {
        if (!alive) return
        setTeam(state)
        if (open) setChosen(state.members.filter(isKeyConfirmed).map((member) => member.code))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent): void => {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  if (!team?.relay.enabled || team.members.length === 0) return null
  const sharingThis = host?.conversationId === conversation.id
  const openDialog = (): void => {
    setChosen(team.members.filter(isKeyConfirmed).map((member) => member.code))
    setError('')
    setOpen(true)
  }

  const share = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.api.teamWatchStart(
        {
          conversationId: conversation.id,
          title: conversation.title,
          workItem: conversation.workItem ?? null,
          running,
          messages: conversation.messages.map(toRemoteMessage)
        },
        chosen,
        minutes
      )
      setOpen(false)
    } catch (err) {
      setError(errorText(err, 'Não deu para compartilhar.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="team-share" ref={wrapRef}>
      <button
        type="button"
        className={`composer-meta-btn team-share-trigger${sharingThis ? ' active' : ''}`}
        title={sharingThis ? 'Esta conversa está compartilhada com a equipe (só leitura)' : 'Compartilhar esta conversa com a equipe, só leitura'}
        onClick={() => (sharingThis ? undefined : open ? setOpen(false) : openDialog())}
      >
        <Eye size={13} />
        <span>{sharingThis ? `Compartilhando${host && host.viewers.length > 0 ? ` · ${host.viewers.length}` : ''}` : 'Compartilhar'}</span>
      </button>
      {open && (
        <div className="team-share-popover" role="dialog" aria-label="Compartilhar com a equipe">
          <p className="team-share-title">Compartilhar com a equipe</p>
          <p className="help">
            Os colegas escolhidos assistem às mensagens e aos resumos das ferramentas, sem poder escrever, aprovar
            nada ou ver arquivos e terminal.
          </p>
          {host && <p className="cli-account-error">Já existe uma sessão compartilhada. Compartilhar esta encerra a outra.</p>}
          <div className="team-share-members">
            {team.members.map((member) => {
              const ok = isKeyConfirmed(member)
              return (
                <label key={member.code} className={`team-share-member${ok ? '' : ' disabled'}`}>
                  <input
                    type="checkbox"
                    disabled={!ok}
                    checked={ok && chosen.includes(member.code)}
                    onChange={(e) =>
                      setChosen((prev) => (e.target.checked ? [...prev, member.code] : prev.filter((code) => code !== member.code)))
                    }
                  />
                  <span>{member.name}</span>
                  {!ok && <span className="team-share-hint">confirme a chave primeiro</span>}
                </label>
              )
            })}
          </div>
          <label className="team-share-duration">
            <span>Vence em</span>
            <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {WATCH_DURATIONS_MIN.map((value) => (
                <option key={value} value={value}>
                  {DURATION_LABEL[value]}
                </option>
              ))}
            </select>
          </label>
          {error && <p className="cli-account-error">{error}</p>}
          <div className="cli-profile-row-actions">
            <button type="button" className="send small" disabled={busy || chosen.length === 0} onClick={() => void share()}>
              {busy ? <Loader2 size={12} className="spin" /> : <Eye size={12} />} Compartilhar
            </button>
            <button type="button" className="ghost small" onClick={() => setOpen(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
