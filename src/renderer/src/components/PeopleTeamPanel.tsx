import { useEffect, useState } from 'react'
import { Check, Copy, Pencil, Plus, Radio, ShieldAlert, ShieldCheck, Trash2, UserRound, X } from 'lucide-react'
import { isKeyConfirmed, normalizeTeamCode, safetyCode, type TeamMember, type TeamState } from '../../../shared/team'
import type { TeamPeer } from '../../../shared/teamPresence'
import { useTeamSync } from '../teamSyncStore'
import { watchPeer } from '../teamWatchStore'

/** O que o colega está fazendo agora: projeto, branch e Work Item (só quem está online). */
function PeerActivity({ peer, canWatch }: { peer: TeamPeer | undefined; canWatch: boolean }): JSX.Element {
  const [watchError, setWatchError] = useState('')
  if (!peer) return <span className="team-peer-activity offline">offline</span>
  const where = peer.repo ? `${peer.repo}${peer.branch ? ` · ${peer.branch}` : ''}` : 'sem projeto aberto'
  return (
    <span className="team-peer-activity">
      <span className="team-peer-online">online</span> · {where}
      {peer.workItem && (
        <>
          {' · '}
          <button type="button" className="link-button" title={peer.workItem.url} onClick={() => void window.api.openLink(peer.workItem?.url ?? '')}>
            WI {peer.workItem.id} · {peer.workItem.title}
          </button>
        </>
      )}
      {peer.watch && canWatch && (
        <>
          {' · '}
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setWatchError('')
              watchPeer(peer.code).catch((err: unknown) => setWatchError(errorText(err, 'Não deu para assistir.')))
            }}
          >
            Assistir “{peer.watch.title}”
          </button>
        </>
      )}
      {watchError && <span className="cli-account-error"> {watchError}</span>}
    </span>
  )
}

function errorText(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback
  // o Electron embrulha o erro do main: "Error invoking remote method 'x': Error: mensagem"
  return err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || fallback
}

interface KeyCheckProps {
  member: TeamMember
  myKey: string | null
  busy: boolean
  onConfirm: (confirmed: boolean) => void
  onClose: () => void
}

/** Conferência explícita: as duas pessoas comparam o mesmo código e cada uma confirma no seu app. */
function KeyCheck({ member, myKey, busy, onConfirm, onClose }: KeyCheckProps): JSX.Element {
  const [different, setDifferent] = useState(false)
  if (!member.publicKey || !myKey) {
    return (
      <div className="team-key-check">
        <p>A chave de {member.name} aparece quando essa pessoa ficar online com o relay da equipe ligado.</p>
        <button type="button" className="ghost small" onClick={onClose}>
          Fechar
        </button>
      </div>
    )
  }
  const confirmed = isKeyConfirmed(member)
  return (
    <div className="team-key-check">
      <p>
        Compare este código com o que aparece no app de {member.name}, por chamada ou pessoalmente. Não confira por
        mensagem enviada pelo próprio OsvaCode.
      </p>
      <code className="team-safety-code">{safetyCode(myKey, member.publicKey)}</code>
      {different ? (
        <p className="cli-account-error">
          Não confirme. Os códigos diferentes indicam que a chave guardada não é de {member.name}: remova a pessoa e
          adicione de novo pelo código pessoal dela.
        </p>
      ) : (
        <p className="help">São iguais?</p>
      )}
      <div className="cli-profile-row-actions">
        {confirmed ? (
          <button type="button" className="ghost small" disabled={busy} onClick={() => onConfirm(false)}>
            Desfazer confirmação
          </button>
        ) : (
          <>
            <button type="button" className="send small" disabled={busy || different} onClick={() => onConfirm(true)}>
              <ShieldCheck size={12} /> Confirmar
            </button>
            <button type="button" className="ghost small" onClick={() => setDifferent(true)}>
              São diferentes
            </button>
          </>
        )}
        <button type="button" className="ghost small" onClick={onClose}>
          Fechar
        </button>
      </div>
    </div>
  )
}

/** Equipe de pessoas: o código pessoal (fixo) e os colegas adicionados pelo código deles. */
export function PeopleTeamPanel(): JSX.Element {
  const [team, setTeam] = useState<TeamState | null>(null)
  const [loadError, setLoadError] = useState('')
  const [copied, setCopied] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editingCode, setEditingCode] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [askRelay, setAskRelay] = useState(false)
  const { team: online } = useTeamSync()
  const [checkingKey, setCheckingKey] = useState<string | null>(null)

  useEffect(() => {
    window.api
      .teamGet()
      .then(setTeam)
      .catch((err: unknown) => setLoadError(errorText(err, 'Não deu para abrir a equipe.')))
  }, [])

  const typedCode = code.trim() ? normalizeTeamCode(code) : null
  const codeHint = code.trim() && !typedCode ? 'Código incompleto ou com erro de digitação.' : ''

  const copyCode = async (): Promise<void> => {
    if (!team) return
    try {
      await navigator.clipboard.writeText(team.code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setLoadError('Não deu para copiar. Selecione o código e copie com Ctrl+C.')
    }
  }

  const act = async (action: () => Promise<TeamState>, fallback: string): Promise<boolean> => {
    setBusy(true)
    setFormError('')
    try {
      setTeam(await action())
      return true
    } catch (err) {
      setFormError(errorText(err, fallback))
      return false
    } finally {
      setBusy(false)
    }
  }

  const addMember = async (relayJustEnabled = false): Promise<void> => {
    if (!typedCode || !team) return
    // a equipe usa o relay para achar os colegas: sem ele, pergunta antes
    if (!relayJustEnabled && !team.relay.enabled) {
      setAskRelay(true)
      return
    }
    const ok = await act(() => window.api.teamAdd(typedCode, name), 'Não deu para adicionar.')
    if (ok) {
      setCode('')
      setName('')
    }
  }

  const saveRename = async (memberCode: string): Promise<void> => {
    const ok = await act(() => window.api.teamRename(memberCode, editingName), 'Não deu para renomear.')
    if (ok) setEditingCode(null)
  }

  if (loadError && !team) return <p className="cli-account-error">{loadError}</p>
  if (!team) return <p className="help">Carregando a equipe…</p>

  return (
    <>
      <div className="card">
        <h3>Meu código</h3>
        <p className="help">
          Este é o seu código pessoal: único, só seu, e não muda. Passe para as pessoas da sua equipe de trabalho
          para elas adicionarem você.
        </p>
        <div className="team-code-box">
          <code className="team-code">{team.code}</code>
          <button type="button" className="ghost small" onClick={() => void copyCode()}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>
        </div>
        <p className="help">
          {team.linkedToAccount
            ? 'Ligado à sua conta: é o mesmo em qualquer computador em que você entrar.'
            : 'Você está sem conta, então o código vale só neste computador. Entre com sua conta para ter um código que acompanha você.'}
        </p>
        <div className="team-relay-row">
          <Radio size={13} />
          <span>
            {team.relay.enabled
              ? 'Relay da equipe ligado: seus colegas veem quando você está no mesmo projeto.'
              : 'Relay da equipe desligado: seus colegas não veem você e você não pode adicionar pessoas.'}
          </span>
          <button
            type="button"
            className="ghost small"
            disabled={busy}
            onClick={() => void act(() => window.api.teamSetRelay(!team.relay.enabled), 'Não deu para mudar o relay.')}
          >
            {team.relay.enabled ? 'Desligar' : 'Ligar'}
          </button>
        </div>
        {loadError && <p className="cli-account-error">{loadError}</p>}
      </div>

      <div className="card">
        <h3>Pessoas da equipe</h3>
        <p className="help">Adicione um colega pelo código pessoal dele.</p>

        <form
          className="team-add-form"
          onSubmit={(event) => {
            event.preventDefault()
            void addMember()
          }}
        >
          <input
            value={code}
            placeholder="Código (ex.: 7KQ2M-X9P4C)"
            spellCheck={false}
            autoCapitalize="characters"
            onChange={(e) => setCode(e.target.value)}
            disabled={busy}
          />
          <input value={name} placeholder="Nome (opcional)" onChange={(e) => setName(e.target.value)} disabled={busy} />
          <button type="submit" className="send small" disabled={busy || !typedCode}>
            <Plus size={13} />
            <span>Adicionar</span>
          </button>
        </form>
        {askRelay && (
          <div className="team-relay-ask">
            <p>A equipe usa o relay para achar seus colegas, na mesma rede ou de qualquer lugar. Ligar agora?</p>
            <div className="cli-profile-row-actions">
              <button
                type="button"
                className="send small"
                disabled={busy}
                onClick={() => {
                  setAskRelay(false)
                  void (async () => {
                    const on = await act(() => window.api.teamSetRelay(true), 'Não deu para ligar o relay.')
                    if (on) await addMember(true)
                  })()
                }}
              >
                Ligar e adicionar
              </button>
              <button type="button" className="ghost small" onClick={() => setAskRelay(false)}>
                Cancelar
              </button>
            </div>
          </div>
        )}
        {(codeHint || formError) && <p className="cli-account-error">{formError || codeHint}</p>}

        <div className="cli-profiles-list">
          {team.members.length === 0 && <p className="help">Ninguém na equipe ainda.</p>}
          {team.members.map((member) => {
            const editing = editingCode === member.code
            const removing = confirmRemove === member.code
            return (
              <div key={member.code} className="cli-profile-row">
                <div className="cli-profile-info">
                  {editing ? (
                    <input
                      value={editingName}
                      autoFocus
                      onChange={(e) => setEditingName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveRename(member.code)
                        if (e.key === 'Escape') setEditingCode(null)
                      }}
                    />
                  ) : (
                    <span className="cli-profile-name">
                      <UserRound size={13} /> {member.name}
                      {isKeyConfirmed(member) ? (
                        <span className="team-key-badge ok" title="Chave conferida pelo código de segurança">
                          <ShieldCheck size={11} /> confirmado
                        </span>
                      ) : (
                        <span className="team-key-badge" title="Confira a chave para poder compartilhar sessões">
                          <ShieldAlert size={11} /> não confirmado
                        </span>
                      )}
                    </span>
                  )}
                  <span className="cli-profile-sub">
                    {member.code} · adicionado em {new Date(member.addedAt).toLocaleDateString('pt-BR')}
                  </span>
                  {team.relay.enabled && <PeerActivity peer={online.find((peer) => peer.code === member.code)} canWatch={isKeyConfirmed(member)} />}
                  {checkingKey === member.code && (
                    <KeyCheck
                      member={member}
                      myKey={team.publicKey}
                      busy={busy}
                      onClose={() => setCheckingKey(null)}
                      onConfirm={(confirmed) =>
                        void act(() => window.api.teamConfirmKey(member.code, confirmed), 'Não deu para gravar.').then(
                          (ok) => ok && setCheckingKey(null)
                        )
                      }
                    />
                  )}
                </div>
                <div className="cli-profile-row-actions">
                  {editing ? (
                    <>
                      <button type="button" className="ghost small" disabled={busy || !editingName.trim()} onClick={() => void saveRename(member.code)}>
                        <Check size={12} />
                      </button>
                      <button type="button" className="ghost small" onClick={() => setEditingCode(null)}>
                        <X size={12} />
                      </button>
                    </>
                  ) : removing ? (
                    <>
                      <button
                        type="button"
                        className="danger small"
                        disabled={busy}
                        onClick={() => {
                          setConfirmRemove(null)
                          void act(() => window.api.teamRemove(member.code), 'Não deu para remover.')
                        }}
                      >
                        Remover
                      </button>
                      <button type="button" className="ghost small" onClick={() => setConfirmRemove(null)}>
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ghost small"
                        title="Conferir a chave pelo código de segurança"
                        onClick={() => setCheckingKey(checkingKey === member.code ? null : member.code)}
                      >
                        Conferir chave
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        title="Renomear"
                        onClick={() => {
                          setEditingCode(member.code)
                          setEditingName(member.name)
                        }}
                      >
                        <Pencil size={12} />
                      </button>
                      <button type="button" className="ghost small" title="Remover" onClick={() => setConfirmRemove(member.code)}>
                        <Trash2 size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}
