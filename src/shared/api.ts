import type {
  CliSubagent,
  AppSettings,
  BackgroundState,
  AuthSession,
  BrowserBounds,
  BrowserState,
  GameCommand,
  GameLogEntry,
  GameSource,
  GameSourceScan,
  GameState,
  AutomationHookEvent,
  ChatEventPayload,
  ChatMessage,
  CliAgentId,
  CliAuthAction,
  CliAuthStatus,
  CliLimits,
  CliProfile,
  CliUpdateInfo,
  CliUsageStatus,
  FileChange,
  GitBranchInfo,
  PickedAttachment,
  PluginCatalogResult,
  PluginInstallRequest,
  ChatSendOptions,
  DecisionProviderConfig,
  DecisionRequest,
  DecisionResult,
  OpenBotBot,
  OpenBotMessage,
  OpenBotServerConfig,
  OpenBotStatus,
  McpServerStatus,
  PermissionDecision,
  PermissionMode,
  RemoteChatStub,
  SlashCommand,
  SyncMessage,
  SyncPushPayload,
  WorkspaceDocument,
  WorkspaceFileStatus,
  WorkspaceFileContent,
  TerminalCliConfig,
  TerminalEvent,
  TerminalSessionInfo,
  TerminalTarget,
  TerminalToolStatus
} from './types'
import type { TeamState } from './team'
import type { WorkItem, WorkItemRef } from './workItems'
import type { TeamSyncState } from './teamSync'
import type { TeamWatchState } from './teamWatch'
import type { RemoteMessage } from './remote'

import type {
  MiniAppCallMethod,
  MiniAppImportPreview,
  MiniAppPermission,
  MiniAppSummary
} from './miniApps'
import type {
  RemoteClientEvent,
  RemoteClientRequest,
  RemoteClientState,
  RemoteHostState,
  RemotePairingOffer,
  RemoteRendererCommand,
  RemoteSnapshot
} from './remote'
import type { UpdateStatus } from './updates'

/** O que a tela manda da conversa compartilhada. */
export interface TeamWatchContent {
  conversationId: string
  title: string
  workItem: WorkItemRef | null
  running: boolean
  messages: RemoteMessage[]
}

/** API exposta pelo preload em window.api. */
export interface OsvaCodeApi {
  getSettings: () => Promise<AppSettings>
  /** Tamanho de toda a interface (1 = 100%). */
  setZoomFactor: (factor: number) => void
  saveSettings: (settings: AppSettings) => Promise<McpServerStatus[]>
  getMcpStatus: () => Promise<McpServerStatus[]>
  listModels: (providerId: string) => Promise<string[]>
  /** Faz perguntas fechadas à API de decisão ativa (Jev ou Gemini Decisions). */
  runDecision: (req: DecisionRequest) => Promise<DecisionResult>
  /** Confere URL, chave e modelo de um provedor de decisão ainda não salvo. */
  testDecisionProvider: (provider: DecisionProviderConfig) => Promise<DecisionResult>
  /** Confere um servidor do OpenBot ainda não salvo e devolve a edição e os Bots. */
  testOpenBot: (server: OpenBotServerConfig) => Promise<OpenBotStatus>
  /** Bots do servidor do OpenBot salvo nas configurações. */
  listBots: () => Promise<OpenBotBot[]>
  /** Abre (ou reaproveita) a conversa com esses Bots; 2+ Bots viram conversa em grupo. */
  openBotConversation: (botIds: string[]) => Promise<string>
  /** botId: quem responde numa conversa de um Bot; null num grupo (todos, em ordem). */
  sendBotMessage: (conversationId: string, text: string, botId: string | null) => Promise<void>
  listBotMessages: (conversationId: string, botId: string | null) => Promise<OpenBotMessage[]>
  pickFolder: () => Promise<string | null>
  /** Salva o JSON de uma automatização compartilhada. False se o usuário cancelar. */
  saveShareFile: (defaultName: string, content: string) => Promise<boolean>
  /** Lê um JSON de automatização escolhido pelo usuário. Null se cancelar. */
  openShareFile: () => Promise<string | null>
  /** Imagem, arquivo ou pasta para anexar na mensagem. Null se o usuário cancelar. */
  pickAttachment: (kind: 'image' | 'file' | 'folder' | 'media') => Promise<PickedAttachment[] | null>
  /** Recorta o trecho num arquivo novo (ao lado do original). */
  mediaTrim: (id: string, start: number, end: number) => Promise<import('./media').MediaTrimResult>
  /** Som do trecho em PCM float32 mono 16 kHz, para a transcrição. */
  mediaPcm: (id: string, start: number, end: number) => Promise<Uint8Array>
  mediaClose: (id: string) => Promise<void>
  /** Abre outro arquivo de mídia no editor (ex.: o recorte recém-criado). */
  mediaOpen: (path: string) => Promise<import('./media').MediaInfo>
  /** Endereço de uma cópia tocável, para formatos que o player da tela não abre. */
  mediaPreview: (id: string) => Promise<string>
  /** Salva a orquestração num .osvaflow escolhido pelo usuário. False se cancelar. */
  exportFlowFile: (fileName: string, content: string) => Promise<boolean>
  /** Abre um .osvaflow e devolve o texto. Null se o usuário cancelar. */
  importFlowFile: () => Promise<string | null>
  /** Salva um artefato onde o usuário escolher, começando na pasta do projeto. Caminho ou null. */
  saveArtifact: (folder: string | null, defaultName: string, content: string) => Promise<string | null>
  /** Baixa um link https (exportação do Canva) para um arquivo escolhido. Caminho ou null. */
  downloadUrl: (url: string, defaultName: string, folder: string | null) => Promise<string | null>
  canvaExport: (
    designId: string,
    format: import('./canva').CanvaExportFormat
  ) => Promise<{ urls: string[]; text: string }>
  sendChat: (requestId: string, history: ChatMessage[], options?: ChatSendOptions) => Promise<void>
  simplify: (requestId: string, text: string) => Promise<void>
  /** `edited` substitui o comando proposto (só nos pedidos editáveis). */
  respondPermission: (permissionId: string, decision: PermissionDecision, edited?: string) => Promise<void>
  /** Troca o modo de permissão de uma geração em andamento. */
  setChatMode: (requestId: string, mode: PermissionMode) => Promise<void>
  abort: (requestId: string) => Promise<void>
  syncList: () => Promise<RemoteChatStub[]>
  syncPull: (id: string) => Promise<{ title: string; messages: SyncMessage[] }>
  /** Envia a conversa ao Open WebUI; retorna o id remoto ou null se a sync estiver desativada/falhar. */
  syncPush: (payload: SyncPushPayload) => Promise<string | null>
  /** Apaga a conversa no Open WebUI; retorna false se falhar. */
  syncDelete: (owuiId: string) => Promise<boolean>
  /** Lê instructions.md, skills, ações e notas do .osvacode da pasta do projeto. */
  projectRead: (folder: string) => Promise<{
    instructions: string
    skills: { name: string; content: string }[]
    actions: { name: string; content: string }[]
    notes: string
  }>
  projectSaveInstructions: (folder: string, content: string) => Promise<void>
  projectSaveNotes: (folder: string, content: string) => Promise<void>
  /** Catálogo de skills prontas: instaladas e detectadas para a pasta. */
  projectCatalog: (folder: string) => Promise<
    { id: string; label: string; description: string; installed: boolean; detected: boolean }[]
  >
  projectInstallCatalogSkill: (folder: string, id: string) => Promise<void>
  /** Salva a skill e retorna o nome normalizado do arquivo. */
  projectSaveSkill: (folder: string, name: string, content: string) => Promise<string>
  projectDeleteSkill: (folder: string, name: string) => Promise<void>
  /** Salva a ação (/nome) e retorna o nome normalizado do arquivo. */
  projectSaveAction: (folder: string, name: string, content: string) => Promise<string>
  projectDeleteAction: (folder: string, name: string) => Promise<void>
  /** Comandos de barra (/ação e /skill) disponíveis; sem pasta, só as ações embutidas. */
  projectCommands: (folder: string | null) => Promise<SlashCommand[]>
  getSession: () => Promise<AuthSession | null>
  /** serverUrl opcional: quando informado, passa a ser o servidor padrão do app. */
  login: (email: string, password: string, serverUrl?: string) => Promise<AuthSession>
  /** Cria a conta no Open WebUI; se voltar com role 'pending', ela aguarda aprovação do admin. */
  signup: (
    name: string,
    email: string,
    password: string,
    serverUrl?: string
  ) => Promise<AuthSession>
  /** Entra em modo anônimo/local: sem conta e sem Open WebUI; conversas ficam só neste computador. */
  loginAnonymous: () => Promise<AuthSession>
  logout: () => Promise<void>
  /** JSON das conversas salvas do usuário (arquivo em userData), ou null se ainda não houver. */
  conversationsLoad: (userId: string) => Promise<string | null>
  conversationsSave: (userId: string, json: string) => Promise<void>
  /** Gravação síncrona para o fechamento da janela (beforeunload). */
  conversationsSaveSync: (userId: string, json: string) => void
  onChatEvent: (callback: (payload: ChatEventPayload) => void) => () => void
  /** Porta local dos webhooks de GitHub, Slack e das outras ferramentas. */
  hookPort: () => Promise<number>
  onAutomationHook: (callback: (event: AutomationHookEvent) => void) => () => void
  tunnelStatus: () => Promise<string | null>
  tunnelStart: () => Promise<{ url: string | null; error?: string }>
  tunnelStop: () => Promise<void>
  onTunnel: (callback: (url: string | null) => void) => () => void
  /** Restaura o arquivo ao texto anterior. null apaga um arquivo que foi criado. */
  revertWorkspace: (folder: string, path: string, previous: string | null) => Promise<FileChange | null>
  revertHunk: (
    folder: string,
    path: string,
    previous: string | null,
    hunk: { removed: string[]; added: string[]; after: string | null }
  ) => Promise<FileChange | null>
  /** Lista os documentos e pastas da pasta de trabalho. */
  listWorkspaceFiles: (folder: string) => Promise<WorkspaceDocument[]>
  /** Lê um documento da pasta de trabalho para mostrar dentro do aplicativo. */
  readWorkspaceFile: (folder: string, relativePath: string) => Promise<WorkspaceFileContent>
  /** Grava o texto editado de um documento da pasta de trabalho. */
  writeWorkspaceFile: (folder: string, relativePath: string, text: string) => Promise<void>
  /** Abre um arquivo (ou a pasta inteira) no VS Code como editor padrão. */
  openInVscode: (folder: string, relativePath?: string) => Promise<{ ok: boolean; error?: string }>
  /**
   * Menu do botão direito de um arquivo ou pasta (Mostrar no Finder, Abrir pasta, Copiar
   * caminho). `path` pode ser absoluto, `~/` ou relativo à pasta de trabalho.
   */
  workspaceItemMenu: (folder: string | null, path: string) => Promise<{ ok: boolean }>
  /** Mostra o item no Finder/Explorador ('reveal') ou abre a pasta dele ('folder'). */
  revealWorkspaceItem: (
    folder: string | null,
    path: string,
    mode: 'reveal' | 'folder'
  ) => Promise<{ ok: boolean; error?: string }>
  /** Cria uma worktree git ao lado do repositório para uma conversa isolada. */
  /** Cria a worktree em ~/.osvacode/worktrees; `project` é o repositório principal dela. */
  createWorktree: (folder: string, slug: string) => Promise<{ path: string; branch: string; project: string }>
  /** Worktrees que o app criou em ~/.osvacode/worktrees, com o projeto de cada uma. */
  listWorktrees: () => Promise<{ path: string; project: string }[]>
  /** Branch git atual da pasta; null se não for um repositório. */
  gitBranch: (folder: string) => Promise<string | null>
  /** Branches locais da pasta, das mais recentes para as mais antigas; null se não for um repositório. */
  gitBranches: (folder: string) => Promise<GitBranchInfo[] | null>
  /** Troca a pasta para outra branch local (git switch). */
  gitCheckout: (folder: string, branch: string) => Promise<{ ok: boolean; error?: string }>
  /** Arquivos novos/modificados segundo o git (caminho relativo à pasta); null fora de um repositório. */
  gitStatus: (folder: string) => Promise<Record<string, WorkspaceFileStatus> | null>
  /** Consulta o catálogo de plugins no servidor configurado. */
  fetchPluginsCatalog: (serverUrl?: string) => Promise<PluginCatalogResult>
  /** Pega (e limpa) o pedido de instalação vindo de um link osvacode://plugin/install. */
  takePluginInstallRequest: () => Promise<PluginInstallRequest | null>
  /** Avisa que chegou um pedido de instalação; busque com takePluginInstallRequest. */
  onPluginInstallReady: (callback: () => void) => () => void
  /** Abre uma URL http(s) no navegador embutido. Sem esquema, assume https. */
  navigateBrowser: (url: string) => Promise<BrowserState>
  /** Abre um arquivo da pasta de trabalho atual no navegador embutido. */
  openBrowserFile: (relativePath: string) => Promise<BrowserState>
  browserCommand: (command: 'back' | 'forward' | 'reload' | 'stop') => Promise<BrowserState>
  /** Abas do navegador embutido: nova (vazia ou com endereço), fechar e trocar. */
  newBrowserTab: (url?: string) => Promise<BrowserState>
  closeBrowserTab: (id: string) => Promise<BrowserState>
  activateBrowserTab: (id: string) => Promise<BrowserState>
  /** null esconde a view nativa (aba fechada, modal aberto ou painel oculto). */
  setBrowserBounds: (bounds: BrowserBounds | null) => Promise<void>
  getBrowserState: () => Promise<BrowserState>
  /** Abre a URL atual no navegador do sistema. */
  openBrowserExternal: () => Promise<void>
  /** Abre um link http(s) do chat no navegador interno (ou no do sistema, se ele não estiver pronto). */
  openLink: (url: string) => Promise<boolean>
  /** Menu do botão direito de um link: navegador interno, navegador do sistema, copiar. */
  linkMenu: (url: string) => Promise<void>
  onBrowserState: (callback: (state: BrowserState) => void) => () => void
  /** Um app local (localhost) foi aberto no navegador interno: a janela deve mostrar essa aba. */
  onBrowserReveal: (callback: (url: string) => void) => () => void
  /** Emuladores Android e simuladores iOS da máquina; vazio se não houver SDK/Xcode. */
  scanMobileDevices: (folder: string | null) => Promise<import('./devices').MobileDeviceScan>
  /** Liga o dispositivo em processo solto (não trava nem prende o app ao fechar). */
  startMobileDevice: (platform: import('./devices').MobilePlatform, id: string) => Promise<void>
  /** Procura servidores de dev no localhost e arquivos index.html na pasta. */
  detectGameSources: (folder: string | null) => Promise<GameSourceScan>
  /** Abre o jogo no painel: um servidor (URL) ou um HTML da pasta, servido por um servidor local. */
  loadGame: (source: GameSource, folder: string | null) => Promise<GameState>
  gameCommand: (command: GameCommand) => Promise<GameState>
  setGameAutoReload: (enabled: boolean) => Promise<GameState>
  /** null esconde a view nativa do jogo. */
  setGameBounds: (bounds: BrowserBounds | null) => Promise<void>
  getGameState: () => Promise<GameState>
  getGameLogs: () => Promise<GameLogEntry[]>
  clearGameLogs: () => Promise<void>
  onGameState: (callback: (state: GameState) => void) => () => void
  onGameLogs: (callback: (logs: GameLogEntry[]) => void) => () => void
  terminalTools: () => Promise<TerminalToolStatus>
  /** Versão instalada e última publicada de cada CLI; `fresh` consulta o npm de novo. */
  cliUpdates: (fresh?: boolean) => Promise<CliUpdateInfo[]>
  /** Atualiza um CLI (comando dele ou npm) e devolve a situação nova. */
  cliUpdate: (agent: CliAgentId) => Promise<CliUpdateInfo>
  /** Avisa quando uma atualização (manual ou automática) começa ou termina. */
  onCliUpdatesChanged: (callback: () => void) => () => void
  /** Equipe de pessoas: código pessoal fixo deste usuário e colegas adicionados. */
  /** Plugins que fornecem Work Items agora (servidor no ar com as duas ferramentas). */
  workItemsProviders: () => Promise<{ id: string; name: string }[]>
  /** Meus Work Items ativos em cada plugin que fornece WIs (erro por plugin, sem esconder os outros). */
  workItemsList: () => Promise<{ provider: string; name: string; items: WorkItem[]; error: string | null }[]>
  /** Um Work Item pelo id; a pasta dá o repositório (para ids como #45 do GitHub). */
  workItemsGet: (id: string, folder?: string) => Promise<WorkItem | null>
  /** WI provável pelo nome da branch da pasta (null sem plugin, sem branch ou sem acerto). */
  workItemsDetect: (folder: string) => Promise<WorkItem | null>
  teamGet: () => Promise<TeamState>
  teamAdd: (code: string, name: string) => Promise<TeamState>
  teamRename: (code: string, name: string) => Promise<TeamState>
  teamRemove: (code: string) => Promise<TeamState>
  /** Liga/desliga o relay da equipe (obrigatório para adicionar pessoas); url vazia = o da VPS. */
  teamSetRelay: (enabled: boolean, url?: string) => Promise<TeamState>
  /** Marca/desmarca a chave do colega como conferida pelo código de segurança. */
  teamConfirmKey: (code: string, confirmed: boolean) => Promise<TeamState>
  /** Sessão ao vivo em equipe: Host roda o projeto e recebe os envios validados dos participantes. */
  teamSyncGetState: () => Promise<TeamSyncState>
  teamSyncHostStart: (opts: { folder: string; devCommand: string; port?: number; useTunnel: boolean }) => Promise<TeamSyncState>
  /** Encerra a sessão; removeWorktree apaga a worktree de integração. */
  teamSyncHostStop: (removeWorktree: boolean) => Promise<void>
  teamSyncHostApprove: (batchId: string) => Promise<void>
  teamSyncHostDiscard: (batchId: string) => Promise<void>
  teamSyncHostRevert: () => Promise<{ result: string; message: string }>
  teamSyncHostSetPreview: (url: string | null) => Promise<void>
  teamSyncJoin: (invite: string, folder: string) => Promise<TeamSyncState>
  teamSyncLeave: () => Promise<void>
  /** Checa e envia ao Host (no Host: da pasta dele para a worktree de integração). */
  teamSyncSync: (auto: boolean, allowNoGate: boolean) => Promise<{ state: TeamSyncState; message: string | null }>
  teamSyncSetAuto: (on: boolean) => Promise<void>
  /** Pasta da conversa aberta: a presença da Equipe anuncia e procura colegas nesse projeto. */
  teamSyncFocus: (folder: string | null, workItem?: WorkItemRef | null) => Promise<void>
  /** Some com um cartão da sessão no chat. */
  teamSyncDismiss: (eventId: string) => Promise<void>
  /** "Disponibilizar para o time": abre a sessão como Host (com túnel) e anuncia aos colegas. */
  teamSyncServe: (folder: string, devCommand?: string) => Promise<TeamSyncState>
  /** "Usar o do time": entra na sessão que o colega está disponibilizando. */
  teamSyncUsePeer: (folder: string, peerCode: string) => Promise<TeamSyncState>
  /** git pull --ff-only na pasta, para ficar no mesmo commit do colega. */
  teamSyncPull: (folder: string) => Promise<{ ok: boolean; output: string }>
  onTeamSyncState: (callback: (state: TeamSyncState) => void) => () => void
  /** Sessão compartilhada só leitura: estado de quem compartilha e de quem assiste. */
  teamWatchGetState: () => Promise<TeamWatchState>
  /** Compartilha a conversa com os colegas escolhidos (só os de chave confirmada entram). */
  teamWatchStart: (content: TeamWatchContent, allowed: string[], minutes: number) => Promise<TeamWatchState>
  /** A conversa compartilhada mudou (o main junta e manda no máximo a cada 250 ms). */
  teamWatchPublish: (content: TeamWatchContent) => Promise<void>
  teamWatchRevoke: (code: string) => Promise<void>
  teamWatchStop: () => Promise<void>
  /** Assiste à sessão que o colega compartilhou comigo. */
  teamWatchWatch: (code: string) => Promise<TeamWatchState>
  teamWatchLeave: () => Promise<void>
  onTeamWatchState: (callback: (state: TeamWatchState) => void) => () => void
  terminalStart: (input: {
    sessionId: string
    target: TerminalTarget
    cwd?: string | null
    cols?: number
    rows?: number
    initialInput?: string
    restart?: boolean
    /** Faz o login do CLI primeiro, se ele ainda estiver deslogado. */
    login?: boolean
    /** Ação explícita de autenticação ('login' ou 'relogin'). */
    authAction?: CliAuthAction
    adoptSessionId?: string
    /** Modo de permissão da conversa: vira a flag equivalente do CLI. */
    permissionMode?: PermissionMode
  }) => Promise<TerminalSessionInfo>
  terminalWrite: (sessionId: string, data: string) => Promise<void>
  terminalSendLine: (sessionId: string, text: string) => Promise<void>
  terminalResize: (sessionId: string, cols: number, rows: number) => Promise<void>
  terminalStop: (sessionId: string) => Promise<void>
  terminalHistory: (sessionId: string) => Promise<{ session: TerminalSessionInfo | null; buffer: string }>
  terminalList: () => Promise<TerminalSessionInfo[]>
  cliUsage: () => Promise<CliUsageStatus[]>
  /** Uso do plano de cada CLI. `fresh` pede uma leitura nova agora. */
  cliLimits: (fresh?: boolean) => Promise<CliLimits[]>
  cliAuth: (agent: CliAgentId, profileId?: string | null) => Promise<CliAuthStatus>
  cliProfileCreate: (agent: CliAgentId, name: string) => Promise<{ profile: CliProfile; terminal: TerminalCliConfig }>
  cliProfileSelect: (agent: CliAgentId, profileId: string | null) => Promise<TerminalCliConfig>
  cliProfileRename: (agent: CliAgentId, profileId: string, name: string) => Promise<TerminalCliConfig>
  cliProfileDelete: (agent: CliAgentId, profileId: string) => Promise<TerminalCliConfig>
  cliLogout: (agent: CliAgentId, profileId?: string | null) => Promise<{ ok: boolean; message?: string }>
  /** Agentes do Claude e do Cursor: os pessoais e os da pasta informada. */
  listSubagents: (folder: string | null) => Promise<CliSubagent[]>
  onTerminalEvent: (callback: (event: TerminalEvent) => void) => () => void
  /** Estado do acesso remoto: ligado, endereços, túnel e dispositivos pareados. */
  remoteState: () => Promise<RemoteHostState>
  /** Liga ou pausa o acesso remoto. Pausar derruba todas as conexões na hora. */
  remoteSetEnabled: (enabled: boolean) => Promise<RemoteHostState>
  /** Gera um QR de pareamento de uso único (liga o acesso remoto se estiver pausado). */
  remoteStartPairing: () => Promise<RemotePairingOffer>
  remoteCancelPairing: () => Promise<void>
  /** Remove o dispositivo e derruba a conexão dele. */
  remoteRevoke: (deviceId: string) => Promise<RemoteHostState>
  /** Abre ou fecha o túnel público até o acesso remoto. */
  remoteSetTunnel: (on: boolean) => Promise<RemoteHostState>
  /** Liga/desliga o acesso por código pelo relay e troca o endereço dele. */
  remoteConfigureRelay: (input: { enabled?: boolean; url?: string }) => Promise<RemoteHostState>
  /** Gera outro token de acesso; o antigo para de valer (quem já pareou continua). */
  remoteRegenerateToken: () => Promise<RemoteHostState>
  onRemoteState: (callback: (state: RemoteHostState) => void) => () => void
  /** Se o app abre sozinho com o sistema, escondido na bandeja. */
  backgroundState: () => Promise<BackgroundState>
  setOpenAtLogin: (on: boolean) => Promise<BackgroundState>

  /** O par acabou de usar o QR: a tela de pareamento fecha. */
  onRemotePaired: (callback: (deviceName: string) => void) => () => void
  /** Estado das conversas para espelhar no celular. */
  remotePublish: (snapshot: RemoteSnapshot) => void
  onRemoteCommand: (callback: (command: RemoteRendererCommand) => void) => () => void
  /** O prompt vindo do celular não entrou na conversa; o host avisa quem está olhando. */
  remotePromptRejected: (conversationId: string, message: string) => void
  /** Resposta ao 'start' do celular: o id da conversa criada, ou o erro. */
  remoteStartResult: (ref: string, conversationId: string | null, error: string | null) => void
  /** Acesso a outro OsvaCode desktop: computadores pareados, conexão e o que o outro mostra. */
  remoteClientState: () => Promise<RemoteClientState>
  /** Pareia com o link (osvacode://pair?p=…) copiado no Acesso remoto do outro computador. */
  remoteClientPair: (link: string) => Promise<RemoteClientState>
  /** Relay usado para conectar por código. Vazio = o padrão do app. */
  remoteClientSetRelay: (url: string) => Promise<RemoteClientState>
  remoteClientCancelPairing: () => Promise<RemoteClientState>
  remoteClientConnect: (hostId: string) => Promise<RemoteClientState>
  remoteClientDisconnect: () => Promise<RemoteClientState>
  /** Tenta conectar de novo agora, sem esperar o próximo intervalo. */
  remoteClientRetry: () => Promise<RemoteClientState>
  /** Esquece o computador (e pede para ele remover este desktop, se estiver conectado). */
  remoteClientForget: (hostId: string) => Promise<RemoteClientState>
  /** Mensagem para o outro computador. False se não estiver conectado. */
  remoteClientSend: (request: RemoteClientRequest) => Promise<boolean>
  onRemoteClientState: (callback: (state: RemoteClientState) => void) => () => void
  /** Saída dos terminais e avisos do outro computador. */
  onRemoteClientEvent: (callback: (event: RemoteClientEvent) => void) => () => void
  /** Mini Apps instalados em ~/.osvacode/mini-apps. */
  miniAppsList: () => Promise<MiniAppSummary[]>
  /** Pedido do app pela ponte window.osva; a permissão é conferida no processo principal. */
  miniAppsCall: (id: string, method: MiniAppCallMethod, args: unknown[], folder: string | null) => Promise<unknown>
  miniAppsCreateTemplate: () => Promise<MiniAppSummary>
  miniAppsCreateFromHtml: (input: {
    name: string
    description: string
    icon: string
    permissions: MiniAppPermission[]
    html: string
  }) => Promise<MiniAppSummary>
  /** Manda o app e os dados dele para a Lixeira. */
  miniAppsRemove: (id: string) => Promise<void>
  miniAppsReveal: (id: string) => Promise<void>
  /** Salva o .osvaapp onde o usuário escolher. Caminho ou null se cancelar. */
  miniAppsExport: (id: string) => Promise<string | null>
  /** Lê e valida o pacote; a instalação só acontece em miniAppsInstall. Null se cancelar. */
  miniAppsImportFile: () => Promise<MiniAppImportPreview | null>
  miniAppsImportFolder: () => Promise<MiniAppImportPreview | null>
  miniAppsImportUrl: (url: string) => Promise<MiniAppImportPreview>
  miniAppsInstall: (token: string, replace: boolean) => Promise<MiniAppSummary>
  miniAppsCancelImport: (token: string) => Promise<void>
  /** Atualização automática (GitHub Releases). */
  updateStatus: () => Promise<UpdateStatus>
  /** Verificação pedida pelo usuário; havendo versão nova, já começa o download. Também serve para tentar de novo. */
  checkForUpdates: () => Promise<UpdateStatus>
  /** Fecha o app, aplica a versão baixada e reabre. */
  installUpdate: () => Promise<void>
  /** Abre a página da release no navegador. */
  openUpdatePage: () => Promise<void>
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void
}
