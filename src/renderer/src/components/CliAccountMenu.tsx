import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, LogIn, Plus, RefreshCw, Settings2, UserRound } from 'lucide-react'
import {
  activeCliProfile,
  CLI_AGENT_LABEL,
  cliProfilesFor,
  type CliAgentId,
  type CliAuthStatus,
  type TerminalCliConfig
} from '../../../shared/types'

export function CliAccountMenu({
  agent,
  terminalConfig,
  sessionProfileId,
  onTerminalConfigChange,
  onAfterSwitch,
  onManageAccounts
}: {
  agent: CliAgentId
  terminalConfig?: TerminalCliConfig
  sessionProfileId?: string | null
  onTerminalConfigChange: (next: TerminalCliConfig) => void
  onAfterSwitch: (mode: 'switch' | 'login' | 'relogin') => void
  onManageAccounts?: () => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [auth, setAuth] = useState<CliAuthStatus | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const profiles = cliProfilesFor(agent, terminalConfig)
  const active = activeCliProfile(agent, terminalConfig)
  const activeId = active?.id ?? null
  const sessionMismatch = sessionProfileId !== undefined && sessionProfileId !== activeId

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setError('')
    void window.api
      .cliAuth(agent)
      .then((res) => {
        if (!cancelled) setAuth(res)
      })
      .catch(() => {
        if (!cancelled) setAuth(null)
      })
    const onPointerDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setCreating(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false)
        setCreating(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelled = true
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, agent, activeId])

  useEffect(() => {
    if (creating) requestAnimationFrame(() => inputRef.current?.focus())
  }, [creating])

  const selectProfile = async (profileId: string | null): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = await window.api.cliProfileSelect(agent, profileId)
      onTerminalConfigChange(next)
      setOpen(false)
      setCreating(false)
      if (profileId !== activeId || sessionMismatch) {
        onAfterSwitch('switch')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível trocar a conta.')
    } finally {
      setBusy(false)
    }
  }

  const createProfile = async (): Promise<void> => {
    const clean = newName.trim()
    if (!clean || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await window.api.cliProfileCreate(agent, clean)
      onTerminalConfigChange(res.terminal)
      setNewName('')
      setCreating(false)
      setOpen(false)
      onAfterSwitch('login')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar a conta.')
    } finally {
      setBusy(false)
    }
  }

  const triggerRelogin = (): void => {
    setOpen(false)
    setCreating(false)
    onAfterSwitch(auth?.loggedIn === false ? 'login' : 'relogin')
  }

  const currentAccountText = auth
    ? auth.loggedIn === false
      ? 'Sem login'
      : auth.account || active?.account || (auth.loggedIn ? 'Conectado' : 'Status indisponível')
    : active?.account || 'Verificando…'

  return (
    <div className="cli-account-menu" ref={rootRef}>
      <button
        type="button"
        className={`cli-account-trigger${sessionMismatch ? ' mismatch' : ''}`}
        title={
          sessionMismatch
            ? `Sessão aberta em outro perfil. Clique para trocar ou reiniciar em ${active?.name ?? 'Padrão'}.`
            : `Conta ativa do ${CLI_AGENT_LABEL[agent]}: ${active?.name ?? 'Padrão'}`
        }
        onClick={() => setOpen((value) => !value)}
      >
        <UserRound size={12} />
        <span className="cli-account-trigger-name">{active?.name ?? 'Padrão'}</span>
        <ChevronDown size={11} />
      </button>

      {open && (
        <div className="cli-account-popover" role="menu" aria-label={`Contas do ${CLI_AGENT_LABEL[agent]}`}>
          <div className="cli-account-header">
            <span className="cli-account-title">{CLI_AGENT_LABEL[agent]} · Conta</span>
            <span className="cli-account-status">{currentAccountText}</span>
          </div>

          <div className="cli-account-list">
            <button
              type="button"
              className={`cli-account-item${activeId === null ? ' active' : ''}`}
              disabled={busy}
              onClick={() => void selectProfile(null)}
            >
              <span className="cli-account-check">{activeId === null && <Check size={12} />}</span>
              <span className="cli-account-item-main">
                <span className="cli-account-item-name">Padrão</span>
                <span className="cli-account-item-sub">Configuração padrão do sistema</span>
              </span>
            </button>

            {profiles.map((profile) => {
              const isActive = activeId === profile.id
              return (
                <button
                  key={profile.id}
                  type="button"
                  className={`cli-account-item${isActive ? ' active' : ''}`}
                  disabled={busy}
                  onClick={() => void selectProfile(profile.id)}
                >
                  <span className="cli-account-check">{isActive && <Check size={12} />}</span>
                  <span className="cli-account-item-main">
                    <span className="cli-account-item-name">{profile.name}</span>
                    {profile.account && <span className="cli-account-item-sub">{profile.account}</span>}
                  </span>
                </button>
              )
            })}
          </div>

          {error && <p className="cli-account-error">{error}</p>}

          {creating ? (
            <form
              className="cli-account-create"
              onSubmit={(event) => {
                event.preventDefault()
                void createProfile()
              }}
            >
              <input
                ref={inputRef}
                value={newName}
                placeholder="Nome (ex.: Trabalho)"
                onChange={(event) => setNewName(event.target.value)}
                disabled={busy}
              />
              <button type="submit" disabled={busy || !newName.trim()}>
                Adicionar
              </button>
            </form>
          ) : (
            <div className="cli-account-actions">
              <button type="button" onClick={() => setCreating(true)} disabled={busy}>
                <Plus size={12} />
                <span>Nova conta…</span>
              </button>
              <button type="button" onClick={triggerRelogin} disabled={busy}>
                {auth?.loggedIn === false ? <LogIn size={12} /> : <RefreshCw size={12} />}
                <span>{auth?.loggedIn === false ? 'Fazer login neste perfil' : 'Trocar login neste perfil'}</span>
              </button>
              {onManageAccounts && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onManageAccounts()
                  }}
                >
                  <Settings2 size={12} />
                  <span>Gerenciar contas…</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
