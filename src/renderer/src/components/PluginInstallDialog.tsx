import { useEffect, useState } from 'react'
import { Plug } from 'lucide-react'
import type { PluginItem, PluginInstallRequest, PluginsConfig } from '../../../shared/types'
import { PluginLogo } from './PluginLogo'

interface PluginInstallDialogProps {
  /** null enquanto as configurações não carregaram: o pedido espera. */
  config: PluginsConfig | null
  onSave: (next: PluginsConfig) => void
  onOpenPlugins: () => void
}

function commandLine(plugin: PluginItem): string {
  if (!plugin.mcp) return ''
  return [plugin.mcp.command, ...plugin.mcp.args]
    .map((arg) => (/[\s"']/.test(arg) ? JSON.stringify(arg) : arg))
    .join(' ')
}

/**
 * Confirmação de instalação para links osvacode://plugin/install (botão do site de plugins).
 * Nada é instalado sem o clique do usuário: o plugin roda um comando neste computador.
 */
export function PluginInstallDialog({ config, onSave, onOpenPlugins }: PluginInstallDialogProps): JSX.Element | null {
  const [request, setRequest] = useState<PluginInstallRequest | null>(null)
  const [installedName, setInstalledName] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window.api.takePluginInstallRequest !== 'function') return
    let alive = true
    const take = (): void => {
      void window.api.takePluginInstallRequest().then((next) => {
        if (alive && next) {
          setInstalledName(null)
          setRequest(next)
        }
      })
    }
    take()
    const off = window.api.onPluginInstallReady(take)
    return () => {
      alive = false
      off()
    }
  }, [])

  if (!config) return null

  const close = (): void => {
    setRequest(null)
    setInstalledName(null)
  }

  if (installedName) {
    return (
      <div className="confirm-overlay" onClick={close}>
        <div className="confirm-box" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <h3>Plugin instalado</h3>
          <p>
            <strong>{installedName}</strong> já está ativo e fica disponível para os agentes nas próximas mensagens.
          </p>
          <div className="confirm-actions">
            <button type="button" className="ghost" onClick={close}>
              Fechar
            </button>
            <button
              type="button"
              className="send"
              autoFocus
              onClick={() => {
                close()
                onOpenPlugins()
              }}
            >
              Ver plugins
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!request) return null

  if (!request.ok) {
    return (
      <div className="confirm-overlay" onClick={close}>
        <div className="confirm-box" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <h3>Não deu para instalar o plugin</h3>
          <p>{request.error}</p>
          <p>Origem: {request.source}</p>
          <div className="confirm-actions">
            <button type="button" className="send" autoFocus onClick={close}>
              Fechar
            </button>
          </div>
        </div>
      </div>
    )
  }

  const { plugin, source } = request
  const installed = config.installed ?? []
  const current = installed.find((item) => item.id === plugin.id)
  const sameVersion = current?.version === plugin.version
  const command = commandLine(plugin)

  const install = (): void => {
    const entry: PluginItem = { ...plugin, enabled: current ? current.enabled !== false : true }
    onSave({
      ...config,
      installed: current
        ? installed.map((item) => (item.id === plugin.id ? entry : item))
        : [...installed, entry]
    })
    setRequest(null)
    setInstalledName(plugin.name)
  }

  return (
    <div className="confirm-overlay" onClick={close}>
      <div
        className="confirm-box plugin-install-box"
        role="alertdialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>
          <Plug size={16} /> {current ? (sameVersion ? 'Plugin já instalado' : 'Atualizar plugin?') : 'Instalar plugin?'}
        </h3>
        <div className="plugin-install-head">
          <PluginLogo logo={plugin.logo} />
          <strong>{plugin.name}</strong>
          <span className="plugin-badge">v{plugin.version}</span>
          {current && !sameVersion && <span className="plugin-badge">instalada: v{current.version}</span>}
          {plugin.category && <span className="plugin-badge">{plugin.category}</span>}
        </div>
        <p>{plugin.description || 'Sem descrição.'}</p>
        <p>
          {plugin.author ? `Por ${plugin.author} · ` : ''}vindo de <strong>{source}</strong>
        </p>
        {command ? (
          <>
            <p>Este comando vai rodar neste computador sempre que o plugin estiver ativo:</p>
            <code className="plugin-install-cmd">{command}</code>
            <p>Só continue se você confia em quem publicou.</p>
          </>
        ) : (
          <p>Este plugin não inicia nenhum programa.</p>
        )}
        <div className="confirm-actions">
          <button type="button" className="ghost" onClick={close} autoFocus>
            {sameVersion ? 'Fechar' : 'Cancelar'}
          </button>
          {!sameVersion && (
            <button type="button" className="send" onClick={install}>
              {current ? 'Atualizar' : 'Instalar'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
