import { useState } from 'react'
import { AlertTriangle, Check, Copy, ExternalLink, FolderOpen, LogOut, Play, RotateCcw, Send, Square, Users } from 'lucide-react'
import {
  overlappingFiles,
  TEAM_SYNC_NO_GATE,
  type MemberStatus,
  type PresenceEntry,
  type TeamSyncClientState,
  type TeamSyncHostState
} from '../../../shared/teamSync'
import { errorText, useTeamSync } from '../teamSyncStore'

const STATUS_LABEL: Record<MemberStatus, string> = {
  coding: 'Codificando',
  validating: 'Validando',
  synced: 'Sincronizado',
  blocked: 'Checagem falhou',
  offline: 'Desconectado'
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function CopyButton({ text, label }: { text: string; label: string }): JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="ghost small"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1600)
        })
      }}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      <span>{copied ? 'Copiado' : label}</span>
    </button>
  )
}

export function PresenceList({ presence }: { presence: PresenceEntry[] }): JSX.Element {
  const overlaps = overlappingFiles(presence)
  return (
    <div className="team-sync-presence">
      {presence.map((entry) => (
        <div key={entry.code} className="team-sync-member">
          <div className="team-sync-member-head">
            <span className={`team-sync-dot ${entry.status}`} />
            <strong>{entry.name}</strong>
            <span className="team-sync-muted">{STATUS_LABEL[entry.status]}</span>
            {entry.lastSyncAt && <span className="team-sync-muted">· último envio {time(entry.lastSyncAt)}</span>}
          </div>
          {entry.files.length > 0 && (
            <ul className="team-sync-files">
              {entry.files.slice(0, 12).map((file) => {
                const others = overlaps.get(file)?.filter((name) => name !== entry.name)
                return (
                  <li key={file} className={others ? 'overlap' : ''}>
                    <code>{file}</code>
                    {others && (
                      <span className="team-sync-warn">
                        <AlertTriangle size={11} /> também com {others.join(', ')}
                      </span>
                    )}
                  </li>
                )
              })}
              {entry.files.length > 12 && <li className="team-sync-muted">+ {entry.files.length - 12} arquivos</li>}
            </ul>
          )}
        </div>
      ))}
    </div>
  )
}

/** Envia as alterações; sem checagem configurada, pede confirmação antes do envio manual. */
export async function syncNow(): Promise<string | null> {
  const first = await window.api.teamSyncSync(false, false)
  if (first.message !== TEAM_SYNC_NO_GATE) return first.message
  if (!window.confirm(`${TEAM_SYNC_NO_GATE}\n\nEnviar mesmo assim?`)) return 'Envio cancelado.'
  return (await window.api.teamSyncSync(false, true)).message
}

function PreviewLine({ url }: { url: string | null }): JSX.Element {
  if (!url) return <p className="help">A prévia aparece aqui quando o servidor do Host mostrar o endereço.</p>
  return (
    <div className="team-code-box">
      <code className="team-sync-url">{url}</code>
      <CopyButton text={url} label="Copiar" />
      <button type="button" className="ghost small" onClick={() => void window.api.navigateBrowser(url)}>
        <ExternalLink size={13} />
        <span>Abrir</span>
      </button>
    </div>
  )
}

function HostView({ host }: { host: TeamSyncHostState }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState('')
  const [removeWorktree, setRemoveWorktree] = useState(false)
  const [confirmStop, setConfirmStop] = useState(false)

  const run = async (action: () => Promise<string | null | void>): Promise<void> => {
    setBusy(true)
    setMessage('')
    try {
      const result = await action()
      if (typeof result === 'string') setMessage(result)
    } catch (err) {
      setMessage(errorText(err, 'Não deu certo.'))
    } finally {
      setBusy(false)
    }
  }

  const lastApplied = host.history.find((entry) => !entry.reverted)

  return (
    <>
      <div className="card">
        <h3>
          <Users size={15} /> Sessão ao vivo · você é o Host
        </h3>
        <p className="help">Passe o convite aos colegas. Eles entram pela aba Equipe → "Entrar em sessão".</p>
        {host.invite && (
          <div className="team-code-box">
            <code className="team-sync-url">{host.invite.slice(0, 48)}…</code>
            <CopyButton text={host.invite} label="Copiar convite" />
          </div>
        )}
        <p className="help">
          {host.tunnelUrl ? 'Acessível pela internet (túnel) e pela rede local.' : 'Acessível pela rede local.'} Worktree
          de integração: <code>{host.worktree}</code>
        </p>
        <h4>Prévia</h4>
        <PreviewLine url={host.previewUrl} />
        <form
          className="team-add-form"
          onSubmit={(event) => {
            event.preventDefault()
            void run(() => window.api.teamSyncHostSetPreview(preview.trim() || null))
          }}
        >
          <input value={preview} placeholder="Outro endereço da prévia (opcional)" onChange={(e) => setPreview(e.target.value)} />
          <button type="submit" className="ghost small" disabled={busy}>
            Usar
          </button>
        </form>
      </div>

      <div className="card">
        <h3>Quem está na sessão</h3>
        <PresenceList presence={host.presence} />
        <button type="button" className="send small" disabled={busy} onClick={() => void run(syncNow)}>
          <Send size={13} />
          <span>Enviar minhas alterações para a prévia</span>
        </button>
        {message && <p className="help team-sync-message">{message}</p>}
      </div>

      {host.pending.length > 0 && (
        <div className="card">
          <h3>Esperando sua aprovação</h3>
          <p className="help">Estes envios mexem em dependências, build ou scripts e podem rodar código no seu computador.</p>
          {host.pending.map((batch) => (
            <div key={batch.id} className="cli-profile-row">
              <div className="cli-profile-info">
                <span className="cli-profile-name">{batch.author.name}</span>
                <span className="cli-profile-sub">{batch.files.map((file) => file.path).join(', ')}</span>
              </div>
              <div className="cli-profile-row-actions">
                <button type="button" className="send small" disabled={busy} onClick={() => void run(() => window.api.teamSyncHostApprove(batch.id))}>
                  Aprovar
                </button>
                <button type="button" className="ghost small" disabled={busy} onClick={() => void run(() => window.api.teamSyncHostDiscard(batch.id))}>
                  Descartar
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h3>Envios recebidos</h3>
        {host.history.length === 0 && <p className="help">Nenhum envio ainda.</p>}
        <div className="cli-profiles-list">
          {host.history.map((entry) => (
            <div key={entry.batchId} className={`cli-profile-row ${entry.reverted ? 'team-sync-reverted' : ''}`}>
              <div className="cli-profile-info">
                <span className="cli-profile-name">
                  {entry.author.name} · {time(entry.appliedAt)}
                  {entry.reverted && <span className="team-sync-muted"> · revertido</span>}
                </span>
                <span className="cli-profile-sub">{entry.files.map((file) => file.path).join(', ')}</span>
              </div>
            </div>
          ))}
        </div>
        {lastApplied && (
          <button
            type="button"
            className="ghost small"
            disabled={busy}
            onClick={() => void run(async () => (await window.api.teamSyncHostRevert()).message)}
          >
            <RotateCcw size={13} />
            <span>Reverter último sync ({lastApplied.author.name})</span>
          </button>
        )}
      </div>

      {host.devLog.length > 0 && (
        <details className="card">
          <summary>Saída do servidor de desenvolvimento</summary>
          <pre className="team-sync-log">{host.devLog.slice(-80).join('\n')}</pre>
        </details>
      )}

      <div className="card">
        {confirmStop ? (
          <>
            <label className="team-sync-check">
              <input type="checkbox" checked={removeWorktree} onChange={(e) => setRemoveWorktree(e.target.checked)} />
              Apagar a worktree de integração (o que os colegas enviaram fica só nas máquinas deles)
            </label>
            <div className="cli-profile-row-actions">
              <button type="button" className="danger small" onClick={() => void run(() => window.api.teamSyncHostStop(removeWorktree))}>
                Encerrar sessão
              </button>
              <button type="button" className="ghost small" onClick={() => setConfirmStop(false)}>
                Cancelar
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="ghost small" onClick={() => setConfirmStop(true)}>
            <Square size={13} />
            <span>Encerrar sessão</span>
          </button>
        )}
      </div>
    </>
  )
}

function ClientView({ client }: { client: TeamSyncClientState }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const statusText =
    client.status === 'connected' ? 'Conectado ao Host' : client.status === 'offline' ? 'Sem conexão (tentando de novo)' : 'Conectando…'

  const sync = async (): Promise<void> => {
    setBusy(true)
    setMessage('')
    try {
      setMessage((await syncNow()) ?? '')
    } catch (err) {
      setMessage(errorText(err, 'Não deu para enviar.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="card">
        <h3>
          <Users size={15} /> Sessão ao vivo · {statusText}
        </h3>
        <p className="help">
          Pasta: <code>{client.folder}</code>. Seus commits continuam só seus: a sessão nunca faz commit nem push.
        </p>
        <h4>Prévia do Host</h4>
        <PreviewLine url={client.previewUrl} />
        <div className="cli-profile-row-actions">
          <button type="button" className="send small" disabled={busy || client.gate?.running === true} onClick={() => void sync()}>
            <Send size={13} />
            <span>{client.gate?.running ? 'Checando…' : 'Sincronizar com Host'}</span>
          </button>
          <label className="team-sync-check">
            <input type="checkbox" checked={client.autoSync} onChange={(e) => void window.api.teamSyncSetAuto(e.target.checked)} />
            Enviar sozinho ao terminar uma tarefa da IA
          </label>
        </div>
        {(message || client.message) && <p className="help team-sync-message">{message || client.message}</p>}
        {client.lastResult && (
          <p className={`help ${client.lastResult.result === 'applied' ? 'team-sync-ok' : 'team-sync-bad'}`}>{client.lastResult.message}</p>
        )}
        {client.myStatus === 'blocked' && client.gate && (
          <details open className="team-sync-gate">
            <summary>Checagem "{client.gate.failed}" falhou — corrija antes de enviar</summary>
            <pre className="team-sync-log">{client.gate.output.slice(-6000)}</pre>
          </details>
        )}
      </div>
      <div className="card">
        <h3>Quem está na sessão</h3>
        <PresenceList presence={client.presence} />
        <button type="button" className="ghost small" onClick={() => void window.api.teamSyncLeave()}>
          <LogOut size={13} />
          <span>Sair da sessão</span>
        </button>
      </div>
    </>
  )
}

function StartView({ projectFolder }: { projectFolder: string | null }): JSX.Element {
  const [folder, setFolder] = useState<string | null>(projectFolder)
  const [devCommand, setDevCommand] = useState('npm run dev')
  const [useTunnel, setUseTunnel] = useState(false)
  const [invite, setInvite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(errorText(err, 'Não deu certo.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <h3>
        <Users size={15} /> Sessão ao vivo
      </h3>
      <p className="help">
        Trabalhe junto na mesma branch: o Host roda o projeto e recebe, já checadas (typecheck, lint e testes), as
        alterações de cada colega. A prévia atualiza para todos e cada um continua fazendo os próprios commits.
      </p>
      <div className="team-code-box">
        <code className="team-sync-url">{folder ?? 'Nenhuma pasta escolhida'}</code>
        <button
          type="button"
          className="ghost small"
          onClick={() => void window.api.pickFolder().then((picked) => picked && setFolder(picked))}
        >
          <FolderOpen size={13} />
          <span>Escolher pasta</span>
        </button>
      </div>

      <h4>Iniciar sessão (Host)</h4>
      <form
        className="team-add-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (folder) void run(() => window.api.teamSyncHostStart({ folder, devCommand, useTunnel }))
        }}
      >
        <input value={devCommand} placeholder="Comando do servidor (ex.: npm run dev)" onChange={(e) => setDevCommand(e.target.value)} />
        <button type="submit" className="send small" disabled={busy || !folder}>
          <Play size={13} />
          <span>Iniciar</span>
        </button>
      </form>
      <label className="team-sync-check">
        <input type="checkbox" checked={useTunnel} onChange={(e) => setUseTunnel(e.target.checked)} />
        Acessível pela internet (túnel), além da rede local
      </label>

      <h4>Entrar em sessão</h4>
      <form
        className="team-add-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (folder) void run(() => window.api.teamSyncJoin(invite.trim(), folder))
        }}
      >
        <input value={invite} placeholder="Cole o convite do Host" spellCheck={false} onChange={(e) => setInvite(e.target.value)} />
        <button type="submit" className="send small" disabled={busy || !folder || !invite.trim()}>
          Entrar
        </button>
      </form>
      {error && <p className="cli-account-error">{error}</p>}
    </div>
  )
}

/** Seção "Sessão ao vivo" da aba Equipe. */
export function TeamSyncPanel({ projectFolder }: { projectFolder: string | null }): JSX.Element {
  const { host, client } = useTeamSync()
  if (host?.running) return <HostView host={host} />
  if (client && client.folder) return <ClientView client={client} />
  return <StartView projectFolder={projectFolder} />
}
