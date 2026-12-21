import { useEffect, useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import type { CliAgentId, CliUpdateInfo } from '../../../shared/types'
import { CLI_AGENT_LABEL } from '../../../shared/types'

function versionLine(info: CliUpdateInfo): string {
  if (!info.installed) return 'Não instalado neste computador'
  const current = info.current ?? 'versão desconhecida'
  if (info.outdated && info.latest) return `${current} → ${info.latest} disponível`
  if (info.latest) return `${current} · é a mais nova`
  return current
}

function methodLine(info: CliUpdateInfo): string {
  if (!info.installed) return ''
  if (info.method === 'self') return `Atualiza com \`${info.command}\``
  if (info.method === 'npm') return `Atualiza pelo npm (\`${info.command}\`)`
  return info.command
    ? `Instalado por outro meio: atualize pelo mesmo instalador ou rode \`${info.command}\``
    : 'Instalado por outro meio: atualize pelo mesmo instalador'
}

/** Cartão da aba Terminal: versões dos CLIs, botão de atualizar e a opção automática. */
export function CliUpdatesPanel({
  autoUpdate,
  onAutoUpdateChange
}: {
  autoUpdate: boolean
  onAutoUpdateChange: (value: boolean) => void
}): JSX.Element {
  const [infos, setInfos] = useState<CliUpdateInfo[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')

  const load = async (fresh: boolean): Promise<void> => {
    setChecking(true)
    setError('')
    try {
      setInfos(await window.api.cliUpdates(fresh))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não deu para verificar as versões.')
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    void load(false)
    // atualização automática ou de outra janela: recarrega a lista
    return window.api.onCliUpdatesChanged(() => void load(false))
  }, [])

  const update = async (agent: CliAgentId): Promise<void> => {
    setError('')
    setInfos((current) => current?.map((info) => (info.agent === agent ? { ...info, status: 'updating' } : info)) ?? null)
    try {
      const next = await window.api.cliUpdate(agent)
      setInfos((current) => current?.map((info) => (info.agent === agent ? next : info)) ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não deu para atualizar.')
      void load(false)
    }
  }

  return (
    <div className="card">
      <h3>Atualizar os CLIs</h3>
      <p className="help">
        Mostra a versão instalada de cada agente e a última publicada. Atualize na hora pelo botão ou deixe o app
        cuidar disso sozinho.
      </p>
      <label className="radio">
        <input type="checkbox" checked={autoUpdate} onChange={(e) => onAutoUpdateChange(e.target.checked)} />
        Atualizar automaticamente
      </label>
      <p className="help">
        Verifica 2 minutos depois de abrir o app e a cada 6 horas. Só atualiza o CLI que não estiver aberto no
        momento; os outros ficam para a próxima verificação. Vale depois de clicar em Salvar.
      </p>

      <div className="cli-profiles-list">
        {infos === null && !error && <p className="help">Verificando as versões…</p>}
        {infos?.map((info) => {
          const updating = info.status === 'updating'
          return (
            <div key={info.agent} className={`cli-profile-row${info.outdated ? ' active' : ''}`}>
              <div className="cli-profile-info">
                <span className="cli-profile-name">
                  {CLI_AGENT_LABEL[info.agent]}
                  {info.outdated && <span className="cli-profile-badge">Nova versão</span>}
                </span>
                <span className="cli-profile-sub">{versionLine(info)}</span>
                {info.installed && <span className="cli-profile-sub">{methodLine(info)}</span>}
                {info.message && !updating && (
                  <span className={info.status === 'failed' ? 'cli-account-error cli-update-message' : 'cli-profile-sub cli-update-message'}>
                    {info.message}
                  </span>
                )}
              </div>
              <div className="cli-profile-row-actions">
                {info.installed && info.method && (
                  <button
                    type="button"
                    className={info.outdated ? 'send small' : 'ghost small'}
                    disabled={updating}
                    onClick={() => void update(info.agent)}
                  >
                    {updating ? <RefreshCw size={12} className="spin" /> : <Download size={12} />}
                    <span>{updating ? 'Atualizando…' : 'Atualizar'}</span>
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {error && <p className="cli-account-error">{error}</p>}

      <button type="button" className="ghost small cli-update-check" disabled={checking} onClick={() => void load(true)}>
        <RefreshCw size={12} className={checking ? 'spin' : ''} />
        <span>{checking ? 'Verificando…' : 'Verificar agora'}</span>
      </button>
    </div>
  )
}
