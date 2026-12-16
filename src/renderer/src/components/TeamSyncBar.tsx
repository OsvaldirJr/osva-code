import { useState } from 'react'
import { AlertTriangle, ExternalLink, Send, Users } from 'lucide-react'
import { overlappingFiles } from '../../../shared/teamSync'
import { errorText, useTeamSync } from '../teamSyncStore'
import { syncNow } from './TeamSyncPanel'

/** Barra de presença da sessão ao vivo, acima da conversa. Some quando não há sessão. */
export function TeamSyncBar({ onOpen }: { onOpen: () => void }): JSX.Element | null {
  const { host, client } = useTeamSync()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const active = host?.running ? host : client?.folder ? client : null
  if (!active) return null

  const presence = active.presence
  const overlaps = overlappingFiles(presence)
  const offline = client?.folder && client.status !== 'connected'

  const sync = async (): Promise<void> => {
    setBusy(true)
    setNote('')
    try {
      setNote((await syncNow()) ?? '')
    } catch (err) {
      setNote(errorText(err, 'Não deu para enviar.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="team-sync-bar">
      <button type="button" className="team-sync-bar-title" onClick={onOpen} title="Abrir a sessão ao vivo">
        <Users size={13} />
        <span>{host?.running ? 'Sessão ao vivo (Host)' : offline ? 'Sessão ao vivo · sem conexão' : 'Sessão ao vivo'}</span>
      </button>
      <div className="team-sync-bar-people">
        {presence.map((entry) => (
          <span key={entry.code} className="team-sync-chip" title={entry.files.join('\n') || 'Nenhum arquivo alterado'}>
            <span className={`team-sync-dot ${entry.status}`} />
            {entry.name}
            {entry.files.length > 0 && <span className="team-sync-muted"> · {entry.files.length}</span>}
          </span>
        ))}
      </div>
      {overlaps.size > 0 && (
        <span className="team-sync-warn" title={[...overlaps].map(([file, names]) => `${file}: ${names.join(', ')}`).join('\n')}>
          <AlertTriangle size={12} /> {overlaps.size} arquivo{overlaps.size === 1 ? '' : 's'} com mais de uma pessoa
        </span>
      )}
      {note && <span className="team-sync-muted team-sync-bar-note">{note.split('\n')[0]}</span>}
      {active.previewUrl && (
        <button type="button" className="ghost small" onClick={() => void window.api.navigateBrowser(active.previewUrl ?? '')}>
          <ExternalLink size={12} />
          <span>Prévia</span>
        </button>
      )}
      <button type="button" className="send small" disabled={busy || Boolean(offline)} onClick={() => void sync()}>
        <Send size={12} />
        <span>{busy ? 'Checando…' : host?.running ? 'Enviar para a prévia' : 'Sincronizar com Host'}</span>
      </button>
    </div>
  )
}
