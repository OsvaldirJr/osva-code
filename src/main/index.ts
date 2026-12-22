import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, protocol, shell, Tray } from 'electron'
import {
  activateTab,
  attachEmbeddedBrowser,
  closeTab,
  newTab,
  browserCommand,
  browserNavigate,
  browserOpenExternal,
  browserOpenFile,
  browserState,
  revealLocalApp,
  revealWebUrl,
  popupLinkMenu,
  setBrowserBounds
} from './browser'
import { handleModelRequest, MODELS_SCHEME } from './models'
import {
  closeAllMedia,
  closeMedia,
  extractPcm,
  handleMediaRequest,
  isTrimmedMedia,
  MEDIA_SCHEME,
  openMedia,
  previewMedia,
  trimMedia
} from './media'
import { AUDIO_EXTENSIONS, mediaKindOf, VIDEO_EXTENSIONS } from '../shared/media'
import { BROWSER_MCP_NAME, ensureBrowserMcp, stopBrowserMcp } from './browserMcp'
import {
  attachGamePreview,
  clearGameLogs,
  detectGameSources,
  gameCommand,
  gameLogs,
  gameState,
  loadGame,
  setGameAutoReload,
  setGameBounds
} from './gamePreview'
import { mobileDevicesPromptBlock, scanMobileDevices, startMobileDevice } from './devices'
import type { MobilePlatform } from '../shared/devices'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import { randomUUID } from 'crypto'
import { DEFAULT_OPENWEBUI_URL, loadSettings, saveSettings } from './config'
import { listSubagents } from './subagents'
import {
  clearCliLimitsCache,
  cliAuthStatus,
  closeAllCliAgents,
  compactEmit,
  COMPACT_PROMPT,
  isCliAgentRunning,
  logoutCliAgent,
  ptyModeArgs,
  readCliLimits,
  runCliAgent
} from './cliAgents'
import { listCliUpdates, startCliAutoUpdates, updateCli } from './cliUpdates'
import {
  addTeamMember,
  confirmTeamKey,
  getTeam,
  pinTeamKey,
  removeTeamMember,
  renameTeamMember,
  setTeamRelay,
  teamKeyPair,
  teamMembers,
  teamRelay
} from './team'
import { DevServerSeen } from './devServerSeen'
import { TeamSyncService } from './teamSyncService'
import { detectWorkItem, getWorkItemById, listActiveWorkItems, type WorkItemDeps } from './workItems'
import { readProjectInfo } from './teamPresence'
import { TeamWatchHost, type WatchContent } from './teamWatchHost'
import { TeamWatchViewer } from './teamWatchViewer'
import { isRemoteMessage, WATCH_DURATIONS_MIN, type TeamWatchState } from '../shared/teamWatch'
import { isWorkItemRef, WORK_ITEM_BY_ID_TOOL, WORK_ITEMS_ACTIVE_TOOL, type WorkItem } from '../shared/workItems'
import {
  createCliProfile,
  deleteCliProfile,
  normalizeTerminalConfig,
  renameCliProfile,
  selectCliProfile,
  setCliProfileAccount,
  withConversationProfile
} from './cliProfiles'
import { McpManager } from './mcp'
import { runFlow } from './flows'
import { listModels, runChat, runSimplify, type PermissionRequest } from './chat'
import { runDecision, testDecisionProvider } from './decisions'
import { listBotMessages, listBots, openBotConversation, sendBotMessage, testOpenBot } from './openbot'
import { normalizeBotsConfig } from '../shared/bots'
import { owuiDeleteChat, owuiListChats, owuiPullChat, owuiPushChat, type OwuiAuth } from './sync'
import { clearSessionFile, loadSessionFile, owuiSignin, owuiSignup, saveSessionFile } from './auth'
import { loadConversations, saveConversations } from './conversationStore'
import {
  autoInstallSkills,
  catalogStatus,
  deleteProjectAction,
  deleteProjectSkill,
  ensureProjectDir,
  installCatalogSkill,
  loadProjectContext,
  projectPromptBlock,
  readProjectFiles,
  saveProjectAction,
  saveProjectInstructions,
  saveProjectNotes,
  saveProjectSkill
} from './project'
import { expandSlashCommands, listSlashCommands } from './slashCommands'
import { readFileAttachment, readFolderAttachment, readImageAttachment } from './attach'
import { startAutomationHooks } from './automationHooks'
import { canvaExport, canvaStatus, downloadUrlTo, saveArtifactFile } from './artifacts'
import type { CanvaExportFormat } from '../shared/canva'
import { startTunnel, stopTunnel, tunnelUrl } from './tunnel'
import { RemoteHost } from './remoteHost'
import { RemoteClient } from './remoteClient'
import { setKeepAwake } from './keepAwake'
import type { RemoteClientRequest, RemoteSnapshot } from '../shared/remote'
import {
  callMiniApp,
  cancelMiniAppImport,
  createMiniAppFromHtml,
  createMiniAppFromTemplate,
  exportMiniApp,
  flushMiniAppStores,
  handleMiniAppRequest,
  installMiniApp,
  listMiniApps,
  previewMiniAppFolder,
  previewMiniAppUrl,
  previewMiniAppZip,
  removeMiniApp
} from './miniApps'
import { MINI_APP_EXTENSION, MINI_APP_SCHEME, type MiniAppCallMethod, type MiniAppPermission } from '../shared/miniApps'
import {
  createWorkspaceWorktree,
  listOsvaWorktrees,
  currentGitBranch,
  listGitBranches,
  checkoutGitBranch,
  workspaceGitStatus,
  listWorkspaceFiles,
  openInVscode,
  readWorkspaceFile,
  rejectWorkspaceHunk,
  writeWorkspaceFile,
  restoreWorkspaceFile,
  type HunkEdit
} from './workspaceActions'
import { popupItemMenu, revealItem } from './revealItem'
import { fetchPluginsCatalog, pluginMcpServers, preparePluginPackages } from './plugins'
import { DEEP_LINK_SCHEME, findDeepLink, loadPluginInstallRequest, parseDeepLink } from './deepLinks'
import { applyUpdateOnQuit, checkForUpdates, getUpdateStatus, initUpdater, installUpdateNow, RELEASES_URL } from './updater'
import {
  closeAllTerminals,
  detectTerminalTools,
  listCliUsage,
  getTerminalHistory,
  listTerminalSessions,
  resizeTerminalSession,
  sendTerminalLine,
  setTerminalEventSink,
  startTerminalSession,
  stopTerminalSession,
  writeTerminalSession
} from './terminal'
import { AUTOMATION_HOOK_PORT, isCliAgentId } from '../shared/types'
import { designInstructions } from '../shared/design'
import { ARTIFACT_INSTRUCTIONS } from '../shared/artifactPrompt'
import type {
  PickedAttachment,
  CliAgentId,
  CliAuthAction,
  TerminalEvent,
  TerminalTarget,
  AutomationHookEvent
} from '../shared/types'
import type {
  AppSettings,
  BackgroundState,
  AuthSession,
  ChatEventPayload,
  ChatMessage,
  BrowserBounds,
  ChatSendOptions,
  GameCommand,
  GameSource,
  DecisionProviderConfig,
  DecisionRequest,
  OpenBotServerConfig,
  PermissionDecision,
  PermissionMode,
  PluginInstallRequest,
  StreamEvent,
  SyncPushPayload
} from '../shared/types'
import { normalizePermissionMode } from '../shared/types'
import { createModeChannel, decideByMode } from './permissionModes'

let mainWindow: BrowserWindow | null = null
let settings: AppSettings = {
  providers: [],
  activeProviderId: null,
  mcpServers: [],
  systemPrompt: '',
  userName: '',
  toolPermissions: {},
  openWebUi: { url: '', apiKey: '', enabled: false },
  flows: [],
  activeFlowId: null,
  automations: [],
  plugins: { serverUrl: '', installed: [] },
  terminal: { claudeCommand: 'claude', copilotCommand: '', shellCommand: '' }
}
const mcp = new McpManager()
const activeRequests = new Map<string, AbortController>()
const pendingPermissions = new Map<string, (decision: PermissionDecision, edited?: string) => void>()
/** Modo de permissão de cada geração em andamento; a tela pode trocá-lo no meio. */
const requestModes = new Map<string, { channel: ReturnType<typeof createModeChannel>; folder: string | null }>()
let session: AuthSession | null = null
// Sessão ao vivo em equipe (Live Team Sync): Host ou participante, com o código pessoal da Equipe.
const teamSyncIdentity = (): { code: string; name: string } => ({
  code: getTeam(session).code,
  name: session?.user.name?.trim() || 'Sem nome'
})
/** Relay da equipe ligado (com conta): endereço base; senão null. */
const teamRelayUrl = (): string | null => {
  const relay = teamRelay(session)
  return session && relay.enabled ? relay.url : null
}
const teamSync = new TeamSyncService(
  teamSyncIdentity,
  (state) => mainWindow?.webContents.send('team-sync:state', state),
  {
    relayUrl: teamRelayUrl,
    me: teamSyncIdentity,
    keys: () => teamKeyPair(session),
    members: () => (session ? teamMembers(session) : []),
    pin: (code, publicKey) => pinTeamKey(session, code, publicKey)
  }
)
// Sessão compartilhada só leitura (canal /watch do relay): quem compartilha e quem assiste.
const teamWatchState = (): TeamWatchState => ({ host: teamWatchHost.state(), viewer: teamWatchViewer.state() })
const publishTeamWatch = (): void => mainWindow?.webContents.send('team-watch:state', teamWatchState())
const teamWatchHost = new TeamWatchHost({
  relayUrl: teamRelayUrl,
  keys: () => teamKeyPair(session),
  members: () => (session ? teamMembers(session) : []),
  setInvite: (invite) => teamSync.setWatchInvite(invite),
  onChange: publishTeamWatch,
  onWarn: (text) => teamSync.warn(text)
})
const teamWatchViewer = new TeamWatchViewer({
  relayUrl: teamRelayUrl,
  me: () => ({ code: getTeam(session).code }),
  keys: () => teamKeyPair(session),
  members: () => (session ? teamMembers(session) : []),
  invite: (peerCode) => teamSync.teamPeer(peerCode)?.watch ?? null,
  onChange: publishTeamWatch
})

/** Conteúdo da conversa compartilhada vindo da tela; o que não tiver o formato é descartado. */
function watchContent(raw: unknown): WatchContent | null {
  if (typeof raw !== 'object' || raw === null) return null
  const item: Record<string, unknown> = { ...raw }
  if (typeof item.conversationId !== 'string' || typeof item.title !== 'string' || !Array.isArray(item.messages)) return null
  return {
    conversationId: item.conversationId,
    title: item.title.slice(0, 300),
    workItem: isWorkItemRef(item.workItem) ? item.workItem : null,
    running: item.running === true,
    messages: item.messages.filter(isRemoteMessage)
  }
}

// Servidor local subindo no terminal ou numa ferramenta do agente: vira pergunta no chat.
const devServerSeen = new DevServerSeen(({ folder, url }) => void teamSync.devSeen(folder, url))
/** Pasta de cada terminal aberto (a saída chega só com o id da sessão). */
const terminalFolders = new Map<string, string>()
let hookPort = AUTOMATION_HOOK_PORT
let tray: Tray | null = null
let quitting = false
/** Já avisou nesta execução que fechar a janela deixa o app na bandeja. */
let warnedBackground = false

/** Argumento que o Windows passa ao abrir o app no login: começa escondido na bandeja. */
const HIDDEN_ARG = '--hidden'

function startedHidden(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin
}

/** Iniciar com o sistema só vale no app instalado: no dev apontaria para o electron.exe solto. */
function backgroundState(): BackgroundState {
  if (!app.isPackaged || process.platform === 'linux') return { available: false, openAtLogin: false }
  return { available: true, openAtLogin: app.getLoginItemSettings({ args: [HIDDEN_ARG] }).openAtLogin }
}

function setOpenAtLogin(on: boolean): BackgroundState {
  if (backgroundState().available) {
    app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_ARG] })
  }
  return backgroundState()
}

// Links osvacode:// (botão "Instalar no OsvaCode" do site de plugins). Só no app instalado:
// a versão de desenvolvimento usa a mesma pasta de dados e não pode brigar pela instância única
// nem tomar o registro do link do app instalado.
const handlesDeepLinks = app.isPackaged
const primaryInstance = !handlesDeepLinks || app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
let appReady = false
/** Link recebido antes do app ficar pronto (no macOS chega pelo open-url, antes do ready). */
let startupDeepLink: string | null = null
/** Pedido de instalação esperando a janela buscar (ela pode ainda estar carregando). */
let pendingPluginInstall: PluginInstallRequest | null = null

async function handleDeepLink(raw: string): Promise<void> {
  const link = parseDeepLink(raw)
  if (!link) return
  showMainWindow()
  pendingPluginInstall = await loadPluginInstallRequest(link)
  sendToWindow('plugins:install-ready', null)
}

function receiveDeepLink(raw: string): void {
  if (appReady) void handleDeepLink(raw)
  else startupDeepLink = raw
}

if (handlesDeepLinks && primaryInstance) {
  app.on('open-url', (event, url) => {
    event.preventDefault()
    receiveDeepLink(url)
  })
  app.on('second-instance', (_event, argv) => {
    const link = findDeepLink(argv)
    if (link) receiveDeepLink(link)
    else if (appReady) showMainWindow()
  })
}
let remoteHost: RemoteHost | null = null
/** Este desktop acessando outro OsvaCode desktop (o papel do app do celular). */
const remoteClient = new RemoteClient({
  onState: (state) => sendToWindow('remote-client:state', state),
  onEvent: (event) => sendToWindow('remote-client:event', event)
})

// Mini Apps rodam em osva-app://<id>/, uma origem própria fora do app.
// transcrição local: o Whisper em WebAssembly usa várias threads (SharedArrayBuffer)
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer')

protocol.registerSchemesAsPrivileged([
  { scheme: MINI_APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  // áudio e vídeo do editor de mídia (só arquivos que o usuário escolheu), com Range para pular
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  // modelos do Whisper (transcrição local), guardados em ~/.osvacode/models
  { scheme: MODELS_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])

/** Normaliza a URL do servidor de login (aceita sem protocolo, remove barra final). */
function resolveServerUrl(raw?: string): string {
  let url = (raw ?? '').trim() || settings.openWebUi.url || DEFAULT_OPENWEBUI_URL
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  return url.replace(/\/+$/, '')
}

/** Após autenticar com sucesso, o servidor usado vira o padrão do app. */
function rememberServerUrl(url: string): void {
  if (settings.openWebUi.url !== url) {
    settings = { ...settings, openWebUi: { ...settings.openWebUi, url } }
    saveSettings(settings)
  }
}

/** Credenciais de sync: token da sessão logada, ou a chave de API como reserva. */
function syncAuth(): OwuiAuth | null {
  if (session?.token) {
    return { url: session.serverUrl || settings.openWebUi.url, token: session.token }
  }
  if (settings.openWebUi.apiKey) {
    return { url: settings.openWebUi.url, token: settings.openWebUi.apiKey }
  }
  return null
}

function endChatRequest(requestId: string): void {
  activeRequests.delete(requestId)
  requestModes.delete(requestId)
}

/** Regras do modo no prompt: o agente sabe o que pode antes de tentar. */
function permissionModePrompt(mode: PermissionMode): string {
  if (mode === 'plan') {
    return (
      '\n\nMODO PLANEJAMENTO (somente leitura): você pode ler arquivos e pesquisar no código, mas está PROIBIDO de ' +
      'criar, editar ou apagar arquivos e de rodar comandos no terminal. Investigue o necessário e responda com um ' +
      'plano estruturado em Markdown: um título "## Plano", um resumo curto e passos numerados com os arquivos que ' +
      'cada passo vai tocar. Não execute o plano; o usuário vai aprová-lo antes.'
    )
  }
  if (mode === 'auto') return '\n\nModo automático: você pode editar arquivos e rodar comandos sem pedir confirmação.'
  if (mode === 'acceptEdits') {
    return '\n\nModo aceitar edições: edições na pasta de trabalho são aplicadas direto; comandos pedem aprovação do usuário.'
  }
  return ''
}

/**
 * Decide se uma ferramenta pode rodar: permissões salvas liberam direto;
 * caso contrário pergunta na tela e aguarda a escolha do usuário.
 */
async function resolvePermission(
  requestId: string,
  request: PermissionRequest,
  signal: AbortSignal,
  /** Manda o pedido para outra aba (um agente do Multiagentes) em vez da conversa. */
  via?: (event: StreamEvent) => void
): Promise<'allow' | 'deny'> {
  const live = requestModes.get(requestId)
  if (live) {
    const byMode = decideByMode(live.channel.get(), request.kind, live.folder, request.path)
    if (byMode !== 'ask') return byMode
  }
  if (settings.toolPermissions[request.fullName] === 'always') return 'allow'

  const permissionId = randomUUID()
  const send = via ?? ((event: StreamEvent): void => emitTo(requestId, event))
  send({
    type: 'tool-permission',
    callId: request.callId,
    permissionId,
    toolName: request.toolName,
    serverName: request.serverName,
    explanation: request.explanation,
    ...(request.preview ? { preview: request.preview } : {}),
    ...(request.applyEdit ? { editable: true } : {})
  })

  const decision = await new Promise<PermissionDecision>((resolve) => {
    const onAbort = (): void => resolve('deny')
    // remove o listener ao responder para não acumular um por ferramenta no mesmo signal
    pendingPermissions.set(permissionId, (d, edited) => {
      signal.removeEventListener('abort', onAbort)
      // o texto editado só vale para quem aceita edição, e só quando aprovado
      if (d !== 'deny' && typeof edited === 'string' && edited.trim() && request.applyEdit) {
        request.applyEdit(edited)
        resolve('allow') // editado não vira "sempre permitir"
        return
      }
      resolve(d)
    })
    signal.addEventListener('abort', onAbort, { once: true })
  })
  pendingPermissions.delete(permissionId)

  if (decision === 'allow-always') {
    settings.toolPermissions = { ...settings.toolPermissions, [request.fullName]: 'always' }
    saveSettings(settings)
    return 'allow'
  }
  return decision === 'allow' ? 'allow' : 'deny'
}

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidate = join(__dirname, '../../build/icon.png')
  if (!existsSync(candidate)) return undefined
  const img = nativeImage.createFromPath(candidate)
  return img.isEmpty() ? undefined : img
}

function respondPermission(permissionId: string, decision: PermissionDecision, edited?: string): void {
  pendingPermissions.get(permissionId)?.(decision, edited)
}

/** O que o Claude precisa saber para usar o navegador interno em vez do navegador do sistema. */
const BROWSER_PROMPT =
  'Navegador interno: o OsvaCode tem um navegador embutido, no painel ao lado do chat, que o usuário está vendo. ' +
  `Ele é controlado pelas ferramentas do servidor MCP "${BROWSER_MCP_NAME}" ` +
  '(osva_browser_navigate, osva_browser_get_text, osva_browser_elements, osva_browser_click, osva_browser_type, osva_browser_screenshot, osva_browser_eval…). ' +
  'Quando o usuário pedir para abrir, ver ou testar uma página — principalmente apps rodando no computador (localhost) — use essas ferramentas. ' +
  'Não use `open`, `xdg-open`, `start` nem outro navegador ou automação (Chrome, Playwright) para isso, a menos que o usuário peça. ' +
  'O navegador interno nunca abre sozinho: links e servidores de desenvolvimento (ex.: "Local: http://localhost:5173") não o abrem. ' +
  'Só navegue nele quando o usuário pedir; caso contrário, apenas informe o endereço.'

function sendToWindow(channel: string, payload: unknown): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
  mainWindow.webContents.send(channel, payload)
}

function createRemoteHost(): RemoteHost {
  return new RemoteHost({
    appVersion: app.getVersion(),
    terminals: {
      start: ({ sessionId, cwd, cols, rows }) =>
        startTerminalSession({ sessionId, target: 'shell', cwd, cols, rows, config: settings.terminal }),
      write: (sessionId, data) => writeTerminalSession(sessionId, data),
      resize: (sessionId, cols, rows) => resizeTerminalSession(sessionId, cols, rows),
      stop: (sessionId) => stopTerminalSession(sessionId),
      history: (sessionId) => getTerminalHistory(sessionId),
      list: () => listTerminalSessions()
    },
    toRenderer: (command) => sendToWindow('remote:command', command),
    respondPermission: (permissionId, decision) => respondPermission(permissionId, decision),
    onState: (state) => {
      setKeepAwake('remote-tunnel', Boolean(state.tunnelUrl))
      setKeepAwake('relay', state.relay.status !== 'off')
      sendToWindow('remote:state', state)
    },
    onPaired: (deviceName) => sendToWindow('remote:paired', deviceName)
  })
}

function createWindow(show = true): void {
  const icon = resolveAppIcon()
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 800,
    minHeight: 560,
    title: 'OsvaCode',
    backgroundColor: '#090b12',
    show,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // A janela escondida na bandeja é quem roda as conversas pedidas pelo celular:
      // sem isso o Chromium desacelera os timers dela e as respostas travam.
      backgroundThrottling: false
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Apps rodando no computador (localhost) abrem no navegador interno; o resto, no do sistema.
    if (!revealLocalApp(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    mainWindow?.hide()
    if (!warnedBackground && Notification.isSupported()) {
      warnedBackground = true
      const note = new Notification({
        title: 'OsvaCode continua aberto',
        body: 'Ele segue rodando no ícone perto do relógio e recebendo pedidos do celular. Para fechar de vez, use "Sair" nesse ícone.'
      })
      note.on('click', () => showMainWindow())
      note.show()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  attachEmbeddedBrowser(mainWindow, () => mcp.workspaceFolder())
  attachGamePreview(mainWindow, join(__dirname, '../preload/game.js'))

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function emitTo(requestId: string, event: StreamEvent): void {
  const payload: ChatEventPayload = { requestId, event }
  mainWindow?.webContents.send('chat:event', payload)
}

function activeProvider() {
  return settings.providers.find((p) => p.id === settings.activeProviderId) ?? settings.providers[0]
}

/**
 * Plugins que fornecem Work Items: servidor no ar com as duas ferramentas de nome fixo, na ordem
 * da lista de plugins instalados.
 */
function workItemDeps(): WorkItemDeps {
  const toolOf = (provider: string, tool: string) =>
    mcp.listNamespacedTools().find((entry) => entry.serverId === `plugin-${provider}` && entry.tool.name === tool)
  return {
    providers: () =>
      (settings.plugins?.installed ?? [])
        .filter((plugin) => plugin.enabled !== false)
        .filter((plugin) => toolOf(plugin.id, WORK_ITEMS_ACTIVE_TOOL) && toolOf(plugin.id, WORK_ITEM_BY_ID_TOOL))
        .map((plugin) => ({ id: plugin.id, name: plugin.name })),
    call: (provider, tool, args) => {
      const entry = toolOf(provider, tool)
      if (!entry) return Promise.reject(new Error('Plugin de Work Items desconectado.'))
      return mcp.callTool(entry.fullName, args)
    }
  }
}

/** WI detectado por pasta|branch nesta execução (null = a branch não tem WI). */
const detectedWorkItems = new Map<string, WorkItem | null>()

function allMcpServers() {
  return [...settings.mcpServers, ...pluginMcpServers(settings.plugins?.installed)]
}

/** Baixa em segundo plano os pacotes dos plugins (npx → cópia local) e troca o servidor quando ficam prontos. */
function preparePlugins(): void {
  void preparePluginPackages(settings.plugins?.installed).then((changed) => {
    if (changed) void mcp.sync(allMcpServers())
  })
}

/** Sem pasta na conversa, o CLI fica numa pasta própria, nunca na home inteira. */
function cliCwd(folder: string | null): string {
  if (folder) return folder
  const cwd = join(app.getPath('userData'), 'cli-chat')
  mkdirSync(cwd, { recursive: true })
  return cwd
}

function registerIpc(): void {
  ipcMain.handle('settings:get', () => settings)

  ipcMain.handle('settings:save', async (_event, next: AppSettings) => {
    const prevActive = JSON.stringify(settings.terminal?.activeProfiles ?? {})
    const normalizedTerminal = normalizeTerminalConfig(next.terminal)
    settings = { ...next, terminal: normalizedTerminal }
    saveSettings(settings)
    if (prevActive !== JSON.stringify(normalizedTerminal.activeProfiles ?? {})) {
      clearCliLimitsCache()
    }
    preparePlugins()
    const servers = allMcpServers()
    await mcp.sync(servers)
    return mcp.status(servers)
  })

  ipcMain.handle('mcp:status', () => mcp.status(allMcpServers()))

  ipcMain.handle('update:status', () => getUpdateStatus())
  ipcMain.handle('update:check', () => checkForUpdates(true))
  ipcMain.handle('update:install', () => installUpdateNow())
  ipcMain.handle('update:open-page', () => {
    const current = getUpdateStatus()
    const url = 'update' in current && current.update ? current.update.url : RELEASES_URL
    if (url.startsWith('https://github.com/')) void shell.openExternal(url)
  })

  ipcMain.handle('artifact:save', async (_event, folder: string | null, defaultName: string, content: string) => {
    if (!mainWindow) return null
    return saveArtifactFile(mainWindow, folder || null, defaultName, content, app.getPath('downloads'))
  })
  ipcMain.handle('artifact:download-url', async (_event, url: string, defaultName: string, folder: string | null) => {
    if (!mainWindow) return null
    return downloadUrlTo(mainWindow, url, defaultName, folder || null, app.getPath('downloads'))
  })
  ipcMain.handle('canva:export', (_event, designId: string, format: CanvaExportFormat) =>
    canvaExport(mcp, allMcpServers(), designId, format)
  )
  ipcMain.handle('hooks:port', () => hookPort)


  const publishTunnel = (url: string | null): void => {
    mainWindow?.webContents.send('automation:tunnel', url)
    refreshTray()
  }

  ipcMain.handle('hooks:tunnel-status', () => tunnelUrl())
  ipcMain.handle('hooks:tunnel-stop', () => {
    stopTunnel()
    publishTunnel(null)
  })
  ipcMain.handle('hooks:tunnel-start', async () => {
    try {
      const url = await startTunnel(hookPort, () => publishTunnel(null))
      publishTunnel(url)
      return { url }
    } catch (err) {
      publishTunnel(null)
      return { url: null, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    'workspace:revert',
    (_event, folder: string, filePath: string, previous: string | null) =>
      restoreWorkspaceFile(folder, filePath, previous)
  )
  ipcMain.handle(
    'workspace:revert-hunk',
    (_event, folder: string, filePath: string, previous: string | null, hunk: HunkEdit) =>
      rejectWorkspaceHunk(folder, filePath, previous, hunk)
  )
  ipcMain.handle('workspace:list-files', (_event, folder: string) => listWorkspaceFiles(folder))
  ipcMain.handle('workspace:read-file', (_event, folder: string, relativePath: string) =>
    readWorkspaceFile(folder, relativePath)
  )
  ipcMain.handle('workspace:write-file', (_event, folder: string, relativePath: string, text: string) => {
    writeWorkspaceFile(folder, relativePath, text)
  })
  ipcMain.handle('workspace:open-vscode', (_event, folder: string, relativePath?: string) =>
    openInVscode(folder, relativePath)
  )
  ipcMain.handle('workspace:create-worktree', (_event, folder: string, slug: string) =>
    createWorkspaceWorktree(folder, slug)
  )
  ipcMain.handle('workspace:list-worktrees', () => listOsvaWorktrees())
  ipcMain.handle('workspace:item-menu', (event, folder: string | null, path: string) =>
    popupItemMenu(BrowserWindow.fromWebContents(event.sender), folder, path)
  )
  ipcMain.handle('workspace:reveal-item', (_event, folder: string | null, path: string, mode: 'reveal' | 'folder') =>
    revealItem(folder, path, mode)
  )
  ipcMain.handle('workspace:git-branch', (_event, folder: string) => currentGitBranch(folder))
  ipcMain.handle('workspace:git-branches', (_event, folder: string) => listGitBranches(folder))
  ipcMain.handle('workspace:git-checkout', (_event, folder: string, branch: string) =>
    checkoutGitBranch(folder, branch)
  )
  ipcMain.handle('workspace:git-status', (_event, folder: string) => workspaceGitStatus(folder))
  ipcMain.handle('plugins:catalog', (_event, serverUrl?: string) =>
    fetchPluginsCatalog(serverUrl ?? settings.plugins?.serverUrl)
  )
  ipcMain.handle('plugins:take-install-request', () => {
    const request = pendingPluginInstall
    pendingPluginInstall = null
    return request
  })

  ipcMain.handle('models:list', async (_event, providerId: string) => {
    const provider = settings.providers.find((p) => p.id === providerId)
    if (!provider) return []
    try {
      return await listModels(provider)
    } catch {
      return []
    }
  })

  ipcMain.handle('decisions:run', (_event, req: DecisionRequest) => runDecision(settings, req))
  // Testa a configuração que está na tela (pode ainda não ter sido salva).
  ipcMain.handle('decisions:test', (_event, provider: DecisionProviderConfig) => testDecisionProvider(provider))

  // Bots do OpenBot: o teste recebe o servidor ainda não salvo; o resto usa o salvo.
  const botsServer = (): OpenBotServerConfig => normalizeBotsConfig(settings.bots).server
  ipcMain.handle('bots:test', (_event, server: OpenBotServerConfig) => testOpenBot(server))
  ipcMain.handle('bots:list', () => listBots(botsServer()))
  ipcMain.handle('bots:open', (_event, botIds: string[]) => openBotConversation(botsServer(), botIds))
  ipcMain.handle('bots:send', (_event, conversationId: string, text: string, botId: string | null) =>
    sendBotMessage(botsServer(), conversationId, text, botId)
  )
  ipcMain.handle('bots:messages', (_event, conversationId: string, botId: string | null) =>
    listBotMessages(botsServer(), conversationId, botId)
  )

  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Escolha a pasta de trabalho da conversa',
      buttonLabel: 'Usar esta pasta',
      properties: ['openDirectory', 'createDirectory']
    })
    const folder = result.canceled ? null : (result.filePaths[0] ?? null)
    if (folder) {
      // cria a estrutura .osvacode/ e instala as skills da stack detectada
      ensureProjectDir(folder)
      autoInstallSkills(folder)
    }
    return folder
  })

  ipcMain.handle('flow:exportFile', async (_event, fileName: string, content: string) => {
    if (!mainWindow) return false
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar orquestração',
      buttonLabel: 'Exportar',
      defaultPath: fileName,
      filters: [{ name: 'Orquestração do Osva Code', extensions: ['osvaflow'] }]
    })
    if (result.canceled || !result.filePath) return false
    writeFileSync(result.filePath, content, 'utf8')
    return true
  })

  ipcMain.handle('flow:importFile', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Importar orquestração',
      buttonLabel: 'Importar',
      properties: ['openFile'],
      filters: [
        { name: 'Orquestração do Osva Code', extensions: ['osvaflow', 'json'] }
      ]
    })
    const file = result.canceled ? null : result.filePaths[0]
    return file ? readFileSync(file, 'utf8') : null
  })
  ipcMain.handle('dialog:saveShareFile', async (_event, defaultName: string, content: string) => {
    if (!mainWindow) return false
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar automatização',
      buttonLabel: 'Exportar',
      defaultPath: join(app.getPath('downloads'), String(defaultName).replace(/[\\/]/g, '-')),
      filters: [{ name: 'Automatização do OsvaCode', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return false
    writeFileSync(result.filePath, String(content), 'utf-8')
    return true
  })

  ipcMain.handle('dialog:openShareFile', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Importar automatização',
      buttonLabel: 'Importar',
      properties: ['openFile'],
      filters: [{ name: 'Automatização do OsvaCode', extensions: ['json'] }]
    })
    const file = result.canceled ? null : (result.filePaths[0] ?? null)
    if (!file) return null
    if (statSync(file).size > 1024 * 1024) throw new Error('Arquivo grande demais (máximo 1 MB).')
    return readFileSync(file, 'utf-8')
  })

  ipcMain.handle('miniapps:list', () => listMiniApps())
  ipcMain.handle('miniapps:call', (_event, id: string, method: MiniAppCallMethod, args: unknown[], folder: string | null) =>
    callMiniApp(id, method, args, folder)
  )
  ipcMain.handle('miniapps:create-template', () => createMiniAppFromTemplate(settings.userName || ''))
  ipcMain.handle(
    'miniapps:create-from-html',
    (
      _event,
      input: { name: string; description: string; icon: string; permissions: MiniAppPermission[]; html: string }
    ) => createMiniAppFromHtml({ ...input, author: settings.userName || '' })
  )
  ipcMain.handle('miniapps:remove', (_event, id: string) => removeMiniApp(id))
  ipcMain.handle('miniapps:reveal', (_event, id: string) => {
    const found = listMiniApps().find((item) => item.manifest.id === id)
    if (found) shell.showItemInFolder(join(found.path, 'manifest.json'))
  })
  ipcMain.handle('miniapps:export', async (_event, id: string) => {
    if (!mainWindow) return null
    const { name, data } = exportMiniApp(id)
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar Mini App',
      buttonLabel: 'Exportar',
      defaultPath: join(app.getPath('downloads'), name),
      filters: [{ name: 'Mini App do OsvaCode', extensions: [MINI_APP_EXTENSION] }]
    })
    if (result.canceled || !result.filePath) return null
    writeFileSync(result.filePath, data)
    return result.filePath
  })
  ipcMain.handle('miniapps:import-file', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Importar Mini App',
      buttonLabel: 'Importar',
      properties: ['openFile'],
      filters: [{ name: 'Mini App do OsvaCode', extensions: [MINI_APP_EXTENSION, 'zip'] }]
    })
    const file = result.canceled ? null : (result.filePaths[0] ?? null)
    if (!file) return null
    return previewMiniAppZip(readFileSync(file), file)
  })
  ipcMain.handle('miniapps:import-folder', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Registrar pasta de Mini App',
      buttonLabel: 'Registrar',
      properties: ['openDirectory']
    })
    const folder = result.canceled ? null : (result.filePaths[0] ?? null)
    return folder ? previewMiniAppFolder(folder) : null
  })
  ipcMain.handle('miniapps:import-url', (_event, url: string) => previewMiniAppUrl(url))
  ipcMain.handle('miniapps:install', (_event, token: string, replace: boolean) => installMiniApp(token, replace))
  ipcMain.handle('miniapps:cancel-import', (_event, token: string) => cancelMiniAppImport(token))

  ipcMain.handle('dialog:pickAttachment', async (_event, kind: 'image' | 'file' | 'folder' | 'media') => {
    if (!mainWindow) return null
    if (kind === 'folder') {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Adicionar pasta',
        buttonLabel: 'Adicionar',
        properties: ['openDirectory']
      })
      const folder = result.canceled ? null : (result.filePaths[0] ?? null)
      return folder ? [readFolderAttachment(folder)] : null
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: kind === 'image' ? 'Adicionar imagem' : kind === 'media' ? 'Adicionar áudio ou vídeo' : 'Adicionar arquivo',
      buttonLabel: 'Adicionar',
      properties: kind === 'media' ? ['openFile'] : ['openFile', 'multiSelections'],
      filters:
        kind === 'image'
          ? [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] }]
          : kind === 'media'
            ? [{ name: 'Áudio e vídeo', extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS] }]
            : [{ name: 'Arquivos', extensions: ['*'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const picked: PickedAttachment[] = []
    for (const filePath of result.filePaths) {
      if (kind === 'image') {
        const image = readImageAttachment(filePath)
        if (image) picked.push(image)
        continue
      }
      // áudio e vídeo abrem o editor (recortar, transcrever, prints) em vez de virar texto
      if (kind === 'media' || mediaKindOf(filePath)) {
        try {
          const media = await openMedia(filePath)
          picked.push({ kind: 'media', name: media.name, media })
        } catch (err) {
          picked.push({
            kind: 'file',
            name: basename(filePath),
            text: `--- Arquivo anexado: ${basename(filePath)} ---\n(não deu para abrir como áudio ou vídeo: ${err instanceof Error ? err.message : String(err)})`
          })
        }
        continue
      }
      picked.push(readFileAttachment(filePath))
    }
    return picked.length > 0 ? picked : null
  })
  ipcMain.handle('media:trim', (_event, id: string, start: number, end: number) => trimMedia(id, start, end))
  ipcMain.handle('media:pcm', (_event, id: string, start: number, end: number) => extractPcm(id, start, end))
  ipcMain.handle('media:close', (_event, id: string) => closeMedia(id))
  ipcMain.handle('media:preview', (_event, id: string) => previewMedia(id))
  // só reabre recortes que o próprio editor criou (o caminho veio do mediaTrim)
  ipcMain.handle('media:open', (_event, path: string) => {
    if (!isTrimmedMedia(path)) throw new Error('Esse arquivo não foi criado pelo editor de mídia.')
    return openMedia(path)
  })

  ipcMain.handle(
    'chat:send',
    async (_event, requestId: string, history: ChatMessage[], options?: ChatSendOptions) => {
      const provider = options?.providerId
        ? (settings.providers.find((item) => item.id === options.providerId) ?? activeProvider())
        : activeProvider()
      const flow = options?.flowId
        ? (settings.flows ?? []).find((item) => item.id === options.flowId)
        : undefined
      const useFlow = !!options?.flowId && !options?.design && !options?.cliAgent
      if (useFlow && !flow) {
        emitTo(requestId, {
          type: 'error',
          message: 'Essa orquestração não existe mais. Abra Configurações → Orquestração.'
        })
        return
      }
      const cliAgent = options?.design ? null : (options?.cliAgent ?? null)
      if (!cliAgent && !useFlow && !provider) {
        emitTo(requestId, {
          type: 'error',
          message: 'Nenhum provedor de modelo configurado. Abra as Configurações.'
        })
        return
      }

      const folder = options?.folder ?? null
      const mode = normalizePermissionMode(options?.mode, settings.defaultPermissionMode ?? 'ask')
      await mcp.setWorkspace(folder)

      // "/acao args" e "/skill" viram o prompt completo só no que vai ao modelo;
      // a conversa na tela continua mostrando o comando curto que o usuário digitou
      history = history.map((message) =>
        message.role === 'user'
          ? { ...message, content: expandSlashCommands(folder, message.content) }
          : message
      )

      let systemPrompt = folder
        ? `${settings.systemPrompt}\n\nPasta de trabalho: ${folder}.\n` +
          'Você pode ler e editar os arquivos desta pasta. Mantenha o contexto das mensagens anteriores. ' +
          'Se o usuário pedir para alterar um arquivo já criado, grave de novo no mesmo caminho. ' +
          'Se ele só perguntar, responda em texto e não crie outro arquivo. ' +
          `O path do arquivo é absoluto e começa com ${folder} uma única vez. Não repita essa pasta no meio do caminho.`
        : settings.systemPrompt

      if (folder) {
        // garante a estrutura .osvacode/ (pastas antigas ganham na 1ª mensagem),
        // instala skills da stack detectada e injeta tudo no prompt
        ensureProjectDir(folder)
        autoInstallSkills(folder)
        systemPrompt += projectPromptBlock(folder, loadProjectContext(folder))
      }

      systemPrompt += await mobileDevicesPromptBlock(folder)

      // desenho e compactação só usam o plano para travar a escrita; não respondem com um plano
      if (options?.design || options?.compact) {
        if (mode === 'plan') systemPrompt += '\n\nNão crie, edite nem apague arquivos e não rode comandos.'
      } else {
        systemPrompt += permissionModePrompt(mode)
      }

      if (options?.design) {
        systemPrompt += `\n\n${designInstructions(options.design)}`
      } else {
        systemPrompt += `\n\n${ARTIFACT_INSTRUCTIONS}`
        // os CLIs (Claude, Cursor…) usam os MCPs deles, não os do app
        if (!options?.cliAgent && canvaStatus(mcp, allMcpServers()).connected) {
          systemPrompt +=
            '\n\nCanva: as ferramentas do Canva estão conectadas. Quando o usuário pedir uma apresentação, ' +
            'documento, banner ou post, crie o design no Canva com elas (não em HTML) e diga o título do design. ' +
            'Para editar um design existente, use o design_id informado e as ferramentas de edição do Canva.'
        }
      }

      const controller = new AbortController()
      activeRequests.set(requestId, controller)
      const modeChannel = createModeChannel(mode)
      requestModes.set(requestId, { channel: modeChannel, folder })
      const emit = (event: Parameters<typeof emitTo>[1]): void => {
        // servidor local que o agente subiu: vira pergunta no chat, não evento da resposta
        if (event.type === 'dev-server') {
          if (folder) devServerSeen.feedText(folder, event.url)
          return
        }
        emitTo(requestId, event)
      }
      const requestPermission = (
        request: PermissionRequest,
        via?: (event: StreamEvent) => void
      ): Promise<'allow' | 'deny'> => resolvePermission(requestId, request, controller.signal, via)
      if (cliAgent) {
        const cwd = cliCwd(folder)
        // o CLI trabalha em cwd: é essa a pasta que "Aceitar edições" libera
        requestModes.set(requestId, { channel: modeChannel, folder: cwd })
        // todo CLI ganha o navegador interno como ferramenta (MCP local do app)
        const browserMcp = !options?.compact ? await ensureBrowserMcp() : null
        if (browserMcp) systemPrompt += `\n\n${BROWSER_PROMPT}`
        void runCliAgent({
          agent: cliAgent,
          config: withConversationProfile(settings.terminal, cliAgent, options?.cliProfileId),
          cwd,
          folder,
          systemPrompt,
          model: options?.cliModel,
          effort: options?.cliEffort,
          history,
          resume: options?.cliSession,
          allowFileWrites: mode !== 'plan',
          mode: modeChannel,
          compact: options?.compact,
          mcpServers: pluginMcpServers(settings.plugins?.installed),
          emit,
          requestPermission,
          signal: controller.signal,
          browserMcp
        }).finally(() => endChatRequest(requestId))
        return
      }
      // cada geração fica presa à pasta da conversa dela, mesmo com outra rodando ao lado
      const scope = await mcp.acquire(folder)
      if (options?.compact) {
        // Modelo comum: o resumo vem do próprio modelo ativo, sem ferramentas que alterem arquivos.
        if (!provider) {
          emit({ type: 'error', message: 'Nenhum provedor de modelo configurado para compactar.' })
          emit({ type: 'done' })
          endChatRequest(requestId)
          scope.release()
          return
        }
        void runChat({
          provider,
          systemPrompt,
          history: [...history, { role: 'user', content: COMPACT_PROMPT }],
          mcp: scope,
          emit: compactEmit(emit, controller.signal),
          requestPermission: async () => 'deny',
          signal: controller.signal,
          allowFileWrites: false
        }).finally(() => {
          endChatRequest(requestId)
          scope.release()
        })
        return
      }
      const run = useFlow
        ? runFlow({
            flow: flow!,
            providers: settings.providers,
            systemPrompt,
            history,
            mcp: scope,
            emit,
            requestPermission,
            signal: controller.signal,
            allowFileWrites: mode !== 'plan',
            cli: { cwd: cliCwd(folder), folder, config: settings.terminal },
            decisionProviders: settings.decisions?.providers ?? [],
            decide: (request) => runDecision(settings, request)
          })
        : runChat({
            provider: provider!,
            systemPrompt,
            history,
            mcp: scope,
            emit,
            requestPermission,
            signal: controller.signal,
            allowFileWrites: mode !== 'plan',
            design: options?.design
          })
      void run.finally(() => {
        endChatRequest(requestId)
        scope.release()
      })
    }
  )

  ipcMain.handle(
    'chat:permission-response',
    (_event, permissionId: string, decision: PermissionDecision, edited?: string) => {
      respondPermission(permissionId, decision, typeof edited === 'string' ? edited : undefined)
    }
  )

  // Troca o modo de uma geração em andamento: vale já para o próximo pedido de permissão.
  ipcMain.handle('chat:set-mode', (_event, requestId: string, mode: unknown) => {
    requestModes.get(requestId)?.channel.set(normalizePermissionMode(mode))
  })

  ipcMain.handle('chat:simplify', (_event, requestId: string, text: string) => {
    const provider = activeProvider()
    if (!provider) {
      emitTo(requestId, { type: 'error', message: 'Nenhum provedor de modelo configurado.' })
      return
    }
    const controller = new AbortController()
    activeRequests.set(requestId, controller)
    void runSimplify({
      provider,
      text,
      emit: (event) => emitTo(requestId, event),
      signal: controller.signal
    }).finally(() => activeRequests.delete(requestId))
  })

  ipcMain.handle('chat:abort', (_event, requestId: string) => {
    activeRequests.get(requestId)?.abort()
    activeRequests.delete(requestId)
  })

  ipcMain.handle('sync:list', async () => {
    const auth = syncAuth()
    if (!settings.openWebUi.enabled || !auth) return []
    try {
      return await owuiListChats(auth)
    } catch (err) {
      console.error('sync:list falhou:', err)
      return []
    }
  })

  ipcMain.handle('sync:pull', async (_event, id: string) => {
    const auth = syncAuth()
    if (!auth) throw new Error('Sem credenciais para o Open WebUI. Faça login.')
    return owuiPullChat(auth, id)
  })

  ipcMain.handle('sync:push', async (_event, payload: SyncPushPayload) => {
    const auth = syncAuth()
    if (!settings.openWebUi.enabled || !auth || payload.messages.length === 0) return null
    try {
      return await owuiPushChat(auth, payload)
    } catch (err) {
      console.error('sync:push falhou:', err)
      return null
    }
  })

  ipcMain.handle('project:read', (_event, folder: string) => readProjectFiles(folder))

  ipcMain.handle('project:catalog', (_event, folder: string) => catalogStatus(folder))

  ipcMain.handle('project:install-catalog-skill', (_event, folder: string, id: string) => {
    installCatalogSkill(folder, id)
  })

  ipcMain.handle('project:save-instructions', (_event, folder: string, content: string) => {
    saveProjectInstructions(folder, content)
  })

  ipcMain.handle('project:save-notes', (_event, folder: string, content: string) => {
    saveProjectNotes(folder, content)
  })

  ipcMain.handle('project:save-skill', (_event, folder: string, name: string, content: string) => {
    return saveProjectSkill(folder, name, content)
  })

  ipcMain.handle('project:delete-skill', (_event, folder: string, name: string) => {
    deleteProjectSkill(folder, name)
  })

  ipcMain.handle('project:save-action', (_event, folder: string, name: string, content: string) => {
    return saveProjectAction(folder, name, content)
  })

  ipcMain.handle('project:delete-action', (_event, folder: string, name: string) => {
    deleteProjectAction(folder, name)
  })

  ipcMain.handle('project:commands', (_event, folder: string | null) => listSlashCommands(folder))

  ipcMain.handle('sync:delete', async (_event, owuiId: string) => {
    const auth = syncAuth()
    if (!auth) return false
    try {
      await owuiDeleteChat(auth, owuiId)
      return true
    } catch (err) {
      console.error('sync:delete falhou:', err)
      return false
    }
  })

  ipcMain.handle('auth:session', () => session)

  ipcMain.handle(
    'auth:login',
    async (_event, email: string, password: string, serverUrl?: string) => {
      const url = resolveServerUrl(serverUrl)
      const result = await owuiSignin(url, email, password)
      if (result.user.role === 'pending') {
        throw new Error(
          'Sua conta ainda está aguardando aprovação do administrador. Tente novamente mais tarde.'
        )
      }
      session = result
      saveSessionFile(session)
      rememberServerUrl(url)
      teamSync.restartPresence()
      return session
    }
  )

  ipcMain.handle(
    'auth:signup',
    async (_event, name: string, email: string, password: string, serverUrl?: string) => {
      const url = resolveServerUrl(serverUrl)
      const result = await owuiSignup(url, name, email, password)
      rememberServerUrl(url)
      // contas novas nascem pendentes: só entram no app depois de aprovadas
      if (result.user.role !== 'pending') {
        session = result
        saveSessionFile(session)
        teamSync.restartPresence()
      }
      return result
    }
  )

  // Modo anônimo/local: entra sem conta e sem Open WebUI. A sincronização fica
  // desligada (token vazio) e as conversas são guardadas só neste computador.
  ipcMain.handle('auth:anonymous', () => {
    session = {
      token: '',
      serverUrl: '',
      user: {
        id: 'local',
        name: settings.userName?.trim() || 'Convidado',
        email: '',
        role: 'local'
      }
    }
    saveSessionFile(session)
    teamSync.restartPresence()
    return session
  })

  ipcMain.handle('auth:logout', () => {
    session = null
    clearSessionFile()
    teamSync.restartPresence()
  })

  ipcMain.handle('conversations:load', (_event, userId: unknown) =>
    typeof userId === 'string' ? loadConversations(userId) : null
  )
  ipcMain.handle('conversations:save', (_event, userId: unknown, json: unknown) => {
    if (typeof userId !== 'string' || typeof json !== 'string') return
    saveConversations(userId, json)
  })
  // Versão síncrona: usada no beforeunload, quando a janela fecha com algo pendente.
  ipcMain.on('conversations:save-sync', (event, userId: unknown, json: unknown) => {
    try {
      if (typeof userId === 'string' && typeof json === 'string') saveConversations(userId, json)
    } catch (err) {
      console.error('conversations:save-sync falhou:', err)
    }
    event.returnValue = null
  })

  ipcMain.handle('browser:navigate', (_event, url: string) => browserNavigate(url))
  ipcMain.handle('browser:open-file', (_event, relativePath: string) => browserOpenFile(relativePath))
  ipcMain.handle('browser:command', (_event, command: 'back' | 'forward' | 'reload' | 'stop') =>
    browserCommand(command)
  )
  ipcMain.handle('browser:new-tab', (_event, url?: unknown) => newTab(typeof url === 'string' ? url : undefined))
  ipcMain.handle('browser:close-tab', (_event, id: unknown) =>
    typeof id === 'string' ? closeTab(id) : browserState()
  )
  ipcMain.handle('browser:activate-tab', (_event, id: unknown) =>
    typeof id === 'string' ? activateTab(id) : browserState()
  )
  ipcMain.handle('browser:bounds', (_event, bounds: BrowserBounds | null) => {
    setBrowserBounds(bounds)
  })
  ipcMain.handle('browser:state', () => browserState())
  // links do chat: abrem no navegador interno; se ele não estiver pronto, no do sistema
  ipcMain.handle('browser:open-link', (_event, url: string) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) return false
    if (revealWebUrl(url)) return true
    void shell.openExternal(url.trim())
    return false
  })
  ipcMain.handle('browser:link-menu', (event, url: string) => {
    if (typeof url === 'string') popupLinkMenu(BrowserWindow.fromWebContents(event.sender), url)
  })
  ipcMain.handle('browser:external', () => {
    browserOpenExternal()
  })

  ipcMain.handle('devices:scan', (_event, folder: string | null) => scanMobileDevices(folder))
  ipcMain.handle('devices:start', (_event, platform: MobilePlatform, id: string) =>
    startMobileDevice(platform, String(id))
  )
  ipcMain.handle('game:detect', (_event, folder: string | null) => detectGameSources(folder))
  ipcMain.handle('game:load', (_event, source: GameSource, folder: string | null) => loadGame(source, folder))
  ipcMain.handle('game:command', (_event, command: GameCommand) => gameCommand(command))
  ipcMain.handle('game:auto-reload', (_event, enabled: boolean) => setGameAutoReload(Boolean(enabled)))
  ipcMain.handle('game:bounds', (_event, bounds: BrowserBounds | null) => {
    setGameBounds(bounds)
  })
  ipcMain.handle('game:state', () => gameState())
  ipcMain.handle('game:logs', () => gameLogs())
  ipcMain.handle('game:clear-logs', () => {
    clearGameLogs()
  })

  setTerminalEventSink((event) => {
    if (event.type === 'status') terminalFolders.set(event.sessionId, event.session.cwd)
    else if (event.type === 'exit') terminalFolders.delete(event.sessionId)
    else if (event.type === 'data') {
      const folder = terminalFolders.get(event.sessionId)
      if (folder) devServerSeen.feed(folder, event.data)
    }
    remoteHost?.onTerminalEvent(event)
    sendToWindow('terminal:event', event)
  })
  ipcMain.handle('terminal:tools', () => detectTerminalTools())
  ipcMain.handle('cli:updates', (_event, fresh?: boolean) => listCliUpdates(settings.terminal, fresh === true))
  ipcMain.handle('cli:update', (_event, agent: unknown) => {
    if (!isCliAgentId(agent)) throw new Error('CLI desconhecido.')
    return updateCli(agent, settings.terminal)
  })
  ipcMain.handle('work-items:providers', () => workItemDeps().providers())
  ipcMain.handle('work-items:list', () => listActiveWorkItems(workItemDeps()))
  ipcMain.handle('work-items:get', async (_event, id: unknown, folder: unknown) => {
    const info = typeof folder === 'string' && folder ? await readProjectInfo(folder) : null
    return getWorkItemById(workItemDeps(), String(id ?? ''), info?.repo ?? null)
  })
  ipcMain.handle('work-items:detect', async (_event, folder: unknown) => {
    if (typeof folder !== 'string' || !folder) return null
    const deps = workItemDeps()
    if (deps.providers().length === 0) return null
    const [info, branch] = await Promise.all([readProjectInfo(folder), currentGitBranch(folder)])
    if (!branch) return null
    // uma consulta por pasta e branch nesta execução: trocar de conversa não chama a API de novo
    const key = `${folder}|${branch}`
    const cached = detectedWorkItems.get(key)
    if (cached !== undefined) return cached
    const found = await detectWorkItem(deps, branch, info?.repo ?? null)
    detectedWorkItems.set(key, found)
    return found
  })
  ipcMain.handle('team-watch:state', () => teamWatchState())
  ipcMain.handle('team-watch:start', async (_event, raw: unknown, allowed: unknown, minutes: unknown) => {
    const content = watchContent(raw)
    if (!content) throw new Error('Conversa inválida para compartilhar.')
    const codes = Array.isArray(allowed) ? allowed.filter((code): code is string => typeof code === 'string') : []
    const duration = WATCH_DURATIONS_MIN.find((value) => value === minutes) ?? 60
    await teamWatchHost.start({ ...content, allowed: codes, minutes: duration })
    return teamWatchState()
  })
  ipcMain.handle('team-watch:publish', (_event, raw: unknown) => {
    const content = watchContent(raw)
    if (content) teamWatchHost.publish(content)
  })
  ipcMain.handle('team-watch:revoke', (_event, code: unknown) => teamWatchHost.revoke(String(code ?? '')))
  ipcMain.handle('team-watch:stop', () => teamWatchHost.stop())
  ipcMain.handle('team-watch:watch', (_event, code: unknown) => {
    teamWatchViewer.watch(String(code ?? ''))
    return teamWatchState()
  })
  ipcMain.handle('team-watch:leave', () => teamWatchViewer.leave())
  ipcMain.handle('team:get', () => getTeam(session))
  ipcMain.handle('team:add', (_event, code: unknown, name: unknown) => {
    const state = addTeamMember(session, String(code ?? ''), String(name ?? ''))
    teamSync.restartPresence()
    return state
  })
  ipcMain.handle('team:rename', (_event, code: unknown, name: unknown) =>
    renameTeamMember(session, String(code ?? ''), String(name ?? ''))
  )
  ipcMain.handle('team:remove', (_event, code: unknown) => {
    const state = removeTeamMember(session, String(code ?? ''))
    teamSync.restartPresence()
    return state
  })
  ipcMain.handle('team:confirm-key', (_event, code: unknown, confirmed: unknown) => {
    const state = confirmTeamKey(session, String(code ?? ''), confirmed === true)
    teamSync.restartPresence()
    return state
  })
  ipcMain.handle('team:set-relay', (_event, enabled: unknown, url: unknown) => {
    const state = setTeamRelay(session, enabled === true, typeof url === 'string' ? url : undefined)
    teamSync.restartPresence()
    return state
  })
  ipcMain.handle('team-sync:focus', (_event, folder: unknown, workItem: unknown) =>
    teamSync.focus(typeof folder === 'string' && folder ? folder : null, isWorkItemRef(workItem) ? workItem : null)
  )
  ipcMain.handle('team-sync:dismiss', (_event, id: unknown) => teamSync.dismiss(String(id ?? '')))
  ipcMain.handle('team-sync:serve', (_event, folder: unknown, devCommand: unknown) => {
    if (typeof folder !== 'string' || !folder) throw new Error('Abra uma pasta de projeto antes.')
    return teamSync.serve(folder, typeof devCommand === 'string' ? devCommand : '')
  })
  ipcMain.handle('team-sync:use-peer', (_event, folder: unknown, peerCode: unknown) => {
    if (typeof folder !== 'string' || !folder) throw new Error('Abra uma pasta de projeto antes.')
    return teamSync.usePeer(folder, String(peerCode ?? ''))
  })
  ipcMain.handle('team-sync:pull', (_event, folder: unknown) => {
    if (typeof folder !== 'string' || !folder) throw new Error('Abra uma pasta de projeto antes.')
    return teamSync.pull(folder)
  })
  ipcMain.handle('team-sync:state', () => teamSync.state())
  ipcMain.handle('team-sync:host-start', (_event, opts: unknown) => {
    const input = typeof opts === 'object' && opts !== null ? opts : {}
    const folder = 'folder' in input && typeof input.folder === 'string' ? input.folder : ''
    if (!folder) throw new Error('Abra uma pasta de projeto antes de iniciar a sessão.')
    const devCommand = 'devCommand' in input && typeof input.devCommand === 'string' ? input.devCommand : ''
    const port = 'port' in input && typeof input.port === 'number' ? input.port : undefined
    const useTunnel = 'useTunnel' in input && input.useTunnel === true
    return teamSync.hostStart({ folder, devCommand, port, useTunnel })
  })
  ipcMain.handle('team-sync:host-stop', (_event, removeWorktree: unknown) => teamSync.hostStop(removeWorktree === true))
  ipcMain.handle('team-sync:host-approve', (_event, id: unknown) => teamSync.hostApprove(String(id ?? '')))
  ipcMain.handle('team-sync:host-discard', (_event, id: unknown) => teamSync.hostDiscard(String(id ?? '')))
  ipcMain.handle('team-sync:host-revert', () => teamSync.hostRevert())
  ipcMain.handle('team-sync:host-preview', (_event, url: unknown) =>
    teamSync.hostSetPreview(typeof url === 'string' ? url : null)
  )
  ipcMain.handle('team-sync:join', (_event, invite: unknown, folder: unknown) =>
    teamSync.join(String(invite ?? ''), String(folder ?? ''))
  )
  ipcMain.handle('team-sync:leave', () => teamSync.leave())
  ipcMain.handle('team-sync:sync', (_event, auto: unknown, allowNoGate: unknown) =>
    teamSync.sync({ auto: auto === true, allowNoGate: allowNoGate === true })
  )
  ipcMain.handle('team-sync:set-auto', (_event, on: unknown) => teamSync.setAutoSync(on === true))
  ipcMain.handle('cli:limits', (_event, fresh?: boolean) => readCliLimits(settings.terminal, fresh === true))
  ipcMain.handle('cli:auth', async (_event, agent: CliAgentId, profileId?: string | null) => {
    const status = await cliAuthStatus(agent, settings.terminal, profileId)
    if (status.profileId && status.account) {
      const current = settings.terminal?.profiles?.find((p) => p.agent === agent && p.id === status.profileId)
      if (current && current.account !== status.account) {
        settings = {
          ...settings,
          terminal: setCliProfileAccount(settings.terminal, agent, status.profileId, status.account)
        }
        saveSettings(settings)
      }
    }
    return status
  })
  ipcMain.handle('cli:profile-create', (_event, agent: CliAgentId, name: string) => {
    const { profile, terminal } = createCliProfile(settings.terminal, agent, name)
    settings = { ...settings, terminal }
    saveSettings(settings)
    clearCliLimitsCache(agent)
    return { profile, terminal }
  })
  ipcMain.handle('cli:profile-select', (_event, agent: CliAgentId, profileId: string | null) => {
    const terminal = selectCliProfile(settings.terminal, agent, profileId)
    settings = { ...settings, terminal }
    saveSettings(settings)
    clearCliLimitsCache(agent)
    return terminal
  })
  ipcMain.handle('cli:profile-rename', (_event, agent: CliAgentId, profileId: string, name: string) => {
    const terminal = renameCliProfile(settings.terminal, agent, profileId, name)
    settings = { ...settings, terminal }
    saveSettings(settings)
    return terminal
  })
  ipcMain.handle('cli:profile-delete', async (_event, agent: CliAgentId, profileId: string) => {
    await logoutCliAgent(agent, settings.terminal, profileId).catch(() => {})
    const terminal = deleteCliProfile(settings.terminal, agent, profileId)
    settings = { ...settings, terminal }
    saveSettings(settings)
    clearCliLimitsCache(agent)
    return terminal
  })
  ipcMain.handle('cli:logout', async (_event, agent: CliAgentId, profileId?: string | null) => {
    const res = await logoutCliAgent(agent, settings.terminal, profileId)
    clearCliLimitsCache(agent)
    return res
  })
  ipcMain.handle('cli:subagents', (_event, folder: string | null) => listSubagents(folder || null, settings.terminal))
  ipcMain.handle('cli:usage', async () =>
    (await listCliUsage()).map((item) => ({ ...item, running: item.running || isCliAgentRunning(item.id) }))
  )
  ipcMain.handle(
    'terminal:start',
    async (
      _event,
      input: {
        sessionId: string
        target: TerminalTarget
        cwd?: string | null
        cols?: number
        rows?: number
        initialInput?: string
        restart?: boolean
        adoptSessionId?: string
        login?: boolean
        authAction?: CliAuthAction
        permissionMode?: PermissionMode
      }
    ) => {
      let { cwd, login, authAction } = input
      const extraArgs =
        input.target !== 'shell' && input.permissionMode
          ? ptyModeArgs(input.target, normalizePermissionMode(input.permissionMode), settings.terminal)
          : []
      if (input.target !== 'shell') {
        if (authAction) {
          login = true
          if (!cwd) {
            cwd = join(app.getPath('userData'), 'cli-chat')
            mkdirSync(cwd, { recursive: true })
          }
        } else if (login) {
          const shouldLogin = (await cliAuthStatus(input.target, settings.terminal)).loggedIn === false
          login = shouldLogin
          if (shouldLogin) authAction = 'login'
          if (!cwd) {
            cwd = join(app.getPath('userData'), 'cli-chat')
            mkdirSync(cwd, { recursive: true })
          }
        }
      }
      return startTerminalSession({ ...input, cwd, login, authAction, config: settings.terminal, extraArgs })
    }
  )
  ipcMain.handle('terminal:write', (_event, sessionId: string, data: string) => {
    writeTerminalSession(sessionId, data)
  })
  ipcMain.handle('terminal:send-line', (_event, sessionId: string, text: string) => {
    sendTerminalLine(sessionId, text)
  })
  ipcMain.handle('terminal:resize', (_event, sessionId: string, cols: number, rows: number) => {
    resizeTerminalSession(sessionId, cols, rows)
  })
  ipcMain.handle('terminal:stop', (_event, sessionId: string) => {
    stopTerminalSession(sessionId)
  })
  ipcMain.handle('terminal:history', (_event, sessionId: string) => getTerminalHistory(sessionId))
  ipcMain.handle('terminal:list', () => listTerminalSessions())

  // Acesso remoto (app do celular)
  const remote = (): RemoteHost => {
    if (!remoteHost) throw new Error('O acesso remoto ainda está iniciando.')
    return remoteHost
  }
  ipcMain.handle('remote:state', () => remote().state())
  ipcMain.handle('remote:set-enabled', (_event, enabled: boolean) => remote().setEnabled(enabled === true))
  ipcMain.handle('remote:start-pairing', () => remote().startPairing())
  ipcMain.handle('remote:cancel-pairing', () => remote().cancelPairing())
  ipcMain.handle('remote:revoke', (_event, deviceId: string) => remote().revoke(deviceId))
  ipcMain.handle('remote:set-tunnel', (_event, on: boolean) => remote().setTunnel(on === true))
  ipcMain.handle('remote:configure-relay', (_event, input: { enabled?: unknown; url?: unknown }) =>
    remote().configureRelay({
      ...(typeof input?.enabled === 'boolean' ? { enabled: input.enabled } : {}),
      ...(typeof input?.url === 'string' ? { url: input.url } : {})
    })
  )
  ipcMain.handle('remote:regenerate-token', () => remote().regenerateToken())
  ipcMain.on('remote:publish', (_event, snapshot: RemoteSnapshot) => remoteHost?.updateSnapshot(snapshot))
  ipcMain.on('remote:prompt-rejected', (_event, conversationId: string, message: string) =>
    remoteHost?.promptRejected(String(conversationId), String(message))
  )
  ipcMain.on('remote:start-result', (_event, ref: string, conversationId: string | null, error: string | null) => {
    const id = typeof conversationId === 'string' && conversationId ? conversationId : null
    remoteHost?.startResult(
      String(ref),
      id ? { conversationId: id } : { error: String(error || 'O computador não conseguiu criar a conversa.') }
    )
  })

  // Acesso a outro OsvaCode desktop
  // Segundo plano: iniciar com o sistema, escondido na bandeja
  ipcMain.handle('app:background-state', () => backgroundState())
  ipcMain.handle('app:set-open-at-login', (_event, on: boolean) => setOpenAtLogin(on === true))

  ipcMain.handle('remote-client:state', () => remoteClient.state())
  ipcMain.handle('remote-client:pair', (_event, link: string) => remoteClient.pair(String(link ?? '')))
  ipcMain.handle('remote-client:set-relay', (_event, url: string) => remoteClient.setRelayUrl(String(url ?? '')))
  ipcMain.handle('remote-client:cancel-pairing', () => remoteClient.cancelPairing())
  ipcMain.handle('remote-client:connect', (_event, hostId: string) => remoteClient.connect(String(hostId)))
  ipcMain.handle('remote-client:disconnect', () => remoteClient.disconnect())
  ipcMain.handle('remote-client:retry', () => remoteClient.retryNow())
  ipcMain.handle('remote-client:forget', (_event, hostId: string) => remoteClient.forget(String(hostId)))
  ipcMain.handle('remote-client:send', (_event, request: RemoteClientRequest) => remoteClient.send(request))
}

/**
 * Ao acordar da suspensão (computador dormiu), as conexões de streaming ficam
 * meio-abertas e a resposta trava. Interrompemos as gerações ativas na hora e
 * avisamos a interface, que oferece um botão "Continuar".
 */
function registerPowerHandlers(): void {
  powerMonitor.on('resume', () => {
    for (const [requestId, controller] of [...activeRequests]) {
      emitTo(requestId, {
        type: 'interrupted',
        message:
          'A resposta foi interrompida porque o computador suspendeu (dormiu). ' +
          'Clique em Continuar para gerar a resposta novamente.'
      })
      controller.abort()
    }
  })
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax
  const vy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)))
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}

function trayIcon(): Electron.NativeImage {
  const px = 32
  const bitmap = Buffer.alloc(px * px * 4)
  const cx = 0.45
  const cy = 0.5
  const rRing = 0.33
  const angLim = (52 * Math.PI) / 180
  const ex = cx + rRing * Math.cos(angLim)
  const eyTop = cy - rRing * Math.sin(angLim)
  const eyBot = cy + rRing * Math.sin(angLim)

  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const u = (x + 0.5) / px
      const v = (y + 0.5) / px
      const ang = Math.atan2(v - cy, u - cx)
      const dRing =
        Math.abs(ang) <= angLim
          ? Math.min(Math.hypot(u - ex, v - eyTop), Math.hypot(u - ex, v - eyBot)) - 0.062
          : Math.abs(Math.hypot(u - cx, v - cy) - rRing) - 0.062
      const dNodes = Math.min(
        Math.hypot(u - ex, v - eyTop) - 0.08,
        Math.hypot(u - ex, v - eyBot) - 0.08,
        Math.hypot(u - (cx - rRing), v - cy) - 0.088
      )
      const dChevron =
        Math.min(segDist(u, v, 0.7, 0.38, 0.9, 0.5), segDist(u, v, 0.9, 0.5, 0.7, 0.62)) - 0.056
      const dSpark = (Math.abs(u - 0.44) + Math.abs(v - 0.5)) * Math.SQRT1_2 - 0.076

      const sd = Math.min(dRing, dNodes, dChevron, dSpark)
      const alpha = Math.max(0, Math.min(1, 0.5 - sd * px))
      const i = (y * px + x) * 4
      bitmap[i + 3] = Math.round(alpha * 255)
    }
  }
  const image = nativeImage.createFromBitmap(bitmap, { width: px, height: px, scaleFactor: 2 })
  image.setTemplateImage(true)
  return image
}

function showMainWindow(): void {
  if (!mainWindow) createWindow()
  else {
    mainWindow.show()
    mainWindow.focus()
  }
}

function refreshTray(): void {
  // toda abertura/fechamento do túnel das automações passa por aqui
  setKeepAwake('hooks-tunnel', Boolean(tunnelUrl()))
  if (!tray) return
  const url = tunnelUrl()
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: 'Abrir OsvaCode', click: () => showMainWindow() },
    {
      label: url ? 'Encerrar túnel' : 'Abrir túnel',
      click: () => {
        if (url) {
          stopTunnel()
          mainWindow?.webContents.send('automation:tunnel', null)
          refreshTray()
          return
        }
        void startTunnel(hookPort, () => {
          mainWindow?.webContents.send('automation:tunnel', null)
          refreshTray()
        })
          .then((next) => {
            mainWindow?.webContents.send('automation:tunnel', next)
            refreshTray()
          })
          .catch(() => refreshTray())
      }
    }
  ]
  if (url) template.push({ label: url, enabled: false })
  template.push(
    { type: 'separator' },
    {
      label: 'Sair',
      click: () => {
        quitting = true
        stopTunnel()
        app.quit()
      }
    }
  )
  tray.setContextMenu(template.length ? Menu.buildFromTemplate(template) : null)
  tray.setToolTip(url ? `OsvaCode · ${url}` : 'OsvaCode')
}

function installTray(): void {
  tray = new Tray(trayIcon())
  tray.on('click', () => showMainWindow())
  refreshTray()
}

function deliverHook(event: AutomationHookEvent): void {
  const note = new Notification({
    title: 'OsvaCode',
    body: 'Uma ferramenta disparou uma automatização.'
  })
  note.on('click', () => showMainWindow())
  note.show()
  if (!mainWindow) createWindow()
  const send = (): void => {
    mainWindow?.webContents.send('automation:hook', event)
  }
  if (mainWindow?.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', send)
  else send()
}

app.whenReady().then(async () => {
  if (!primaryInstance) return
  if (process.platform === 'darwin' && !app.isPackaged) {
    const icon = resolveAppIcon()
    if (icon) app.dock?.setIcon(icon)
  }
  settings = loadSettings()
  session = loadSessionFile()
  remoteHost = createRemoteHost()
  remoteClient.init()
  protocol.handle(MINI_APP_SCHEME, (request) => handleMiniAppRequest(request))
  protocol.handle(MEDIA_SCHEME, (request) => handleMediaRequest(request))
  protocol.handle(MODELS_SCHEME, (request) => handleModelRequest(request))
  registerIpc()
  teamSync.restartPresence()
  try {
    hookPort = await startAutomationHooks(() => settings, deliverHook)
  } catch (err) {
    console.error('Não foi possível abrir o endereço das automações:', err)
  }
  try {
    await remoteHost.init()
  } catch (err) {
    console.error('Não foi possível iniciar o acesso remoto:', err)
  }
  registerPowerHandlers()
  installTray()
  // Aberto pelo login do sistema: a janela carrega (as conversas e o celular dependem dela), mas fica escondida.
  createWindow(!startedHidden())
  initUpdater((status) => mainWindow?.webContents.send('update:status', status))
  startCliAutoUpdates(
    () => settings.terminal,
    () => sendToWindow('cli:updates-changed', null)
  )
  // o navegador interno fica pronto para o Claude antes da primeira mensagem
  void ensureBrowserMcp()
  if (handlesDeepLinks) {
    app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME)
    appReady = true
    const link = startupDeepLink ?? findDeepLink(process.argv)
    startupDeepLink = null
    if (link) void handleDeepLink(link)
  }
  preparePlugins()
  await mcp.sync(allMcpServers())

  app.on('activate', () => {
    showMainWindow()
  })
})

app.on('window-all-closed', () => {
  // O ícone na barra mantém os webhooks e os horários enquanto o processo vive.
})

app.on('before-quit', () => {
  closeAllMedia()
  quitting = true
  stopTunnel()
  remoteHost?.shutdown()
  remoteClient.shutdown()
  teamWatchHost.stop()
  teamWatchViewer.leave()
  teamSync.shutdown()
  closeAllTerminals()
  closeAllCliAgents()
  stopBrowserMcp()
  flushMiniAppStores()
  void mcp.closeAll()
  // Depois de gravar tudo: troca os binários ao fechar se houver update baixado.
  applyUpdateOnQuit()
})
