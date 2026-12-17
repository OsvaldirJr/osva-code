import { useState } from 'react'
import { AlertTriangle, Check, Radio, RotateCcw, Server, Users, X } from 'lucide-react'
import type { TeamSyncState } from '../../../shared/teamSync'
import type { PeerRef, TeamChatEvent } from '../../../shared/teamSyncFeed'
import { errorText, samePath, useTeamSync } from '../teamSyncStore'

/** Quantos cartões aparecem de uma vez acima do campo de mensagem (os mais recentes). */
const VISIBLE = 4

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function filesText(files: string[]): string {
  if (files.length === 0) return 'nenhum arquivo'
  if (files.length <= 2) return files.join(' e ')
  return `${files.slice(0, 2).join(', ')} e mais ${files.length - 2}`
}

/** Cartões da sessão desta conversa: perguntas da pasta dela e, na sessão, o que chega e sai. */
function visibleEvents(state: TeamSyncState, folder: string | null): TeamChatEvent[] {
  const sessionFolder = state.host?.running ? state.host.folder : (state.client?.folder ?? null)
  return state.events
    .filter((event) => {
      if (event.kind === 'dev-seen' || event.kind === 'peer-serving') return samePath(event.folder, folder)
      if (event.kind === 'warn') return true
      return samePath(sessionFolder, folder)
    })
    .slice(-VISIBLE)
}

interface CardProps {
  event: TeamChatEvent
  folder: string
  state: TeamSyncState
  onOpen: () => void
}

function UsePeer({ peer, folder, label }: { peer: PeerRef; folder: string; label: string }): JSX.Element {
  const [busy, setBusy] = useState<'' | 'pull' | 'join'>('')
  const [error, setError] = useState('')
  const [pulled, setPulled] = useState(false)
  const behind = !peer.sameHead && !pulled

  const pull = async (): Promise<void> => {
    setBusy('pull')
    setError('')
    try {
      const result = await window.api.teamSyncPull(folder)
      if (result.ok) setPulled(true)
      else setError(result.output.split('\n').slice(-3).join('\n') || 'O git pull não deu certo.')
    } catch (err) {
      setError(errorText(err, 'O git pull não deu certo.'))
    } finally {
      setBusy('')
    }
  }

  const join = async (): Promise<void> => {
    setBusy('join')
    setError('')
    try {
      await window.api.teamSyncUsePeer(folder, peer.code)
    } catch (err) {
      setError(errorText(err, 'Não consegui entrar na sessão.'))
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      {behind && <span className="team-chat-note">Você está em outro commit.</span>}
      <div className="team-chat-actions">
        {behind && (
          <button type="button" className="small" disabled={busy !== ''} onClick={() => void pull()}>
            {busy === 'pull' ? 'Atualizando…' : 'Atualizar (git pull)'}
          </button>
        )}
        <button type="button" className="send small" disabled={busy !== '' || behind} onClick={() => void join()}>
          {busy === 'join' ? 'Entrando…' : label}
        </button>
      </div>
      {error && <pre className="team-chat-error">{error}</pre>}
    </>
  )
}

function DevSeenCard({ event, folder }: { event: Extract<TeamChatEvent, { kind: 'dev-seen' }>; folder: string }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dismiss = (): void => void window.api.teamSyncDismiss(event.id)

  if (event.servingPeer) {
    const name = event.servingPeer.name
    return (
      <>
        <span>{name} já está com o projeto rodando. Usar o servidor de {name}?</span>
        <UsePeer peer={event.servingPeer} folder={folder} label={`Usar o de ${name}`} />
        <div className="team-chat-actions">
          <button type="button" className="ghost small" onClick={dismiss}>
            Rodar o meu
          </button>
        </div>
      </>
    )
  }

  const serve = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.api.teamSyncServe(folder)
    } catch (err) {
      setError(errorText(err, 'Não consegui disponibilizar o projeto.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <span>
        Seu servidor está no ar em <code>{event.url}</code>. Quer deixar disponível para o time?
      </span>
      <div className="team-chat-actions">
        <button type="button" className="send small" disabled={busy} onClick={() => void serve()}>
          {busy ? 'Abrindo…' : 'Disponibilizar'}
        </button>
        <button type="button" className="ghost small" disabled={busy} onClick={dismiss}>
          Agora não
        </button>
      </div>
      {error && <pre className="team-chat-error">{error}</pre>}
    </>
  )
}

function SentCard({ event }: { event: Extract<TeamChatEvent, { kind: 'sent' }> }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <span>
        {event.ok && <Check size={12} className="team-chat-ok" />} {event.text}
      </span>
      {event.gateOutput && (
        <div className="team-chat-actions">
          <button type="button" className="ghost small" onClick={() => setOpen((value) => !value)}>
            {open ? 'Esconder erro' : 'Ver erro'}
          </button>
        </div>
      )}
      {open && event.gateOutput && <pre className="team-chat-error">{event.gateOutput}</pre>}
    </>
  )
}

function Card({ event, folder, state, onOpen }: CardProps): JSX.Element {
  const [note, setNote] = useState('')
  switch (event.kind) {
    case 'dev-seen':
      return <DevSeenCard event={event} folder={folder} />
    case 'peer-serving':
      return (
        <>
          <span>{event.peer.name} disponibilizou o projeto para o time.</span>
          <UsePeer peer={event.peer} folder={folder} label="Usar" />
        </>
      )
    case 'sent':
      return <SentCard event={event} />
    case 'pending':
      return (
        <>
          <span>
            {event.author} quer mudar {filesText(event.files)}.
          </span>
          <div className="team-chat-actions">
            <button type="button" className="send small" onClick={() => void window.api.teamSyncHostApprove(event.batchId)}>
              Aprovar
            </button>
            <button type="button" className="ghost small" onClick={onOpen}>
              Ver
            </button>
            <button type="button" className="ghost small" onClick={() => void window.api.teamSyncHostDiscard(event.batchId)}>
              Recusar
            </button>
          </div>
        </>
      )
    case 'received': {
      const latest = state.host?.history.find((entry) => !entry.reverted)
      const canRevert = latest?.batchId === event.batchId
      const revert = async (): Promise<void> => {
        const result = await window.api.teamSyncHostRevert()
        setNote(result.message)
      }
      return (
        <>
          <span title={event.files.join('\n')}>
            {event.author} enviou {plural(event.files.length, 'arquivo', 'arquivos')}.
          </span>
          {canRevert && (
            <div className="team-chat-actions">
              <button type="button" className="ghost small" onClick={() => void revert()}>
                <RotateCcw size={12} />
                <span>Reverter</span>
              </button>
            </div>
          )}
          {note && <span className="team-chat-note">{note}</span>}
        </>
      )
    }
    case 'warn':
      return <span>{event.text}</span>
  }
}

function cardIcon(kind: TeamChatEvent['kind']): JSX.Element {
  if (kind === 'warn') return <AlertTriangle size={14} />
  if (kind === 'dev-seen') return <Server size={14} />
  if (kind === 'peer-serving') return <Radio size={14} />
  return <Users size={14} />
}

/** Cartões da equipe logo acima do campo de mensagem. São da tela: não entram na conversa. */
export function TeamChatCards({ folder, onOpen }: { folder: string | null; onOpen: () => void }): JSX.Element | null {
  const state = useTeamSync()
  if (!folder) return null
  const events = visibleEvents(state, folder)
  if (events.length === 0) return null
  return (
    <div className="team-chat-cards">
      {events.map((event) => (
        <div key={event.id} className={`team-chat-card ${event.kind}`}>
          <span className="team-chat-icon">{cardIcon(event.kind)}</span>
          <div className="team-chat-body">
            <Card event={event} folder={folder} state={state} onOpen={onOpen} />
          </div>
          <button
            type="button"
            className="team-chat-close"
            title="Dispensar"
            onClick={() => void window.api.teamSyncDismiss(event.id)}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  )
}
