import { useEffect, useState } from 'react'
import { Check, Download, KeyRound, Plug, RefreshCw, Search, Server, Trash2 } from 'lucide-react'
import { missingPluginSettings } from '../../../shared/types'
import type { PluginItem, PluginSetting, PluginsConfig } from '../../../shared/types'
import { PluginLogo } from './PluginLogo'

export function PluginsPanel({
  config,
  onSaveConfig
}: {
  config: PluginsConfig
  onSaveConfig: (next: PluginsConfig) => void
}): JSX.Element {
  const [serverUrl, setServerUrl] = useState(config.serverUrl ?? '')
  const [tab, setTab] = useState<'catalog' | 'installed'>('catalog')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [catalog, setCatalog] = useState<PluginItem[]>([])
  const [statusMessage, setStatusMessage] = useState<string>(
    config.serverUrl?.trim()
      ? ''
      : 'Por enquanto não temos nenhum plugin disponível. Quando o servidor de plugins estiver no ar, informe o endereço abaixo.'
  )
  const [online, setOnline] = useState<boolean | null>(null)

  useEffect(() => {
    setServerUrl(config.serverUrl ?? '')
  }, [config.serverUrl])

  const syncCatalog = async (urlToFetch?: string): Promise<void> => {
    const targetUrl = (urlToFetch ?? serverUrl).trim()
    if (targetUrl !== (config.serverUrl ?? '')) {
      onSaveConfig({ ...config, serverUrl: targetUrl })
    }
    setLoading(true)
    try {
      // sem URL, o app devolve só os plugins que vêm com ele
      const result = await window.api.fetchPluginsCatalog(targetUrl)
      setCatalog(result.plugins)
      setOnline(targetUrl ? result.online : null)
      setStatusMessage(result.message)
    } catch (err) {
      setOnline(false)
      setStatusMessage(err instanceof Error ? err.message : 'Erro ao consultar o servidor de plugins.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void syncCatalog(config.serverUrl ?? '')
  }, [])

  const installed = config.installed ?? []
  const installedIds = new Set(installed.map((item) => item.id))

  const installPlugin = (plugin: PluginItem): void => {
    if (installedIds.has(plugin.id)) return
    onSaveConfig({
      ...config,
      serverUrl: serverUrl.trim(),
      installed: [...installed, { ...plugin, enabled: true }]
    })
    // plugin que precisa de token: leva direto ao formulário dele
    if (missingPluginSettings(plugin.settings, plugin.config).length > 0) {
      setSearch('')
      setTab('installed')
    }
  }

  const togglePlugin = (id: string): void => {
    onSaveConfig({
      ...config,
      installed: installed.map((item) =>
        item.id === id ? { ...item, enabled: item.enabled === false ? true : false } : item
      )
    })
  }

  /** Campos do plugin: os do catálogo atual valem mais que a cópia de quando ele foi instalado. */
  const settingsOf = (plugin: PluginItem): PluginSetting[] =>
    catalog.find((item) => item.id === plugin.id)?.settings ?? plugin.settings ?? []

  const savePluginConfig = (plugin: PluginItem, values: Record<string, string>): void => {
    const settings = settingsOf(plugin)
    onSaveConfig({
      ...config,
      installed: installed.map((item) => (item.id === plugin.id ? { ...item, settings, config: values } : item))
    })
  }

  const removePlugin = (id: string): void => {
    onSaveConfig({
      ...config,
      installed: installed.filter((item) => item.id !== id)
    })
  }

  const query = search.trim().toLowerCase()
  const filterItem = (item: PluginItem): boolean => {
    if (!query) return true
    return (
      item.name.toLowerCase().includes(query) ||
      item.description.toLowerCase().includes(query) ||
      (item.category?.toLowerCase().includes(query) ?? false) ||
      (item.author?.toLowerCase().includes(query) ?? false)
    )
  }

  const visibleCatalog = catalog.filter(filterItem)
  const visibleInstalled = installed.filter(filterItem)

  return (
    <div className="automations plugins-panel">
      <div className="auto-list-header">
        <div>
          <h1>Plugins</h1>
          <p>
            Estenda o OsvaCode com plugins e ferramentas externas. Conecte o servidor de plugins quando ele estiver no ar.
          </p>
        </div>
      </div>

      <div className="card plugins-server-card">
        <div className="plugins-server-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}>
            <Server size={15} /> Servidor de plugins
          </span>
          {online !== null && (
            <span className={`status ${online ? 'ok' : 'err'}`}>
              ● {online ? 'conectado' : 'indisponível'}
            </span>
          )}
        </div>
        <div className="plugins-server-row">
          <input
            value={serverUrl}
            placeholder="https://plugins.seudominio.com (futuro servidor de plugins)"
            onChange={(e) => setServerUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void syncCatalog()
            }}
          />
          <button
            type="button"
            className="ghost"
            disabled={loading}
            onClick={() => void syncCatalog()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            {loading ? 'Consultando…' : 'Sincronizar catálogo'}
          </button>
        </div>
        {statusMessage && <p className="help">{statusMessage}</p>}
      </div>

      <div className="plugins-toolbar">
        <div className="auto-tabs">
          <button
            type="button"
            className={tab === 'catalog' ? 'active' : ''}
            onClick={() => setTab('catalog')}
          >
            Catálogo ({catalog.length})
          </button>
          <button
            type="button"
            className={tab === 'installed' ? 'active' : ''}
            onClick={() => setTab('installed')}
          >
            Instalados ({installed.length})
          </button>
        </div>

        <div className="project-search plugins-search">
          <Search size={13} />
          <input
            value={search}
            placeholder="Pesquisar plugins…"
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="project-search-clear" onClick={() => setSearch('')}>
              ✕
            </button>
          )}
        </div>
      </div>

      {tab === 'catalog' ? (
        visibleCatalog.length === 0 ? (
          <div className="plugins-empty-box">
            <Plug size={28} />
            <strong>Nenhum plugin disponível por enquanto</strong>
            <p>
              {query
                ? 'Nenhum plugin do catálogo corresponde à sua busca.'
                : 'Ainda não temos plugins publicados. No futuro, quando o servidor de plugins subir, informe a URL acima e clique em Sincronizar catálogo para listar e instalar plugins.'}
            </p>
          </div>
        ) : (
          <ul className="auto-list">
            {visibleCatalog.map((plugin) => {
              const isInstalled = installedIds.has(plugin.id)
              return (
                <li key={plugin.id} className="plugin-item">
                  <PluginLogo logo={plugin.logo} />
                  <div className="auto-list-open">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <strong>{plugin.name}</strong>
                      <span className="plugin-badge">v{plugin.version}</span>
                      {plugin.category && <span className="plugin-badge">{plugin.category}</span>}
                      {plugin.mcp && <span className="plugin-badge accent">MCP</span>}
                      {plugin.settings?.some((setting) => setting.required) && (
                        <span className="plugin-badge" title="Depois de instalar, preencha o token na aba Instalados">
                          <KeyRound size={11} /> Pede token
                        </span>
                      )}
                    </div>
                    <span>{plugin.description || 'Sem descrição.'}</span>
                    {plugin.author &&<span className="plugin-author">Por {plugin.author}</span>}
                  </div>
                  {isInstalled ? (
                    <span className="plugin-installed-pill">
                      <Check size={14} /> Instalado
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => installPlugin(plugin)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}
                    >
                      <Download size={14} /> Instalar
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )
      ) : visibleInstalled.length === 0 ? (
        <div className="plugins-empty-box">
          <Plug size={28} />
          <strong>Nenhum plugin instalado</strong>
          <p>
            {query
              ? 'Nenhum plugin instalado corresponde à sua busca.'
              : 'Por enquanto você não tem nenhum plugin instalado. Assim que o servidor de plugins estiver disponível, instale pelo Catálogo.'}
          </p>
        </div>
      ) : (
        <ul className="auto-list">
          {visibleInstalled.map((plugin) => {
            const on = plugin.enabled !== false
            const settings = settingsOf(plugin)
            const missing = missingPluginSettings(settings, plugin.config)
            return (
              <li key={plugin.id} className="plugin-item">
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  title={on ? 'Plugin ativo' : 'Plugin desativado'}
                  className={`auto-switch ${on ? 'on' : ''}`}
                  onClick={() => togglePlugin(plugin.id)}
                >
                  <span />
                </button>
                {/* instalado antes de o plugin ter logo: usa a do catálogo */}
                <PluginLogo logo={plugin.logo ?? catalog.find((item) => item.id === plugin.id)?.logo} />
                <div className="auto-list-open">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <strong>{plugin.name}</strong>
                    <span className="plugin-badge">v{plugin.version}</span>
                    {plugin.mcp && <span className="plugin-badge accent">MCP</span>}
                    {missing.length > 0 && (
                      <span className="status err" title="O plugin só é ligado depois que este campo for preenchido">
                        ● falta configurar
                      </span>
                    )}
                  </div>
                  <span>{plugin.description || 'Sem descrição.'}</span>
                  {missing.length > 0 && (
                    <span className="help">
                      Preencha {missing.map((setting) => setting.label).join(', ')} e salve para o plugin funcionar.
                    </span>
                  )}
                  {settings.length > 0 && (
                    <PluginSettingsForm
                      key={plugin.id}
                      settings={settings}
                      saved={plugin.config ?? {}}
                      onSave={(values) => savePluginConfig(plugin, values)}
                    />
                  )}
                </div>
                <button
                  type="button"
                  className="ghost icon"
                  title="Remover plugin"
                  onClick={() => removePlugin(plugin.id)}
                >
                  <Trash2 size={15} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Campos pedidos pelo plugin (token, ids…). Os valores viram variáveis de ambiente do MCP dele. */
function PluginSettingsForm({
  settings,
  saved,
  onSave
}: {
  settings: PluginSetting[]
  saved: Record<string, string>
  onSave: (values: Record<string, string>) => void
}): JSX.Element {
  const [draft, setDraft] = useState<Record<string, string>>(saved)
  const [error, setError] = useState('')
  const dirty = settings.some((setting) => (draft[setting.key] ?? '') !== (saved[setting.key] ?? ''))

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const values: Record<string, string> = {}
        for (const setting of settings) {
          const value = draft[setting.key]?.trim()
          if (value) values[setting.key] = value
        }
        const missing = missingPluginSettings(settings, values)
        if (missing.length > 0) {
          setError(`Preencha ${missing.map((setting) => setting.label).join(', ')}.`)
          return
        }
        setError('')
        onSave(values)
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px' }}
    >
      {settings.map((setting) => (
        <label key={setting.key} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontWeight: 600 }}>
            {setting.label}
            {setting.required && <span title="Obrigatório"> *</span>}
          </span>
          <input
            type={setting.secret ? 'password' : 'text'}
            autoComplete="off"
            spellCheck={false}
            aria-required={setting.required === true}
            value={draft[setting.key] ?? ''}
            placeholder={setting.placeholder}
            onChange={(e) => {
              setError('')
              setDraft((prev) => ({ ...prev, [setting.key]: e.target.value }))
            }}
          />
          {setting.help && <span className="help">{setting.help}</span>}
        </label>
      ))}
      {error && <span className="status err">{error}</span>}
      <div>
        <button type="submit" className="ghost" disabled={!dirty}>
          {dirty ? 'Salvar configuração' : 'Configuração salva'}
        </button>
      </div>
    </form>
  )
}
