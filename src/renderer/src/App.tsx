import {
  Fragment,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent
} from 'react'
import type {
  AppSettings,
  Automation,
  AutomationHookEvent,
  AuthSession,
  ChatMessage,
  ChatSendOptions,
  CliAgentId,
  CliAuthAction,
  CliLimits,
  CliUsageStatus,
  ComposerDestination,
  PickedAttachment,
  FileChange,
  McpServerStatus,
  PermissionMode,
  PermissionPreview,
  RemoteChatStub,
  SlashCommand,
  StreamEvent,
  TerminalCliConfig,
  TerminalTarget
} from '../../shared/types'
import {
  activeCliProfile,
  AUTOMATION_HOOK_PORT,
  CLI_AGENT_LABEL,
  CLI_PREFIX,
  CLI_AGENT_EFFORTS,
  cliAgentLabel,
  cliChoiceValue,
  cliProfilesFor,
  modelChoiceValue,
  normalizeCliEffort,
  normalizePermissionMode,
  parseCliChoice,
  parseCliModel,
  parseModelChoice
} from '../../shared/types'
import type { DesignKind } from '../../shared/design'
import { DESIGN_KINDS } from '../../shared/design'
import { AgentCard } from './components/AgentCard'
import { AttachmentChip } from './components/AttachmentChip'
import { useCoverBrowser } from './browserCover'
import { BrandIcon } from './components/BrandIcon'
import { DeviceMenu } from './components/DeviceMenu'
import { MessageView } from './components/MessageView'
import { chatPathContextMenu } from './revealPath'
import {
  ThinkingIndicator,
  ToolActivityGroup,
  ToolCallCard,
  groupChatItems,
  isWaitingForModel
} from './components/ToolCallCard'
import { AutoModeBadge, PermissionModeSelect, nextPermissionMode } from './components/PermissionModeSelect'
import { GitBranchBadge } from './components/GitBranchBadge'
import { WorkItemChip } from './components/WorkItemChip'
import { TeamShareButton } from './components/TeamShareButton'
import { TeamWatchBar } from './components/TeamWatchBar'
import { TeamWatchView } from './components/TeamWatchView'
import { TEAM_WATCH_OPEN_EVENT, useTeamWatchPublisher } from './teamWatchStore'
import type { WorkItemRef } from '../../shared/workItems'
import { PLAN_APPROVED_MESSAGE, PlanApproval } from './components/PlanApproval'
import { ErrorBubble } from './components/ErrorBubble'
import { SettingsModal, type SettingsTab } from './components/SettingsModal'
import { TeamChatStrip } from './components/TeamChatStrip'
import { TeamChatCards } from './components/TeamChatCards'
import { getTeamSyncSnapshot, samePath } from './teamSyncStore'
import { applyAppearance } from './appearance'
import { UpdateBanner } from './components/Updates'
import { BotsPanel } from './components/BotsPanel'
import { ModelChoiceOptions } from './components/ModelChoice'
import { Sidebar, type SidebarSection } from './components/Sidebar'
import { RemoteComputersPanel } from './components/RemoteComputersPanel'
import { AutomationsPanel, HOOK_SOURCES, scheduleIsDue } from './components/AutomationsPanel'
import { DesignPanel, type DesignDoc } from './components/DesignPanel'
import { PluginsPanel } from './components/PluginsPanel'
import { PluginInstallDialog } from './components/PluginInstallDialog'
import { LoginScreen } from './components/LoginScreen'
import { ProjectPanel } from './components/ProjectPanel'
import { SlashMenu, filterSlashCommands, slashQuery } from './components/SlashMenu'
import { Workbench, type CommandRun, type ReviewHunk, type WorkbenchTab } from './components/Workbench'
import { IntegratedTerminal, terminalSessionId } from './components/IntegratedTerminal'
import { MiniAppsPanel, type MiniAppDraft } from './components/MiniAppsPanel'
import { PaneStatusBadge, SplitPane, paneStatus } from './components/SplitPane'
import { useRemoteMirror } from './remoteMirror'
import {
  artifactContextBlock,
  artifactFromCanva,
  artifactsFromMessage,
  contextArtifactId,
  isChatView,
  upsertArtifact,
  type Artifact,
  type ArtifactDraft,
  type ArtifactSource,
  type ArtifactVersion
} from './artifacts'
import type { CanvaDesign } from '../../shared/canva'
import { clipExcerpt, quoteReply, replySuggestions } from './replySuggestions'
import { createTextStore, useTextSelector } from './composerText'
import { useStickToBottom } from './stickToBottom'
import { useVoiceDictation } from './media/dictation'
import { ComposerTextarea } from './components/ComposerTextarea'
import type { MediaInfo } from '../../shared/media'
import { MediaEditor, type MediaOutput } from './media/MediaEditor'
import {
  Plus, Settings, AlertTriangle, Folder, Image, FileText, Mic, Square, ArrowUp, ChevronDown, ChevronRight, X, NotebookPen, PanelLeft, Columns2, RefreshCw, Sparkles, TerminalSquare, Bot, Clock, UserRound, Reply,
  Clapperboard, Check
} from 'lucide-react'

export type UiMessage =
  | { kind: 'user'; id: string; content: string; images?: { dataUrl: string }[] }
  | {
      kind: 'assistant'
      id: string
      content: string
      streaming: boolean
      simplified?: string
      simplifying?: boolean
      /** Resposta gerada no modo Planejamento: mostra o botão de aprovar o plano. */
      plan?: boolean
    }
  | {
      kind: 'tool'
      id: string
      callId: string
      toolName: string
      serverName: string
      explanation: string
      status: 'awaiting' | 'running' | 'ok' | 'error' | 'denied'
      startedAt?: number
      endedAt?: number
      permissionId?: string
      /** Diff ou comando exato do pedido de aprovação. */
      preview?: PermissionPreview
      /** O comando pode ser editado antes de aprovar. */
      editable?: boolean
      summary?: string
      /** Designs do Canva que esta ferramenta criou ou citou. */
      canva?: CanvaDesign[]
    }
  | { kind: 'error'; id: string; content: string; resumable?: boolean; loginAgent?: CliAgentId }
  /** Fronteira de compactação: o que vem antes vai ao modelo só como este resumo. */
  | {
      kind: 'compact'
      id: string
      summary: string
      trigger: 'manual' | 'auto'
      preTokens: number | null
      postTokens: number | null
    }
  | {
      kind: 'agent'
      id: string
      agentId: string
      name: string
      modelLabel: string
      role: string
      index: number
      total: number
      status: 'running' | 'ok' | 'error'
      startedAt?: number
      endedAt?: number
      summary?: string
    }

type DraftAttachment = Exclude<PickedAttachment, { kind: 'media' }> & { id: string }

/** Finaliza qualquer estado de carregamento preso após cancelamento, erro ou recarregamento. */
function settleIncompleteMessages(messages: UiMessage[], reason?: string): UiMessage[] {
  const now = Date.now()
  let changed = false
  const next = messages.map((m): UiMessage => {
    if (m.kind === 'assistant' && (m.streaming || m.simplifying)) {
      changed = true
      return { ...m, streaming: false, simplifying: false }
    }
    if (m.kind === 'tool' && m.status === 'running') {
      changed = true
      return {
        ...m,
        status: 'error',
        endedAt: m.endedAt ?? now,
        summary: m.summary || reason || 'Execução interrompida antes da conclusão.'
      }
    }
    if (m.kind === 'tool' && m.status === 'awaiting') {
      changed = true
      return {
        ...m,
        status: 'denied',
        endedAt: m.endedAt ?? now,
        summary: m.summary || reason || 'Permissão cancelada.'
      }
    }
    if (m.kind === 'agent' && m.status === 'running') {
      changed = true
      return {
        ...m,
        status: 'error',
        endedAt: m.endedAt ?? now,
        summary: m.summary || reason || 'Etapa interrompida antes da conclusão.'
      }
    }
    return m
  })
  return changed ? next : messages
}

function toChatMessages(messages: UiMessage[]): ChatMessage[] {
  const boundary = messages.map((message) => message.kind).lastIndexOf('compact')
  const marker = messages[boundary]
  const head: ChatMessage[] =
    marker?.kind === 'compact' && marker.summary
      ? [
          { role: 'user', content: `Resumo da conversa até aqui (o histórico anterior foi compactado):\n\n${marker.summary}` },
          { role: 'assistant', content: 'Entendido. Sigo a partir deste resumo.' }
        ]
      : []
  return [...head, ...plainChatMessages(boundary >= 0 ? messages.slice(boundary + 1) : messages)]
}

function plainChatMessages(messages: UiMessage[]): ChatMessage[] {
  return messages
    .filter((message): message is Extract<UiMessage, { kind: 'user' | 'assistant' }> =>
      message.kind === 'user' || message.kind === 'assistant'
    )
    .map((message) => ({
      role: message.kind,
      content: message.content,
      ...(message.kind === 'user' && message.images?.length ? { images: message.images } : {})
    }))
}

/** Modelo/orquestração da conversa: o dela, ou o padrão do app. */
export function conversationModelChoice(conversation: Conversation | null, settings: AppSettings | null): string {
  return conversation?.modelChoice ?? modelChoiceValue(settings?.activeProviderId ?? null, settings?.activeFlowId)
}

/** Opções da geração tiradas da própria conversa: cada painel manda o seu modelo, pasta e sessão. */
function chatOptionsFor(
  conversation: Conversation,
  mode: PermissionMode,
  settings: AppSettings | null
): ChatSendOptions {
  const agent = conversation.cliAgent
  const choice = parseModelChoice(conversationModelChoice(conversation, settings))
  const flowId = agent ? undefined : choice.flowId || undefined
  return {
    folder: conversation.folder,
    mode,
    providerId: agent || flowId ? undefined : choice.providerId,
    flowId,
    cliAgent: agent,
    cliModel: agent ? conversation.cliModel : null,
    cliEffort: normalizeCliEffort(agent, conversation.cliEffort),
    cliSession: agent ? conversation.cliSessions?.[agent] : null,
    ...(agent && conversation.cliProfileId !== undefined ? { cliProfileId: conversation.cliProfileId } : {})
  }
}

function shrinkImage(dataUrl: string): Promise<string> {
  if (dataUrl.startsWith('data:image/svg')) return Promise.resolve(dataUrl)
  return new Promise((resolve) => {
    const image = new window.Image()
    image.onload = () => {
      const max = 1600
      const scale = Math.min(1, max / Math.max(image.width, image.height))
      if (scale === 1 && dataUrl.length < 500_000) {
        resolve(dataUrl)
        return
      }
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(dataUrl)
        return
      }
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/jpeg', 0.82))
    }
    image.onerror = () => resolve(dataUrl)
    image.src = dataUrl
  })
}

/** 'chat' só existe em conversas antigas, sem pasta; as novas são sempre 'dev'. */
export type ConversationKind = 'chat' | 'dev'

export interface Conversation {
  id: string
  title: string
  messages: UiMessage[]
  updatedAt: number
  folder?: string
  /** 'dev' = pasta e ferramentas daqui; 'chat' = conversa antiga, sem pasta. */
  kind?: ConversationKind
  /** Conversa aberta no Shell integrado. */
  cliTarget?: 'shell'
  /** CLI de agente que responde nesta conversa, como se fosse um modelo. */
  cliAgent?: CliAgentId
  /** Modelo pedido ao CLI desta conversa (ex.: 'opus'). Ausente = o padrão do CLI. */
  cliModel?: string
  /** Esforço pedido ao CLI desta conversa (low…max). Ausente = o padrão do CLI. */
  cliEffort?: string
  /** Sessão de cada CLI e quantas mensagens desta conversa ela já conhece. */
  cliSessions?: Partial<Record<CliAgentId, { sessionId: string; seen: number }>>
  /** Conta do CLI desta conversa. Ausente = a conta ativa global; null = a conta padrão do sistema. */
  cliProfileId?: string | null
  /** Modelo ou orquestração escolhido nesta conversa (valor da lista de modelos). Ausente = o do app. */
  modelChoice?: string
  /** id da conversa correspondente no Open WebUI, quando sincronizada */
  owuiId?: string
  /** true até o título ser tirado da primeira mensagem */
  autoTitle?: boolean
  /** Última contagem de tokens desta conversa. */
  usage?: ConversationUsage
  /** Modo de permissão desta conversa. Ausente = o padrão das Configurações. */
  permissionMode?: PermissionMode
  /** Work Item da conversa. Ausente = detectar pela branch; null = "Sem WI" escolhido. */
  workItem?: WorkItemRef | null
}

export interface ConversationUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  contextTokens: number | null
  /** Soma das respostas geradas nesta conversa. */
  generatedTokens: number
  /** O CLI não contou: o app estimou pelo texto. */
  estimated?: boolean
}

/** Liga a compactação sozinha quando o contexto passa deste ponto. */
const AUTO_COMPACT_KEY = 'osvacode.autoCompact'
const AUTO_COMPACT_RATIO = 0.8

function readAutoCompact(): boolean {
  try {
    return localStorage.getItem(AUTO_COMPACT_KEY) !== 'off'
  } catch {
    return true
  }
}

function formatTokens(value: number): string {
  return new Intl.NumberFormat('pt-BR').format(value)
}

function sessionAgent(conversation: Conversation): { id: string; label: string } {
  if (conversation.cliAgent) return { id: conversation.cliAgent, label: cliAgentLabel(conversation.cliAgent, conversation.cliModel) }
  if (conversation.cliTarget === 'shell') return { id: 'shell', label: 'Shell' }
  return { id: 'model', label: 'Modelo' }
}

function contextRatio(usage?: ConversationUsage): number | null {
  if (!usage?.contextTokens || usage.contextTokens <= 0) return null
  return Math.min(1, Math.max(0, usage.promptTokens / usage.contextTokens))
}

function usageTone(ratio: number | null): 'ok' | 'mid' | 'high' | '' {
  if (ratio == null) return ''
  if (ratio >= 0.9) return 'high'
  if (ratio >= 0.7) return 'mid'
  return 'ok'
}

function percentText(ratio: number | null): string {
  if (ratio == null) return '—'
  return `${Math.round(ratio * 100)}%`
}

function sinceLabel(ts: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000))
  if (mins < 1) return 'agora'
  if (mins < 60) return `${mins} min`
  const hours = Math.floor(mins / 60)
  const remMin = mins % 60
  if (hours < 48) return remMin ? `${hours} h ${remMin} min` : `${hours} h`
  const days = Math.floor(hours / 24)
  const remH = hours % 24
  return remH ? `${days} d ${remH} h` : `${days} d`
}

interface UsageSession {
  id: string
  title: string
  agentId: string
  agentLabel: string
  updatedAt: number
  usage?: ConversationUsage
  running: boolean
}

function UsageMeter({
  label,
  note,
  value,
  ratio
}: {
  label: string
  note?: string
  value: string
  ratio: number | null
}): JSX.Element {
  const tone = usageTone(ratio)
  return (
    <div className="usage-meter">
      <span className="usage-meter-label">
        {label}
        {note ? <span className="usage-meter-note"> · {note}</span> : null}
      </span>
      <strong className={tone ? `usage-hover-pct ${tone}` : 'usage-hover-pct'}>{value}</strong>
      <span className="usage-meter-bar">
        <span className={tone} style={{ width: `${Math.round((ratio ?? 0) * 100)}%` }} />
      </span>
    </div>
  )
}

function resetLabel(resetsAt: string | null): string | undefined {
  const date = resetsAt ? new Date(resetsAt) : null
  if (!date || Number.isNaN(date.getTime())) return undefined
  const today = date.toDateString() === new Date().toDateString()
  const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return today
    ? `zera às ${time}`
    : `zera ${date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${time}`
}

const ALL_SESSIONS = '__all-sessions'

function UsageFooter({
  items,
  limits,
  refreshing,
  onRefresh,
  conversations,
  openTabIds,
  runningTerminals,
  runningIds,
  compactingIds,
  onCompact,
  terminalConfig,
  onTerminalConfigChange,
  onSwitchAccount,
  onManageAccounts
}: {
  items: CliUsageStatus[]
  limits: CliLimits[]
  refreshing: boolean
  onRefresh: () => void
  conversations: Conversation[]
  openTabIds: string[]
  runningTerminals: string[]
  /** Conversas gerando agora: essas não compactam até terminar. */
  runningIds: string[]
  compactingIds: string[]
  onCompact: (conversationId: string) => void
  terminalConfig?: TerminalCliConfig
  onTerminalConfigChange: (next: TerminalCliConfig) => void
  onSwitchAccount: (agent: CliAgentId, action: CliAuthAction) => void
  onManageAccounts: () => void
}): JSX.Element {
  const [openId, setOpenId] = useState<string | null>(null)
  // os cartões do rodapé sobem por cima do painel lateral: o navegador interno sai da frente
  useCoverBrowser(openId !== null)
  const open = openId === ALL_SESSIONS
  const [view, setView] = useState<'compact' | 'detailed'>('compact')
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [creatingAgent, setCreatingAgent] = useState<CliAgentId | null>(null)
  const [newProfileName, setNewProfileName] = useState('')
  const [profileBusy, setProfileBusy] = useState(false)
  const [, setTick] = useState(0)
  const toggleCard = (id: string): void => {
    setHoverId(null)
    setCreatingAgent(null)
    setOpenId((current) => (current === id ? null : id))
  }
  const closeCard = (): void => {
    setOpenId(null)
    setHoverId(null)
    setCreatingAgent(null)
  }

  // conta ativa do CLI aberto: lida de novo a cada abertura (pode ter trocado o login)
  const [accountText, setAccountText] = useState<Partial<Record<string, string>>>({})
  const openInstalled = items.some((item) => item.id === openId && item.installed)
  useEffect(() => {
    if (!openId || openId === ALL_SESSIONS) return
    const agent = openId as CliAgentId
    if (!openInstalled) return
    let cancelled = false
    void window.api
      .cliAuth(agent)
      .then((status) => {
        if (cancelled) return
        const text =
          status.loggedIn === false
            ? 'Sem login'
            : status.account || (status.loggedIn ? 'Conectado (conta não informada)' : 'Conta não informada')
        setAccountText((current) => ({ ...current, [agent]: text }))
      })
      .catch(() => {
        if (!cancelled) setAccountText((current) => ({ ...current, [agent]: 'Não deu para ler a conta' }))
      })
    return () => {
      cancelled = true
    }
  }, [openId, openInstalled, terminalConfig])

  // o cartão fica aberto até clicar no X, no próprio item de novo ou apertar Esc
  useEffect(() => {
    if (!openId) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeCard()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openId])

  // mantém "atualizado há…" andando entre uma leitura e outra
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 15000)
    return () => window.clearInterval(timer)
  }, [])

  const sessions: UsageSession[] = conversations
    .filter((conversation) => {
      const counted = (conversation.usage?.promptTokens ?? 0) > 0 || (conversation.usage?.generatedTokens ?? 0) > 0
      const openTab = openTabIds.includes(conversation.id)
      const running = conversation.cliTarget
        ? runningTerminals.includes(`${conversation.id}:${conversation.cliTarget}`)
        : false
      return counted || openTab || running
    })
    .map((conversation) => {
      const agent = sessionAgent(conversation)
      return {
        id: conversation.id,
        title: conversation.title,
        agentId: agent.id,
        agentLabel: agent.label,
        updatedAt: conversation.updatedAt,
        usage: conversation.usage,
        running: conversation.cliTarget
          ? runningTerminals.includes(`${conversation.id}:${conversation.cliTarget}`)
          : false
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)

  const agents = [...sessions.reduce((map, session) => {
    const group = map.get(session.agentId) ?? []
    group.push(session)
    map.set(session.agentId, group)
    return map
  }, new Map<string, UsageSession[]>()).entries()].map(([id, group]) => {
    const ratios = group.map((session) => contextRatio(session.usage)).filter((ratio): ratio is number => ratio != null)
    return {
      id,
      label: group[0]?.agentLabel ?? id,
      sessions: group,
      updatedAt: Math.max(...group.map((session) => session.updatedAt)),
      ratio: ratios.length ? Math.max(...ratios) : null,
      running: group.some((session) => session.running)
    }
  })

  const hoveredAgent = agents.find((agent) => agent.id === hoverId) ?? null
  const hoveredSession = sessions.find((session) => session.id === hoverId) ?? null
  const hoverIndex =
    view === 'compact'
      ? agents.findIndex((agent) => agent.id === hoverId)
      : sessions.findIndex((session) => session.id === hoverId)

  const planNote = (plan: CliLimits): string =>
    (sinceLabel(plan.updatedAt) === 'agora' ? 'atualizado agora' : `atualizado há ${sinceLabel(plan.updatedAt)}`) +
    (plan.problem === 'failed' ? ' · a última leitura falhou' : '')

  return (
    <div className="app-footer-usage">
      {items.map((item) => {
        const plan = limits.find((entry) => entry.agent === item.id)
        const profiles = cliProfilesFor(item.id, terminalConfig)
        const activeProfile = activeCliProfile(item.id, terminalConfig)
        const label = !item.installed
          ? 'não instalado'
          : plan?.problem === 'login'
            ? 'sem login'
            : item.running
              ? 'em uso'
              : 'sem uso'
        // a cota do Gemini vem do Antigravity: há números mesmo sem o Gemini CLI
        const hasLimits = !!plan && plan.limits.length > 0 && (item.installed || item.id === 'gemini')
        const agentSessions = sessions.filter((session) => session.agentId === item.id)
        const reason = !item.installed
          ? `O ${item.label} não foi encontrado neste computador.`
          : item.id === 'gemini' && plan?.problem === 'unsupported'
            ? 'A cota do Gemini vem do Antigravity CLI (agy), que não foi encontrado. O Gemini CLI não aceita mais o login pessoal do Google.'
          : plan?.problem === 'login'
            ? `Entre na conta do ${item.label} para ver o uso do plano.`
            : plan?.problem === 'failed'
              ? 'Não deu para ler o uso do plano agora.'
              : plan?.problem === 'unsupported' || plan
                ? `O ${item.label} não informa o uso do plano.`
                : 'O uso do plano ainda não foi lido.'
        return (
          <span
            key={item.id}
            className={`app-footer-cli ${item.running ? 'on' : ''}${openId === item.id ? ' open' : ''}`}
            role="button"
            tabIndex={0}
            aria-expanded={openId === item.id}
            onClick={() => toggleCard(item.id)}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                toggleCard(item.id)
              }
            }}
          >
            <span className={`app-footer-cli-dot ${item.running ? 'on' : item.installed ? 'idle' : ''}`} />
            <span className="app-footer-model">{item.label}</span>
            {activeProfile && <span className="app-footer-profile">{activeProfile.name}</span>}
            {hasLimits ? (
              plan.limits.filter((limit) => !limit.detail).map((limit) => (
                <span key={`${limit.kind}:${limit.label}`} className="app-footer-meta">
                  {limit.label}{' '}
                  <strong className={`usage-hover-pct ${usageTone(limit.percent / 100)}`}>{Math.round(limit.percent)}%</strong>
                </span>
              ))
            ) : (
              <span className="app-footer-meta">{label}</span>
            )}
            {openId === item.id && (
              <div className="usage-hover" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                <div className="usage-hover-card">
                  <div className="usage-hover-head">
                    <span>{item.label}</span>
                    <button type="button" className="usage-hover-refresh" aria-label="Atualizar" disabled={refreshing} onClick={onRefresh}>
                      <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
                    </button>
                    <span className="usage-hover-col">Usado</span>
                    <button type="button" className="usage-hover-close" aria-label="Fechar" title="Fechar" onClick={closeCard}>
                      <X size={13} />
                    </button>
                  </div>
                  <p className="usage-hover-updated">
                    {label.charAt(0).toUpperCase() + label.slice(1)}
                    {hasLimits ? ` · plano ${planNote(plan)}` : ''}
                    {item.id === 'gemini' && hasLimits ? ' · cota lida pelo Antigravity' : ''}
                  </p>
                  {hasLimits ? (
                    plan.limits.map((limit) => (
                      <UsageMeter
                        key={`${limit.kind}:${limit.label}`}
                        label={limit.label}
                        note={resetLabel(limit.resetsAt)}
                        value={`${Math.round(limit.percent)}%`}
                        ratio={Math.min(1, limit.percent / 100)}
                      />
                    ))
                  ) : (
                    <p className="usage-hover-empty">{reason}</p>
                  )}
                  {item.installed && (
                    <>
                      <div className="usage-hover-accounts">
                        <div className="usage-hover-accounts-head">
                          <span>Conta</span>
                          <button
                            type="button"
                            className="usage-hover-link"
                            onClick={() => {
                              setOpenId(null)
                              setCreatingAgent(null)
                              onSwitchAccount(item.id, plan?.problem === 'login' ? 'login' : 'relogin')
                            }}
                          >
                            {plan?.problem === 'login' ? 'Fazer login' : 'Trocar login'}
                          </button>
                          <button
                            type="button"
                            className="usage-hover-link"
                            onClick={() => {
                              setOpenId(null)
                              setCreatingAgent(null)
                              onManageAccounts()
                            }}
                          >
                            Gerenciar
                          </button>
                        </div>
                        <div className="usage-account usage-hover-account-email" title={accountText[item.id]}>
                          <UserRound size={12} />
                          <span className="usage-account-email">{accountText[item.id] ?? 'Verificando conta…'}</span>
                        </div>
                        <div className="usage-hover-account-chips">
                          <button
                            type="button"
                            className={!activeProfile ? 'active' : ''}
                            disabled={profileBusy}
                            onClick={() => {
                              if (!activeProfile || profileBusy) return
                              setProfileBusy(true)
                              void window.api
                                .cliProfileSelect(item.id, null)
                                .then(onTerminalConfigChange)
                                .finally(() => setProfileBusy(false))
                            }}
                          >
                            Padrão
                          </button>
                          {profiles.map((profile) => {
                            const isActive = activeProfile?.id === profile.id
                            return (
                              <button
                                key={profile.id}
                                type="button"
                                className={isActive ? 'active' : ''}
                                title={profile.account || profile.name}
                                disabled={profileBusy}
                                onClick={() => {
                                  if (isActive || profileBusy) return
                                  setProfileBusy(true)
                                  void window.api
                                    .cliProfileSelect(item.id, profile.id)
                                    .then(onTerminalConfigChange)
                                    .finally(() => setProfileBusy(false))
                                }}
                              >
                                {profile.name}
                              </button>
                            )
                          })}
                          {creatingAgent !== item.id && (
                            <button
                              type="button"
                              className="add"
                              onClick={() => {
                                setCreatingAgent(item.id)
                                setNewProfileName('')
                              }}
                            >
                              + Nova
                            </button>
                          )}
                        </div>
                        {creatingAgent === item.id && (
                          <form
                            className="usage-hover-account-form"
                            onSubmit={(event) => {
                              event.preventDefault()
                              const clean = newProfileName.trim()
                              if (!clean || profileBusy) return
                              setProfileBusy(true)
                              void window.api
                                .cliProfileCreate(item.id, clean)
                                .then((res) => {
                                  onTerminalConfigChange(res.terminal)
                                  setCreatingAgent(null)
                                  setNewProfileName('')
                                  setOpenId(null)
                                  onSwitchAccount(item.id, 'login')
                                })
                                .finally(() => setProfileBusy(false))
                            }}
                          >
                            <input
                              value={newProfileName}
                              placeholder="Nome da conta (ex.: Trabalho)"
                              autoFocus
                              onChange={(event) => setNewProfileName(event.target.value)}
                              disabled={profileBusy}
                            />
                            <button type="submit" disabled={profileBusy || !newProfileName.trim()}>
                              Criar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCreatingAgent(null)
                                setNewProfileName('')
                              }}
                            >
                              Cancelar
                            </button>
                          </form>
                        )}
                      </div>
                      <p className="usage-hover-updated">
                        {agentSessions.length === 0
                          ? 'Nenhuma sessão deste agente.'
                          : agentSessions.length === 1
                            ? '1 sessão'
                            : `${agentSessions.length} sessões`}
                      </p>
                      {agentSessions.map((session) => {
                        const ratio = contextRatio(session.usage)
                        return (
                          <UsageMeter
                            key={session.id}
                            label={session.title}
                            note={session.running ? 'em uso' : sinceLabel(session.updatedAt)}
                            value={
                              ratio != null
                                ? percentText(ratio)
                                : session.usage
                                  ? formatTokens(session.usage.promptTokens || session.usage.generatedTokens)
                                  : '—'
                            }
                            ratio={ratio}
                          />
                        )
                      })}
                    </>
                  )}
                </div>
              </div>
            )}
          </span>
        )
      })}
      <span
        className={`app-footer-cli${open ? ' open' : ''}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => toggleCard(ALL_SESSIONS)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            toggleCard(ALL_SESSIONS)
          }
        }}
      >
        <span className="app-footer-model">Sessões</span>
        <span className="app-footer-meta">{sessions.length}</span>
      {open && (
        <div className="usage-hover" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <div className="usage-hover-card">
            <div className="usage-hover-head">
              <span>Uso · todos os agentes</span>
              <button type="button" className="usage-hover-refresh" aria-label="Atualizar" disabled={refreshing} onClick={onRefresh}>
                <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />
              </button>
              <span className="usage-hover-col">Usado</span>
              <button type="button" className="usage-hover-close" aria-label="Fechar" title="Fechar" onClick={closeCard}>
                <X size={13} />
              </button>
            </div>
            {limits
              .filter((plan) => plan.limits.length > 0)
              .map((plan) => (
                <div key={plan.agent} className="usage-plan">
                  <p className="usage-hover-updated">
                    Plano do {items.find((item) => item.id === plan.agent)?.label ?? plan.agent}
                    {' · '}
                    {sinceLabel(plan.updatedAt) === 'agora' ? 'atualizado agora' : `atualizado há ${sinceLabel(plan.updatedAt)}`}
                    {plan.problem === 'failed' ? ' · a última leitura falhou' : ''}
                  </p>
                  {plan.limits.map((limit) => (
                    <UsageMeter
                      key={`${limit.kind}:${limit.label}`}
                      label={limit.label}
                      note={resetLabel(limit.resetsAt)}
                      value={`${Math.round(limit.percent)}%`}
                      ratio={Math.min(1, limit.percent / 100)}
                    />
                  ))}
                </div>
              ))}
            <div className="usage-hover-toggle" role="tablist">
              <button type="button" className={view === 'detailed' ? 'on' : ''} onClick={() => { setView('detailed'); setHoverId(null) }}>
                Detalhado
              </button>
              <button type="button" className={view === 'compact' ? 'on' : ''} onClick={() => { setView('compact'); setHoverId(null) }}>
                Compacto
              </button>
            </div>
            {sessions.length === 0 ? (
              <p className="usage-hover-empty">Nenhuma sessão ainda. O uso aparece quando uma conversa conta tokens.</p>
            ) : view === 'compact' ? (
              agents.map((agent) => {
                const tone = usageTone(agent.ratio)
                return (
                  <div
                    key={agent.id}
                    className={`usage-hover-row ${hoverId === agent.id ? 'on' : ''}`}
                    onMouseEnter={() => setHoverId(agent.id)}
                  >
                    {agent.id === 'model' ? <Sparkles size={14} /> : <TerminalSquare size={14} />}
                    <span className="usage-hover-name">
                      {agent.label}
                      <span className="usage-hover-sub">
                        {' '}· {agent.sessions.length === 1 ? '1 sessão' : `${agent.sessions.length} sessões`}
                      </span>
                    </span>
                    <span className="usage-hover-time">{sinceLabel(agent.updatedAt)}</span>
                    <strong className={tone ? `usage-hover-pct ${tone}` : 'usage-hover-pct'}>{percentText(agent.ratio)}</strong>
                    <ChevronRight size={14} />
                  </div>
                )
              })
            ) : (
              sessions.map((session) => {
                const ratio = contextRatio(session.usage)
                const tone = usageTone(ratio)
                return (
                  <div
                    key={session.id}
                    className={`usage-hover-row ${hoverId === session.id ? 'on' : ''}`}
                    onMouseEnter={() => setHoverId(session.id)}
                  >
                    {session.agentId === 'model' ? <Sparkles size={14} /> : <TerminalSquare size={14} />}
                    <span className="usage-hover-name">
                      {session.title}
                      <span className="usage-hover-sub"> · {session.agentLabel}</span>
                    </span>
                    <span className="usage-hover-time">{sinceLabel(session.updatedAt)}</span>
                    <strong className={tone ? `usage-hover-pct ${tone}` : 'usage-hover-pct'}>{percentText(ratio)}</strong>
                    <ChevronRight size={14} />
                  </div>
                )
              })
            )}
          </div>
          {view === 'compact' && hoveredAgent && (
            <div className="usage-hover-detail" style={{ marginTop: Math.min(120, 52 + Math.max(0, hoverIndex) * 36) }}>
              <div className="usage-hover-head">
                <span>{hoveredAgent.label}</span>
                <span className="usage-hover-col">Usado</span>
              </div>
              <p className="usage-hover-updated">
                {sinceLabel(hoveredAgent.updatedAt) === 'agora'
                  ? 'Atualizado agora'
                  : `Atualizado há ${sinceLabel(hoveredAgent.updatedAt)}`}
              </p>
              {hoveredAgent.sessions.map((session) => {
                const ratio = contextRatio(session.usage)
                return (
                  <UsageMeter
                    key={session.id}
                    label={session.title}
                    note={session.running ? 'em uso' : undefined}
                    value={ratio != null ? percentText(ratio) : session.usage ? formatTokens(session.usage.promptTokens || session.usage.generatedTokens) : '—'}
                    ratio={ratio}
                  />
                )
              })}
            </div>
          )}
          {view === 'detailed' && hoveredSession && (
            <div className="usage-hover-detail" style={{ marginTop: Math.min(120, 52 + Math.max(0, hoverIndex) * 36) }}>
              <div className="usage-hover-head">
                <span>{hoveredSession.title}</span>
                <span className="usage-hover-col">Usado</span>
              </div>
              <p className="usage-hover-updated">
                {hoveredSession.agentLabel}
                {' · '}
                {sinceLabel(hoveredSession.updatedAt) === 'agora'
                  ? 'atualizado agora'
                  : `atualizado há ${sinceLabel(hoveredSession.updatedAt)}`}
              </p>
              {hoveredSession.usage ? (
                <>
                  <UsageMeter
                    label="Contexto"
                    note={
                      (hoveredSession.usage.estimated ? '≈ ' : '') +
                      (hoveredSession.usage.contextTokens
                        ? `${formatTokens(hoveredSession.usage.promptTokens)} de ${formatTokens(hoveredSession.usage.contextTokens)}`
                        : formatTokens(hoveredSession.usage.promptTokens))
                    }
                    value={percentText(contextRatio(hoveredSession.usage))}
                    ratio={contextRatio(hoveredSession.usage)}
                  />
                  <UsageMeter
                    label="Última resposta"
                    value={formatTokens(hoveredSession.usage.completionTokens)}
                    ratio={
                      hoveredSession.usage.contextTokens
                        ? Math.min(1, hoveredSession.usage.completionTokens / hoveredSession.usage.contextTokens)
                        : null
                    }
                  />
                  <UsageMeter
                    label="Gerado na conversa"
                    value={formatTokens(hoveredSession.usage.generatedTokens)}
                    ratio={
                      hoveredSession.usage.contextTokens
                        ? Math.min(1, hoveredSession.usage.generatedTokens / hoveredSession.usage.contextTokens)
                        : null
                    }
                  />
                  <button
                    type="button"
                    className="usage-compact-btn"
                    disabled={runningIds.includes(hoveredSession.id)}
                    onClick={() => onCompact(hoveredSession.id)}
                  >
                    {compactingIds.includes(hoveredSession.id) ? 'Compactando…' : 'Compactar contexto'}
                  </button>
                </>
              ) : (
                <p className="usage-hover-empty">Esta sessão ainda não contou tokens.</p>
              )}
            </div>
          )}
        </div>
      )}
      </span>
    </div>
  )
}

function UsageOrb({
  usage,
  plan,
  open,
  modelName,
  modelId,
  canCompact,
  compacting,
  autoCompact,
  onCompact,
  onAutoCompact,
  onToggle,
  agent,
  profileId,
  profileName,
  profiles,
  onSelectProfile,
  profileLocked,
  appAccount
}: {
  usage?: ConversationUsage
  /** Uso do plano do agente desta conversa; quando existe, é ele que enche a bolinha. */
  plan?: CliLimits
  open: boolean
  /** Agente (CLI) desta conversa: a conta ativa é lida dele ao abrir a bolinha. */
  agent: CliAgentId | null
  profileId?: string | null
  profileName?: string
  /** Contas do CLI desta conversa ("Padrão" tem id null); com duas ou mais, dá para trocar aqui. */
  profiles?: { id: string | null; name: string }[]
  onSelectProfile?: (id: string | null) => void
  /** Bloqueia a troca enquanto a conversa gera uma resposta. */
  profileLocked?: boolean
  /** Conta do app (fora dos CLIs), quando há login. */
  appAccount?: string | null
  modelName: string
  modelId: string
  canCompact: boolean
  compacting: boolean
  autoCompact: boolean
  onCompact: () => void
  onAutoCompact: (on: boolean) => void
  onToggle: () => void
}): JSX.Element {
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const ratio = contextRatio(usage) ?? 0
  const tone = ratio >= 0.9 ? 'high' : ratio >= 0.7 ? 'mid' : 'ok'
  const approx = usage?.estimated ? '≈ ' : ''
  const planLimits = plan?.limits ?? []
  const session = planLimits.find((limit) => limit.kind === 'session') ?? planLimits[0]
  const ringRatio = session ? Math.min(1, Math.max(0, session.percent / 100)) : ratio
  const ringTone = usageTone(ringRatio) || 'ok'
  const orbTitle = session
    ? `${session.label} do plano: ${Math.round(session.percent)}%`
    : usage?.contextTokens
      ? `Contexto: ${Math.round(ratio * 100)}%`
      : 'Uso do modelo'
  const [account, setAccount] = useState<{ text: string; loading: boolean } | null>(null)
  useEffect(() => {
    if (!open) return
    if (!agent) {
      setAccount(appAccount ? { text: appAccount, loading: false } : null)
      return
    }
    let cancelled = false
    setAccount((prev) => ({ text: prev?.text ?? '', loading: true }))
    void window.api
      .cliAuth(agent, profileId)
      .then((status) => {
        if (cancelled) return
        const text = !status.installed
          ? 'CLI não encontrado'
          : status.loggedIn === false
            ? 'Sem login'
            : status.account || (status.loggedIn ? 'Conectado (conta não informada)' : 'Conta não informada')
        setAccount({ text, loading: false })
      })
      .catch(() => {
        if (!cancelled) setAccount({ text: 'Não deu para ler a conta', loading: false })
      })
    return () => {
      cancelled = true
    }
  }, [open, agent, profileId, appAccount])
  return (
    <>
      <button type="button" className="composer-orb" title={orbTitle} onClick={onToggle}>
        <svg className="usage-ring" viewBox="0 0 16 16" aria-hidden="true">
          <circle className="track" cx="8" cy="8" r={radius} />
          <circle
            className={`fill ${ringTone}`}
            cx="8"
            cy="8"
            r={radius}
            strokeDasharray={`${circumference * ringRatio} ${circumference}`}
            transform="rotate(-90 8 8)"
          />
        </svg>
      </button>
      {open && (
        <div className="usage-popover" role="dialog" aria-label="Uso do modelo">
          <h2>Uso do modelo</h2>
          <p className="usage-model">
            {modelName}
            {modelId ? ` · ${modelId}` : ''}
          </p>
          {account && (
            <div className="usage-account" title={account.text}>
              <UserRound size={12} />
              <span className="usage-account-email">
                {account.loading && !account.text ? 'Verificando conta…' : account.text}
              </span>
              {agent && profileName ? <span className="usage-account-profile">{profileName}</span> : null}
            </div>
          )}
          {agent && onSelectProfile && profiles && profiles.length >= 2 && (
            <div className="usage-profiles" role="radiogroup" aria-label="Conta do CLI nesta conversa">
              <span className="usage-profiles-label">
                {profileLocked ? 'Espere a resposta terminar para trocar de conta' : 'Trocar a conta nesta conversa'}
              </span>
              <div className="usage-profiles-list">
                {profiles.map((profile) => {
                  const selected = profile.id === (profileId ?? null)
                  return (
                    <button
                      key={profile.id ?? 'default'}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`usage-profile-chip${selected ? ' selected' : ''}`}
                      disabled={profileLocked || selected}
                      title={selected ? 'Conta em uso nesta conversa' : `Usar a conta ${profile.name} nesta conversa`}
                      onClick={() => onSelectProfile(profile.id)}
                    >
                      {selected && <Check size={11} />}
                      {profile.name}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {planLimits.length > 0 && (
            <div className="usage-plan">
              {planLimits.map((limit) => (
                <UsageMeter
                  key={`${limit.kind}:${limit.label}`}
                  label={`${limit.label} do plano`}
                  note={resetLabel(limit.resetsAt)}
                  value={`${Math.round(limit.percent)}%`}
                  ratio={Math.min(1, limit.percent / 100)}
                />
              ))}
            </div>
          )}
          {usage ? (
            <>
              <div className="usage-row">
                <span>Contexto</span>
                <strong>{approx}{formatTokens(usage.promptTokens)}</strong>
              </div>
              <div className="usage-row">
                <span>Última resposta</span>
                <strong>{approx}{formatTokens(usage.completionTokens)}</strong>
              </div>
              <div className="usage-row">
                <span>Gerado na conversa</span>
                <strong>{approx}{formatTokens(usage.generatedTokens)}</strong>
              </div>
              {usage.contextTokens ? (
                <>
                  <span className="usage-meter-bar usage-popover-bar">
                    <span className={tone} style={{ width: `${Math.round(ratio * 100)}%` }} />
                  </span>
                  <p className="usage-context">
                    {Math.round(ratio * 100)}% da janela de {formatTokens(usage.contextTokens)} tokens
                    {usage.estimated ? ' · estimado, o agente não informa a contagem' : ''}
                  </p>
                </>
              ) : (
                <p className="usage-context">O agente não informou o tamanho da janela.</p>
              )}
            </>
          ) : (
            <p className="usage-context">Nenhum uso ainda. Envie uma mensagem para contar os tokens.</p>
          )}
          <div className="usage-compact">
            <button type="button" className="usage-compact-btn" disabled={!canCompact} onClick={onCompact}>
              {compacting ? 'Compactando…' : 'Compactar agora'}
            </button>
            <label className="usage-compact-auto">
              <input type="checkbox" checked={autoCompact} onChange={(e) => onAutoCompact(e.target.checked)} />
              <span>Compactar sozinho ao passar de {Math.round(AUTO_COMPACT_RATIO * 100)}%</span>
            </label>
          </div>
        </div>
      )}
    </>
  )
}

function CompactMarker({ message }: { message: Extract<UiMessage, { kind: 'compact' }> }): JSX.Element {
  const [open, setOpen] = useState(false)
  const sizes =
    message.preTokens && message.postTokens
      ? ` · ${formatTokens(message.preTokens)} → ${formatTokens(message.postTokens)} tokens`
      : ''
  return (
    <div className="compact-marker">
      <button type="button" className="compact-marker-line" onClick={() => setOpen((value) => !value)} disabled={!message.summary}>
        <span>
          {message.trigger === 'auto' ? 'Contexto compactado automaticamente' : 'Contexto compactado'}
          {sizes}
        </span>
        {message.summary ? <ChevronDown size={13} className={open ? 'open' : ''} /> : null}
      </button>
      {open && message.summary ? <pre className="compact-marker-summary">{message.summary}</pre> : null}
    </div>
  )
}

/** Categoria da conversa. Só conversas antigas sem pasta continuam 'chat'. */
export function conversationKind(c: Conversation): ConversationKind {
  return c.folder || c.kind === 'dev' ? 'dev' : 'chat'
}

/** Segmentos do caminho, aceitando "/" e "\" (Windows). */
function pathParts(path: string): string[] {
  return path.split(/[/\\]+/).filter(Boolean)
}

const WORKTREES_SUFFIX = '-worktrees'

/**
 * Nome curto da pasta: o último segmento do caminho.
 * Numa worktree criada pelo app (~/.osvacode/worktrees/projeto-hash/abc123, ou as antigas
 * …/projeto-worktrees/abc123) mostra "projeto · abc123", para o projeto continuar reconhecível.
 */
export function folderLabel(path: string): string {
  const parts = pathParts(path)
  const last = parts.at(-1)
  if (!last) return path
  const osva = osvaWorktree(path)
  if (osva) return `${pathParts(osva.project).at(-1) ?? osva.project} · ${osva.name}`
  const parent = parts.at(-2)
  if (parent && parent.endsWith(WORKTREES_SUFFIX) && parent.length > WORKTREES_SUFFIX.length) {
    return `${parent.slice(0, -WORKTREES_SUFFIX.length)} · ${last}`
  }
  return last
}

/** Caminho sem barra final, para conversas da mesma pasta caírem no mesmo grupo. */
export function folderKey(path: string): string {
  return path.replace(/[/\\]+$/, '')
}

/**
 * Formatos de worktree reconhecidos, com a pasta do projeto principal em [1] e o nome da worktree em [2]:
 * - do OsvaCode, as antigas (as novas ficam em ~/.osvacode, veja osvaWorktree): …/projeto-worktrees/abc123 → …/projeto
 * - do Claude Code e afins: …/projeto/.claude/worktrees/nome ou …/projeto/.worktrees/nome → …/projeto
 */
const WORKTREE_PATTERNS: readonly RegExp[] = [
  /^(.+?[/\\][^/\\]+?)-worktrees[/\\]([^/\\]+)$/,
  /^(.+?)[/\\]\.claude[/\\]worktrees[/\\]([^/\\]+)$/,
  /^(.+?)[/\\]\.worktrees[/\\]([^/\\]+)$/
]

/** Worktrees criadas pelo app (~/.osvacode/worktrees/<projeto>-<hash>/<nome>) e o projeto de cada uma. */
const knownWorktrees = new Map<string, string>()

/** Anota de qual projeto é uma worktree do app (ao criar e ao abrir o app). */
export function registerWorktree(path: string, project: string): void {
  knownWorktrees.set(folderKey(path), folderKey(project))
}

const OSVA_WORKTREE = /^(.+?[/\\]\.osvacode[/\\]worktrees[/\\]([^/\\]+?)(?:-[0-9a-f]{6})?)[/\\]([^/\\]+)$/

/**
 * Worktree do app: o projeto vem do registro; sem ele (registro ainda não lido), as worktrees do
 * mesmo projeto ficam juntas pela pasta do grupo, com o nome do projeto tirado dela.
 */
function osvaWorktree(path: string): WorktreeInfo | null {
  const key = folderKey(path)
  const match = OSVA_WORKTREE.exec(key)
  if (!match) return null
  return { project: knownWorktrees.get(key) ?? match[1].replace(/-[0-9a-f]{6}$/, ''), name: match[3] }
}

export interface WorktreeInfo {
  /** Pasta do projeto principal. */
  project: string
  /** Nome da worktree (última pasta do caminho). */
  name: string
}

/** Se a pasta é uma worktree conhecida, diz de qual projeto ela é. */
export function worktreeInfo(path: string): WorktreeInfo | null {
  const osva = osvaWorktree(path)
  if (osva) return osva
  const key = folderKey(path)
  for (const pattern of WORKTREE_PATTERNS) {
    const match = pattern.exec(key)
    if (match?.[1] && match[2]) return { project: match[1], name: match[2] }
  }
  return null
}

/** Pasta do projeto: numa worktree, a do repositório principal; nas outras, a própria pasta. */
export function projectFolder(path: string): string {
  return worktreeInfo(path)?.project ?? folderKey(path)
}

/** Onde o "+" das abas abre a conversa nova: numa worktree nova ou na mesma pasta, com o histórico (handoff). */
export type NewTabMode = 'worktree' | 'handoff'

const NEW_TAB_MODE_KEY = 'osvacode.chat.newTabMode'

/** CLIs oferecidos no "+" das abas, nesta ordem. */
const NEW_TAB_AGENTS: readonly CliAgentId[] = ['claude', 'cursor', 'gemini', 'copilot']

function readNewTabMode(): NewTabMode {
  try {
    return localStorage.getItem(NEW_TAB_MODE_KEY) === 'handoff' ? 'handoff' : 'worktree'
  } catch {
    return 'worktree'
  }
}

/**
 * Cópia do histórico para o handoff, com ids novos.
 * Ficam só mensagens concluídas: erros e pedidos de aprovação pendentes não fazem sentido na conversa nova.
 * Sem sessão de CLI guardada, o agente da conversa nova recebe esse histórico inteiro na primeira mensagem.
 */
function handoffMessages(messages: UiMessage[]): UiMessage[] {
  const copied: UiMessage[] = []
  for (const message of messages) {
    const id = crypto.randomUUID()
    switch (message.kind) {
      case 'user':
      case 'compact':
        copied.push({ ...message, id })
        break
      case 'assistant':
        if (message.content.trim()) copied.push({ ...message, id, streaming: false, simplifying: false })
        break
      case 'tool':
        if (message.status !== 'awaiting' && message.status !== 'running') {
          copied.push({ ...message, id, permissionId: undefined })
        }
        break
      case 'agent':
        if (message.status !== 'running') copied.push({ ...message, id })
        break
      case 'error':
        break
    }
  }
  return copied
}

const NEW_CONVERSATION_TITLE = 'Nova conversa'
const CHAT_TABS_KEY = 'osvacode.chatTabs'
const DRAFT_AGENT_KEY = 'osvacode.chat.agent'
const DRAFT_EFFORT_KEY = 'osvacode.chat.effort'

function readChatTabs(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_TABS_KEY) || '[]') as unknown
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

/** Título curto a partir do primeiro pedido, no lugar de um nome digitado. */
export function titleFromContext(text: string): string {
  const line =
    text
      .split('\n')
      .map((part) => part.trim())
      .find((part) => part.length > 0) ?? ''
  const clean = line
    .replace(/^#+\s*/, '')
    .replace(/[`*_>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return NEW_CONVERSATION_TITLE
  const max = 52
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

/** Caminho encurtado para exibição: …/tres/ultimos/segmentos */
export function shortPath(path: string): string {
  const parts = pathParts(path)
  if (parts.length <= 3) return path
  return '…/' + parts.slice(-3).join('/')
}

const LEGACY_STORAGE_KEY = 'osvacode.conversations'

/** Retomadas automáticas seguidas após interrupção (sono/queda) antes de exigir clique. */
const MAX_AUTO_CONTINUE = 3
/** Espera antes de retomar sozinho, para a rede/modelo voltarem depois de acordar. */
const AUTO_RESUME_DELAY_MS = 5000

/** Chave de armazenamento das conversas do usuário logado. */
function storageKeyFor(userId: string): string {
  return `osvacode.conversations.${userId}`
}

function loadDesignsFor(userId: string): DesignDoc[] {
  try {
    const raw = localStorage.getItem(`osvacode.designs.${userId}`)
    const parsed = raw ? (JSON.parse(raw) as DesignDoc[]) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function designReply(text: string, applied: boolean, problem: string): string {
  if (problem) return problem.slice(0, 280)
  const clean = text
    .replace(/```design[\s\S]*?```/g, '')
    .replace(/\{[\s\S]*"frames"[\s\S]*\}/g, '')
    .trim()
  if (applied && (!clean || clean.length > 220)) return 'Desenho atualizado no canvas.'
  return clean.slice(0, 280)
}

/** Antes, Claude e Copilot abriam o terminal. Agora respondem no próprio chat. */
type StoredConversation = Omit<Conversation, 'kind'> & {
  kind?: ConversationKind | 'opencode'
  opencodeSessionId?: string
  opencodeModel?: unknown
}

function migrateCliTarget(stored: StoredConversation): Conversation {
  // As conversas da antiga aba OpenCode (servidor) passam a falar com o CLI do OpenCode.
  const { opencodeSessionId: _session, opencodeModel: _model, ...rest } = stored
  const conversation: Conversation =
    stored.kind === 'opencode'
      ? { ...rest, kind: 'dev', cliAgent: stored.cliAgent ?? 'opencode' }
      : { ...rest, kind: stored.kind }
  const legacy = conversation.cliTarget as TerminalTarget | undefined
  if (legacy !== 'claude' && legacy !== 'copilot') return conversation
  return { ...conversation, cliTarget: undefined, cliAgent: conversation.cliAgent ?? legacy }
}

function readDraftEffort(): string | null {
  try {
    return localStorage.getItem(DRAFT_EFFORT_KEY) || null
  } catch {
    return null
  }
}

function readDraftModel(): string | null {
  try {
    return parseCliModel(localStorage.getItem(DRAFT_AGENT_KEY) ?? '')
  } catch {
    return null
  }
}

function readDraftAgent(): CliAgentId | null {
  try {
    return parseCliChoice(localStorage.getItem(DRAFT_AGENT_KEY) ?? '')
  } catch {
    return null
  }
}

/** Conversas que ainda estejam no localStorage (versões antigas guardavam lá). */
function readLegacyConversations(userId: string): string | null {
  try {
    return localStorage.getItem(storageKeyFor(userId)) ?? localStorage.getItem(LEGACY_STORAGE_KEY)
  } catch {
    return null
  }
}

function forgetLegacyConversations(userId: string): void {
  try {
    localStorage.removeItem(storageKeyFor(userId))
    localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // sem localStorage não há o que limpar
  }
}

function parseConversations(data: string | null): Conversation[] {
  if (!data) return []
  try {
    const parsed: unknown = JSON.parse(data)
    if (!Array.isArray(parsed)) return []
    return (parsed as StoredConversation[]).map((stored) => {
      const conv = migrateCliTarget(stored)
      const settled = settleIncompleteMessages(conv.messages)
      return settled === conv.messages ? conv : { ...conv, messages: settled }
    })
  } catch {
    return []
  }
}

/** Intervalo entre gravações: durante a resposta a conversa muda a cada trecho recebido. */
const CONVERSATIONS_SAVE_DELAY_MS = 800

/** Trechos da resposta são juntados e aplicados no máximo uma vez nesse intervalo. */
const TOKEN_FLUSH_MS = 40

/** Mantém o valor anterior quando o conteúdo é o mesmo: leituras periódicas não redesenham a janela à toa. */
function keepIfSame<T>(prev: T, next: T): T {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next
}

const DOCS_WIDTH_KEY = 'osvacode.docs.width'

function readDocsWidth(): number {
  try {
    const saved = Number(localStorage.getItem(DOCS_WIDTH_KEY))
    if (Number.isFinite(saved)) return Math.min(Math.max(saved, 280), 960)
  } catch {
    // a largura volta ao padrão se o armazenamento estiver indisponível
  }
  return 420
}

const SPLIT_KEY = 'osvacode.split'

interface SplitPrefs {
  on: boolean
  secondaryId: string | null
  /** Fração da largura que fica com o painel esquerdo. */
  ratio: number
}

function clampRatio(value: number): number {
  return Math.min(Math.max(value, 0.2), 0.8)
}

function readSplit(): SplitPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(SPLIT_KEY) ?? 'null') as Partial<SplitPrefs> | null
    if (saved) {
      return {
        on: saved.on === true,
        secondaryId: typeof saved.secondaryId === 'string' ? saved.secondaryId : null,
        ratio: typeof saved.ratio === 'number' && Number.isFinite(saved.ratio) ? clampRatio(saved.ratio) : 0.5
      }
    }
  } catch {
    // preferência ilegível: começa com uma tela só
  }
  return { on: false, secondaryId: null, ratio: 0.5 }
}

export default function App(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus[]>([])
  // undefined = ainda carregando a sessão; null = deslogado
  const [session, setSession] = useState<AuthSession | null | undefined>(undefined)
  const [conversations, setConversations] = useState<Conversation[]>([])
  // worktrees do app em ~/.osvacode: o projeto de cada uma, para agrupar e nomear na lista
  const [, setWorktreesRead] = useState(0)
  useEffect(() => {
    if (typeof window.api.listWorktrees !== 'function') return
    void window.api
      .listWorktrees()
      .then((list) => {
        for (const item of list) registerWorktree(item.path, item.project)
        setWorktreesRead((value) => value + 1)
      })
      .catch(() => {})
  }, [])
  const [activeId, setActiveId] = useState<string | null>(null)
  // Texto do campo de mensagem: fica num store fora do estado do App para que digitar
  // re-renderize só o campo. Aqui o App lê apenas o que muda pouco (vazio? comando "/"?).
  const [composerText] = useState(createTextStore)
  const setInput = composerText.set
  const inputEmpty = useTextSelector(composerText, (text) => text === '')
  const inputBlank = useTextSelector(composerText, (text) => text.trim() === '')
  const slashText = useTextSelector(composerText, (text) => (slashQuery(text) ? text : ''))
  /** Gerações em andamento: conversa (ou `design:<id>`) → requestId. Cada conversa roda sem esperar as outras. */
  const [running, setRunning] = useState<Record<string, string>>({})
  const runningRef = useRef<Record<string, string>>({})
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('modelos')
  const [projectPanelOpen, setProjectPanelOpen] = useState(false)
  const [workbenchOpen, setWorkbenchOpen] = useState(false)
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>('files')
  // O usuário fechou o painel: edições de arquivo e comandos do agente não o reabrem mais
  // sozinhos (antes ele voltava a cada arquivo alterado e parecia impossível de fechar).
  // Vale até o painel ser aberto de novo, por qualquer caminho explícito.
  const workbenchDismissedRef = useRef(false)
  const workbenchWasOpenRef = useRef(false)
  const [docsWidth, setDocsWidth] = useState(readDocsWidth)
  // ---------- modo dividido: duas sessões lado a lado ----------
  const [splitPrefs] = useState(readSplit)
  const [splitOn, setSplitOn] = useState(splitPrefs.on)
  const [secondaryId, setSecondaryId] = useState<string | null>(splitPrefs.secondaryId)
  const [splitRatio, setSplitRatio] = useState(splitPrefs.ratio)
  const [focusedPane, setFocusedPane] = useState<'left' | 'right'>('left')
  const [secondaryInput, setSecondaryInput] = useState('')
  const secondaryComposerRef = useRef<HTMLTextAreaElement>(null)
  const chatColumnRef = useRef<HTMLDivElement>(null)
  const docsWidthRef = useRef(docsWidth)
  docsWidthRef.current = docsWidth
  const [terminalTarget, setTerminalTarget] = useState<TerminalTarget>('shell')
  const [composerDestination, setComposerDestination] = useState<ComposerDestination>('model')
  // agente das próximas conversas; a conversa aberta guarda o seu
  const [draftAgent, setDraftAgent] = useState<CliAgentId | null>(readDraftAgent)
  const [draftModel, setDraftModel] = useState<string | null>(readDraftModel)
  const [draftEffort, setDraftEffort] = useState<string | null>(readDraftEffort)
  // terminal do agente no lugar do chat, para o login ou troca de conta
  const [agentTerminal, setAgentTerminal] = useState<CliAgentId | null>(null)
  const [agentAuthRequest, setAgentAuthRequest] = useState<{ action: CliAuthAction; nonce: number } | null>(null)
  const [agentLogged, setAgentLogged] = useState<boolean | null>(null)
  const [agentAuthAccount, setAgentAuthAccount] = useState<string | null>(null)
  const pendingLogin = useRef(new Map<string, CliAgentId>())
  const [runningTerminals, setRunningTerminals] = useState<string[]>([])
  const [fileChanges, setFileChanges] = useState<Record<string, FileChange[]>>({})
  const [commandRuns, setCommandRuns] = useState<Record<string, CommandRun[]>>({})
  const [tunnelUrl, setTunnelUrl] = useState<string | null>(null)
  const [tunnelBusy, setTunnelBusy] = useState(false)
  const [tunnelMessage, setTunnelMessage] = useState('')
  const [artifacts, setArtifacts] = useState<Record<string, Artifact[]>>({})
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null)
  /** O artefato aberto vai junto com a próxima mensagem, para o modelo alterá-lo. */
  const [artifactChatLinked, setArtifactChatLinked] = useState(false)
  const artifactSeen = useRef(new Set<string>())
  const artifactScanned = useRef(new Set<string>())
  const [section, setSection] = useState<SidebarSection>('chats')
  /** Mini App aberto na seção Mini Apps (null mostra a galeria). */
  const [miniAppId, setMiniAppId] = useState<string | null>(null)
  /** Artefato HTML esperando para ser salvo como Mini App. */
  const [miniAppDraft, setMiniAppDraft] = useState<MiniAppDraft | null>(null)
  /** Aba interna do menu Bots: conversa com os Bots ou automações. */
  const [botsTab, setBotsTab] = useState<'chat' | 'automations'>('chat')
  const [designs, setDesigns] = useState<DesignDoc[]>([])
  const [designId, setDesignId] = useState<string | null>(null)
  const [designStatus, setDesignStatus] = useState('')
  const [hookPort, setHookPort] = useState(AUTOMATION_HOOK_PORT)
  const [usageOpen, setUsageOpen] = useState(false)
  const [cliUsage, setCliUsage] = useState<CliUsageStatus[]>([])
  const [cliLimits, setCliLimits] = useState<CliLimits[]>([])
  const [limitsBusy, setLimitsBusy] = useState(false)
  const [openTabIds, setOpenTabIds] = useState<string[]>(readChatTabs)
  const [agentMenuOpen, setAgentMenuOpen] = useState(false)
  const [newTabMode, setNewTabMode] = useState<NewTabMode>(readNewTabMode)
  const chooseNewTabMode = (mode: NewTabMode): void => {
    setNewTabMode(mode)
    try {
      localStorage.setItem(NEW_TAB_MODE_KEY, mode)
    } catch {
      // a preferência só não persiste se o armazenamento estiver indisponível
    }
  }
  const usageRef = useRef<HTMLDivElement>(null)
  const [addOpen, setAddOpen] = useState(false)
  const addRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!usageOpen && !addOpen) return
    const close = (event: MouseEvent): void => {
      const target = event.target as Node
      if (usageOpen && !usageRef.current?.contains(target)) setUsageOpen(false)
      if (addOpen && !addRef.current?.contains(target)) setAddOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [usageOpen, addOpen])
  const [attachments, setAttachments] = useState<DraftAttachment[]>([])
  const [mediaQueue, setMediaQueue] = useState<MediaInfo[]>([])
  const composerRef = useRef<HTMLTextAreaElement>(null)
  /** Trecho de uma resposta que a próxima mensagem cita ("Responder"). */
  const [replyTo, setReplyTo] = useState<{ conversationId: string; messageId: string; excerpt: string } | null>(null)
  // ditado: grava o microfone e põe a transcrição (Whisper local) no fim do campo
  const dictation = useVoiceDictation((spoken) => {
    composerText.set((prev) => prev + (prev === '' || /\s$/.test(prev) ? '' : ' ') + spoken)
    requestAnimationFrame(() => composerRef.current?.focus())
  })
  const isRecording = dictation.state.status === 'recording'
  const toggleRecording = dictation.toggle

  const [remoteChats, setRemoteChats] = useState<RemoteChatStub[]>([])

  // requestId do chat -> conversa que está recebendo os tokens
  const chatTargets = useRef(new Map<string, string>())
  const designTargets = useRef(new Map<string, string>())
  const designsRef = useRef<DesignDoc[]>([])
  const designText = useRef('')
  const designApplied = useRef(false)
  const persistDesignsRef = useRef<(next: DesignDoc[]) => void>(() => {})
  // espelhos para acesso dentro de callbacks de eventos
  const conversationsRef = useRef<Conversation[]>([])
  const settingsRef = useRef<AppSettings | null>(null)
  // de qual usuário são as conversas em memória (evita salvar antes de carregar)
  const conversationsOwner = useRef<string | null>(null)
  // requestId de simplificação -> conversa e mensagem sendo reescrita
  const simplifyTargets = useRef(new Map<string, { conversationId: string; messageId: string }>())
  // a conversa da tela acompanha o fim, inclusive quando o conteúdo muda de altura depois
  const chatScroll = useStickToBottom(activeId)
  // retomada automática após interrupção (ex.: o computador dormiu)
  const autoResumeCount = useRef(new Map<string, number>())
  const retryRef = useRef<(conversationId: string) => void>(() => {})
  /** Pedidos de compactação em andamento: não notificam nem disparam outra compactação. */
  const compactRequests = useRef(new Map<string, boolean>())
  const compactRef = useRef<(conversationId: string, auto?: boolean) => void>(() => {})
  const [compactingIds, setCompactingIds] = useState<string[]>([])
  const [autoCompact, setAutoCompact] = useState(readAutoCompact)
  const autoCompactRef = useRef(autoCompact)
  autoCompactRef.current = autoCompact
  const activeIdRef = useRef<string | null>(null)
  /** Conversas à vista agora (um ou dois painéis). */
  const visibleIdsRef = useRef<string[]>([])
  /** Modo (editar/propor) de cada painel: o direito tem o seu. */
  const modeForRef = useRef<(conversationId: string) => PermissionMode>(() => 'ask')
  /** Gerações que começaram no modo Planejamento: a resposta delas é um plano a aprovar. */
  const planRequests = useRef(new Set<string>())
  // conversa mostrando "retomando automaticamente…" (indicador transitório)
  const [resumingIds, setResumingIds] = useState<string[]>([])
  const autoResumeTimers = useRef(new Map<string, number>())
  const [runningSince, setRunningSince] = useState<Record<string, number>>({})
  const stickToBottomRef = chatScroll.stickRef

  const clearAutoResume = useCallback((conversationId: string) => {
    const timer = autoResumeTimers.current.get(conversationId)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      autoResumeTimers.current.delete(conversationId)
    }
    setResumingIds((current) => (current.includes(conversationId) ? current.filter((item) => item !== conversationId) : current))
  }, [])

  useEffect(() => {
    return () => {
      for (const timer of autoResumeTimers.current.values()) window.clearTimeout(timer)
      autoResumeTimers.current.clear()
    }
  }, [])

  const beginRun = useCallback((key: string, requestId: string) => {
    runningRef.current = { ...runningRef.current, [key]: requestId }
    setRunning(runningRef.current)
    setRunningSince((prev) => ({ ...prev, [key]: Date.now() }))
  }, [])
  const endRun = useCallback((requestId: string) => {
    const key = Object.keys(runningRef.current).find((item) => runningRef.current[item] === requestId)
    if (!key) return
    const next = { ...runningRef.current }
    delete next[key]
    runningRef.current = next
    setRunning(next)
    setRunningSince((prev) => {
      if (!(key in prev)) return prev
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
  }, [])

  const active = conversations.find((c) => c.id === activeId) ?? null
  const activeKind = active ? conversationKind(active) : null
  const activeFolder = active?.folder ?? null
  const activeWorkItem = active?.workItem ?? null
  const activeWorkItemKey = activeWorkItem ? `${activeWorkItem.provider}|${activeWorkItem.id}|${activeWorkItem.title}` : ''
  // a presença da Equipe acompanha a pasta e o WI da conversa aberta (efeito externo: anuncia no relay)
  useEffect(() => {
    void window.api.teamSyncFocus(activeFolder, activeWorkItem)
    // a chave resume o WI: o objeto muda de identidade a cada gravação da conversa
  }, [activeFolder, activeWorkItemKey])
  const openTeamSettings = (): void => {
    setSettingsTab('equipes')
    setSettingsOpen(true)
  }
  /** Modo de permissão de uma conversa: o dela, ou o padrão das Configurações. */
  const modeOf = (conversation: Conversation | null | undefined): PermissionMode =>
    normalizePermissionMode(conversation?.permissionMode, settingsRef.current?.defaultPermissionMode ?? 'ask')
  const mode = normalizePermissionMode(active?.permissionMode, settings?.defaultPermissionMode ?? 'ask')
  /** Troca o modo da conversa; se ela estiver respondendo, a sessão em andamento muda junto. */
  const changeModeIn = useCallback((conversationId: string, next: PermissionMode) => {
    const updated = conversationsRef.current.map((c) => (c.id === conversationId ? { ...c, permissionMode: next } : c))
    conversationsRef.current = updated
    setConversations(updated)
    const requestId = runningRef.current[conversationId]
    if (requestId) void window.api.setChatMode(requestId, next)
  }, [])
  const setMode = useCallback(
    (next: PermissionMode) => {
      if (activeIdRef.current) changeModeIn(activeIdRef.current, next)
    },
    [changeModeIn]
  )
  /** A conversa da tela (painel esquerdo) está gerando. */
  const busy = activeId ? Boolean(running[activeId]) : false
  const anyBusy = Object.keys(running).length > 0
  const designBusy = Object.keys(running).some((key) => key.startsWith('design:'))

  // Respostas com HTML/SVG (ou blocos marcados "artifact") e designs do Canva viram
  // artefatos. Na primeira leitura de uma conversa só reconstrói o histórico; depois,
  // cada página ou design novo abre o painel sozinho (as visualizações já aparecem no chat).
  useEffect(() => {
    if (!active) return
    const conversationId = active.id
    const firstScan = !artifactScanned.current.has(conversationId)
    artifactScanned.current.add(conversationId)
    const found: { draft: ArtifactDraft; source: ArtifactSource }[] = []
    let contextId: string | null = null
    for (const message of active.messages) {
      if (message.kind === 'user') {
        contextId = contextArtifactId(message.content)
        continue
      }
      const key = `${conversationId}:${message.id}`
      if (message.kind === 'assistant') {
        if (message.streaming || artifactSeen.current.has(key)) continue
        artifactSeen.current.add(key)
        for (const draft of artifactsFromMessage(message.id, message.content, contextId ?? undefined)) {
          found.push({ draft, source: 'model' })
        }
        continue
      }
      if (message.kind === 'tool' && message.canva) {
        for (const design of message.canva) {
          const designKey = `${key}:${design.designId}:${design.thumbnailUrl ?? ''}:${design.title}`
          if (artifactSeen.current.has(designKey)) continue
          artifactSeen.current.add(designKey)
          found.push({ draft: artifactFromCanva(design, message.id), source: 'canva' })
        }
      }
    }
    if (found.length === 0) return
    setArtifacts((prev) => {
      let list = prev[conversationId] ?? []
      for (const item of found) list = upsertArtifact(list, item.draft, item.source).list
      return { ...prev, [conversationId]: list }
    })
    const toOpen = found.filter((item) => !isChatView(item.draft)).pop()
    if (!firstScan && toOpen) {
      setActiveArtifactId(toOpen.draft.id)
      setWorkbenchTab('artifacts')
      setWorkbenchOpen(true)
      setArtifactChatLinked(true)
    }
  }, [active])

  const conversationArtifacts = activeId ? (artifacts[activeId] ?? []) : []
  const linkedArtifact = artifactChatLinked
    ? (conversationArtifacts.find((item) => item.id === activeArtifactId) ??
      conversationArtifacts[conversationArtifacts.length - 1] ??
      null)
    : null
  const workbenchKey = activeId ?? '__global__'
  const terminalModeActive = composerDestination !== 'model'
  // pronta para conversar: precisa de pasta (só conversas antigas de chat não têm).
  const activeReady = !!active && (activeKind === 'chat' || !!active.folder)
  const composerEnabled = activeReady || terminalModeActive

  // ---------- comandos de barra (/ação e /skill) ----------
  const [slashCommands, setSlashCommands] = useState<SlashCommand[]>([])
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const commandsFolder = active?.folder ?? null

  const refreshSlashCommands = useCallback(() => {
    void window.api
      .projectCommands(commandsFolder)
      .then(setSlashCommands)
      .catch(() => setSlashCommands([]))
  }, [commandsFolder])

  // recarrega ao trocar de pasta e ao fechar o painel do projeto (ações/skills editadas)
  useEffect(() => {
    if (!projectPanelOpen) refreshSlashCommands()
  }, [refreshSlashCommands, projectPanelOpen])

  const slash = composerEnabled && !terminalModeActive && !slashDismissed ? slashQuery(slashText) : null
  const slashItems = slash ? filterSlashCommands(slashCommands, slash.query) : []
  const slashOpen = slashItems.length > 0

  useEffect(() => {
    setSlashIndex(0)
  }, [slash?.query, slash?.prefix])

  const pickSlashCommand = useCallback(
    (command: SlashCommand) => {
      const current = slashQuery(composerText.get())
      setInput(`${current?.prefix ?? ''}/${command.name} `)
      composerRef.current?.focus()
    },
    [composerText, setInput]
  )

  useEffect(() => {
    localStorage.setItem(CHAT_TABS_KEY, JSON.stringify(openTabIds))
  }, [openTabIds])

  useEffect(() => {
    if (!activeId) return
    setOpenTabIds((prev) => (prev.includes(activeId) ? prev : [...prev, activeId]))
  }, [activeId])

  useEffect(() => {
    if (!agentMenuOpen) return
    const close = () => setAgentMenuOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [agentMenuOpen])

  useEffect(() => {
    const load = (): void => {
      if (typeof window.api.cliUsage !== 'function') return
      void window.api
        .cliUsage()
        .then((next) => setCliUsage((prev) => keepIfSame(prev, next)))
        .catch(() => setCliUsage((prev) => (prev.length ? [] : prev)))
    }
    load()
    const timer = window.setInterval(load, 15000)
    // só mudanças de estado: a saída do terminal chega dezenas de vezes por segundo
    const stop = window.api.onTerminalEvent((event) => {
      if (event.type === 'status' || event.type === 'exit') load()
    })
    return () => {
      window.clearInterval(timer)
      stop()
    }
  }, [])

  // Uso do plano: a cada minuto, ao voltar para a janela, depois de cada resposta e no botão.
  const refreshLimits = useCallback(async (fresh: boolean) => {
    setLimitsBusy(true)
    try {
      const next = await window.api.cliLimits(fresh)
      setCliLimits((prev) => keepIfSame(prev, next))
    } catch {
      // mantém a última leitura
    } finally {
      setLimitsBusy(false)
    }
  }, [])

  useEffect(() => {
    const tick = (): void => {
      if (!document.hidden) void refreshLimits(false)
    }
    tick()
    const timer = window.setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [refreshLimits])

  const limitsWereBusy = useRef(false)
  useEffect(() => {
    if (limitsWereBusy.current && !anyBusy) void refreshLimits(true)
    limitsWereBusy.current = anyBusy
  }, [anyBusy, refreshLimits])

  // login concluído: os números aparecem na hora
  useEffect(() => {
    if (agentLogged) void refreshLimits(true)
  }, [agentLogged, refreshLimits])

  // Modo anônimo: sem login no CLI, o app abre primeiro o terminal de login.
  const anonymous = session?.user.id === 'local'
  useEffect(() => {
    if (!anonymous) {
      setAgentTerminal(null)
      setAgentAuthRequest(null)
      return
    }
    let cancelled = false
    const agent = readDraftAgent() ?? 'claude'
    void window.api.cliAuth(agent).then((status) => {
      if (!cancelled && status.installed && status.loggedIn === false && !activeIdRef.current) {
        setAgentAuthRequest(null)
        setAgentTerminal(agent)
      }
    })
    return () => {
      cancelled = true
    }
  }, [anonymous])

  // Enquanto o terminal de login está aberto, percebe quando o login termina.
  const activeAgentProfileId = agentTerminal ? activeCliProfile(agentTerminal, settings?.terminal)?.id ?? null : null
  useEffect(() => {
    setAgentLogged(null)
    setAgentAuthAccount(null)
    if (!agentTerminal) return
    let cancelled = false
    let timer = 0
    const check = async (): Promise<void> => {
      const status = await window.api.cliAuth(agentTerminal).catch(() => null)
      if (cancelled) return
      setAgentLogged(status?.loggedIn ?? null)
      setAgentAuthAccount(status?.account ?? null)
      if (status?.loggedIn !== true) timer = window.setTimeout(() => void check(), 3000)
    }
    if (agentAuthRequest?.action === 'relogin') {
      timer = window.setTimeout(() => void check(), 2500)
    } else {
      void check()
    }
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [agentTerminal, activeAgentProfileId, agentAuthRequest?.nonce])

  useEffect(() => {
    void window.api.getSettings().then(setSettings)
    void window.api.hookPort().then(setHookPort)
    void window.api.tunnelStatus().then(setTunnelUrl)
    void window.api.getSession().then((s) => setSession(s))
    void window.api.getMcpStatus().then(setMcpStatus)

    return window.api.onTunnel((url) => {
      setTunnelUrl(url)
      setTunnelBusy(false)
    })
  }, [])

  useEffect(() => {
    // Abrir o painel (por qualquer caminho) zera o "fechado pelo usuário"; fechar depois de
    // aberto o liga. O estado inicial fechado não conta como fechado pelo usuário.
    if (workbenchOpen) workbenchDismissedRef.current = false
    else if (workbenchWasOpenRef.current) workbenchDismissedRef.current = true
    workbenchWasOpenRef.current = workbenchOpen
  }, [workbenchOpen])

  useEffect(() => {
    // O navegador interno abriu por pedido explícito (clique num link, menu do link ou o agente a
    // pedido do usuário): mostra a aba dele no painel. Nada abre sozinho.
    if (typeof window.api.onBrowserReveal !== 'function') return
    return window.api.onBrowserReveal(() => {
      setWorkbenchOpen(true)
      setWorkbenchTab('browser')
    })
  }, [])

  useEffect(() => {
    void window.api
      .terminalList()
      .then((list) => setRunningTerminals(list.filter((s) => s.running).map((s) => s.sessionId)))
      .catch(() => setRunningTerminals([]))
    return window.api.onTerminalEvent((event) => {
      if (event.type === 'status') {
        setRunningTerminals((prev) => {
          const exists = prev.includes(event.session.sessionId)
          if (event.session.running) return exists ? prev : [...prev, event.session.sessionId]
          return exists ? prev.filter((id) => id !== event.session.sessionId) : prev
        })
      } else if (event.type === 'exit') {
        setRunningTerminals((prev) => prev.filter((id) => id !== event.sessionId))
      }
    })
  }, [])

  // carrega as conversas do usuário logado (e busca as remotas dele)
  useEffect(() => {
    if (!session) return
    const userId = session.user.id
    let cancelled = false
    // Até o arquivo ser lido nada é gravado, para não sobrescrever as conversas com a lista vazia.
    conversationsOwner.current = null
    const storedDesigns = loadDesignsFor(userId)
    designsRef.current = storedDesigns
    setDesigns(storedDesigns)
    setDesignId(null)
    setActiveId(null)
    setRemoteChats([])
    void window.api
      .conversationsLoad(userId)
      .catch(() => null)
      .then((fromFile) => {
        if (cancelled) return
        const legacy = fromFile === null ? readLegacyConversations(userId) : null
        conversationsOwner.current = userId
        setConversations(parseConversations(fromFile ?? legacy))
        if (legacy !== null) {
          // migração: grava no arquivo e só então tira do localStorage
          void window.api
            .conversationsSave(userId, legacy)
            .then(() => forgetLegacyConversations(userId))
            .catch(() => {})
        }
      })
    if (session.token) void window.api.syncList().then(setRemoteChats)
    return () => {
      cancelled = true
    }
  }, [session])

  // Gravação em disco com intervalo: a conversa pendente fica guardada junto com o dono dela.
  const pendingSave = useRef<{ owner: string; conversations: Conversation[] } | null>(null)
  const saveTimer = useRef<number | null>(null)
  const flushConversations = useCallback((sync: boolean): void => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const pending = pendingSave.current
    if (!pending) return
    pendingSave.current = null
    const json = JSON.stringify(pending.conversations)
    if (sync) window.api.conversationsSaveSync(pending.owner, json)
    else void window.api.conversationsSave(pending.owner, json).catch((err) => console.error('Falha ao salvar conversas:', err))
  }, [])

  useEffect(() => {
    conversationsRef.current = conversations
    const owner = conversationsOwner.current
    if (!owner) return
    if (pendingSave.current && pendingSave.current.owner !== owner) flushConversations(false)
    pendingSave.current = { owner, conversations }
    if (saveTimer.current === null) {
      saveTimer.current = window.setTimeout(() => flushConversations(false), CONVERSATIONS_SAVE_DELAY_MS)
    }
  }, [conversations, flushConversations])

  // Fechar o app ou esconder a janela grava o que estiver pendente.
  useEffect(() => {
    const onUnload = (): void => flushConversations(true)
    const onHidden = (): void => {
      if (document.visibilityState === 'hidden') flushConversations(false)
    }
    window.addEventListener('beforeunload', onUnload)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [flushConversations])

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  // aparência das telas (tema, cor de destaque, tamanho)
  useEffect(() => {
    if (settings) applyAppearance(settings.appearance)
  }, [settings?.appearance])

  /** Envia a conversa ao Open WebUI e guarda o id remoto. */
  const pushToOwui = useCallback((conversationId: string) => {
    const s = settingsRef.current
    if (!s?.openWebUi?.enabled || !s.openWebUi.apiKey) return
    const conversation = conversationsRef.current.find((c) => c.id === conversationId)
    if (!conversation) return
    const provider = s.providers.find((p) => p.id === s.activeProviderId)
    const messages = conversation.messages
      .filter((m): m is Extract<UiMessage, { kind: 'user' | 'assistant' }> =>
        m.kind === 'user' || m.kind === 'assistant'
      )
      .map((m) => ({ role: m.kind, content: m.content }))
    void window.api
      .syncPush({
        owuiId: conversation.owuiId ?? null,
        title: conversation.title,
        model: provider?.model ?? 'desconhecido',
        messages
      })
      .then((owuiId) => {
        if (!owuiId) return
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, owuiId } : c))
        )
        void window.api.syncList().then(setRemoteChats)
      })
  }, [])

  /** Importa uma conversa do Open WebUI para o app. */
  const importRemoteChat = useCallback(async (remote: RemoteChatStub) => {
    const existing = conversationsRef.current.find((c) => c.owuiId === remote.id)
    if (existing) {
      setActiveId(existing.id)
      return
    }
    const pulled = await window.api.syncPull(remote.id)
    const id = crypto.randomUUID()
    setConversations((prev) => [
      {
        id,
        title: pulled.title,
        owuiId: remote.id,
        updatedAt: Date.now(),
        messages: pulled.messages.map((m) => ({
          kind: m.role,
          id: crypto.randomUUID(),
          content: m.content,
          ...(m.role === 'assistant' ? { streaming: false } : {})
        })) as UiMessage[]
      },
      ...prev
    ])
    setActiveId(id)
  }, [])

  const patchConversation = useCallback(
    (conversationId: string, fn: (messages: UiMessage[]) => UiMessage[], touch = true) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId
            ? { ...c, messages: fn(c.messages), updatedAt: touch ? Date.now() : c.updatedAt }
            : c
        )
      )
    },
    []
  )

  persistDesignsRef.current = (next) => {
    designsRef.current = next
    setDesigns(next)
    const userId = conversationsOwner.current
    if (!userId) return
    try {
      localStorage.setItem(`osvacode.designs.${userId}`, JSON.stringify(next))
    } catch {
      // o desenho continua nesta sessão
    }
  }

  useEffect(() => {
    const handle = ({ requestId, event }: { requestId: string; event: StreamEvent }): void => {
      // agente do bloco Multiagentes: ganha uma aba própria, que recebe tudo o que ele faz
      if (event.type === 'subsession-start') {
        const parent = conversationsRef.current.find((c) => c.id === chatTargets.current.get(requestId))
        if (!parent) return
        const id = crypto.randomUUID()
        const created: Conversation = {
          id,
          title: event.title,
          autoTitle: false,
          messages: [{ kind: 'user', id: crypto.randomUUID(), content: event.task }],
          updatedAt: Date.now(),
          kind: 'dev',
          folder: parent.folder,
          ...(event.cliAgent ? { cliAgent: event.cliAgent } : {}),
          ...(event.cliAgent && event.cliModel ? { cliModel: event.cliModel } : {})
        }
        const nextConversations = [created, ...conversationsRef.current]
        conversationsRef.current = nextConversations
        setConversations(nextConversations)
        setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
        chatTargets.current.set(`${requestId}:${event.subId}`, id)
        return
      }
      if (event.type === 'subsession') {
        handle({ requestId: `${requestId}:${event.subId}`, event: event.event })
        return
      }

      const simplifyTarget = simplifyTargets.current.get(requestId)
      if (simplifyTarget) {
        patchConversation(
          simplifyTarget.conversationId,
          (messages) =>
            messages.map((m) => {
              if (m.id !== simplifyTarget.messageId || m.kind !== 'assistant') return m
              if (event.type === 'token') {
                return { ...m, simplified: (m.simplified ?? '') + event.text }
              }
              if (event.type === 'done') return { ...m, simplifying: false }
              if (event.type === 'interrupted') return { ...m, simplifying: false }
              if (event.type === 'error') return { ...m, simplifying: false, simplified: undefined }
              return m
            }),
          false
        )
        if (event.type === 'done' || event.type === 'error' || event.type === 'interrupted') {
          simplifyTargets.current.delete(requestId)
        }
        return
      }

      const openDesignId = designTargets.current.get(requestId)
      if (openDesignId) {
        if (event.type === 'token') designText.current += event.text
        if (event.type === 'design-update') {
          designApplied.current = true
          persistDesignsRef.current(
            designsRef.current.map((item) =>
              item.id === event.design.id
                ? {
                    ...item,
                    title: event.design.title || item.title,
                    kind: event.design.kind,
                    frames: event.design.frames,
                    updatedAt: Date.now()
                  }
                : item
            )
          )
          setDesignStatus('Canvas atualizado.')
        }
        if (event.type === 'tool-start' && event.toolName === 'design_canvas') {
          setDesignStatus('Desenhando no canvas…')
        }
        if (event.type === 'error') setDesignStatus(event.message)
        if (event.type === 'done' || event.type === 'error' || event.type === 'interrupted') {
          designTargets.current.delete(requestId)
          const problem = event.type === 'done' ? '' : event.message
          const reply = designReply(designText.current, designApplied.current, problem)
          if (reply) {
            persistDesignsRef.current(
              designsRef.current.map((item) =>
                item.id === openDesignId
                  ? {
                      ...item,
                      notes: [...item.notes, { role: 'assistant' as const, content: reply }].slice(-12),
                      updatedAt: Date.now()
                    }
                  : item
              )
            )
          }
          designText.current = ''
          endRun(requestId)
        }
        return
      }

      const conversationId = chatTargets.current.get(requestId)
      if (!conversationId) return

      if (event.type === 'usage') {
        setConversations((prev) =>
          prev.map((conversation) => {
            if (conversation.id !== conversationId) return conversation
            const previous = conversation.usage
            return {
              ...conversation,
              usage: {
                promptTokens: event.usage.promptTokens,
                completionTokens: event.usage.completionTokens,
                totalTokens: event.usage.totalTokens,
                contextTokens: event.usage.contextTokens ?? previous?.contextTokens ?? null,
                generatedTokens: (previous?.generatedTokens ?? 0) + event.usage.completionTokens,
                ...(event.usage.estimated ? { estimated: true } : {})
              }
            }
          })
        )
        return
      }

      if (event.type === 'compacted') {
        const marker: UiMessage = {
          kind: 'compact',
          id: crypto.randomUUID(),
          summary: event.summary,
          trigger: compactRequests.current.get(requestId) ? 'auto' : event.trigger,
          preTokens: event.preTokens,
          postTokens: event.postTokens
        }
        setConversations((prev) =>
          prev.map((conversation) => {
            if (conversation.id !== conversationId) return conversation
            const messages = [
              ...conversation.messages.map((m) =>
                m.kind === 'assistant' && m.streaming ? { ...m, streaming: false } : m
              ),
              marker
            ]
            // Compactação do próprio CLI mantém a sessão dele; as outras recomeçam do resumo.
            const kept = event.native && conversation.cliAgent ? conversation.cliSessions?.[conversation.cliAgent] : undefined
            const cliSessions =
              kept && conversation.cliAgent
                ? { [conversation.cliAgent]: { sessionId: kept.sessionId, seen: toChatMessages(messages).length } }
                : undefined
            const previous = conversation.usage
            return {
              ...conversation,
              messages,
              cliSessions,
              usage: previous
                ? { ...previous, promptTokens: event.postTokens ?? 0, estimated: event.native ? previous.estimated : true }
                : previous
            }
          })
        )
        return
      }

      if (event.type === 'cli-login') {
        pendingLogin.current.set(requestId, event.agent)
        return
      }

      if (event.type === 'cli-session') {
        setConversations((prev) =>
          prev.map((conversation) =>
            conversation.id === conversationId
              ? {
                  ...conversation,
                  cliSessions: {
                    ...conversation.cliSessions,
                    [event.agent]: {
                      sessionId: event.sessionId,
                      seen: toChatMessages(conversation.messages).length
                    }
                  }
                }
              : conversation
          )
        )
        return
      }

      if (event.type === 'command-output') {
        setCommandRuns((prev) => {
          const current = prev[conversationId] ?? []
          return {
            ...prev,
            [conversationId]: [
              ...current,
              { command: event.command, output: event.output, ok: event.ok, at: Date.now() }
            ].slice(-20)
          }
        })
        if (conversationId === activeIdRef.current && !workbenchDismissedRef.current) {
          setWorkbenchOpen(true)
          setWorkbenchTab('terminal')
        }
        return
      }

      if (event.type === 'file-change') {
        setFileChanges((prev) => {
          const current = prev[conversationId] ?? []
          const next = [...current.filter((item) => item.path !== event.change.path), event.change]
          return { ...prev, [conversationId]: next }
        })
        if (conversationId === activeIdRef.current && !workbenchDismissedRef.current) {
          setWorkbenchOpen(true)
          setWorkbenchTab((current) => (current === 'browser' || current === 'game' ? current : 'changes'))
        }
        return
      }

      const loginAgent = pendingLogin.current.get(requestId)
      if (event.type === 'error') pendingLogin.current.delete(requestId)

      patchConversation(conversationId, (prev) => {
        const next = [...prev]
        const last = next[next.length - 1]
        switch (event.type) {
          case 'token':
            if (last?.kind === 'assistant' && last.streaming) {
              next[next.length - 1] = { ...last, content: last.content + event.text }
            } else {
              next.push({
                kind: 'assistant',
                id: crypto.randomUUID(),
                content: event.text,
                streaming: true,
                ...(planRequests.current.has(requestId) ? { plan: true } : {})
              })
            }
            return next
          case 'tool-permission': {
            if (last?.kind === 'assistant' && last.streaming) {
              next[next.length - 1] = { ...last, streaming: false }
            }
            // os CLIs anunciam a ferramenta antes de pedir a permissão
            const announced = next.findIndex((m) => m.kind === 'tool' && m.callId === event.callId)
            const announcedCard = next[announced]
            if (announcedCard?.kind === 'tool') {
              next[announced] = {
                ...announcedCard,
                status: 'awaiting',
                permissionId: event.permissionId,
                preview: event.preview,
                editable: event.editable
              }
              return next
            }
            next.push({
              kind: 'tool',
              id: crypto.randomUUID(),
              callId: event.callId,
              toolName: event.toolName,
              serverName: event.serverName,
              explanation: event.explanation,
              status: 'awaiting',
              permissionId: event.permissionId,
              preview: event.preview,
              editable: event.editable
            })
            return next
          }
          case 'tool-start': {
            if (last?.kind === 'assistant' && last.streaming) {
              next[next.length - 1] = { ...last, streaming: false }
            }
            const now = Date.now()
            // já existe o cartão do pedido de permissão? então só muda para "executando"
            const existing = next.findIndex(
              (m) => m.kind === 'tool' && m.callId === event.callId
            )
            const card = next[existing]
            if (card?.kind === 'tool') {
              next[existing] = { ...card, status: 'running', startedAt: now, endedAt: undefined }
              return next
            }
            next.push({
              kind: 'tool',
              id: crypto.randomUUID(),
              callId: event.callId,
              toolName: event.toolName,
              serverName: event.serverName,
              explanation: event.explanation,
              status: 'running',
              startedAt: now
            })
            return next
          }
          case 'tool-end': {
            const now = Date.now()
            return next.map((m) =>
              m.kind === 'tool' && m.callId === event.callId
                ? {
                    ...m,
                    status: event.denied ? 'denied' : event.ok ? 'ok' : 'error',
                    endedAt: now,
                    summary: event.summary
                  }
                : m
            )
          }
          case 'agent-start':
            next.push({
              kind: 'agent',
              id: crypto.randomUUID(),
              agentId: event.agentId,
              name: event.name,
              modelLabel: event.modelLabel,
              role: event.role,
              index: event.index,
              total: event.total,
              status: 'running',
              startedAt: Date.now()
            })
            return next
          case 'agent-end': {
            const now = Date.now()
            return next.map((m) =>
              m.kind === 'agent' && m.agentId === event.agentId && m.status === 'running'
                ? { ...m, status: event.ok ? 'ok' : 'error', endedAt: now, summary: event.summary }
                : m
            )
          }
          case 'done':
            return settleIncompleteMessages(next, 'A resposta terminou antes desta etapa.')
          case 'error':
            next.push({
              kind: 'error',
              id: crypto.randomUUID(),
              content: event.message,
              ...(loginAgent ? { loginAgent } : {})
            })
            return settleIncompleteMessages(next, 'Interrompido por erro na execução.')
          case 'interrupted':
            // encerra o streaming preservando o texto parcial; a decisão de
            // retomar sozinho ou mostrar o botão é feita no bloco abaixo
            return settleIncompleteMessages(next, 'Conexão interrompida durante a execução.')
          case 'design-update':
          case 'dev-server':
            return next
          case 'canva-design':
            return next.map((m) =>
              m.kind === 'tool' && m.callId === event.callId
                ? {
                    ...m,
                    canva: [...(m.canva ?? []).filter((item) => item.designId !== event.design.designId), event.design]
                  }
                : m
            )
        }
      })

      if (event.type === 'done' || event.type === 'error' || event.type === 'interrupted') {
        chatTargets.current.delete(requestId)
        planRequests.current.delete(requestId)
        endRun(requestId)
        const wasCompact = compactRequests.current.has(requestId)
        compactRequests.current.delete(requestId)
        if (wasCompact) setCompactingIds((current) => current.filter((item) => item !== conversationId))
        if (event.type === 'done' && !wasCompact) {
          // contexto quase cheio: compacta sozinho antes da próxima mensagem
          setTimeout(() => {
            const done = conversationsRef.current.find((item) => item.id === conversationId)
            const ratio = contextRatio(done?.usage)
            if (autoCompactRef.current && ratio != null && ratio >= AUTO_COMPACT_RATIO) compactRef.current(conversationId, true)
          }, 300)
        }
        if (event.type === 'done' && !wasCompact) {
          if (!visibleIdsRef.current.includes(conversationId) && typeof Notification !== 'undefined') {
            const title = conversationsRef.current.find((item) => item.id === conversationId)?.title
            if (title) {
              try {
                new Notification('OsvaCode', { body: `${title} terminou.` })
              } catch {
                // o sistema pode recusar o aviso; a conversa continua na lista
              }
            }
          }
          autoResumeCount.current.delete(conversationId) // sucesso: zera as tentativas automáticas
          // sessão ao vivo: tarefa da IA terminou na pasta da sessão → checa e envia ao Host
          const team = getTeamSyncSnapshot().client
          const doneFolder = conversationsRef.current.find((item) => item.id === conversationId)?.folder
          if (team?.autoSync && team.status === 'connected' && samePath(team.folder, doneFolder)) {
            void window.api.teamSyncSync(true, false).catch(() => undefined)
          }
          // adia para o estado da conversa terminar de atualizar antes de enviar
          setTimeout(() => pushToOwui(conversationId), 150)
        }
        if (event.type === 'interrupted') {
          const interruptedMessage = event.message
          const showResumeButton = (): void =>
            patchConversation(
              conversationId,
              (msgs) => [
                ...msgs,
                { kind: 'error', id: crypto.randomUUID(), content: interruptedMessage, resumable: true }
              ],
              false
            )
          const attempts = autoResumeCount.current.get(conversationId) ?? 0
          if (attempts < MAX_AUTO_CONTINUE) {
            // retoma sozinho após um instante (deixa a rede/modelo voltarem)
            autoResumeCount.current.set(conversationId, attempts + 1)
            clearAutoResume(conversationId)
            setResumingIds((current) => [...current, conversationId])
            const timer = window.setTimeout(() => {
              autoResumeTimers.current.delete(conversationId)
              setResumingIds((current) => current.filter((item) => item !== conversationId))
              // só retoma se a conversa ainda está à vista (num dos painéis); senão deixa o botão
              if (visibleIdsRef.current.includes(conversationId)) retryRef.current(conversationId)
              else showResumeButton()
            }, AUTO_RESUME_DELAY_MS)
            autoResumeTimers.current.set(conversationId, timer)
          } else {
            // esgotou as tentativas automáticas: oferece o botão manual
            showResumeButton()
          }
        }
      }
    }
    // Cada token redesenhava a janela inteira. Agora os trechos seguidos da mesma resposta
    // são juntados e aplicados a cada TOKEN_FLUSH_MS; qualquer outro evento aplica antes
    // os trechos pendentes, então a ordem não muda.
    type Payload = { requestId: string; event: StreamEvent }
    const merge = (prev: Payload, next: Payload): Payload | null => {
      if (prev.requestId !== next.requestId) return null
      const a = prev.event
      const b = next.event
      if (a.type === 'token' && b.type === 'token') {
        return { requestId: prev.requestId, event: { type: 'token', text: a.text + b.text } }
      }
      if (a.type === 'subsession' && b.type === 'subsession' && a.subId === b.subId) {
        const inner = merge({ requestId: '', event: a.event }, { requestId: '', event: b.event })
        return inner ? { requestId: prev.requestId, event: { ...a, event: inner.event } } : null
      }
      return null
    }
    const isToken = (event: StreamEvent): boolean =>
      event.type === 'token' || (event.type === 'subsession' && isToken(event.event))
    let queue: Payload[] = []
    let timer: number | null = null
    const flush = (): void => {
      if (timer !== null) window.clearTimeout(timer)
      timer = null
      const items = queue
      queue = []
      for (const item of items) handle(item)
    }
    const onEvent = (payload: Payload): void => {
      if (!isToken(payload.event)) {
        flush()
        handle(payload)
        return
      }
      // junta só com o último da fila (mesma resposta), para manter a ordem entre respostas
      const last = queue[queue.length - 1]
      const merged = last ? merge(last, payload) : null
      if (merged) queue[queue.length - 1] = merged
      else queue.push(payload)
      if (timer === null) timer = window.setTimeout(flush, TOKEN_FLUSH_MS)
    }
    const unsubscribe = window.api.onChatEvent(onEvent)
    return () => {
      unsubscribe()
      flush()
    }
  }, [patchConversation, pushToOwui, endRun, clearAutoResume])


  const addAttachment = useCallback(async (kind: 'image' | 'file' | 'folder' | 'media') => {
    setAddOpen(false)
    const picked = await window.api.pickAttachment(kind)
    if (!picked?.length) return
    const next: DraftAttachment[] = []
    const media: MediaInfo[] = []
    for (const item of picked) {
      if (item.kind === 'media') {
        // áudio e vídeo passam pelo editor (recortar, transcrever, prints) antes de anexar
        media.push(item.media)
      } else if (item.kind === 'image') {
        next.push({ ...item, id: crypto.randomUUID(), dataUrl: await shrinkImage(item.dataUrl) })
      } else {
        next.push({ ...item, id: crypto.randomUUID() })
      }
    }
    setAttachments((prev) => [...prev, ...next])
    if (media.length > 0) setMediaQueue((queue) => [...queue, ...media])
  }, [])

  const attachFromMedia = useCallback(async (items: MediaOutput[]) => {
    const next: DraftAttachment[] = []
    for (const item of items) {
      if (item.kind === 'image') {
        next.push({ ...item, id: crypto.randomUUID(), dataUrl: await shrinkImage(item.dataUrl) })
      } else {
        next.push({ ...item, id: crypto.randomUUID() })
      }
    }
    setAttachments((prev) => [...prev, ...next])
  }, [])

  /** Imagens coladas (Ctrl+V de um print) ou arrastadas para o campo viram anexos. */
  const attachImageFiles = useCallback(async (files: File[]): Promise<void> => {
    const next: DraftAttachment[] = []
    for (const [index, file] of files.entries()) {
      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
        reader.onerror = () => resolve(null)
        reader.readAsDataURL(file)
      })
      if (!dataUrl) continue
      const extension = file.type.split('/')[1] ?? 'png'
      const name = file.name && file.name !== 'image.png' ? file.name : `imagem-colada-${Date.now()}-${index + 1}.${extension}`
      next.push({ kind: 'image', id: crypto.randomUUID(), name, dataUrl: await shrinkImage(dataUrl) })
    }
    if (next.length > 0) setAttachments((prev) => [...prev, ...next])
  }, [])

  const closeMediaEditor = useCallback(() => {
    setMediaQueue((queue) => {
      if (queue[0]) void window.api.mediaClose(queue[0].id)
      return queue.slice(1)
    })
    window.setTimeout(() => composerRef.current?.focus(), 0)
  }, [])

  const replaceMediaEditor = useCallback((media: MediaInfo) => {
    setMediaQueue((queue) => {
      if (queue[0]) void window.api.mediaClose(queue[0].id)
      return [media, ...queue.slice(1)]
    })
  }, [])

  const sendToTerminal = useCallback(
    (target: 'shell', rawText: string) => {
      setTerminalTarget(target)
      setComposerDestination(target)
      if (workbenchOpen && workbenchTab === 'terminal') {
        setWorkbenchOpen(false)
      }

      const currentActive = conversationsRef.current.find((c) => c.id === activeIdRef.current) ?? null
      let targetConversationId: string
      let adoptSessionId: string | undefined
      const folder = currentActive?.folder ?? null

      if (currentActive && currentActive.cliTarget === target) {
        targetConversationId = currentActive.id
        const nextConversations = conversationsRef.current.map((c) =>
          c.id === currentActive.id
            ? {
                ...c,
                title: c.autoTitle ? titleFromContext(rawText) : c.title,
                autoTitle: false,
                updatedAt: Date.now()
              }
            : c
        )
        conversationsRef.current = nextConversations
        setConversations(nextConversations)
      } else if (currentActive && currentActive.messages.length === 0 && !currentActive.cliTarget) {
        targetConversationId = currentActive.id
        const nextConversations = conversationsRef.current.map((c) =>
          c.id === currentActive.id
            ? {
                ...c,
                title: c.autoTitle ? titleFromContext(rawText) : c.title,
                autoTitle: false,
                cliTarget: target,
                updatedAt: Date.now()
              }
            : c
        )
        conversationsRef.current = nextConversations
        setConversations(nextConversations)
      } else {
        targetConversationId = crypto.randomUUID()
        const created: Conversation = {
          id: targetConversationId,
          title: titleFromContext(rawText),
          autoTitle: false,
          messages: [],
          updatedAt: Date.now(),
          kind: 'dev',
          ...(folder ? { folder } : {}),
          cliTarget: target
        }
        const nextConversations = [created, ...conversationsRef.current]
        conversationsRef.current = nextConversations
        setConversations(nextConversations)
        setActiveId(targetConversationId)
        if (!currentActive) {
          adoptSessionId = terminalSessionId('__global__', target)
        }
      }

      const sessionId = terminalSessionId(targetConversationId, target)
      void window.api.terminalStart({
        sessionId,
        target,
        cwd: folder,
        initialInput: rawText,
        permissionMode: modeForRef.current(targetConversationId),
        ...(adoptSessionId ? { adoptSessionId } : {})
      })
    },
    [workbenchOpen, workbenchTab]
  )

  /**
   * Põe a mensagem na conversa e pede a resposta. Cada conversa tem a própria
   * geração, então os dois painéis do modo dividido rodam juntos.
   */
  const sendToConversation = useCallback(
    (
      conversationId: string,
      payload: { text: string; images?: { dataUrl: string }[]; titleSource: string; mode: PermissionMode }
    ): boolean => {
      const conversation = conversationsRef.current.find((c) => c.id === conversationId)
      if (!conversation || runningRef.current[conversationId]) return false
      if (conversationKind(conversation) === 'dev' && !conversation.folder) return false
      clearAutoResume(conversationId)
      autoResumeCount.current.delete(conversationId) // nova mensagem: reinicia o ciclo de retomada automática
      if (conversationId === activeIdRef.current) stickToBottomRef.current = true

      const userMessage: UiMessage = {
        kind: 'user',
        id: crypto.randomUUID(),
        content: payload.text,
        ...(payload.images && payload.images.length > 0 ? { images: payload.images } : {})
      }
      const sent: Conversation = {
        ...conversation,
        title: conversation.autoTitle ? titleFromContext(payload.titleSource) : conversation.title,
        autoTitle: conversation.autoTitle ? false : conversation.autoTitle,
        messages: [...conversation.messages, userMessage],
        updatedAt: Date.now()
      }
      const nextConversations = conversationsRef.current.map((c) => (c.id === conversationId ? sent : c))
      conversationsRef.current = nextConversations
      setConversations(nextConversations)

      const requestId = crypto.randomUUID()
      beginRun(conversationId, requestId)
      chatTargets.current.set(requestId, conversationId)
      if (payload.mode === 'plan') planRequests.current.add(requestId)
      void window.api
        .sendChat(
          requestId,
          toChatMessages(sent.messages),
          chatOptionsFor(sent, payload.mode, settingsRef.current)
        )
        .catch((err) => {
          if (chatTargets.current.get(requestId) !== conversationId) return
          chatTargets.current.delete(requestId)
          planRequests.current.delete(requestId)
          endRun(requestId)
          patchConversation(
            conversationId,
            (msgs) => [
              ...settleIncompleteMessages(msgs, 'Falha ao enviar para o modelo.'),
              {
                kind: 'error',
                id: crypto.randomUUID(),
                content: err instanceof Error ? err.message : 'Falha ao iniciar a geração.'
              }
            ],
            false
          )
        })
      return true
    },
    [beginRun, clearAutoResume, endRun, patchConversation]
  )

  const sendText = useCallback(async (raw: string) => {
    const baseText = raw.trim()
    if (composerDestination !== 'model') {
      if (!baseText) return
      const rawText = raw.trimEnd()
      setInput('')
      sendToTerminal(composerDestination, rawText)
      return
    }
    if ((!baseText && attachments.length === 0) || busy) return
    // Toda conversa nova pede uma pasta; só as antigas de chat vivem sem ela.
    if (!active || !activeReady) return

    const reply = replyTo && replyTo.conversationId === active.id ? replyTo : null
    let fullText = reply && baseText ? quoteReply(reply.excerpt, baseText) : baseText
    const images: { dataUrl: string }[] = []
    for (const item of attachments) {
      if (item.kind === 'image') {
        images.push({ dataUrl: item.dataUrl })
        fullText += `${fullText ? '\n' : ''}[Imagem anexada: ${item.name}]`
      } else {
        fullText += `${fullText ? '\n\n' : ''}${item.text}`
      }
    }

    if (linkedArtifact && baseText) {
      fullText += `\n\n${artifactContextBlock(linkedArtifact)}`
    }

    const titleSource = baseText || attachments.map((file) => file.name).join(', ')
    if (!sendToConversation(active.id, { text: fullText, images, titleSource, mode })) return
    setInput('')
    setAttachments([])
    if (reply && baseText) setReplyTo(null)
  }, [busy, active, activeReady, attachments, mode, composerDestination, sendToTerminal, linkedArtifact, sendToConversation, replyTo])
  const send = useCallback(() => sendText(composerText.get()), [sendText, composerText])

  /** Aprova o plano: a conversa passa ao modo de execução escolhido e o agente começa a executar. */
  const approvePlanIn = useCallback(
    (conversationId: string | null, next: PermissionMode) => {
      if (!conversationId) return
      changeModeIn(conversationId, next)
      sendToConversation(conversationId, { text: PLAN_APPROVED_MESSAGE, titleSource: PLAN_APPROVED_MESSAGE, mode: next })
    },
    [changeModeIn, sendToConversation]
  )
  const approvePlan = useCallback((next: PermissionMode) => approvePlanIn(activeIdRef.current, next), [approvePlanIn])

  const stopConversation = useCallback(
    (conversationId: string | null) => {
      if (!conversationId) return
      clearAutoResume(conversationId)
      setCompactingIds((current) =>
        current.includes(conversationId) ? current.filter((item) => item !== conversationId) : current
      )
      const requestId = runningRef.current[conversationId]
      if (requestId) {
        chatTargets.current.delete(requestId)
        planRequests.current.delete(requestId)
        compactRequests.current.delete(requestId)
        pendingLogin.current.delete(requestId)
        endRun(requestId)
        void window.api.abort(requestId)
      }
      patchConversation(
        conversationId,
        (msgs) => settleIncompleteMessages(msgs, 'Execução interrompida pelo usuário.'),
        false
      )
    },
    [clearAutoResume, endRun, patchConversation]
  )

  const stop = useCallback(() => stopConversation(activeIdRef.current), [stopConversation])

  // Acesso remoto: espelha as conversas no celular conectado e atende os pedidos dele.
  /**
   * Conversa nova pedida pelo celular: nasce numa aba (sem trocar a da tela), com o mesmo agente da
   * conversa mais recente daquela pasta, e a primeira mensagem já sai junto.
   */
  const startRemoteConversation = useCallback(
    (folder: string, text: string): string | null => {
      const base = [...conversationsRef.current]
        .filter((c) => c.folder === folder && !c.cliTarget)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0]
      const id = crypto.randomUUID()
      const created: Conversation = {
        id,
        title: NEW_CONVERSATION_TITLE,
        autoTitle: true,
        messages: [],
        updatedAt: Date.now(),
        kind: 'dev',
        folder,
        ...(base?.cliAgent ? { cliAgent: base.cliAgent } : {}),
        ...(base?.cliModel ? { cliModel: base.cliModel } : {}),
        ...(base?.cliEffort ? { cliEffort: base.cliEffort } : {}),
        ...(base && base.cliProfileId !== undefined ? { cliProfileId: base.cliProfileId } : {}),
        ...(base?.modelChoice ? { modelChoice: base.modelChoice } : {}),
        ...(base?.permissionMode ? { permissionMode: base.permissionMode } : {})
      }
      const nextConversations = [created, ...conversationsRef.current]
      conversationsRef.current = nextConversations
      setConversations(nextConversations)
      setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
      const sent = sendToConversation(id, { text, titleSource: text, mode: modeForRef.current(id) })
      return sent ? id : null
    },
    [sendToConversation]
  )

  // sessão compartilhada só leitura: manda as mudanças da conversa compartilhada aos colegas
  useTeamWatchPublisher(conversations, running)
  // "Assistir" vindo das Configurações: fecha o painel para a aba de quem assiste aparecer
  useEffect(() => {
    const onWatch = (): void => setSettingsOpen(false)
    window.addEventListener(TEAM_WATCH_OPEN_EVENT, onWatch)
    return () => window.removeEventListener(TEAM_WATCH_OPEN_EVENT, onWatch)
  }, [])

  useRemoteMirror({
    conversations,
    running,
    activeId,
    settings,
    sendToConversation,
    startConversation: startRemoteConversation,
    stopConversation,
    modeFor: (conversationId) => modeForRef.current(conversationId)
  })

  const stopDesign = useCallback(() => {
    for (const [key, requestId] of Object.entries(runningRef.current)) {
      if (key.startsWith('design:')) void window.api.abort(requestId)
    }
  }, [])

  /**
   * Reenvia a conversa a partir de uma mensagem do usuário (por padrão, a última),
   * descartando o que veio depois. Com `content`, a mensagem é trocada pelo texto editado.
   */
  const retryConversation = useCallback(
    (conversationId: string, from?: { messageId: string; content?: string }) => {
      const conversation = conversationsRef.current.find((c) => c.id === conversationId)
      if (!conversation || runningRef.current[conversationId]) return
      if (conversationKind(conversation) === 'dev' && !conversation.folder) return
      const lastUserIdx = conversation.messages.map((m) => m.kind).lastIndexOf('user')
      const userIdx = from
        ? conversation.messages.findIndex((m) => m.id === from.messageId && m.kind === 'user')
        : lastUserIdx
      if (userIdx < 0) return
      clearAutoResume(conversationId)
      if (conversationId === activeIdRef.current) stickToBottomRef.current = true

      const target = conversation.messages[userIdx]
      const edited = from?.content !== undefined && target.kind === 'user' && from.content !== target.content
      const kept = conversation.messages.slice(0, userIdx + 1)
      if (edited && target.kind === 'user') kept[userIdx] = { ...target, content: from.content ?? target.content }
      // Voltar a um ponto anterior ou mudar o texto: a sessão do CLI já conhece outra
      // história, então recomeça uma nova com o histórico que ficou.
      const rewound = edited || userIdx !== lastUserIdx
      const updated: Conversation = {
        ...conversation,
        messages: kept,
        updatedAt: Date.now(),
        ...(rewound ? { cliSessions: undefined } : {})
      }
      const nextConversations = conversationsRef.current.map((c) => (c.id === conversationId ? updated : c))
      conversationsRef.current = nextConversations
      setConversations(nextConversations)

      const requestId = crypto.randomUUID()
      beginRun(conversationId, requestId)
      chatTargets.current.set(requestId, conversationId)
      const retryMode = modeForRef.current(conversationId)
      if (retryMode === 'plan') planRequests.current.add(requestId)
      void window.api
        .sendChat(
          requestId,
          toChatMessages(updated.messages),
          chatOptionsFor(updated, retryMode, settingsRef.current)
        )
        .catch((err) => {
          if (chatTargets.current.get(requestId) !== conversationId) return
          chatTargets.current.delete(requestId)
          planRequests.current.delete(requestId)
          endRun(requestId)
          patchConversation(
            conversationId,
            (msgs) => [
              ...settleIncompleteMessages(msgs, 'Falha ao retomar a conversa.'),
              {
                kind: 'error',
                id: crypto.randomUUID(),
                content: err instanceof Error ? err.message : 'Falha ao retomar a geração.'
              }
            ],
            false
          )
        })
    },
    [beginRun, clearAutoResume, endRun, patchConversation]
  )

  const retry = useCallback(() => {
    if (activeIdRef.current) retryConversation(activeIdRef.current)
  }, [retryConversation])

  const rerunFrom = useCallback(
    (messageId: string) => {
      if (activeIdRef.current) retryConversation(activeIdRef.current, { messageId })
    },
    [retryConversation]
  )

  const editAndResend = useCallback(
    (messageId: string, content: string) => {
      if (activeIdRef.current) retryConversation(activeIdRef.current, { messageId, content })
    },
    [retryConversation]
  )

  /** Copia a conversa até a resposta desta mensagem numa conversa nova, aberta numa aba. */
  const forkFrom = useCallback((messageId: string) => {
    const conversation = conversationsRef.current.find((c) => c.id === activeIdRef.current)
    if (!conversation) return
    const userIdx = conversation.messages.findIndex((m) => m.id === messageId)
    if (userIdx < 0) return
    const nextUserIdx = conversation.messages.findIndex((m, i) => i > userIdx && m.kind === 'user')
    const end = nextUserIdx < 0 ? conversation.messages.length : nextUserIdx
    const id = crypto.randomUUID()
    const forked: Conversation = {
      ...conversation,
      id,
      title: `${conversation.title} (fork)`,
      autoTitle: false,
      messages: settleIncompleteMessages(
        conversation.messages.slice(0, end).map((m) => ({ ...m, id: crypto.randomUUID() })),
        'Execução interrompida antes do fork.'
      ),
      updatedAt: Date.now(),
      // a sessão do CLI pertence à conversa original; o fork começa uma nova com este histórico
      cliSessions: undefined,
      owuiId: undefined
    }
    const nextConversations = [forked, ...conversationsRef.current]
    conversationsRef.current = nextConversations
    setConversations(nextConversations)
    setActiveId(id)
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
  }, [])

  /** Resume o contexto da conversa: o Claude usa o /compact dele; os outros escrevem um resumo. */
  const compactConversation = useCallback(
    (conversationId: string, auto = false) => {
      const conversation = conversationsRef.current.find((item) => item.id === conversationId)
      if (!conversation || runningRef.current[conversationId]) return
      const history = toChatMessages(conversation.messages)
      if (history.length < 2) return
      setCompactingIds((current) => [...current.filter((item) => item !== conversationId), conversationId])
      const requestId = crypto.randomUUID()
      beginRun(conversationId, requestId)
      chatTargets.current.set(requestId, conversationId)
      compactRequests.current.set(requestId, auto)
      void window.api
        .sendChat(requestId, history, {
          folder: conversation.folder,
          mode: 'plan',
          cliAgent: conversation.cliAgent,
          cliModel: conversation.cliAgent ? conversation.cliModel : null,
          cliEffort: normalizeCliEffort(conversation.cliAgent, conversation.cliEffort),
          cliSession: conversation.cliAgent ? conversation.cliSessions?.[conversation.cliAgent] : null,
          ...(conversation.cliAgent && conversation.cliProfileId !== undefined
            ? { cliProfileId: conversation.cliProfileId }
            : {}),
          compact: true
        })
        .catch(() => {
          if (chatTargets.current.get(requestId) !== conversationId) return
          chatTargets.current.delete(requestId)
          compactRequests.current.delete(requestId)
          endRun(requestId)
          setCompactingIds((current) => current.filter((item) => item !== conversationId))
        })
    },
    [beginRun, endRun]
  )
  compactRef.current = compactConversation

  const toggleAutoCompact = useCallback((on: boolean) => {
    setAutoCompact(on)
    try {
      localStorage.setItem(AUTO_COMPACT_KEY, on ? 'on' : 'off')
    } catch {
      // sem localStorage a escolha vale só nesta janela
    }
  }, [])

  // mantém refs atualizadas para uso dentro do handler de eventos (evita closures velhas)
  useEffect(() => {
    retryRef.current = retryConversation
    activeIdRef.current = activeId
  }, [retryConversation, activeId])

  const respondPermission = useCallback((permissionId: string, decision: Parameters<typeof window.api.respondPermission>[1], edited?: string) => {
    void window.api.respondPermission(permissionId, decision, edited)
  }, [])

  const simplifyIn = useCallback(
    (conversationId: string, messageId: string, content: string) => {
      const requestId = crypto.randomUUID()
      simplifyTargets.current.set(requestId, { conversationId, messageId })
      patchConversation(
        conversationId,
        (messages) =>
          messages.map((m) =>
            m.id === messageId && m.kind === 'assistant'
              ? { ...m, simplified: '', simplifying: true }
              : m
          ),
        false
      )
      void window.api.simplify(requestId, content)
    },
    [patchConversation]
  )

  const simplify = useCallback(
    (messageId: string, content: string) => {
      if (activeId) simplifyIn(activeId, messageId, content)
    },
    [activeId, simplifyIn]
  )

  const createConversation = useCallback((folder: string) => {
    const id = crypto.randomUUID()
    setConversations((prev) => [
      {
        id,
        title: NEW_CONVERSATION_TITLE,
        autoTitle: true,
        messages: [],
        updatedAt: Date.now(),
        kind: 'dev',
        folder,
        ...(draftAgent ? { cliAgent: draftAgent } : {}),
        ...(draftAgent && draftModel ? { cliModel: draftModel } : {}),
        ...(draftAgent && normalizeCliEffort(draftAgent, draftEffort) ? { cliEffort: draftEffort ?? undefined } : {})
      },
      ...prev
    ])
    setActiveId(id)
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
  }, [draftAgent, draftModel, draftEffort])

  // Nova conversa: a pasta é o contexto (e o grupo). O título sai da primeira mensagem.
  const startNewConversation = useCallback(async () => {
    const picked = await window.api.pickFolder()
    if (!picked) return
    createConversation(folderKey(picked))
  }, [createConversation])

  const selectConversation = useCallback(
    (id: string, bindCurrentCli: boolean) => {
      const chosen = conversationsRef.current.find((c) => c.id === id)
      setActiveId(id)
      setAgentTerminal(null)
      setAgentAuthRequest(null)
      setSection('chats')
      setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
      // só uma conversa vazia pode passar a pertencer ao Shell aberto
      const activeShell =
        bindCurrentCli && composerDestination === 'shell' && !chosen?.cliAgent && chosen?.messages.length === 0
          ? composerDestination
          : null
      const linked = chosen?.cliTarget ?? activeShell
      if (linked) {
        setTerminalTarget(linked)
        setComposerDestination(linked)
        if (bindCurrentCli && chosen && !chosen.cliTarget) {
          const nextConversations = conversationsRef.current.map((c) =>
            c.id === id ? { ...c, cliTarget: linked, updatedAt: Date.now() } : c
          )
          conversationsRef.current = nextConversations
          setConversations(nextConversations)
        }
        if (workbenchOpen && workbenchTab === 'terminal') setWorkbenchOpen(false)
      } else {
        setComposerDestination('model')
      }
    },
    [composerDestination, workbenchOpen, workbenchTab]
  )

  /**
   * Troca a conta do CLI só desta conversa. A sessão guardada pertence à conta antiga,
   * então é descartada: na próxima mensagem a conta nova recebe o histórico inteiro.
   */
  const changeConversationProfile = useCallback((conversationId: string, profileId: string | null): void => {
    const nextConversations = conversationsRef.current.map((c) => {
      if (c.id !== conversationId || !c.cliAgent) return c
      const { [c.cliAgent]: _dropped, ...otherSessions } = c.cliSessions ?? {}
      return {
        ...c,
        cliProfileId: profileId,
        cliSessions: Object.keys(otherSessions).length > 0 ? otherSessions : undefined,
        updatedAt: Date.now()
      }
    })
    conversationsRef.current = nextConversations
    setConversations(nextConversations)
  }, [])

  /** WI da conversa (escolhido, detectado, "Sem WI" = null, ou de volta à detecção = undefined). */
  const changeConversationWorkItem = useCallback((conversationId: string, workItem: WorkItemRef | null | undefined): void => {
    const nextConversations = conversationsRef.current.map((c) => {
      if (c.id !== conversationId) return c
      const { workItem: _previous, ...rest } = c
      return workItem === undefined ? rest : { ...rest, workItem }
    })
    conversationsRef.current = nextConversations
    setConversations(nextConversations)
  }, [])

  const newAgentTab = useCallback(
    /**
     * `profileId`: conta do CLI escolhida no menu. Ausente = a conta ativa global
     * (ou, em "Mesmo agente", a mesma conta da conversa de origem); null = a conta padrão.
     */
    async (agent: 'same' | 'shell' | CliAgentId, mode: NewTabMode, profileId?: string | null) => {
      setAgentMenuOpen(false)
      const source = conversationsRef.current.find((c) => c.id === activeIdRef.current)
      if (!source) {
        window.alert('Abra uma conversa antes de criar outra a partir dela.')
        return
      }
      const base = source.folder
      const id = crypto.randomUUID()
      let path: string | undefined
      if (mode === 'worktree') {
        if (!base) {
          window.alert('Esta conversa precisa de uma pasta git para abrir outra aba numa worktree.')
          return
        }
        if (typeof window.api.createWorktree !== 'function') {
          window.alert('Reinicie o aplicativo para criar a worktree.')
          return
        }
        try {
          const created = await window.api.createWorktree(base, id.slice(0, 8))
          if (created.project) registerWorktree(created.path, created.project)
          path = created.path
        } catch (err) {
          window.alert(err instanceof Error ? err.message : 'Não consegui criar a worktree.')
          return
        }
      } else {
        // Handoff: mesma pasta, logo a mesma worktree e a mesma branch.
        path = base
      }
      const cliTarget = agent === 'same' ? source.cliTarget : agent === 'shell' ? agent : undefined
      const cliAgent = agent === 'same' ? source.cliAgent : agent === 'shell' ? undefined : agent
      const cliProfileId = !cliAgent ? undefined : agent === 'same' ? source.cliProfileId : profileId
      const accountName =
        cliAgent && cliProfileId !== undefined
          ? cliProfileId === null
            ? 'Padrão'
            : cliProfilesFor(cliAgent, settingsRef.current?.terminal).find((p) => p.id === cliProfileId)?.name
          : undefined
      const agentName =
        (cliAgent ? CLI_AGENT_LABEL[cliAgent] : cliTarget === 'shell' ? 'Shell' : 'Modelo') +
        (accountName ? ` (${accountName})` : '')
      const handoff = mode === 'handoff'
      const createdConversation: Conversation = {
        id,
        title: handoff ? `${agentName} · ${source.title}` : `${agentName} · ${path ? folderLabel(path) : 'sem pasta'}`,
        autoTitle: !handoff,
        messages: handoff ? handoffMessages(source.messages) : [],
        updatedAt: Date.now(),
        kind: path ? 'dev' : conversationKind(source),
        ...(path ? { folder: folderKey(path) } : {}),
        ...(handoff && source.permissionMode ? { permissionMode: source.permissionMode } : {}),
        ...(cliTarget ? { cliTarget } : {}),
        ...(cliAgent ? { cliAgent } : {}),
        ...(cliAgent && cliProfileId !== undefined ? { cliProfileId } : {}),
        ...(cliAgent && agent === 'same' && source.cliModel ? { cliModel: source.cliModel } : {}),
        ...(cliAgent && agent === 'same' && source.cliEffort ? { cliEffort: source.cliEffort } : {}),
        ...(!cliAgent && !cliTarget && agent === 'same' && source.modelChoice ? { modelChoice: source.modelChoice } : {})
      }
      const nextConversations = [createdConversation, ...conversationsRef.current]
      conversationsRef.current = nextConversations
      setConversations(nextConversations)
      setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
      setActiveId(id)
      setSection('chats')
      if (cliTarget) {
        setTerminalTarget(cliTarget)
        setComposerDestination(cliTarget)
      } else {
        setComposerDestination('model')
      }
    },
    []
  )

  const closeChatTab = useCallback(
    (id: string) => {
      const next = openTabIds.filter((item) => item !== id)
      setOpenTabIds(next)
      if (activeId !== id) return
      const fallback = next[next.length - 1]
      if (fallback) selectConversation(fallback, false)
      else {
        setActiveId(null)
        setComposerDestination('model')
      }
    },
    [activeId, openTabIds, selectConversation]
  )

  const changeActiveFolder = useCallback(async () => {
    if (!activeId) return
    const folder = await window.api.pickFolder()
    if (!folder) return
    setConversations((prev) =>
      prev.map((c) => (c.id === activeId ? { ...c, folder: folderKey(folder) } : c))
    )
  }, [activeId])

  // Título escolhido pelo usuário: autoTitle false para a primeira mensagem não sobrescrever.
  // updatedAt fica como está, senão renomear jogaria a conversa para o topo da lista.
  const renameConversation = useCallback((id: string, title: string) => {
    const next = title.trim().replace(/\s+/g, ' ').slice(0, 120)
    if (!next) return
    setConversations((prev) =>
      prev.map((c) => (c.id === id && c.title !== next ? { ...c, title: next, autoTitle: false } : c))
    )
  }, [])

  const deleteConversation = useCallback(
    (id: string) => {
      const conversation = conversationsRef.current.find((c) => c.id === id)
      if (conversation?.owuiId) {
        const ok = window.confirm(
          `Apagar “${conversation.title}”?\nEla também será apagada no Open WebUI.`
        )
        if (!ok) return
        void window.api.syncDelete(conversation.owuiId).then((deleted) => {
          if (deleted) void window.api.syncList().then(setRemoteChats)
        })
      }
      clearAutoResume(id)
      const activeRequestId = runningRef.current[id]
      if (activeRequestId) {
        chatTargets.current.delete(activeRequestId)
        planRequests.current.delete(activeRequestId)
        compactRequests.current.delete(activeRequestId)
        pendingLogin.current.delete(activeRequestId)
        endRun(activeRequestId)
        void window.api.abort(activeRequestId)
      }
      setConversations((prev) => prev.filter((c) => c.id !== id))
      setOpenTabIds((prev) => prev.filter((item) => item !== id))
      void window.api.terminalStop(terminalSessionId(id, 'claude'))
      void window.api.terminalStop(terminalSessionId(id, 'copilot'))
      void window.api.terminalStop(terminalSessionId(id, 'shell'))
      setFileChanges((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setArtifacts((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      if (activeId === id) setActiveId(null)
    },
    [activeId, clearAutoResume, endRun]
  )

  const showArtifact = useCallback((id: string) => {
    setActiveArtifactId(id)
    setWorkbenchTab('artifacts')
    setWorkbenchOpen(true)
  }, [])

  /** Abre um bloco de resposta ou arquivo no painel. Se ele já é uma versão de um artefato, mostra essa versão. */
  const openArtifactIn = useCallback(
    (conversationId: string, draft: ArtifactDraft) => {
      const activeId = conversationId
      const list = artifacts[activeId] ?? []
      // a mesma resposta pode ter várias visualizações: o conteúdo diz qual delas é
      const isSame = (version: ArtifactVersion): boolean =>
        version.messageId === draft.messageId && version.content === draft.content
      const owner = draft.messageId ? list.find((item) => item.versions.some(isSame)) : undefined
      if (owner) {
        const index = owner.versions.findIndex(isSame)
        setArtifacts((prev) => ({
          ...prev,
          [activeId]: (prev[activeId] ?? []).map((item) => (item.id === owner.id ? { ...item, current: index } : item))
        }))
        showArtifact(owner.id)
        return
      }
      const source: ArtifactSource = draft.id.startsWith('file:') ? 'file' : draft.kind === 'canva' ? 'canva' : 'model'
      setArtifacts((prev) => ({ ...prev, [activeId]: upsertArtifact(prev[activeId] ?? [], draft, source).list }))
      showArtifact(draft.id)
    },
    [artifacts, showArtifact]
  )

  const openArtifact = useCallback(
    (draft: ArtifactDraft) => {
      if (activeId) openArtifactIn(activeId, draft)
    },
    [activeId, openArtifactIn]
  )

  const selectArtifactVersion = useCallback(
    (id: string, index: number) => {
      if (!activeId) return
      setArtifacts((prev) => ({
        ...prev,
        [activeId]: (prev[activeId] ?? []).map((item) =>
          item.id === id ? { ...item, current: Math.max(0, Math.min(index, item.versions.length - 1)) } : item
        )
      }))
    },
    [activeId]
  )

  const commitArtifact = useCallback(
    (id: string, content: string, source: ArtifactSource) => {
      if (!activeId) return
      setArtifacts((prev) => {
        const list = prev[activeId] ?? []
        const artifact = list.find((item) => item.id === id)
        if (!artifact) return prev
        const versions = [...artifact.versions, { content, at: Date.now(), source }]
        return {
          ...prev,
          [activeId]: list.map((item) => (item.id === id ? { ...item, versions, current: versions.length - 1 } : item))
        }
      })
    },
    [activeId]
  )

  const persistSettings = useCallback(
    (next: AppSettings) => {
      setSettings(next)
      void window.api.saveSettings(next).then(setMcpStatus)
    },
    []
  )

  const syncTerminalConfig = useCallback(
    (nextTerminal: TerminalCliConfig) => {
      setSettings((current) => (current ? { ...current, terminal: nextTerminal } : current))
      void refreshLimits(true)
    },
    [refreshLimits]
  )

  const openAgentAuth = useCallback((agent: CliAgentId, action: CliAuthAction) => {
    setSection('chats')
    setAgentTerminal(agent)
    setAgentAuthRequest({ action, nonce: Date.now() })
  }, [])

  const createDesign = useCallback((kind: DesignKind) => {
    const label = DESIGN_KINDS.find((item) => item.kind === kind)?.label ?? 'Design'
    const doc: DesignDoc = {
      id: crypto.randomUUID(),
      title: label,
      kind,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      frames: [],
      notes: []
    }
    persistDesignsRef.current([doc, ...designsRef.current])
    setDesignId(doc.id)
    setDesignStatus('')
    setSection('design')
  }, [])

  const askDesign = useCallback(
    (id: string, prompt: string) => {
      if (Object.keys(runningRef.current).some((key) => key.startsWith('design:'))) return
      const design = designsRef.current.find((item) => item.id === id)
      if (!design || !prompt.trim()) return
      const withNote = designsRef.current.map((item) =>
        item.id === id
          ? {
              ...item,
              notes: [...item.notes, { role: 'user' as const, content: prompt.trim() }].slice(-12),
              updatedAt: Date.now()
            }
          : item
      )
      persistDesignsRef.current(withNote)
      const snapshot = JSON.stringify({
        title: design.title,
        kind: design.kind,
        frames: design.frames
      }).slice(0, 12000)
      const history = [
        ...design.notes.slice(-6).map((item) => ({ role: item.role, content: item.content })),
        {
          role: 'user' as const,
          content: design.frames.length
            ? `${prompt.trim()}\n\nEstado atual do canvas:\n${snapshot}`
            : prompt.trim()
        }
      ]
      const requestId = crypto.randomUUID()
      designTargets.current.set(requestId, id)
      designText.current = ''
      designApplied.current = false
      beginRun(`design:${id}`, requestId)
      setDesignStatus('Pedindo o desenho ao modelo…')
      void window.api.sendChat(requestId, history, {
        folder: design.folder,
        mode: 'plan',
        design: { id: design.id, kind: design.kind, title: design.title }
      })
    },
    [beginRun]
  )

  const saveAutomations = useCallback(
    (automations: Automation[]) => {
      if (!settings) return
      persistSettings({ ...settings, automations })
    },
    [settings, persistSettings]
  )

  /** Automação → conversa da última execução. A mesma automação não roda duas vezes ao mesmo tempo. */
  const automationRuns = useRef(new Map<string, string>())
  const automationRunning = (automationId: string): boolean => {
    const conversationId = automationRuns.current.get(automationId)
    return Boolean(conversationId && runningRef.current[conversationId])
  }

  const runAutomation = useCallback(
    async (automation: Automation, scheduleTriggerId?: string, context?: string) => {
      if (automationRunning(automation.id) || automation.enabled === false || !automation.prompt.trim()) return
      let folder: string | null = null
      if (automation.kind === 'dev') {
        if (scheduleTriggerId && !automation.folder) return
        const picked = automation.folder || (await window.api.pickFolder())
        if (!picked) return
        folder = folderKey(picked)
      }
      const id = crypto.randomUUID()
      const text = context ? `${automation.prompt.trim()}\n\n${context}` : automation.prompt.trim()
      const background = Boolean(scheduleTriggerId && !context)
      const userMessage: UiMessage = { kind: 'user', id: crypto.randomUUID(), content: text }
      const cliAgent = automation.cliAgent ?? null
      const cliModel = cliAgent ? (automation.cliModel ?? null) : null
      if (!background) setSection('chats')
      setConversations((prev) => [
        {
          id,
          title: titleFromContext(text),
          autoTitle: false,
          messages: [userMessage],
          updatedAt: Date.now(),
          kind: automation.kind,
          ...(folder ? { folder } : {}),
          ...(cliAgent ? { cliAgent } : {}),
          ...(cliAgent && cliModel ? { cliModel } : {})
        },
        ...prev
      ])
      if (!background) setActiveId(id)
      const requestId = crypto.randomUUID()
      automationRuns.current.set(automation.id, id)
      beginRun(id, requestId)
      chatTargets.current.set(requestId, id)
      void window.api.sendChat(requestId, [{ role: 'user', content: text }], {
        folder: folder ?? undefined,
        mode: modeOf(null),
        ...(cliAgent
          ? { cliAgent, cliModel }
          : {
              providerId: automation.flowId ? undefined : automation.providerId || undefined,
              flowId: automation.flowId || undefined
            })
      })
      const current = settingsRef.current
      if (current) {
        const automations = (current.automations ?? []).map((item) =>
          item.id === automation.id
            ? {
                ...item,
                runs: [{ at: Date.now(), conversationId: id }, ...(item.runs ?? [])].slice(0, 40),
                triggers: (item.triggers ?? []).map((trigger) =>
                  trigger.id === scheduleTriggerId ? { ...trigger, lastFiredAt: Date.now() } : trigger
                )
              }
            : item
        )
        persistSettings({ ...current, automations })
      }
    },
    [beginRun, persistSettings]
  )

  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = settingsRef.current
      if (!current) return
      const now = Date.now()
      for (const automation of current.automations ?? []) {
        if (automation.enabled === false || !automation.prompt.trim()) continue
        if (automation.kind === 'dev' && !automation.folder) continue
        if (automationRunning(automation.id)) continue
        const trigger = (automation.triggers ?? []).find(
          (item) => item.kind === 'schedule' && scheduleIsDue(item, now)
        )
        if (!trigger) continue
        void runAutomation(automation, trigger.id)
        break
      }
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [runAutomation])

  const pendingHooks = useRef<AutomationHookEvent[]>([])

  /** Roda os eventos na fila; o de uma automação que ainda está rodando espera ela terminar. */
  const drainHooks = useCallback(() => {
    const current = settingsRef.current
    const waiting: AutomationHookEvent[] = []
    const started = new Set<string>()
    for (const event of pendingHooks.current) {
      const automation = current?.automations?.find((item) => item.id === event.automationId)
      if (!automation || automation.enabled === false || !automation.prompt.trim()) continue
      if (automation.kind === 'dev' && !automation.folder) continue
      if (started.has(automation.id) || automationRunning(automation.id)) {
        waiting.push(event)
        continue
      }
      started.add(automation.id)
      const label = HOOK_SOURCES.find((item) => item.source === event.source)?.label ?? event.source
      void runAutomation(automation, event.triggerId, `--- Evento ${label} ---\n${event.summary}`)
    }
    pendingHooks.current = waiting
  }, [runAutomation])

  useEffect(() => {
    return window.api.onAutomationHook((event) => {
      pendingHooks.current = [...pendingHooks.current, event].slice(-8)
      drainHooks()
    })
  }, [drainHooks])

  useEffect(() => {
    drainHooks()
  }, [running, drainHooks])

  /** Troca o modelo de uma conversa (a da tela por padrão). Vira também o padrão das conversas novas. */
  const changeProvider = useCallback(
    (value: string, conversationId: string | null = activeIdRef.current) => {
      if (!settings) return
      const agent = parseCliChoice(value)
      const model = parseCliModel(value)
      const current = conversationsRef.current.find((c) => c.id === conversationId)
      if (current) {
        const updated = conversationsRef.current.map((c) =>
          c.id === current.id
            ? {
                ...c,
                cliAgent: agent ?? undefined,
                cliModel: (agent && model) || undefined,
                ...(agent ? {} : { modelChoice: value })
              }
            : c
        )
        conversationsRef.current = updated
        setConversations(updated)
      }
      // o painel direito troca só a própria conversa; o padrão do app segue o painel esquerdo
      if (conversationId !== activeIdRef.current) return
      setDraftAgent(agent)
      setDraftModel(agent ? model : null)
      if (agent) localStorage.setItem(DRAFT_AGENT_KEY, cliChoiceValue(agent, model))
      else localStorage.removeItem(DRAFT_AGENT_KEY)
      if (agent) return
      // vira também a escolha padrão das próximas conversas
      const choice = parseModelChoice(value)
      const next = {
        ...settings,
        activeProviderId: choice.flowId ? settings.activeProviderId : choice.providerId,
        activeFlowId: choice.flowId
      }
      setSettings(next)
      void window.api.saveSettings(next).then(setMcpStatus)
    },
    [settings]
  )

  // ---------- modo dividido ----------
  const secondary = splitOn && section === 'chats' ? (conversations.find((c) => c.id === secondaryId) ?? null) : null
  const splitVisible = splitOn && section === 'chats'
  visibleIdsRef.current = [activeId, splitVisible ? secondaryId : null].filter((id): id is string => Boolean(id))
  modeForRef.current = (conversationId) => modeOf(conversationsRef.current.find((c) => c.id === conversationId))
  const secondaryMode = modeOf(secondary)

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_KEY, JSON.stringify({ on: splitOn, secondaryId, ratio: splitRatio }))
    } catch {
      // sem armazenamento o modo dividido vale só nesta janela
    }
  }, [splitOn, secondaryId, splitRatio])

  // a mesma conversa não fica nos dois lados: se a da direita vier para a esquerda, a antiga vai para a direita
  const previousActive = useRef(activeId)
  useEffect(() => {
    if (splitOn && activeId && activeId === secondaryId) {
      const previous = previousActive.current
      // a aba anterior só vai para a direita se ainda estiver aberta (fechar uma aba não a traz de volta)
      setSecondaryId(previous && previous !== activeId && openTabIds.includes(previous) ? previous : null)
    }
    previousActive.current = activeId
  }, [activeId, secondaryId, splitOn, openTabIds])

  // conversa apagada some do painel direito (o painel fica pedindo outra)
  useEffect(() => {
    if (secondaryId && conversations.length > 0 && !conversations.some((c) => c.id === secondaryId)) setSecondaryId(null)
  }, [conversations, secondaryId])

  const focusPane = useCallback((pane: 'left' | 'right') => {
    setFocusedPane(pane)
    requestAnimationFrame(() => (pane === 'left' ? composerRef : secondaryComposerRef).current?.focus())
  }, [])

  const toggleSplit = useCallback(() => {
    if (splitOn) {
      // sair não perde nada: a sessão da direita continua aberta numa aba (e rodando, se estava)
      if (secondaryId) setOpenTabIds((prev) => (prev.includes(secondaryId) ? prev : [...prev, secondaryId]))
      setSplitOn(false)
      setFocusedPane('left')
      return
    }
    setSection('chats')
    const current = activeIdRef.current
    const keep = secondaryId && secondaryId !== current && conversationsRef.current.some((c) => c.id === secondaryId)
    if (!keep) {
      const folder = conversationsRef.current.find((c) => c.id === current)?.folder
      const others = [...conversationsRef.current]
        .filter((c) => c.id !== current)
        .sort((a, b) => b.updatedAt - a.updatedAt)
      // de preferência, outro projeto
      const pick = others.find((c) => c.folder && c.folder !== folder) ?? others[0]
      setSecondaryId(pick?.id ?? null)
    }
    setSplitOn(true)
    focusPane('right')
  }, [splitOn, secondaryId, focusPane])

  const openInSecondary = useCallback(
    (id: string) => {
      if (id === activeIdRef.current) {
        focusPane('left')
        return
      }
      setSecondaryId(id)
      setFocusedPane('right')
    },
    [focusPane]
  )

  const swapPanes = useCallback(() => {
    const left = activeIdRef.current
    if (!secondaryId) return
    selectConversation(secondaryId, false)
    setSecondaryId(left)
    const leftText = composerText.get()
    setInput(secondaryInput)
    setSecondaryInput(leftText)
  }, [secondaryId, selectConversation, secondaryInput, composerText, setInput])

  const closeLeftPane = useCallback(() => {
    if (secondaryId) {
      selectConversation(secondaryId, false)
      setInput(secondaryInput)
      setSecondaryInput('')
    }
    setSplitOn(false)
    setFocusedPane('left')
  }, [secondaryId, selectConversation, secondaryInput])

  const sendSecondary = useCallback(() => {
    const text = secondaryInput.trim()
    if (!secondaryId || !text) return
    if (sendToConversation(secondaryId, { text, titleSource: text, mode: secondaryMode })) setSecondaryInput('')
  }, [secondaryId, secondaryInput, secondaryMode, sendToConversation])

  const changeEffortIn = useCallback((conversationId: string, effort: string) => {
    const updated = conversationsRef.current.map((c) => (c.id === conversationId ? { ...c, cliEffort: effort || undefined } : c))
    conversationsRef.current = updated
    setConversations(updated)
  }, [])

  // atalhos: ⌘\ divide/junta, ⌘⇧\ troca os lados, ⌘⌥←/→ passa o foco
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.code === 'Backslash' && !event.altKey) {
        event.preventDefault()
        if (event.shiftKey) {
          if (splitOn) swapPanes()
        } else toggleSplit()
        return
      }
      if (splitOn && event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault()
        focusPane(event.key === 'ArrowLeft' ? 'left' : 'right')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [splitOn, swapPanes, toggleSplit, focusPane])

  const startSplitResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const left = chatColumnRef.current
    const right = event.currentTarget.nextElementSibling as HTMLElement | null
    if (!left || !right) return
    event.preventDefault()
    const start = left.getBoundingClientRect().left
    const total = right.getBoundingClientRect().right - start
    const move = (ev: PointerEvent): void => {
      const next = clampRatio((ev.clientX - start) / total)
      setSplitRatio(next)
    }
    const stopResize = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stopResize)
      document.body.classList.remove('docs-resizing')
    }
    document.body.classList.add('docs-resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stopResize)
  }

  const secondaryAgent: CliAgentId | null = secondary?.cliAgent ?? null
  const secondaryCliModel =
    secondaryAgent && secondary?.cliModel ? parseCliModel(cliChoiceValue(secondaryAgent, secondary.cliModel)) : null
  const secondaryChoice = parseModelChoice(conversationModelChoice(secondary, settings))
  const secondaryFlow = secondaryChoice.flowId
    ? ((settings?.flows ?? []).find((item) => item.id === secondaryChoice.flowId) ?? null)
    : null
  const secondaryModelLabel = secondaryAgent
    ? cliAgentLabel(secondaryAgent, secondaryCliModel)
    : secondaryFlow
      ? secondaryFlow.name.trim() || 'Orquestração sem nome'
      : (settings?.providers.find((p) => p.id === (secondaryChoice.providerId ?? settings.activeProviderId))?.name ?? 'Modelo')

  const activeAgent: CliAgentId | null = active ? (active.cliAgent ?? null) : draftAgent
  const storedCliModel = activeAgent ? (active ? (active.cliModel ?? null) : draftModel) : null
  // escolhas antigas guardavam só o apelido ('opus'): mostra a versão correspondente
  const activeCliModel: string | null =
    activeAgent && storedCliModel ? parseCliModel(cliChoiceValue(activeAgent, storedCliModel)) : null
  const effortOptions = activeAgent ? (CLI_AGENT_EFFORTS[activeAgent] ?? []) : []
  const activeCliEffort = normalizeCliEffort(activeAgent, active ? active.cliEffort : draftEffort)
  const changeEffort = (effort: string): void => {
    const value = effort || undefined
    if (active) {
      const updated = conversationsRef.current.map((c) => (c.id === active.id ? { ...c, cliEffort: value } : c))
      conversationsRef.current = updated
      setConversations(updated)
    }
    setDraftEffort(value ?? null)
    if (value) localStorage.setItem(DRAFT_EFFORT_KEY, value)
    else localStorage.removeItem(DRAFT_EFFORT_KEY)
  }
  const activeChoice = parseModelChoice(conversationModelChoice(active, settings))
  const modelValue = activeAgent
    ? cliChoiceValue(activeAgent, activeCliModel)
    : conversationModelChoice(active, settings)
  const agentStage = agentTerminal
  const exitAgentTerminal = (): void => {
    // com o login feito, o chat já abre falando com esse agente
    if (agentTerminal && agentLogged) changeProvider(`${CLI_PREFIX}${agentTerminal}`)
    setAgentTerminal(null)
    setAgentAuthRequest(null)
  }
  const activeProvider =
    settings?.providers.find((p) => p.id === (activeChoice.providerId ?? settings.activeProviderId)) ??
    settings?.providers.find((p) => p.id === settings.activeProviderId)
  const activeFlow = activeChoice.flowId
    ? ((settings?.flows ?? []).find((item) => item.id === activeChoice.flowId) ?? null)
    : null
  const answererName = activeAgent
    ? cliAgentLabel(activeAgent, activeCliModel)
    : (activeProvider?.name ?? 'seu modelo')
  const modelMenuLabel = activeAgent
    ? cliAgentLabel(activeAgent, activeCliModel)
    : activeFlow
    ? activeFlow.name.trim() || 'Orquestração sem nome'
    : activeProvider?.name || 'Modelo'
  const messages = active?.messages ?? []
  const activeWaitingModel = isWaitingForModel(messages, busy)
  const activeCompacting = activeId !== null && compactingIds.includes(activeId)
  const activeResuming = activeId !== null && resumingIds.includes(activeId)
  const lastMsg = messages[messages.length - 1]

  const quickReplies = useMemo(
    () => (lastMsg && lastMsg.kind === 'assistant' && !lastMsg.streaming ? replySuggestions(lastMsg.content) : []),
    [lastMsg]
  )
  const activeReply = replyTo && replyTo.conversationId === activeId ? replyTo : null
  const replyToMessage = useCallback(
    (messageId: string, excerpt: string) => {
      const conversationId = activeIdRef.current
      if (!conversationId) return
      setReplyTo({ conversationId, messageId, excerpt: clipExcerpt(excerpt) })
      window.getSelection()?.removeAllRanges()
      requestAnimationFrame(() => composerRef.current?.focus())
    },
    []
  )
  const lastMsgSig = lastMsg
    ? lastMsg.kind === 'assistant'
      ? `${lastMsg.id}:${lastMsg.content.length}:${lastMsg.streaming}:${lastMsg.simplified?.length ?? 0}`
      : lastMsg.kind === 'tool' || lastMsg.kind === 'agent'
        ? `${lastMsg.id}:${lastMsg.status}`
        : lastMsg.id
    : ''

  const followChat = chatScroll.follow
  useEffect(() => {
    followChat()
  }, [followChat, activeId, messages.length, lastMsgSig, activeWaitingModel, activeCompacting, activeResuming])

  const documentsOpen = section === 'chats' && workbenchOpen

  const startDocsResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = docsWidthRef.current
    const move = (ev: PointerEvent): void => {
      const max = Math.max(280, window.innerWidth - 68 - 360)
      const next = Math.min(Math.max(280, startWidth + ev.clientX - startX), max)
      docsWidthRef.current = next
      setDocsWidth(next)
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      document.body.classList.remove('docs-resizing')
      try {
        localStorage.setItem(DOCS_WIDTH_KEY, String(Math.round(docsWidthRef.current)))
      } catch {
        // a largura escolhida só não fica gravada
      }
    }
    document.body.classList.add('docs-resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  if (session === undefined) {
    return <div className="login-screen">Carregando…</div>
  }

  if (session === null) {
    return (
      <LoginScreen
        serverUrl={settings?.openWebUi?.url ?? ''}
        onLoggedIn={(s) => setSession(s)}
      />
    )
  }

  return (
    <div className="app">
      <TeamWatchView />
      <div className="app-body">
      {settings && (
        <Sidebar
          settings={settings}
          conversations={conversations}
          activeId={activeId}
          generatingIds={Object.keys(running)}
          secondaryId={splitVisible ? secondaryId : null}
          runningTerminals={runningTerminals}
          remoteChats={remoteChats}
          onImportRemote={(remote) => void importRemoteChat(remote)}
          onSelect={(id) => {
            if (splitVisible && focusedPane === 'right') openInSecondary(id)
            else selectConversation(id, true)
          }}
          onNew={() => {
            setSection('chats')
            setComposerDestination('model')
            setAgentTerminal(null)
            setAgentAuthRequest(null)
            void startNewConversation()
          }}
          onNewInFolder={(folder) => {
            setComposerDestination('model')
            setAgentTerminal(null)
            setAgentAuthRequest(null)
            createConversation(folderKey(folder))
          }}
          onDelete={deleteConversation}
          onRename={renameConversation}
          onOpenSettings={() => setSettingsOpen(true)}
          section={section}
          onSectionChange={setSection}
          documentsOpen={documentsOpen}
        />
      )}

      <main
        className={`main${documentsOpen ? ' docs-on-left' : ''}${splitVisible ? ' split-on' : ''}`}
        style={documentsOpen ? ({ '--docs-width': `${docsWidth}px` } as CSSProperties) : undefined}
      >
        {documentsOpen && (
          <div
            className="docs-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-valuenow={docsWidth}
            aria-label="Arrastar para mudar a largura do painel"
            onPointerDown={startDocsResize}
          />
        )}
        <div
          ref={chatColumnRef}
          className={`chat-column${splitVisible && focusedPane === 'left' ? ' pane-focused' : ''}`}
          style={splitVisible ? { flex: `${splitRatio} 1 0` } : undefined}
          onMouseDownCapture={splitVisible ? () => setFocusedPane('left') : undefined}
          onFocusCapture={splitVisible ? () => setFocusedPane('left') : undefined}
        >
        {section === 'bots' && settings && (
          <nav className="bots-inner-tabs auto-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={botsTab === 'chat'}
              className={botsTab === 'chat' ? 'active' : ''}
              onClick={() => setBotsTab('chat')}
            >
              <Bot size={14} /> Bots
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={botsTab === 'automations'}
              className={botsTab === 'automations' ? 'active' : ''}
              onClick={() => setBotsTab('automations')}
            >
              <Clock size={14} /> Automatização
            </button>
          </nav>
        )}
        {section === 'bots' && botsTab === 'chat' && settings ? (
          <BotsPanel
            config={settings.bots}
            onOpenSettings={() => {
              setSettingsTab('bots')
              setSettingsOpen(true)
            }}
          />
        ) : section === 'plugins' && settings ? (
          <PluginsPanel
            config={settings.plugins ?? { serverUrl: '', installed: [] }}
            onSaveConfig={(plugins) => persistSettings({ ...settings, plugins })}
          />
        ) : section === 'computers' ? (
          <RemoteComputersPanel />
        ) : section === 'miniapps' ? (
          <MiniAppsPanel
            folder={active?.folder ?? null}
            openId={miniAppId}
            onOpenChange={setMiniAppId}
            draft={miniAppDraft}
            onDraftDone={() => setMiniAppDraft(null)}
          />
        ) : section === 'design' ? (
          <DesignPanel
            designs={designs}
            activeId={designId}
            busy={designBusy}
            status={designStatus}
            onOpen={(id) => {
              setDesignId(id)
              setDesignStatus('')
            }}
            onCreate={createDesign}
            onDelete={(id) => {
              persistDesignsRef.current(designsRef.current.filter((item) => item.id !== id))
              if (designId === id) setDesignId(null)
            }}
            onRename={(id, title) => {
              persistDesignsRef.current(
                designsRef.current.map((item) => (item.id === id ? { ...item, title, updatedAt: Date.now() } : item))
              )
            }}
            onPatch={(id, frames) => {
              persistDesignsRef.current(
                designsRef.current.map((item) =>
                  item.id === id ? { ...item, frames, updatedAt: Date.now() } : item
                )
              )
            }}
            onAsk={(id, prompt) => askDesign(id, prompt)}
            onPickFolder={(id) => {
              void window.api.pickFolder().then((folder) => {
                if (!folder) return
                persistDesignsRef.current(
                  designsRef.current.map((item) =>
                    item.id === id ? { ...item, folder: folderKey(folder), updatedAt: Date.now() } : item
                  )
                )
              })
            }}
            onStop={stopDesign}
          />
        ) : section === 'bots' && botsTab === 'automations' && settings ? (
          <AutomationsPanel
            automations={settings.automations ?? []}
            providers={settings.providers}
            flows={settings.flows ?? []}
            agents={cliUsage}
            activeProviderId={settings.activeProviderId}
            activeFlowId={settings.activeFlowId}
            mcpStatus={mcpStatus}
            userName={session.user.name}
            hookPort={hookPort}
            tunnelUrl={tunnelUrl}
            tunnelBusy={tunnelBusy}
            tunnelMessage={tunnelMessage}
            onToggleTunnel={() => {
              if (tunnelBusy) return
              setTunnelBusy(true)
              setTunnelMessage('')
              const task = tunnelUrl
                ? window.api.tunnelStop().then(() => null)
                : window.api.tunnelStart().then((result) => {
                    if (result.error) setTunnelMessage(result.error)
                    return result.url
                  })
              void task.then((url) => setTunnelUrl(url)).finally(() => setTunnelBusy(false))
            }}
            runningIds={(settings.automations ?? []).filter((item) => automationRunning(item.id)).map((item) => item.id)}
            onSave={(automation) => {
              const next = {
                ...automation,
                ...(automation.folder ? { folder: folderKey(automation.folder) } : {})
              }
              const list = settings.automations ?? []
              saveAutomations(
                list.some((item) => item.id === next.id)
                  ? list.map((item) => (item.id === next.id ? next : item))
                  : [next, ...list]
              )
            }}
            onDelete={(id) => saveAutomations((settings.automations ?? []).filter((item) => item.id !== id))}
            onRun={(item) => void runAutomation(item)}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        ) : active && (
          <div className="chat-header">
            <div className="chat-header-side">
                <button
                  className={`folder-chip ${workbenchOpen ? 'active' : ''}`}
                  title="Alterações, artefatos e navegador"
                  onClick={() => {
                    if (workbenchOpen) {
                      setWorkbenchOpen(false)
                      return
                    }
                    setWorkbenchTab('files')
                    setWorkbenchOpen(true)
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <PanelLeft size={14} /> Painel
                    {(activeId ? fileChanges[activeId]?.length ?? 0 : 0) > 0 && (
                      <span className="panel-count">{fileChanges[activeId!].length}</span>
                    )}
                  </span>
                </button>
            </div>
            <div className="chat-tabstrip" role="tablist">
              <div className="chat-tabs">
              {openTabIds
                .map((id) => conversations.find((item) => item.id === id))
                .filter((item): item is Conversation => Boolean(item))
                .map((item) => (
                  <div
                    key={item.id}
                    role="tab"
                    aria-selected={item.id === active.id}
                    className={`chat-tab ${item.id === active.id ? 'active' : ''}`}
                    title={item.folder ? `${item.title}\n${item.folder}` : item.title}
                    onClick={() => selectConversation(item.id, false)}
                  >
                    {item.cliTarget === 'shell' ? <TerminalSquare size={13} /> : <Sparkles size={13} />}
                    <span className="chat-tab-title">{item.title}</span>
                    <span
                      className="chat-tab-close"
                      role="button"
                      aria-label={`Fechar ${item.title}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        closeChatTab(item.id)
                      }}
                    >
                      <X size={12} />
                    </span>
                  </div>
                ))}
              </div>
              <div className="chat-tab-add-wrap" onMouseDown={(event) => event.stopPropagation()}>
                <button
                  type="button"
                  className="chat-tab-add"
                  title="Nova conversa numa worktree ou em handoff"
                  aria-expanded={agentMenuOpen}
                  onClick={() => setAgentMenuOpen((open) => !open)}
                >
                  <Plus size={14} />
                </button>
                {agentMenuOpen && (
                  <div className="chat-tab-menu" role="menu">
                    <div className="chat-tab-menu-modes" role="radiogroup" aria-label="Onde abrir a conversa">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={newTabMode === 'worktree'}
                        className={newTabMode === 'worktree' ? 'active' : ''}
                        onClick={() => chooseNewTabMode('worktree')}
                      >
                        Nova worktree
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={newTabMode === 'handoff'}
                        className={newTabMode === 'handoff' ? 'active' : ''}
                        onClick={() => chooseNewTabMode('handoff')}
                      >
                        Handoff
                      </button>
                    </div>
                    <p className="chat-tab-menu-hint">
                      {newTabMode === 'worktree'
                        ? 'Conversa vazia numa worktree e branch novas.'
                        : 'Continua esta conversa, com o histórico, na mesma pasta e branch.'}
                    </p>
                    <button type="button" onClick={() => void newAgentTab('same', newTabMode)}>
                      Mesmo agente
                    </button>
                    {NEW_TAB_AGENTS.map((agentId) => {
                      const profiles = cliProfilesFor(agentId, settings?.terminal)
                      if (profiles.length === 0) {
                        return (
                          <button key={agentId} type="button" onClick={() => void newAgentTab(agentId, newTabMode)}>
                            {CLI_AGENT_LABEL[agentId]}
                          </button>
                        )
                      }
                      const globalProfileId = activeCliProfile(agentId, settings?.terminal)?.id ?? null
                      return (
                        <div key={agentId} className="chat-tab-menu-agent">
                          <span className="chat-tab-menu-agent-name">{CLI_AGENT_LABEL[agentId]}</span>
                          <div className="chat-tab-menu-accounts" role="group" aria-label={`Conta do ${CLI_AGENT_LABEL[agentId]}`}>
                            <button
                              type="button"
                              className={globalProfileId === null ? 'current' : ''}
                              title="Conta padrão do sistema"
                              onClick={() => void newAgentTab(agentId, newTabMode, null)}
                            >
                              Padrão
                            </button>
                            {profiles.map((profile) => (
                              <button
                                key={profile.id}
                                type="button"
                                className={globalProfileId === profile.id ? 'current' : ''}
                                title={profile.account || profile.name}
                                onClick={() => void newAgentTab(agentId, newTabMode, profile.id)}
                              >
                                {profile.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                    <button type="button" onClick={() => void newAgentTab('shell', newTabMode)}>
                      Shell
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="chat-header-actions">
              {activeKind === 'dev' && mode === 'auto' && <AutoModeBadge onClick={() => setMode('ask')} />}
              {splitVisible && <PaneStatusBadge status={paneStatus(active, busy)} />}
              <button
                type="button"
                className={`folder-chip split-toggle ${splitVisible ? 'active' : ''}`}
                title={splitVisible ? 'Voltar a uma tela só (⌘\\)' : 'Dividir a tela com outra sessão (⌘\\)'}
                aria-pressed={splitVisible}
                onClick={toggleSplit}
              >
                <Columns2 size={14} />
              </button>
              {splitVisible && (
                <button type="button" className="folder-chip" title="Fechar este painel (a outra sessão fica em tela cheia)" onClick={closeLeftPane}>
                  <X size={14} />
                </button>
              )}
              {!activeAgent && activeFlow && (
                <span className="team-path" title="A orquestração escolhida na lista de modelos">
                  Orquestração · {activeFlow.name.trim() || 'Orquestração sem nome'}
                </span>
              )}
            {activeKind === 'dev' && <DeviceMenu folder={active.folder ?? null} />}
            {activeKind === 'dev' && active.folder && (
              <button
                className="folder-chip"
                title="Instruções e skills do projeto (.osvacode)"
                onClick={() => setProjectPanelOpen(true)}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <NotebookPen size={14} /> Projeto
                </span>
              </button>
            )}
            </div>
          </div>
        )}
        {section === 'chats' && <TeamChatStrip onOpen={openTeamSettings} />}
        {section === 'chats' && <TeamWatchBar />}
        {section === 'chats' && (
        <>
        {agentStage ? (
          <div className="chat-terminal-stage">
            <div className="agent-login-bar">
              <span>
                {(() => {
                  const profile = activeCliProfile(agentStage, settings?.terminal)
                  const profileSuffix = profile ? ` (${profile.name})` : ''
                  const accountSuffix = agentAuthAccount ? ` · ${agentAuthAccount}` : ''
                  return agentLogged
                    ? `Login no ${CLI_AGENT_LABEL[agentStage]}${profileSuffix} feito${accountSuffix}. Continue no terminal ou passe para o chat.`
                    : `Faça o login no ${CLI_AGENT_LABEL[agentStage]}${profileSuffix} abaixo. Depois, se quiser, passe para o chat.`
                })()}
              </span>
              <button type="button" onClick={exitAgentTerminal}>
                Ir para o chat
              </button>
            </div>
            <IntegratedTerminal
              conversationKey="__login__"
              target={agentStage}
              onTargetChange={(next) => {
                setAgentAuthRequest(null)
                if (next !== 'shell') {
                  setAgentTerminal(next)
                  return
                }
                setAgentTerminal(null)
                setTerminalTarget('shell')
                setComposerDestination('shell')
              }}
              hideInputBar
              login
              authAction={agentAuthRequest}
              terminalConfig={settings?.terminal}
              onTerminalConfigChange={syncTerminalConfig}
              onOpenTerminalSettings={() => {
                setSettingsTab('terminal')
                setSettingsOpen(true)
              }}
            />
          </div>
        ) : composerDestination !== 'model' ? (
          <div className="chat-terminal-stage">
            <IntegratedTerminal
              conversationKey={workbenchKey}
              folder={active?.folder ?? null}
              target={composerDestination}
              onTargetChange={(next) => {
                if (next === 'shell') {
                  setTerminalTarget(next)
                  return
                }
                setComposerDestination('model')
                setAgentAuthRequest(null)
                setAgentTerminal(next)
              }}
              hideInputBar
              onExitToChat={() => setComposerDestination('model')}
              permissionMode={activeKind === 'dev' ? mode : undefined}
              terminalConfig={settings?.terminal}
              onTerminalConfigChange={syncTerminalConfig}
              onOpenTerminalSettings={() => {
                setSettingsTab('terminal')
                setSettingsOpen(true)
              }}
            />
          </div>
        ) : (
        <div
          className="chat"
          ref={chatScroll.ref}
          onScroll={chatScroll.onScroll}
        >
          {messages.length === 0 && (
            <div className="empty-state">
              <div className="empty-brand">
                <BrandIcon size={58} className="empty-brand-icon" />
              </div>
              <h1>Olá, {session.user.name.split(' ')[0] || 'você'}</h1>
              {active ? (
                activeKind === 'dev' ? (
                  <>
                    <p>
                      Pasta <strong>{active.folder ? folderLabel(active.folder) : 'sem pasta'}</strong>{' '}
                      pronta. Converse com <strong>{answererName}</strong> — ele
                      pode ler e escrever arquivos em <code>{shortPath(active.folder ?? '')}</code>.
                    </p>
                    <p className="hint">
                      As respostas chegam em tempo real. Alterações, artefatos e o navegador ficam no painel à direita.
                    </p>
                  </>
                ) : (
                  <>
                    <p>
                      Conversa antiga, sem pasta de trabalho. Fale com <strong>{answererName}</strong> ou
                      defina uma pasta para ele poder ler e editar arquivos.
                    </p>
                    <p className="hint">
                      As respostas chegam em tempo real. Artefatos e o navegador ficam no painel à direita.
                    </p>
                  </>
                )
              ) : (
                <>
                  <p>
                    Clique em <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Plus size={14} /> Nova conversa</strong> no menu lateral
                    e escolha a pasta. O agente ganha ferramentas para ler e editar os arquivos dela.
                  </p>
                  <p className="hint">
                    Dica: escolha Claude, Cursor, Copilot, Gemini ou OpenCode na lista de modelos, ou adicione modelos e servidores MCP em <em style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Settings size={14} /> Configurações</em>.
                  </p>
                  <div className="empty-terminal-actions">
                    <button
                      type="button"
                      className="folder-chip"
                      onClick={() => {
                        changeProvider('cli:claude')
                      }}
                    >
                      <Sparkles size={14} /> Conversar com Claude
                    </button>
                    <button
                      type="button"
                      className="folder-chip"
                      onClick={() => {
                        changeProvider('cli:opencode')
                      }}
                    >
                      <Sparkles size={14} /> Conversar com OpenCode
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {(() => {
            const last = messages[messages.length - 1]
            const activeRunStartedAt = activeId ? runningSince[activeId] : undefined
            if (messages.length === 0 && !activeWaitingModel && !activeCompacting && !activeResuming) {
              return null
            }
            const turnHeader = (
              <div className="turn-head">
                <span className="turn-avatar">
                  <BrandIcon size={15} variant="glyph" />
                </span>
                <span className="turn-author">{answererName}</span>
              </div>
            )
            const items = groupChatItems(messages)
            return (
              <div className="chat-thread" onContextMenu={(event) => chatPathContextMenu(event, active?.folder)}>
                {items.map((item, index) => {
                  const prev = index > 0 ? items[index - 1] : null
                  const startsAssistantTurn =
                    (item.kind === 'assistant' ||
                      item.kind === 'tool' ||
                      item.kind === 'tool-group' ||
                      item.kind === 'agent') &&
                    (!prev || prev.kind === 'user' || prev.kind === 'compact')
                  let node: JSX.Element
                  switch (item.kind) {
                    case 'tool-group':
                      node = <ToolActivityGroup tools={item.tools} />
                      break
                    case 'tool':
                      node = <ToolCallCard message={item} onRespond={respondPermission} />
                      break
                    case 'agent':
                      node = <AgentCard message={item} />
                      break
                    case 'compact':
                      node = <CompactMarker message={item} />
                      break
                    case 'error':
                      node = (
                        <ErrorBubble
                          message={item.content}
                          resumable={item.resumable}
                          onLogin={
                            item.loginAgent
                              ? () => {
                                  setAgentAuthRequest(null)
                                  setAgentTerminal(item.loginAgent ?? null)
                                }
                              : undefined
                          }
                          canRetry={!busy}
                          onRetry={retry}
                        />
                      )
                      break
                    default:
                      node = (
                        <>
                          <MessageView
                            message={item}
                            collapseCode={activeKind === 'dev'}
                            onSimplify={simplify}
                            onOpenArtifact={openArtifact}
                            busy={busy}
                            onFork={forkFrom}
                            onRerun={rerunFrom}
                            onEdit={editAndResend}
                            onReply={replyToMessage}
                          />
                          {item.kind === 'assistant' &&
                            item.plan &&
                            !item.streaming &&
                            item === messages[messages.length - 1] && (
                              <PlanApproval
                                defaultMode={settings?.defaultPermissionMode ?? 'acceptEdits'}
                                disabled={busy}
                                onApprove={approvePlan}
                              />
                            )}
                        </>
                      )
                  }
                  return (
                    <Fragment key={item.id}>
                      {startsAssistantTurn && turnHeader}
                      {node}
                    </Fragment>
                  )
                })}
                {activeWaitingModel && (
                  <>
                    {last?.kind === 'user' && turnHeader}
                    <ThinkingIndicator label="Pensando…" startedAt={activeRunStartedAt} />
                  </>
                )}
                {activeCompacting && <ThinkingIndicator label="Compactando o contexto…" startedAt={activeRunStartedAt} />}
                {activeResuming && (
                  <ThinkingIndicator label="Conexão caiu — retomando automaticamente…" tone="reconnecting" />
                )}
              </div>
            )
          })()}
        </div>
        )}

        <footer className="composer-area" hidden={agentStage !== null}>
          {section === 'chats' && <TeamChatCards folder={active?.folder ?? null} onOpen={openTeamSettings} />}
          {(() => {
            const changes = activeId ? fileChanges[activeId] ?? [] : []
            const additions = changes.reduce((sum, change) => sum + change.additions, 0)
            const deletions = changes.reduce((sum, change) => sum + change.deletions, 0)
            const activeTermId =
              composerDestination !== 'model'
                ? terminalSessionId(workbenchKey, composerDestination)
                : null
            const showChips =
              Boolean(activeTermId) ||
              (Boolean(linkedArtifact) && composerDestination === 'model') ||
              attachments.length > 0 ||
              changes.length > 0 ||
              (activeKind === 'dev' && !active?.folder)
            if (!showChips) return null
            return (
              <div className="composer-chips">
                {activeTermId && (
                  <>
                    <button
                      type="button"
                      className="composer-chip"
                      title="Enviar Enter"
                      onClick={() => void window.api.terminalWrite(activeTermId, '\r')}
                    >
                      Enter ↵
                    </button>
                    <button
                      type="button"
                      className="composer-chip"
                      title="Enviar Esc"
                      onClick={() => void window.api.terminalWrite(activeTermId, '\x1b')}
                    >
                      Esc
                    </button>
                    <button
                      type="button"
                      className="composer-chip"
                      title="Enviar Ctrl+C"
                      onClick={() => void window.api.terminalWrite(activeTermId, '\x03')}
                    >
                      Ctrl+C
                    </button>
                    <button
                      type="button"
                      className="composer-chip"
                      title="Confirmar (y + Enter)"
                      onClick={() => void window.api.terminalSendLine(activeTermId, 'y')}
                    >
                      Sim (y)
                    </button>
                    <button
                      type="button"
                      className="composer-chip"
                      title="Recusar (n + Enter)"
                      onClick={() => void window.api.terminalSendLine(activeTermId, 'n')}
                    >
                      Não (n)
                    </button>
                  </>
                )}
                {activeKind === 'dev' && !active?.folder && (
                  <button type="button" className="composer-chip warn" onClick={() => void changeActiveFolder()}>
                    <AlertTriangle size={13} /> Definir pasta
                  </button>
                )}
                {changes.length > 0 && (
                  <button
                    type="button"
                    className="composer-chip"
                    onClick={() => {
                      setWorkbenchTab('changes')
                      setWorkbenchOpen(true)
                    }}
                  >
                    Alterações
                    <span className="add">+{additions}</span>
                    <span className="del">-{deletions}</span>
                  </button>
                )}
                {linkedArtifact && composerDestination === 'model' && (
                  <span
                    className="composer-chip artifact-chip"
                    title="A próxima mensagem altera este artefato. Clique no x para conversar sem ele."
                  >
                    <button type="button" className="artifact-chip-open" onClick={() => showArtifact(linkedArtifact.id)}>
                      ✎ Alterando “{linkedArtifact.title}” v{linkedArtifact.current + 1}
                    </button>
                    <button type="button" title="Não enviar o artefato" onClick={() => setArtifactChatLinked(false)}>
                      <X size={12} />
                    </button>
                  </span>
                )}
                {attachments.map((file) => (
                  <AttachmentChip
                    key={file.id}
                    name={file.name}
                    imageUrl={file.kind === 'image' ? file.dataUrl : undefined}
                    onRemove={() => setAttachments((prev) => prev.filter((item) => item.id !== file.id))}
                  />
                ))}
              </div>
            )
          })()}

          {composerDestination === 'model' && activeReply && (
            <div className="composer-reply">
              <button
                type="button"
                className="composer-reply-quote"
                title="Ir até a resposta citada"
                onClick={() => {
                  const target = document.querySelector(`[data-message-id="${CSS.escape(activeReply.messageId)}"]`)
                  target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                  target?.classList.add('reply-flash')
                  window.setTimeout(() => target?.classList.remove('reply-flash'), 1200)
                }}
              >
                <Reply size={13} />
                <span className="composer-reply-label">Respondendo a</span>
                <span className="composer-reply-text">{activeReply.excerpt}</span>
              </button>
              <button type="button" className="composer-reply-close" title="Cancelar resposta" onClick={() => setReplyTo(null)}>
                <X size={12} />
              </button>
            </div>
          )}
          {composerDestination === 'model' && !busy && inputEmpty && quickReplies.length > 0 && (
            <div className="quick-replies" role="list" aria-label="Sugestões de resposta">
              {quickReplies.map((suggestion, index) => (
                <button
                  key={suggestion.label}
                  type="button"
                  role="listitem"
                  className="quick-reply"
                  title={`${suggestion.message}\n\nClique para enviar · Shift+clique para editar antes`}
                  onClick={(event) => {
                    if (event.shiftKey) {
                      setInput(suggestion.message)
                      requestAnimationFrame(() => composerRef.current?.focus())
                      return
                    }
                    void sendText(suggestion.message)
                  }}
                >
                  {index === 0 && <kbd>Tab</kbd>}
                  <span className="quick-reply-text">{suggestion.label}</span>
                </button>
              ))}
            </div>
          )}

          {dictation.state.status !== 'idle' && (
            <div
              className={`composer-dictation ${dictation.state.status === 'error' ? 'error' : ''}`}
              role={dictation.state.status === 'error' ? 'alert' : 'status'}
            >
              <Mic size={13} />
              <span className="composer-dictation-text">
                {dictation.state.status === 'recording'
                  ? 'Gravando… clique no microfone para parar e transcrever.'
                  : dictation.state.status === 'transcribing'
                    ? `${dictation.state.label}${dictation.state.progress != null ? ` ${Math.round(dictation.state.progress * 100)}%` : ''}`
                    : dictation.state.message}
              </span>
              {dictation.state.status === 'error' && (
                <button type="button" title="Fechar" onClick={dictation.dismissError}>
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          <div className={`composer ${terminalModeActive ? 'terminal-target-active' : ''}`}>
            {slashOpen && (
              <SlashMenu
                items={slashItems}
                selectedIndex={Math.min(slashIndex, slashItems.length - 1)}
                onHover={setSlashIndex}
                onPick={pickSlashCommand}
              />
            )}
            <div className="composer-add" ref={addRef}>
              <button
                type="button"
                className={`composer-icon-btn ${addOpen ? 'open' : ''}`}
                title="Adicionar"
                onClick={() => setAddOpen((open) => !open)}
                disabled={!composerEnabled || busy}
              >
                <Plus size={16} />
              </button>
              {addOpen && (
                <div className="composer-add-menu" role="menu">
                  <button type="button" onClick={() => void addAttachment('image')}>
                    <Image size={15} /> Imagem
                  </button>
                  <button type="button" onClick={() => void addAttachment('file')}>
                    <FileText size={15} /> Arquivo
                  </button>
                  <button type="button" onClick={() => void addAttachment('folder')}>
                    <Folder size={15} /> Pasta
                  </button>
                  <button type="button" onClick={() => void addAttachment('media')}>
                    <Clapperboard size={15} /> Áudio ou vídeo
                  </button>
                </div>
              )}
            </div>

            <ComposerTextarea
              store={composerText}
              textareaRef={composerRef}
              maxHeight={160}
              disabled={!composerEnabled}
              rows={1}
              placeholder={
                !composerEnabled
                  ? 'Crie uma conversa no menu para começar'
                  : terminalModeActive
                    ? 'Digite um comando para passar ao terminal integrado…'
                    : !busy && quickReplies.length > 0
                      ? `${quickReplies[0].label}  ·  Tab para usar`
                      : messages.length > 0
                      ? 'Envie uma continuação  ·  / para ações e skills'
                      : 'Envie uma mensagem  ·  / para ações e skills'
              }
              onTextChange={() => {
                if (slashDismissed) setSlashDismissed(false)
              }}
              onPaste={(e) => {
                if (composerDestination !== 'model' || busy) return
                const images = Array.from(e.clipboardData.files).filter((file) => file.type.startsWith('image/'))
                if (images.length === 0) return
                e.preventDefault()
                void attachImageFiles(images)
              }}
              onDragOver={(e) => {
                if (composerDestination === 'model' && e.dataTransfer.types.includes('Files')) e.preventDefault()
              }}
              onDrop={(e) => {
                if (composerDestination !== 'model' || busy) return
                const images = Array.from(e.dataTransfer.files).filter((file) => file.type.startsWith('image/'))
                if (images.length === 0) return
                e.preventDefault()
                void attachImageFiles(images)
              }}
              onKeyDown={(e) => {
                // o App não re-renderiza a cada tecla: o texto atual vem sempre do store
                const input = composerText.get()
                if (slashOpen) {
                  const count = slashItems.length
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setSlashIndex((i) => (i + 1) % count)
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setSlashIndex((i) => (i - 1 + count) % count)
                    return
                  }
                  if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                    e.preventDefault()
                    pickSlashCommand(slashItems[Math.min(slashIndex, count - 1)])
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    setSlashDismissed(true)
                    return
                  }
                }
                if (
                  e.key === 'Tab' &&
                  !e.shiftKey &&
                  !terminalModeActive &&
                  !busy &&
                  quickReplies.length > 0 &&
                  (input === '' || quickReplies.some((item) => item.message === input))
                ) {
                  // Tab preenche com a sugestão; Tab de novo passa para a próxima
                  e.preventDefault()
                  const at = quickReplies.findIndex((item) => item.message === input)
                  setInput(quickReplies[(at + 1) % quickReplies.length].message)
                  return
                }
                if (e.key === 'Escape' && activeReply && input === '') {
                  e.preventDefault()
                  setReplyTo(null)
                  return
                }
                if (e.key === 'Tab' && e.shiftKey && activeKind === 'dev' && !terminalModeActive) {
                  // Shift+Tab alterna o modo de permissão, como nos CLIs
                  e.preventDefault()
                  setMode(nextPermissionMode(mode))
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                } else if (e.key === 'ArrowUp' && input === '') {
                  e.preventDefault()
                  const userMsgs = active?.messages.filter((m) => m.kind === 'user') || []
                  if (userMsgs.length > 0) setInput(userMsgs[userMsgs.length - 1].content)
                }
              }}
            />

            <div className="composer-right">
              {terminalModeActive ? (
                <span className="composer-terminal-badge">Shell</span>
              ) : (
                settings && (settings.providers.length > 0 || (settings.flows ?? []).length > 0 || cliUsage.length > 0) && (
                <label
                  className="composer-model"
                  title={
                    activeAgent
                      ? CLI_AGENT_LABEL[activeAgent]
                      : activeFlow
                      ? activeFlow.name
                      : activeProvider
                        ? `${activeProvider.name} · ${activeProvider.model}`
                        : 'Modelo'
                  }
                >
                  <span>{modelMenuLabel}</span>
                  <ChevronDown size={14} />
                  <select
                    value={modelValue}
                    onChange={(e) => changeProvider(e.target.value)}
                    disabled={busy}
                  >
                    <ModelChoiceOptions providers={settings.providers} flows={settings.flows ?? []} agents={cliUsage} />
                  </select>
                </label>
                )
              )}
              {!terminalModeActive && effortOptions.length > 0 && (
                <label className="composer-model" title="Esforço do raciocínio">
                  <span>
                    {effortOptions.find((item) => item.id === activeCliEffort)?.label ?? 'Esforço padrão'}
                  </span>
                  <ChevronDown size={14} />
                  <select value={activeCliEffort ?? ''} onChange={(e) => changeEffort(e.target.value)} disabled={busy}>
                    <option value="">Padrão do CLI</option>
                    {effortOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {busy ? (
                <button type="button" className="composer-icon-btn stop-ready" title="Parar" onClick={stop}>
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <>
                  {(!inputBlank || attachments.length > 0) && (
                    <button
                      type="button"
                      className="composer-icon-btn send-ready"
                      title="Enviar"
                      onClick={send}
                      disabled={!composerEnabled}
                    >
                      <ArrowUp size={16} />
                    </button>
                  )}
                  {(inputBlank && attachments.length === 0) || dictation.state.status !== 'idle' ? (
                    <button
                      type="button"
                      className={`composer-icon-btn ${isRecording ? 'recording' : ''}`}
                      title={
                        isRecording
                          ? 'Parar e transcrever'
                          : dictation.state.status === 'transcribing'
                            ? dictation.state.label
                            : 'Ditar mensagem'
                      }
                      onClick={toggleRecording}
                      disabled={!composerEnabled || dictation.state.status === 'transcribing'}
                    >
                      <Mic size={15} />
                    </button>
                  ) : null}
                </>
              )}
            </div>
          </div>

          <div className="composer-meta">
            <div className="composer-meta-left">
                <label
                  className={`composer-meta-btn composer-dest ${composerDestination !== 'model' ? 'terminal-on' : ''}`}
                  title="Escolha se o que você digita vai para o chat ou direto para o Shell"
                >
                  <TerminalSquare size={13} />
                  <span>
                    {composerDestination === 'model' ? 'Enviar para: Chat' : 'Terminal · Shell'}
                  </span>
                  <ChevronDown size={13} />
                  <select
                    value={composerDestination}
                    onChange={(e) => {
                      if (e.target.value === 'agent') {
                        setComposerDestination('model')
                        setAgentAuthRequest(null)
                        setAgentTerminal(activeAgent ?? 'claude')
                        return
                      }
                      const next = e.target.value as ComposerDestination
                      setComposerDestination(next)
                      if (next !== 'model') {
                        setTerminalTarget(next)
                        if (workbenchOpen && workbenchTab === 'terminal') {
                          setWorkbenchOpen(false)
                        }
                      }
                    }}
                  >
                    <option value="model">Chat</option>
                    <option value="agent">{CLI_AGENT_LABEL[activeAgent ?? 'claude']} (Terminal e login)</option>
                    <option value="shell">Shell (Terminal)</option>
                  </select>
                </label>
              {activeKind === 'dev' && (
                <button
                  type="button"
                  className="composer-meta-btn"
                  title={active?.folder ?? 'Definir a pasta de trabalho'}
                  onClick={() => void changeActiveFolder()}
                >
                  <Folder size={13} />
                  <span>{active?.folder ? folderLabel(active.folder) : 'Definir pasta'}</span>
                  <ChevronDown size={13} />
                </button>
              )}
              {activeKind === 'dev' && <GitBranchBadge folder={active?.folder} busy={busy} />}
              {activeKind === 'dev' && active && (
                <WorkItemChip
                  key={active.id}
                  folder={active.folder}
                  workItem={active.workItem}
                  busy={busy}
                  onChange={(workItem) => changeConversationWorkItem(active.id, workItem)}
                />
              )}
              {activeKind === 'dev' && active && <TeamShareButton conversation={active} running={busy} />}
              {activeKind === 'dev' && !terminalModeActive && <PermissionModeSelect mode={mode} onChange={setMode} />}
            </div>
            <div className="composer-usage" ref={usageRef}>
              <UsageOrb
                usage={active?.usage}
                plan={activeAgent ? cliLimits.find((entry) => entry.agent === activeAgent) : undefined}
                open={usageOpen}
                canCompact={!busy && !!active && toChatMessages(active.messages).length >= 2}
                compacting={activeId !== null && compactingIds.includes(activeId)}
                autoCompact={autoCompact}
                onCompact={() => {
                  if (active) compactConversation(active.id)
                }}
                onAutoCompact={toggleAutoCompact}
                modelName={modelMenuLabel}
                modelId={
                  activeAgent
                      ? 'agente deste computador'
                      : activeFlow
                      ? 'orquestração'
                      : (activeProvider?.model ?? '')
                }
                onToggle={() => setUsageOpen((open) => !open)}
                agent={activeAgent}
                profileId={
                  activeAgent
                    ? active?.cliProfileId !== undefined
                      ? active.cliProfileId
                      : activeCliProfile(activeAgent, settings?.terminal)?.id ?? null
                    : undefined
                }
                profileName={
                  activeAgent
                    ? (() => {
                        const id =
                          active?.cliProfileId !== undefined
                            ? active.cliProfileId
                            : activeCliProfile(activeAgent, settings?.terminal)?.id ?? null
                        return id ? cliProfilesFor(activeAgent, settings?.terminal).find((p) => p.id === id)?.name ?? 'Padrão' : 'Padrão'
                      })()
                    : undefined
                }
                profiles={
                  activeAgent
                    ? [
                        { id: null, name: 'Padrão' },
                        ...cliProfilesFor(activeAgent, settings?.terminal).map((p) => ({ id: p.id, name: p.name }))
                      ]
                    : undefined
                }
                onSelectProfile={
                  active?.cliAgent ? (id) => changeConversationProfile(active.id, id) : undefined
                }
                profileLocked={busy}
                appAccount={session && session.user.id !== 'local' ? session.user.email || session.user.name : null}
              />
            </div>
          </div>
        </footer>
        </>
        )}
        </div>
        {splitVisible && (
          <>
            <div
              className="split-divider"
              role="separator"
              aria-orientation="vertical"
              aria-label="Arrastar para mudar a proporção entre os painéis"
              aria-valuemin={20}
              aria-valuemax={80}
              aria-valuenow={Math.round(splitRatio * 100)}
              tabIndex={0}
              onPointerDown={startSplitResize}
              onDoubleClick={() => setSplitRatio(0.5)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                event.preventDefault()
                setSplitRatio((value) => clampRatio(value + (event.key === 'ArrowLeft' ? -0.05 : 0.05)))
              }}
            />
            <SplitPane
              style={{ flex: `${1 - splitRatio} 1 0` }}
              conversation={secondary}
              choices={[...conversations]
                .filter((c) => c.id !== activeId)
                .sort((a, b) => b.updatedAt - a.updatedAt)}
              status={paneStatus(secondary, Boolean(secondary && running[secondary.id]))}
              running={Boolean(secondary && running[secondary.id])}
              runningSince={secondary ? runningSince[secondary.id] : undefined}
              compacting={Boolean(secondary && compactingIds.includes(secondary.id))}
              resuming={Boolean(secondary && resumingIds.includes(secondary.id))}
              focused={focusedPane === 'right'}
              ready={!!secondary && (conversationKind(secondary) === 'chat' || !!secondary.folder)}
              isDev={!!secondary && conversationKind(secondary) === 'dev'}
              renderCompact={(message) => <CompactMarker message={message} />}
              input={secondaryInput}
              onInput={setSecondaryInput}
              mode={secondaryMode}
              onMode={(next) => {
                if (secondaryId) changeModeIn(secondaryId, next)
              }}
              modelValue={
                secondaryAgent ? cliChoiceValue(secondaryAgent, secondaryCliModel) : conversationModelChoice(secondary, settings)
              }
              modelLabel={secondaryModelLabel}
              modelOptions={
                settings ? <ModelChoiceOptions providers={settings.providers} flows={settings.flows ?? []} agents={cliUsage} /> : null
              }
              onModel={(value) => secondary && changeProvider(value, secondary.id)}
              effortOptions={secondaryAgent ? (CLI_AGENT_EFFORTS[secondaryAgent] ?? []) : []}
              effort={normalizeCliEffort(secondaryAgent, secondary?.cliEffort) ?? null}
              onEffort={(value) => secondary && changeEffortIn(secondary.id, value)}
              composerRef={secondaryComposerRef}
              onFocus={() => setFocusedPane('right')}
              onPick={openInSecondary}
              onSwap={swapPanes}
              onClose={toggleSplit}
              onSend={sendSecondary}
              onStop={() => stopConversation(secondaryId)}
              onRetry={() => secondaryId && retryConversation(secondaryId)}
              onRespondPermission={respondPermission}
              planMode={settings?.defaultPermissionMode ?? 'acceptEdits'}
              onApprovePlan={(next) => approvePlanIn(secondaryId, next)}
              onSimplify={(messageId, content) => secondaryId && simplifyIn(secondaryId, messageId, content)}
              onOpenArtifact={(draft) => {
                // o painel de artefatos é do lado esquerdo: a sessão passa para lá e abre o artefato
                const id = secondaryId
                if (!id) return
                swapPanes()
                openArtifactIn(id, draft)
              }}
              onLogin={(agent) => {
                setAgentAuthRequest(null)
                setAgentTerminal(agent)
              }}
            />
          </>
        )}
        {section === 'chats' && workbenchOpen && (
          <Workbench
            conversationKey={workbenchKey}
            folder={active?.folder ?? null}
            onPickFolder={() => void changeActiveFolder()}
            showFolderButton={activeKind === 'dev'}
            onOpenInVscode={
              active?.folder
                ? () => {
                    const chosen = active.folder
                    if (chosen) void window.api.openInVscode(chosen)
                  }
                : undefined
            }
            mainTerminalActive={terminalModeActive}
            onToggleMainTerminal={() => {
              if (terminalModeActive) {
                setComposerDestination('model')
              } else {
                setTerminalTarget('shell')
                setComposerDestination('shell')
                if (workbenchOpen && workbenchTab === 'terminal') {
                  setWorkbenchOpen(false)
                }
              }
            }}
            terminalTarget={terminalTarget}
            onTerminalTarget={setTerminalTarget}
            terminalConfig={settings?.terminal}
            onTerminalConfigChange={syncTerminalConfig}
            onOpenTerminalSettings={() => {
              setSettingsTab('terminal')
              setSettingsOpen(true)
            }}
            terminalInMainView={terminalModeActive}
            onBringTerminalToPanel={() => {
              setComposerDestination('model')
              setWorkbenchTab('terminal')
            }}
            changes={activeId ? (fileChanges[activeId] ?? []) : []}
            artifacts={conversationArtifacts}
            activeArtifactId={activeArtifactId}
            tab={workbenchTab}
            covered={settingsOpen || projectPanelOpen}
            onTab={setWorkbenchTab}
            onClose={() => setWorkbenchOpen(false)}
            onSelectArtifact={(id) => {
              setActiveArtifactId(id)
              setArtifactChatLinked(true)
            }}
            onOpenArtifact={openArtifact}
            onSelectArtifactVersion={selectArtifactVersion}
            onCommitArtifact={commitArtifact}
            artifactChatLinked={artifactChatLinked}
            onToggleArtifactChatLink={() => setArtifactChatLinked((value) => !value)}
            onDraftPrompt={(text) => {
              setArtifactChatLinked(false)
              setInput(text)
            }}
            onSaveMiniApp={(title, html) => {
              setMiniAppDraft({ title, html })
              setMiniAppId(null)
              setSection('miniapps')
            }}
            onClearChanges={() => {
              if (activeId) setFileChanges((prev) => ({ ...prev, [activeId]: [] }))
            }}
            commands={activeId ? (commandRuns[activeId] ?? []) : []}
            onAcceptChange={(path) => {
              if (!activeId) return
              setFileChanges((prev) => ({
                ...prev,
                [activeId]: (prev[activeId] ?? []).filter((item) => item.path !== path)
              }))
            }}
            onRevertChange={(change) => {
              const folder = active?.folder
              if (!folder || !activeId || change.previous === undefined) return
              void window.api.revertWorkspace(folder, change.path, change.previous).then((next) => {
                setFileChanges((prev) => ({
                  ...prev,
                  [activeId]: next
                    ? (prev[activeId] ?? []).map((item) => (item.path === change.path ? next : item))
                    : (prev[activeId] ?? []).filter((item) => item.path !== change.path)
                }))
              })
            }}
            onRevertHunk={(change, hunk: ReviewHunk) => {
              const folder = active?.folder
              if (!folder || !activeId || change.previous === undefined) return
              void window.api
                .revertHunk(folder, change.path, change.previous, {
                  removed: hunk.removed,
                  added: hunk.added,
                  after: hunk.after
                })
                .then((next) => {
                  setFileChanges((prev) => ({
                    ...prev,
                    [activeId]: next
                      ? (prev[activeId] ?? []).map((item) => (item.path === change.path ? next : item))
                      : (prev[activeId] ?? []).filter((item) => item.path !== change.path)
                  }))
                })
            }}
          />
        )}
      </main>
      </div>

      <footer className="app-footer">
        <UsageFooter
          items={cliUsage}
          limits={cliLimits}
          refreshing={limitsBusy}
          onRefresh={() => {
            void refreshLimits(true)
            void window.api.cliUsage().then((next) => setCliUsage((prev) => keepIfSame(prev, next)))
          }}
          conversations={conversations}
          openTabIds={openTabIds}
          runningTerminals={runningTerminals}
          runningIds={Object.keys(running)}
          compactingIds={compactingIds}
          onCompact={compactConversation}
          terminalConfig={settings?.terminal}
          onTerminalConfigChange={syncTerminalConfig}
          onSwitchAccount={openAgentAuth}
          onManageAccounts={() => {
            setSettingsTab('terminal')
            setSettingsOpen(true)
          }}
        />
      </footer>

      {mediaQueue[0] && (
        <MediaEditor
          key={mediaQueue[0].id}
          media={mediaQueue[0]}
          onClose={closeMediaEditor}
          onAttach={(items) => void attachFromMedia(items)}
          onReplace={replaceMediaEditor}
        />
      )}
      {settingsOpen && settings && (
        <SettingsModal
          user={session.user}
          onLogout={() => {
            void window.api.logout().then(() => {
              conversationsOwner.current = null
              setConversations([])
              setActiveId(null)
              setSession(null)
            })
          }}
          initialTab={settingsTab}
          settings={settings}
          mcpStatus={mcpStatus}
          projectFolder={active?.folder ?? null}
          onClose={() => {
            setSettingsOpen(false)
            setSettingsTab('modelos')
          }}
          onSave={async (next) => {
            setSettings(next)
            const status = await window.api.saveSettings(next)
            setMcpStatus(status)
            void refreshLimits(true)
          }}
          onTerminalConfigSync={syncTerminalConfig}
          onCliAuthAction={(agent, action) => {
            setSettingsOpen(false)
            setSettingsTab('modelos')
            openAgentAuth(agent, action)
          }}
        />
      )}

      {projectPanelOpen && active?.folder && (
        <ProjectPanel folder={active.folder} onClose={() => setProjectPanelOpen(false)} />
      )}

      <UpdateBanner />
      <PluginInstallDialog
        config={settings ? (settings.plugins ?? { serverUrl: '', installed: [] }) : null}
        onSave={(plugins) => {
          if (settings) persistSettings({ ...settings, plugins })
        }}
        onOpenPlugins={() => setSection('plugins')}
      />
    </div>
  )
}
