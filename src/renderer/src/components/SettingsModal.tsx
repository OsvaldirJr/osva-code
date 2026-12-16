import { CANVA_MCP_PRESET, isCanvaServer } from '../../../shared/canva'
import { useEffect, useRef, useState } from 'react'
import type {
  AppSettings,
  AuthUser,
  CliAgentId,
  CliAuthAction,
  CliAuthStatus,
  McpServerConfig,
  McpServerStatus,
  PermissionMode,
  ProviderConfig,
  TerminalCliConfig,
  TerminalToolStatus
} from '../../../shared/types'
import {
  activeCliProfile,
  CLI_AGENT_IDS,
  CLI_AGENT_LABEL,
  cliProfilesFor,
  PERMISSION_MODES,
  PERMISSION_MODE_HINT,
  PERMISSION_MODE_LABEL
} from '../../../shared/types'
import { Plus, Brain, Plug, MessageSquare, Search, Key, Sparkles, X, Cloud, Users, Workflow, TerminalSquare, Scale, Bot, LogOut, Smartphone, Info, Palette, Check, Pencil, Trash2, RefreshCw, LogIn, UserRound } from 'lucide-react'
import { AgentTeamsPanel } from './AgentTeamsPanel'
import { PeopleTeamPanel } from './PeopleTeamPanel'
import { TeamSyncPanel } from './TeamSyncPanel'
import { CliUpdatesPanel } from './CliUpdatesPanel'
import { ModelFlowsPanel } from './ModelFlowsPanel'
import { DecisionsPanel } from './DecisionsPanel'
import { BotsSettingsPanel } from './BotsSettingsPanel'
import { RemoteAccessPanel } from './RemoteAccessPanel'
import { AboutPanel } from './Updates'
import { normalizeBotsConfig } from '../../../shared/bots'
import type { ModelFlow } from '../../../shared/types'
import { AppearancePanel } from './AppearancePanel'
import { normalizeAppearance, type AppearanceSettings } from '../../../shared/appearance'
import { applyAppearance } from '../appearance'

/** Rascunho das orquestrações: sobrevive a fechar a tela (e o app) sem salvar. */
const FLOW_DRAFT_KEY = 'osva-code:flow-draft'

interface FlowDraft {
  flows: ModelFlow[]
  activeFlowId: string | null
  savedAt: string
}

const flowsKey = (flows: ModelFlow[] | undefined, activeFlowId: string | null | undefined): string =>
  JSON.stringify({ flows: flows ?? [], activeFlowId: activeFlowId ?? null })

function readFlowDraft(): FlowDraft | null {
  try {
    const raw = localStorage.getItem(FLOW_DRAFT_KEY)
    const data = raw ? (JSON.parse(raw) as FlowDraft) : null
    return data && Array.isArray(data.flows) ? data : null
  } catch {
    return null
  }
}

const clearFlowDraft = (): void => {
  try {
    localStorage.removeItem(FLOW_DRAFT_KEY)
  } catch {
    // sem localStorage: nada a limpar
  }
}

export type SettingsTab = 'modelos' | 'decisoes' | 'bots' | 'mcp' | 'comportamento' | 'aparencia' | 'sync' | 'equipes' | 'fluxos' | 'terminal' | 'remoto' | 'sobre'

type Tab = SettingsTab

const SETTINGS_TABS: { id: Tab; label: string; Icon: typeof Brain }[] = [
  { id: 'modelos', label: 'Modelos', Icon: Brain },
  { id: 'decisoes', label: 'API de decisões', Icon: Scale },
  { id: 'bots', label: 'Bots', Icon: Bot },
  { id: 'mcp', label: 'MCP e plugins', Icon: Plug },
  { id: 'comportamento', label: 'Comportamento', Icon: MessageSquare },
  { id: 'aparencia', label: 'Aparência', Icon: Palette },
  { id: 'sync', label: 'Sincronizar', Icon: Cloud },
  { id: 'equipes', label: 'Equipe', Icon: Users },
  { id: 'fluxos', label: 'Orquestração', Icon: Workflow },
  { id: 'terminal', label: 'Terminal', Icon: TerminalSquare },
  { id: 'remoto', label: 'Acesso remoto', Icon: Smartphone },
  { id: 'sobre', label: 'Sobre', Icon: Info }
]

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/'

function initials(name: string): string {
  const parts = name.trim().split(/\s+/)
  const first = parts[0]?.[0] ?? '?'
  const last = parts.length > 1 ? parts[parts.length - 1][0] : ''
  return (first + last).toUpperCase()
}

export function SettingsModal({
  user,
  onLogout,
  settings,
  mcpStatus,
  onClose,
  onSave,
  onTerminalConfigSync,
  onCliAuthAction,
  projectFolder = null,
  initialTab = 'modelos'
}: {
  user: AuthUser
  onLogout: () => void
  initialTab?: SettingsTab
  settings: AppSettings
  mcpStatus: McpServerStatus[]
  onClose: () => void
  onSave: (settings: AppSettings) => Promise<void>
  onTerminalConfigSync?: (terminal: TerminalCliConfig) => void
  onCliAuthAction?: (agent: CliAgentId, action: CliAuthAction) => void
  /** Pasta da conversa aberta: sugestão para a sessão ao vivo. */
  projectFolder?: string | null
}): JSX.Element {
  // rascunho de uma edição anterior que não foi salva
  const [restored] = useState<FlowDraft | null>(() => {
    const saved = readFlowDraft()
    if (!saved) return null
    if (flowsKey(saved.flows, saved.activeFlowId) === flowsKey(settings.flows, settings.activeFlowId)) {
      clearFlowDraft()
      return null
    }
    return saved
  })
  const [draft, setDraft] = useState<AppSettings>(() => ({
    ...structuredClone(settings),
    flows: restored?.flows ?? settings.flows ?? [],
    activeFlowId: restored ? restored.activeFlowId : (settings.activeFlowId ?? null),
    plugins: {
      serverUrl: settings.plugins?.serverUrl ?? '',
      installed: settings.plugins?.installed ?? []
    },
    terminal: {
      claudeCommand: settings.terminal?.claudeCommand ?? 'claude',
      copilotCommand: settings.terminal?.copilotCommand ?? '',
      shellCommand: settings.terminal?.shellCommand ?? '',
      profiles: settings.terminal?.profiles ?? [],
      activeProfiles: settings.terminal?.activeProfiles ?? {},
      cliAutoUpdate: settings.terminal?.cliAutoUpdate === true
    },
    decisions: {
      providers: settings.decisions?.providers ?? [],
      activeProviderId: settings.decisions?.activeProviderId ?? null
    },
    bots: normalizeBotsConfig(settings.bots),
    appearance: normalizeAppearance(settings.appearance)
  }))
  const [tab, setTab] = useState<Tab>(initialTab)
  const [saving, setSaving] = useState(false)
  const [modelSuggestions, setModelSuggestions] = useState<Record<string, string[]>>({})
  const [terminalTools, setTerminalTools] = useState<TerminalToolStatus | null>(null)
  const [profileAgent, setProfileAgent] = useState<CliAgentId>('claude')
  const [profileAuth, setProfileAuth] = useState<CliAuthStatus | null>(null)
  const [newProfileName, setNewProfileName] = useState('')
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null)
  const [editingProfileName, setEditingProfileName] = useState('')
  const [confirmDeleteProfileId, setConfirmDeleteProfileId] = useState<string | null>(null)
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [flowExpanded, setFlowExpanded] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [draftNote, setDraftNote] = useState<string | null>(() =>
    restored
      ? `Restaurei o rascunho das orquestrações de ${new Date(restored.savedAt).toLocaleString('pt-BR')}, que não tinha sido salvo.`
      : null
  )

  const savedFlowsKey = flowsKey(settings.flows, settings.activeFlowId)
  const flowsDirty = flowsKey(draft.flows, draft.activeFlowId) !== savedFlowsKey
  const dirtyRef = useRef(flowsDirty)
  dirtyRef.current = flowsDirty
  const draftRef = useRef(draft)
  draftRef.current = draft

  // pré-visualiza a aparência enquanto a tela está aberta; ao fechar, volta para a que ficou salva
  const closingAppearanceRef = useRef<AppearanceSettings | undefined>(settings.appearance)
  useEffect(() => {
    applyAppearance(draft.appearance, false)
  }, [draft.appearance])
  useEffect(() => () => applyAppearance(closingAppearanceRef.current), [])

  // guarda o rascunho a cada mudança nas orquestrações (com um respiro, para não gravar a cada tecla)
  useEffect(() => {
    if (!flowsDirty) {
      clearFlowDraft()
      return
    }
    const timer = window.setTimeout(() => {
      try {
        const data: FlowDraft = { flows: draft.flows ?? [], activeFlowId: draft.activeFlowId ?? null, savedAt: new Date().toISOString() }
        localStorage.setItem(FLOW_DRAFT_KEY, JSON.stringify(data))
      } catch {
        // sem espaço: segue sem rascunho
      }
    }, 400)
    return () => window.clearTimeout(timer)
  }, [draft.flows, draft.activeFlowId, flowsDirty])

  // grava na hora ao sair (fechar o app no meio do respiro acima)
  useEffect(() => {
    const flush = (): void => {
      if (!dirtyRef.current) return
      try {
        const current = draftRef.current
        localStorage.setItem(
          FLOW_DRAFT_KEY,
          JSON.stringify({ flows: current.flows ?? [], activeFlowId: current.activeFlowId ?? null, savedAt: new Date().toISOString() })
        )
      } catch {
        // sem espaço: segue sem rascunho
      }
    }
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [])
  /** Fechar a tela: com orquestração não salva, pergunta antes. */
  const requestClose = (): void => {
    if (flowsDirty) {
      setConfirmClose(true)
      return
    }
    onClose()
  }

  /**
   * Sai descartando as orquestrações não salvas, sem deixar rascunho. O rascunho
   * automático continua só como proteção para o app fechar no meio da edição.
   */
  const closeWithoutSaving = (): void => {
    setConfirmClose(false)
    clearFlowDraft()
    onClose()
  }

  const discardDraft = (): void => {
    clearFlowDraft()
    setDraft((d) => ({ ...d, flows: structuredClone(settings.flows ?? []), activeFlowId: settings.activeFlowId ?? null }))
    setDraftNote(null)
  }

  // Esc: sai da tela ampliada; senão, pede para fechar
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (confirmClose) setConfirmClose(false)
      else if (flowExpanded) setFlowExpanded(false)
      else return
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [confirmClose, flowExpanded])

  useEffect(() => {
    if (tab !== 'terminal') return
    void window.api.terminalTools().then(setTerminalTools).catch(() => setTerminalTools(null))
  }, [tab])

  const activeProfileForAgent = activeCliProfile(profileAgent, draft.terminal)?.id ?? null
  useEffect(() => {
    if (tab !== 'terminal') return
    let cancelled = false
    setProfileError('')
    setConfirmDeleteProfileId(null)
    void window.api
      .cliAuth(profileAgent)
      .then((res) => {
        if (!cancelled) setProfileAuth(res)
      })
      .catch(() => {
        if (!cancelled) setProfileAuth(null)
      })
    return () => {
      cancelled = true
    }
  }, [tab, profileAgent, activeProfileForAgent])

  const applySyncedTerminal = (nextTerminal: TerminalCliConfig): void => {
    setDraft((current) => ({
      ...current,
      terminal: {
        ...(current.terminal ?? { claudeCommand: 'claude', copilotCommand: '', shellCommand: '' }),
        profiles: nextTerminal.profiles ?? [],
        activeProfiles: nextTerminal.activeProfiles ?? {}
      }
    }))
    onTerminalConfigSync?.(nextTerminal)
  }

  const handleSelectProfile = async (profileId: string | null): Promise<void> => {
    if (profileBusy) return
    setProfileBusy(true)
    setProfileError('')
    try {
      const next = await window.api.cliProfileSelect(profileAgent, profileId)
      applySyncedTerminal(next)
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Não foi possível trocar a conta.')
    } finally {
      setProfileBusy(false)
    }
  }

  const handleCreateProfile = async (openLogin: boolean): Promise<void> => {
    const clean = newProfileName.trim()
    if (!clean || profileBusy) return
    setProfileBusy(true)
    setProfileError('')
    try {
      const res = await window.api.cliProfileCreate(profileAgent, clean)
      setNewProfileName('')
      applySyncedTerminal(res.terminal)
      if (openLogin) onCliAuthAction?.(profileAgent, 'login')
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Não foi possível criar a conta.')
    } finally {
      setProfileBusy(false)
    }
  }

  const handleRenameProfile = async (profileId: string): Promise<void> => {
    const clean = editingProfileName.trim()
    if (!clean || profileBusy) return
    setProfileBusy(true)
    setProfileError('')
    try {
      const next = await window.api.cliProfileRename(profileAgent, profileId, clean)
      setEditingProfileId(null)
      setEditingProfileName('')
      applySyncedTerminal(next)
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Não foi possível renomear a conta.')
    } finally {
      setProfileBusy(false)
    }
  }

  const handleDeleteProfile = async (profileId: string): Promise<void> => {
    if (profileBusy) return
    setProfileBusy(true)
    setProfileError('')
    try {
      const next = await window.api.cliProfileDelete(profileAgent, profileId)
      setConfirmDeleteProfileId(null)
      applySyncedTerminal(next)
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Não foi possível remover a conta.')
    } finally {
      setProfileBusy(false)
    }
  }

  const handleTriggerAuth = async (profileId: string | null, action: CliAuthAction): Promise<void> => {
    if (profileBusy) return
    if (profileId !== activeProfileForAgent) {
      await handleSelectProfile(profileId)
    }
    onCliAuthAction?.(profileAgent, action)
  }

  const updateProvider = (id: string, patch: Partial<ProviderConfig>): void => {
    setDraft((d) => ({
      ...d,
      providers: d.providers.map((p) => (p.id === id ? { ...p, ...patch } : p))
    }))
  }

  const updateServer = (id: string, patch: Partial<McpServerConfig>): void => {
    setDraft((d) => ({
      ...d,
      mcpServers: d.mcpServers.map((s) => (s.id === id ? { ...s, ...patch } : s))
    }))
  }

  const addProvider = (): void => {
    const id = crypto.randomUUID()
    setDraft((d) => ({
      ...d,
      activeProviderId: d.activeProviderId ?? id,
      providers: [
        ...d.providers,
        { id, name: 'Novo provedor', baseURL: 'http://localhost:11434/v1', apiKey: '', model: '' }
      ]
    }))
  }

  const addGemini = (): void => {
    const proId = crypto.randomUUID()
    setDraft((d) => ({
      ...d,
      activeProviderId: d.activeProviderId ?? proId,
      providers: [
        ...d.providers,
        {
          id: proId,
          name: 'Gemini Pro (Google)',
          baseURL: GEMINI_BASE_URL,
          apiKey: '',
          model: 'gemini-2.5-pro'
        },
        {
          id: crypto.randomUUID(),
          name: 'Gemini Flash (Google)',
          baseURL: GEMINI_BASE_URL,
          apiKey: '',
          model: 'gemini-2.5-flash'
        }
      ]
    }))
  }

  const hasCanva = draft.mcpServers.some((server) => isCanvaServer(server))

  /** Servidor oficial do Canva. O login (OAuth) abre no navegador quando o app conecta. */
  const addCanva = (): void => {
    setDraft((d) => ({
      ...d,
      mcpServers: [...d.mcpServers, { ...CANVA_MCP_PRESET, id: crypto.randomUUID(), args: [...CANVA_MCP_PRESET.args] }]
    }))
  }

  const addServer = (): void => {
    setDraft((d) => ({
      ...d,
      mcpServers: [
        ...d.mcpServers,
        {
          id: crypto.randomUUID(),
          name: 'Novo servidor MCP',
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-filesystem', '/Users'],
          enabled: false
        }
      ]
    }))
  }

  const fetchModels = async (providerId: string): Promise<void> => {
    const models = await window.api.listModels(providerId)
    setModelSuggestions((prev) => ({ ...prev, [providerId]: models }))
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await onSave(draft)
      closingAppearanceRef.current = draft.appearance
      clearFlowDraft()
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={requestClose}>
      <div
        className={`modal settings-modal ${tab === 'fluxos' ? 'modal-wide' : ''} ${tab === 'fluxos' && flowExpanded ? 'modal-full' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>Configurações</h2>
          <button className="ghost" onClick={requestClose} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <X size={18} />
          </button>
        </div>

        <div className="settings-layout">
          <aside className="settings-sidebar">
            <nav className="tabs settings-tabs" role="tablist" aria-orientation="vertical">
              {SETTINGS_TABS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={tab === id}
                  className={tab === id ? 'active' : ''}
                  onClick={() => setTab(id)}
                >
                  <Icon size={14} /> {label}
                </button>
              ))}
            </nav>

            <div className="settings-user">
              <span className="avatar">{initials(draft.userName || user.name)}</span>
              <span className="user-name" title={user.email || draft.userName || user.name}>
                <span className="user-name-text">{draft.userName || user.name}</span>
                <span className="user-mode">
                  {user.role === 'local' ? 'modo local' : user.email || 'conta conectada'}
                </span>
              </span>
              <button
                type="button"
                className="ghost icon"
                title="Sair da conta"
                onClick={() => {
                  onClose()
                  onLogout()
                }}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <LogOut size={16} />
              </button>
            </div>
          </aside>

        <div className={`modal-body ${tab === 'fluxos' ? 'modal-body-flow' : ''}`}>
          {tab === 'modelos' && (
            <>
              <p className="help">
                Qualquer endpoint compatível com a API da OpenAI funciona: Ollama local
                (http://localhost:11434/v1), vLLM, LM Studio, OpenRouter, OpenAI, etc.
                As orquestrações da aba Orquestração entram na mesma lista: no chat você escolhe um modelo ou uma orquestração inteira.
              </p>
              {draft.providers.map((p) => (
                <div className="card" key={p.id}>
                  <div className="card-row">
                    <label>
                      Nome
                      <input
                        value={p.name}
                        onChange={(e) => updateProvider(p.id, { name: e.target.value })}
                      />
                    </label>
                    <label>
                      Modelo
                      <input
                        value={p.model}
                        list={`models-${p.id}`}
                        placeholder="ex.: meu-modelo"
                        onChange={(e) => updateProvider(p.id, { model: e.target.value })}
                      />
                      <datalist id={`models-${p.id}`}>
                        {(modelSuggestions[p.id] ?? []).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </label>
                  </div>
                  <div className="card-row">
                    <label>
                      URL base
                      <input
                        value={p.baseURL}
                        onChange={(e) => updateProvider(p.id, { baseURL: e.target.value })}
                      />
                    </label>
                    <label>
                      Chave de API (opcional para servidores locais)
                      <input
                        type="password"
                        value={p.apiKey}
                        onChange={(e) => updateProvider(p.id, { apiKey: e.target.value })}
                      />
                    </label>
                  </div>
                  {p.baseURL.includes('generativelanguage.googleapis.com') && (
                    <p className="help">
                      <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Key size={14} /> Crie a chave</strong> gratuitamente com a sua conta Google em{' '}
                      <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                        aistudio.google.com/apikey
                      </a>{' '}
                      e cole no campo acima. Depois use <em>Buscar modelos disponíveis</em> para
                      listar os Gemini liberados para a sua conta.
                    </p>
                  )}
                  <div className="card-actions">
                    <label className="radio">
                      <input
                        type="radio"
                        name="active-provider"
                        checked={!draft.activeFlowId && draft.activeProviderId === p.id}
                        onChange={() => setDraft((d) => ({ ...d, activeProviderId: p.id, activeFlowId: null }))}
                      />
                      Usar este modelo
                    </label>
                    <button className="ghost" onClick={() => void fetchModels(p.id)} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Search size={14} /> Buscar modelos disponíveis
                    </button>
                    <button
                      className="danger"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          providers: d.providers.filter((x) => x.id !== p.id),
                          activeProviderId:
                            d.activeProviderId === p.id
                              ? (d.providers.find((x) => x.id !== p.id)?.id ?? null)
                              : d.activeProviderId
                        }))
                      }
                    >
                      Remover
                    </button>
                  </div>
                  {modelSuggestions[p.id]?.length === 0 && (
                    <p className="help warn">
                      Nenhum modelo encontrado — verifique se o servidor está rodando nessa URL.
                    </p>
                  )}
                </div>
              ))}
              <div className="add-row">
                <button className="add" onClick={addProvider} style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                  <Plus size={16} /> Adicionar provedor
                </button>
                <button className="add" onClick={addGemini} style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                  <Sparkles size={16} /> Adicionar Gemini Pro + Flash (Google)
                </button>
              </div>
            </>
          )}

          {tab === 'decisoes' && <DecisionsPanel draft={draft} setDraft={setDraft} />}
          {tab === 'bots' && <BotsSettingsPanel draft={draft} setDraft={setDraft} />}

          {tab === 'mcp' && (
            <>
              <div className="card">
                <strong>Servidor de plugins</strong>
                <p className="help">
                  Endereço do servidor que distribui o catálogo de plugins para o OsvaCode. Por enquanto
                  não há plugins publicados, mas você já pode deixar a URL configurada ou gerenciar pela
                  seção <em>Plugins</em> do menu lateral.
                </p>
                <label>
                  URL do servidor de plugins
                  <input
                    value={draft.plugins?.serverUrl ?? ''}
                    placeholder="https://plugins.seudominio.com"
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        plugins: {
                          serverUrl: e.target.value,
                          installed: d.plugins?.installed ?? []
                        }
                      }))
                    }
                  />
                </label>
              </div>

              <p className="help">
                Servidores MCP dão ferramentas ao modelo (arquivos, web, bancos de dados…). Informe
                o comando que inicia o servidor — por exemplo,{' '}
                <code>npx -y @modelcontextprotocol/server-filesystem /Users/voce</code>.
              </p>
              {draft.mcpServers.map((s) => {
                const status = mcpStatus.find((st) => st.id === s.id)
                return (
                  <div className="card" key={s.id}>
                    <div className="card-row">
                      <label>
                        Nome
                        <input
                          value={s.name}
                          onChange={(e) => updateServer(s.id, { name: e.target.value })}
                        />
                      </label>
                      <label>
                        Comando
                        <input
                          value={s.command}
                          onChange={(e) => updateServer(s.id, { command: e.target.value })}
                        />
                      </label>
                    </div>
                    <label>
                      Argumentos (separados por espaço)
                      <input
                        value={s.args.join(' ')}
                        onChange={(e) =>
                          updateServer(s.id, {
                            args: e.target.value.split(' ').filter(Boolean)
                          })
                        }
                      />
                    </label>
                    <div className="card-actions">
                      <label className="radio">
                        <input
                          type="checkbox"
                          checked={s.enabled}
                          onChange={(e) => updateServer(s.id, { enabled: e.target.checked })}
                        />
                        Habilitado
                      </label>
                      {status?.connected && (
                        <span className="status ok">
                          ● conectado · {status.tools.length} ferramenta
                          {status.tools.length === 1 ? '' : 's'}
                        </span>
                      )}
                      {status?.error && <span className="status err">● erro: {status.error}</span>}
                      <button
                        className="danger"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            mcpServers: d.mcpServers.filter((x) => x.id !== s.id)
                          }))
                        }
                      >
                        Remover
                      </button>
                    </div>
                    {status && status.tools.length > 0 && (
                      <p className="help">
                        Ferramentas: {status.tools.map((t) => t.name).join(', ')}
                      </p>
                    )}
                  </div>
                )
              })}
              <button className="add" onClick={addServer} style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                <Plus size={16} /> Adicionar servidor MCP
              </button>
              {!hasCanva && (
                <button className="add" onClick={addCanva} style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                  <Plus size={16} /> Conectar Canva
                </button>
              )}
              <p className="help">
                O Canva cria, edita e exporta designs pelo chat. Ao salvar, o login do Canva abre no
                navegador. Os designs aparecem no painel de Artefatos.
              </p>

              {Object.keys(draft.toolPermissions).length > 0 && (
                <div className="card">
                  <strong>Permissões sempre concedidas</strong>
                  <p className="help">
                    Estas ferramentas rodam sem pedir confirmação. Revogue para voltar a ser
                    perguntado.
                  </p>
                  {Object.keys(draft.toolPermissions).map((toolKey) => (
                    <div className="perm-row" key={toolKey}>
                      <code>{toolKey.replace('__', ' → ')}</code>
                      <button
                        className="danger"
                        onClick={() =>
                          setDraft((d) => {
                            const next = { ...d.toolPermissions }
                            delete next[toolKey]
                            return { ...d, toolPermissions: next }
                          })
                        }
                      >
                        Revogar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'comportamento' && (
            <>
              <div className="card">
                <label>
                  Seu nome (exibido no perfil)
                  <input
                    value={draft.userName}
                    onChange={(e) => setDraft((d) => ({ ...d, userName: e.target.value }))}
                  />
                </label>
                <label>
                  Modo de permissão padrão das conversas novas
                  <select
                    value={draft.defaultPermissionMode ?? 'ask'}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, defaultPermissionMode: e.target.value as PermissionMode }))
                    }
                  >
                    {PERMISSION_MODES.map((item) => (
                      <option key={item} value={item}>
                        {PERMISSION_MODE_LABEL[item]}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="help">
                  {PERMISSION_MODE_HINT[draft.defaultPermissionMode ?? 'ask']} Cada conversa guarda o próprio modo; troque
                  pelo seletor do compositor ou com Shift+Tab.
                </p>
              </div>
              <p className="help">
                Instruções que acompanham toda conversa. É aqui que você define o tom “humanizado”
                das respostas do modelo.
              </p>
              <textarea
                className="system-prompt"
                rows={10}
                value={draft.systemPrompt}
                onChange={(e) => setDraft((d) => ({ ...d, systemPrompt: e.target.value }))}
              />
            </>
          )}

          {tab === 'aparencia' && (
            <AppearancePanel
              value={normalizeAppearance(draft.appearance)}
              onChange={(appearance) => setDraft((d) => ({ ...d, appearance }))}
            />
          )}

          {tab === 'equipes' && (
            <>
              <TeamSyncPanel projectFolder={projectFolder} />
              <PeopleTeamPanel />
              <h3 className="settings-section-title">Equipes de agentes (IA)</h3>
              <AgentTeamsPanel draft={draft} setDraft={setDraft} />
            </>
          )}
          {tab === 'fluxos' && (
            <ModelFlowsPanel
              draft={draft}
              setDraft={setDraft}
              expanded={flowExpanded}
              onToggleExpanded={() => setFlowExpanded((value) => !value)}
              draftNote={draftNote}
              onDiscardDraft={restored ? discardDraft : undefined}
              onDismissDraftNote={() => setDraftNote(null)}
              unsaved={flowsDirty}
            />
          )}

          {tab === 'sync' && (
            <>
              <p className="help">
                Sincroniza suas conversas com o Open WebUI: ao terminar cada resposta, a conversa é
                enviada para lá, e as conversas do servidor aparecem no menu lateral para importar.
              </p>
              <div className="card">
                <label className="radio">
                  <input
                    type="checkbox"
                    checked={draft.openWebUi.enabled}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        openWebUi: { ...d.openWebUi, enabled: e.target.checked }
                      }))
                    }
                  />
                  Ativar sincronização
                </label>
                <label>
                  URL do Open WebUI
                  <input
                    value={draft.openWebUi.url}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, openWebUi: { ...d.openWebUi, url: e.target.value } }))
                    }
                  />
                </label>
                <label>
                  Chave de API
                  <input
                    type="password"
                    value={draft.openWebUi.apiKey}
                    placeholder="sk-…"
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        openWebUi: { ...d.openWebUi, apiKey: e.target.value }
                      }))
                    }
                  />
                </label>
                <p className="help">
                  🔑 Para gerar a chave: no Open WebUI, clique no seu nome (canto inferior esquerdo)
                  → <em>Configurações</em> → <em>Conta</em> → <em>Chaves de API</em> →{' '}
                  <em>Criar nova chave secreta</em>, e cole aqui.
                </p>
              </div>
            </>
          )}

          {tab === 'remoto' && <RemoteAccessPanel />}

          {tab === 'sobre' && <AboutPanel />}

          {tab === 'terminal' && (
            <>
              <div className="card">
                <p className="help">
                  Configure os comandos usados no terminal integrado ao escolher Claude, Copilot ou Shell.
                  Se deixar em branco, o app usa o comando padrão detectado no sistema.
                </p>
                {terminalTools && (
                  <div className="terminal-tools-status">
                    <span className={`status ${terminalTools.claude ? 'ok' : 'err'}`}>
                      ● Claude CLI: {terminalTools.claude ?? 'não encontrado no PATH'}
                    </span>
                    <span className={`status ${terminalTools.copilot || terminalTools.gh ? 'ok' : 'err'}`}>
                      ● Copilot CLI:{' '}
                      {terminalTools.copilot
                        ? terminalTools.copilot
                        : terminalTools.gh
                          ? `via gh copilot (${terminalTools.gh})`
                          : 'não encontrado no PATH'}
                    </span>
                  </div>
                )}
                <label>
                  Comando do Claude
                  <input
                    value={draft.terminal?.claudeCommand ?? 'claude'}
                    placeholder="claude"
                    onChange={(e) =>
                      setDraft((current) => ({
                        ...current,
                        terminal: {
                          ...current.terminal,
                          claudeCommand: e.target.value,
                          copilotCommand: current.terminal?.copilotCommand ?? '',
                          shellCommand: current.terminal?.shellCommand ?? ''
                        }
                      }))
                    }
                  />
                </label>
                <label>
                  Comando do Copilot (vazio = detecta copilot ou gh copilot)
                  <input
                    value={draft.terminal?.copilotCommand ?? ''}
                    placeholder="copilot ou gh copilot"
                    onChange={(e) =>
                      setDraft((current) => ({
                        ...current,
                        terminal: {
                          ...current.terminal,
                          claudeCommand: current.terminal?.claudeCommand ?? 'claude',
                          copilotCommand: e.target.value,
                          shellCommand: current.terminal?.shellCommand ?? ''
                        }
                      }))
                    }
                  />
                </label>
                <label>
                  Shell padrão (vazio = shell do sistema)
                  <input
                    value={draft.terminal?.shellCommand ?? ''}
                    placeholder="/bin/zsh"
                    onChange={(e) =>
                      setDraft((current) => ({
                        ...current,
                        terminal: {
                          ...current.terminal,
                          claudeCommand: current.terminal?.claudeCommand ?? 'claude',
                          copilotCommand: current.terminal?.copilotCommand ?? '',
                          shellCommand: e.target.value
                        }
                      }))
                    }
                  />
                </label>
              </div>

              <CliUpdatesPanel
                autoUpdate={draft.terminal?.cliAutoUpdate === true}
                onAutoUpdateChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    terminal: {
                      ...current.terminal,
                      claudeCommand: current.terminal?.claudeCommand ?? 'claude',
                      copilotCommand: current.terminal?.copilotCommand ?? '',
                      shellCommand: current.terminal?.shellCommand ?? '',
                      cliAutoUpdate: value
                    }
                  }))
                }
              />

              <div className="card">
                <h3>Contas dos agentes</h3>
                <p className="help">
                  Mantenha várias contas logadas por agente (ex.: Pessoal e Trabalho). Cada conta salva suas
                  credenciais e sessões separadamente e vale no terminal, no chat e na leitura de cota.
                </p>

                <div className="cli-profiles-tabs" role="tablist" aria-label="Agente">
                  {CLI_AGENT_IDS.map((agent) => (
                    <button
                      key={agent}
                      type="button"
                      className={profileAgent === agent ? 'active' : ''}
                      onClick={() => {
                        setProfileAgent(agent)
                        setEditingProfileId(null)
                      }}
                    >
                      {CLI_AGENT_LABEL[agent]}
                    </button>
                  ))}
                </div>

                {profileAuth && (
                  <p className="cli-profiles-status">
                    <UserRound size={13} />
                    <span>
                      Conta atual:{' '}
                      <strong>
                        {activeCliProfile(profileAgent, draft.terminal)?.name ?? 'Padrão'}
                      </strong>
                      {profileAuth.installed
                        ? profileAuth.loggedIn === false
                          ? ' · sem login'
                          : profileAuth.account
                            ? ` · ${profileAuth.account}`
                            : profileAuth.loggedIn
                              ? ' · conectado'
                              : ''
                        : ' · CLI não instalado'}
                    </span>
                  </p>
                )}

                <div className="cli-profiles-list">
                  <div className={`cli-profile-row${activeProfileForAgent === null ? ' active' : ''}`}>
                    <div className="cli-profile-info">
                      <span className="cli-profile-name">
                        Padrão
                        {activeProfileForAgent === null && <span className="cli-profile-badge">Ativa</span>}
                      </span>
                      <span className="cli-profile-sub">Usa a pasta padrão do sistema</span>
                    </div>
                    <div className="cli-profile-row-actions">
                      {activeProfileForAgent !== null ? (
                        <button
                          type="button"
                          className="ghost small"
                          disabled={profileBusy}
                          onClick={() => void handleSelectProfile(null)}
                        >
                          Usar
                        </button>
                      ) : (
                        <span className="cli-profile-active-check">
                          <Check size={14} />
                        </span>
                      )}
                      {onCliAuthAction && (
                        <button
                          type="button"
                          className="ghost small"
                          disabled={profileBusy}
                          onClick={() =>
                            void handleTriggerAuth(
                              null,
                              activeProfileForAgent === null && profileAuth?.loggedIn === false ? 'login' : 'relogin'
                            )
                          }
                        >
                          <RefreshCw size={12} />
                          <span>Trocar login</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {cliProfilesFor(profileAgent, draft.terminal).map((profile) => {
                    const isActive = activeProfileForAgent === profile.id
                    const isEditing = editingProfileId === profile.id
                    const confirmingDelete = confirmDeleteProfileId === profile.id
                    const isLoggedOut = isActive && profileAuth?.loggedIn === false
                    return (
                      <div key={profile.id} className={`cli-profile-row${isActive ? ' active' : ''}`}>
                        {isEditing ? (
                          <form
                            className="cli-profile-rename"
                            onSubmit={(event) => {
                              event.preventDefault()
                              void handleRenameProfile(profile.id)
                            }}
                          >
                            <input
                              value={editingProfileName}
                              onChange={(event) => setEditingProfileName(event.target.value)}
                              autoFocus
                              disabled={profileBusy}
                            />
                            <button type="submit" className="send small" disabled={profileBusy || !editingProfileName.trim()}>
                              Salvar
                            </button>
                            <button
                              type="button"
                              className="ghost small"
                              onClick={() => {
                                setEditingProfileId(null)
                                setEditingProfileName('')
                              }}
                            >
                              Cancelar
                            </button>
                          </form>
                        ) : (
                          <>
                            <div className="cli-profile-info">
                              <span className="cli-profile-name">
                                {profile.name}
                                {isActive && <span className="cli-profile-badge">Ativa</span>}
                              </span>
                              <span className="cli-profile-sub">
                                {profile.account || (isLoggedOut ? 'Sem login neste perfil' : 'Perfil isolado')}
                              </span>
                            </div>
                            <div className="cli-profile-row-actions">
                              {!isActive ? (
                                <button
                                  type="button"
                                  className="ghost small"
                                  disabled={profileBusy}
                                  onClick={() => void handleSelectProfile(profile.id)}
                                >
                                  Usar
                                </button>
                              ) : (
                                <span className="cli-profile-active-check">
                                  <Check size={14} />
                                </span>
                              )}
                              {onCliAuthAction && (
                                <button
                                  type="button"
                                  className="ghost small"
                                  disabled={profileBusy}
                                  onClick={() => void handleTriggerAuth(profile.id, isLoggedOut ? 'login' : 'relogin')}
                                >
                                  {isLoggedOut ? <LogIn size={12} /> : <RefreshCw size={12} />}
                                  <span>{isLoggedOut ? 'Fazer login' : 'Trocar login'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className="ghost small"
                                title="Renomear conta"
                                disabled={profileBusy}
                                onClick={() => {
                                  setEditingProfileId(profile.id)
                                  setEditingProfileName(profile.name)
                                  setConfirmDeleteProfileId(null)
                                }}
                              >
                                <Pencil size={12} />
                              </button>
                              {confirmingDelete ? (
                                <button
                                  type="button"
                                  className="danger small"
                                  disabled={profileBusy}
                                  onClick={() => void handleDeleteProfile(profile.id)}
                                >
                                  Confirmar
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="ghost small"
                                  title="Remover conta"
                                  disabled={profileBusy}
                                  onClick={() => setConfirmDeleteProfileId(profile.id)}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>

                {profileError && <p className="cli-account-error">{profileError}</p>}

                <form
                  className="cli-profiles-create"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void handleCreateProfile(Boolean(onCliAuthAction))
                  }}
                >
                  <input
                    value={newProfileName}
                    placeholder={`Nova conta de ${CLI_AGENT_LABEL[profileAgent]} (ex.: Trabalho)`}
                    onChange={(event) => setNewProfileName(event.target.value)}
                    disabled={profileBusy}
                  />
                  {onCliAuthAction && (
                    <button
                      type="submit"
                      className="send small"
                      disabled={profileBusy || !newProfileName.trim()}
                    >
                      <Plus size={13} />
                      <span>Criar e fazer login</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost small"
                    disabled={profileBusy || !newProfileName.trim()}
                    onClick={() => void handleCreateProfile(false)}
                  >
                    Criar
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
        </div>

        <div className="modal-footer">
          <button className="ghost" onClick={requestClose}>
            Cancelar
          </button>
          <button className="send" onClick={() => void save()} disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>

        {confirmClose && (
          <div className="confirm-overlay" onClick={() => setConfirmClose(false)}>
            <div className="confirm-box" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
              <h3>Sair sem salvar?</h3>
              <p>
                Há alterações nas orquestrações que ainda não foram salvas. Se sair sem salvar, elas são descartadas e
                as orquestrações voltam a ficar como estavam.
              </p>
              <div className="confirm-actions">
                <button className="ghost" onClick={() => setConfirmClose(false)} autoFocus>
                  Continuar editando
                </button>
                <button className="danger" onClick={closeWithoutSaving}>
                  Sair sem salvar
                </button>
                <button className="send" onClick={() => { setConfirmClose(false); void save() }} disabled={saving}>
                  Salvar e sair
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
