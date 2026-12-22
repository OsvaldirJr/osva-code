import type { AppearanceSettings } from './appearance'
// Tipos compartilhados entre o processo principal (Electron) e a interface (React).

/** Um provedor de modelo: qualquer endpoint compatível com a API da OpenAI (Ollama, vLLM, OpenRouter, etc.) */
export interface ProviderConfig {
  id: string
  name: string
  baseURL: string
  apiKey: string
  model: string
}

/** Um servidor MCP iniciado via stdio (comando local). */
export interface McpServerConfig {
  id: string
  name: string
  command: string
  /** Argumentos separados; na UI são digitados como uma linha única. */
  args: string[]
  env?: Record<string, string>
  enabled: boolean
}

export interface OpenWebUiConfig {
  url: string
  apiKey: string
  enabled: boolean
}

/** Alvo de execução do terminal integrado. */
export type TerminalTarget = 'shell' | CliAgentId

/** CLIs de agente que respondem no chat como um modelo, sem terminal. */
export type CliAgentId = 'claude' | 'cursor' | 'copilot' | 'gemini' | 'opencode'

export const CLI_AGENT_IDS: CliAgentId[] = ['claude', 'cursor', 'copilot', 'gemini', 'opencode']

export type CliAuthAction = 'login' | 'relogin'

/** Perfil de conta isolado para um CLI de agente (armazenado em ~/.osvacode/cli-profiles). */
export interface CliProfile {
  id: string
  agent: CliAgentId
  name: string
  /** Último usuário/e-mail detectado para exibição. */
  account?: string
}

export const CLI_AGENT_LABEL: Record<CliAgentId, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  copilot: 'Copilot',
  gemini: 'Gemini',
  opencode: 'OpenCode'
}

/** Prefixo na lista de modelos quando o valor escolhido é um CLI de agente. */
export const CLI_PREFIX = 'cli:'

/** CLIs que têm agentes próprios (arquivos .md em .claude/agents e .cursor/agents). */
export type SubagentCli = 'claude' | 'cursor'

/** Agente definido num arquivo .md do Claude ou do Cursor. */
export interface CliSubagent {
  agent: SubagentCli
  /** Nome do frontmatter, ou do arquivo quando não houver. */
  name: string
  description: string
  /** 'user' = pasta pessoal; 'project' = pasta da conversa. */
  scope: 'user' | 'project'
  path: string
}

/** Modelos que cada CLI aceita escolher no chat. Sem modelo = o padrão do próprio CLI. */
export const CLI_AGENT_MODELS: Partial<Record<CliAgentId, { id: string; label: string }[]>> = {
  claude: [
    { id: 'claude-fable-5-2', label: 'Fable 5.2' },
    { id: 'claude-opus-5-5', label: 'Opus 5.5' },
    { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }
  ]
}

/** Escolhas antigas (só o apelido) viram a versão correspondente. */
const LEGACY_CLI_MODELS: Record<string, string> = {
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5'
}

/** Níveis de esforço que cada CLI aceita (`--effort`). Sem nível = o padrão do CLI. */
export const CLI_AGENT_EFFORTS: Partial<Record<CliAgentId, { id: string; label: string }[]>> = {
  claude: [
    { id: 'low', label: 'Baixo' },
    { id: 'medium', label: 'Médio' },
    { id: 'high', label: 'Alto' },
    { id: 'xhigh', label: 'Muito alto' },
    { id: 'max', label: 'Máximo' }
  ]
}

/** Nível de esforço válido para o CLI, ou null. */
export function normalizeCliEffort(agent: CliAgentId | null | undefined, effort: string | null | undefined): string | null {
  if (!agent || !effort) return null
  return CLI_AGENT_EFFORTS[agent]?.some((item) => item.id === effort) ? effort : null
}

/** Valor na lista de modelos: `cli:claude` ou `cli:claude:opus`. */
export function cliChoiceValue(agent: CliAgentId, model?: string | null): string {
  return model ? `${CLI_PREFIX}${agent}:${model}` : `${CLI_PREFIX}${agent}`
}

export function isCliAgentId(value: unknown): value is CliAgentId {
  return typeof value === 'string' && Object.hasOwn(CLI_AGENT_LABEL, value)
}

export function parseCliChoice(value: string): CliAgentId | null {
  const id = value.startsWith(CLI_PREFIX) ? value.slice(CLI_PREFIX.length).split(':')[0] : ''
  return Object.hasOwn(CLI_AGENT_LABEL, id) ? (id as CliAgentId) : null
}

/** Modelo escolhido junto com o CLI, se for um dos que ele aceita. */
export function parseCliModel(value: string): string | null {
  const agent = parseCliChoice(value)
  if (!agent) return null
  const raw = value.slice(CLI_PREFIX.length + agent.length + 1)
  const model = LEGACY_CLI_MODELS[raw] ?? raw
  return CLI_AGENT_MODELS[agent]?.some((item) => item.id === model) ? model : null
}

/** Nome do CLI com o modelo escolhido, ex.: "Claude · Opus". */
export function cliAgentLabel(agent: CliAgentId, model?: string | null): string {
  const found = model ? CLI_AGENT_MODELS[agent]?.find((item) => item.id === model) : undefined
  return found ? `${CLI_AGENT_LABEL[agent]} · ${found.label}` : CLI_AGENT_LABEL[agent]
}

/** Login de um CLI. `loggedIn` é null quando o CLI não informa. */
export interface CliAuthStatus {
  agent: CliAgentId
  installed: boolean
  loggedIn: boolean | null
  account?: string | null
  profileId?: string | null
}

/** Um limite do plano: quanto já foi usado e quando zera. */
export interface CliLimit {
  kind: string
  label: string
  percent: number
  resetsAt: string | null
  /** Só aparece no cartão do agente, não na barra de baixo. */
  detail?: boolean
}

/** Uso do plano de um CLI, consultado de tempos em tempos. */
export interface CliLimits {
  agent: CliAgentId
  limits: CliLimit[]
  /** Quando estes números foram lidos; 0 se nunca. */
  updatedAt: number
  /** Motivo de não ter números novos. */
  problem?: 'login' | 'unsupported' | 'failed'
}

/** Destino escolhido no campo de mensagem da conversa. */
export type ComposerDestination = 'model' | 'shell'

/** Comandos e perfis configuráveis para os CLIs executados no terminal integrado e chat. */
export interface TerminalCliConfig {
  claudeCommand: string
  copilotCommand: string
  shellCommand: string
  profiles?: CliProfile[]
  /** Perfil ativo por agente. Ausente ou null = perfil padrão do sistema. */
  activeProfiles?: Partial<Record<CliAgentId, string | null>>
  /** Atualiza sozinho os CLIs instalados quando sai versão nova (só os que não estão em uso). */
  cliAutoUpdate?: boolean
}

/** Situação de atualização de um CLI. */
export interface CliUpdateInfo {
  agent: CliAgentId
  installed: boolean
  /** Versão instalada, quando o CLI informa. */
  current: string | null
  /** Última versão publicada; null quando não dá para saber (ex.: Cursor). */
  latest: string | null
  /** Há versão mais nova publicada. */
  outdated: boolean
  /** Como o app atualiza: o comando do próprio CLI, o npm, ou null = instalado por outro meio. */
  method: 'self' | 'npm' | null
  /** Comando que roda (ou que a pessoa deve rodar, se `method` for null). */
  command: string
  status: 'idle' | 'updating' | 'done' | 'failed'
  /** Resultado da última atualização. */
  message?: string
  /** Quando terminou a última atualização (ms). */
  finishedAt?: number
}

export function cliProfilesFor(agent: CliAgentId, config?: TerminalCliConfig): CliProfile[] {
  return (config?.profiles ?? []).filter((profile) => profile.agent === agent)
}

export function activeCliProfile(agent: CliAgentId, config?: TerminalCliConfig): CliProfile | null {
  const id = config?.activeProfiles?.[agent]
  if (!id) return null
  return cliProfilesFor(agent, config).find((profile) => profile.id === id) ?? null
}

/** Uso dos modelos acessados pelo terminal: instalado e com sessão aberta. */
export interface CliUsageStatus {
  id: CliAgentId
  label: string
  installed: boolean
  running: boolean
}

/** Binários detectados no PATH do sistema para o terminal integrado. */
export interface TerminalToolStatus {
  claude: string | null
  copilot: string | null
  gh: string | null
}

/** Estado atual de uma sessão do terminal integrado. */
export interface TerminalSessionInfo {
  sessionId: string
  target: TerminalTarget
  cwd: string
  command: string
  running: boolean
  exitCode?: number | null
  profileId?: string | null
  profileName?: string | null
}

/** Eventos emitidos pelo terminal integrado para a interface. */
export type TerminalEvent =
  | { sessionId: string; type: 'data'; data: string }
  | { sessionId: string; type: 'exit'; code: number | null }
  | { sessionId: string; type: 'error'; message: string }
  | { sessionId: string; type: 'status'; session: TerminalSessionInfo }



/** Prefixo na lista de modelos quando o valor escolhido é um fluxo, não um provedor. */
export const FLOW_PREFIX = 'flow:'

export function modelChoiceValue(
  activeProviderId: string | null,
  activeFlowId: string | null | undefined
): string {
  return activeFlowId ? `${FLOW_PREFIX}${activeFlowId}` : (activeProviderId ?? '')
}

export function parseModelChoice(value: string): { providerId: string | null; flowId: string | null } {
  if (value.startsWith(FLOW_PREFIX)) {
    const flowId = value.slice(FLOW_PREFIX.length)
    return { providerId: null, flowId: flowId || null }
  }
  return { providerId: value || null, flowId: null }
}

/** Bloco de um fluxo visual. A entrada recebe o pedido; a decisão escolhe a rota; o modelo responde. */
export type FlowNodeKind = 'entry' | 'decide' | 'model' | 'split'

/** Um agente do bloco Multiagentes: quem executa e que parte da tarefa ele ataca. */
export interface FlowWorker {
  id: string
  name: string
  /** Modelo cadastrado ou CLI de agente (`cli:claude`, `cli:claude:opus`). */
  providerId: string
  subagent?: string
  /** Papel deste agente; orienta a divisão da tarefa. */
  role: string
}

export interface FlowNode {
  id: string
  kind: FlowNodeKind
  name: string
  x: number
  y: number
  /**
   * Modelo cadastrado, ou um CLI de agente (`cli:claude`, `cli:claude:opus`).
   * Na decisão é o id de uma API de decisão (Configurações → API de decisões).
   */
  providerId: string
  /** Com o Claude ou o Cursor: agente de .claude/agents ou .cursor/agents que executa o bloco. */
  subagent?: string
  /** Na decisão, orienta a classificação. No modelo, é o papel desta etapa. No Multiagentes, como dividir. */
  instruction: string
  /** Só no Multiagentes: os agentes que atacam cada parte. providerId acima é quem divide. */
  workers?: FlowWorker[]
  /** Só no Multiagentes: todos ao mesmo tempo, em vez de um depois do outro com handoff. */
  parallel?: boolean
  /** Só na decisão: 'choice' escolhe entre as rotas; 'noul' é sim/não (exatamente duas rotas). */
  questionType?: 'choice' | 'noul'
  /** Só na decisão: confiança mínima (0..1) para seguir a rota escolhida. */
  minConfidence?: number
  /** Só na decisão: ligação seguida quando a confiança fica abaixo do mínimo ou a API não responde. */
  fallbackEdgeId?: string
}

/** Ligação entre blocos. `when` é o texto da rota que a decisão precisa escolher. */
export interface FlowEdge {
  id: string
  from: string
  to: string
  when: string
  /** Na saída de uma decisão: o que faz o pedido seguir por aqui (`criteria` da API de decisão). */
  criteria?: string
  /** Na decisão sim/não: esta rota é a do “sim”. A outra é a do “não”. */
  yes?: boolean
}

/** Caminho nomeado. O usuário escolhe este fluxo no lugar de um modelo único. */
export interface ModelFlow {
  id: string
  name: string
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export interface AuthUser {
  id: string
  name: string
  email: string
  role: string
}

/** Sessão do usuário logado. token vazio + id 'local' = modo sem conta. */
export interface AuthSession {
  token: string
  serverUrl: string
  user: AuthUser
}

/** Campo que o usuário preenche no plugin instalado; vira variável de ambiente do MCP dele. */
export interface PluginSetting {
  /** Nome da variável de ambiente, ex.: CLICKUP_API_TOKEN. */
  key: string
  label: string
  /** Campo de senha: o valor não aparece na tela. */
  secret?: boolean
  /** Sem este valor o plugin não funciona: o MCP dele não sobe até o usuário preencher. */
  required?: boolean
  placeholder?: string
  help?: string
}

/** Campos obrigatórios do plugin que ainda estão vazios na configuração salva. */
export function missingPluginSettings(
  settings: PluginSetting[] | undefined,
  config: Record<string, string> | undefined
): PluginSetting[] {
  return (settings ?? []).filter((setting) => setting.required === true && !config?.[setting.key]?.trim())
}

export interface PluginItem {
  id: string
  name: string
  description: string
  version: string
  author?: string
  category?: string
  /** Logo do aplicativo que o plugin conecta, embutida como data URI. */
  logo?: string
  /**
   * Comando opcional de servidor MCP fornecido pelo plugin.
   * `builtin:<nome>` aponta para um servidor que vem junto com o app.
   */
  mcp?: {
    command: string
    args: string[]
    env?: Record<string, string>
  }
  /** Campos de configuração pedidos ao usuário (token, ids…). */
  settings?: PluginSetting[]
  /** Valores preenchidos pelo usuário, por `PluginSetting.key`. */
  config?: Record<string, string>
  /** Plugin que vem com o OsvaCode e aparece no catálogo mesmo sem servidor. */
  builtin?: boolean
  enabled?: boolean
  /** O que o plugin fornece ao app além das ferramentas (ex.: Work Items, ver shared/workItems.ts). */
  provides?: PluginCapability[]
}

export type PluginCapability = 'workItems'

export interface PluginsConfig {
  /** URL do servidor de catálogo de plugins. */
  serverUrl: string
  /** Plugins instalados neste computador. */
  installed: PluginItem[]
}

export interface PluginCatalogResult {
  online: boolean
  message: string
  plugins: PluginItem[]
}

/** Pedido de instalação vindo de um link osvacode://plugin/install (botão do site de plugins). */
export type PluginInstallRequest =
  | { ok: true; plugin: PluginItem; source: string }
  | { ok: false; error: string; source: string }

/** Situação de um arquivo em relação ao último commit (git) ou às alterações do agente. */
export type WorkspaceFileStatus = 'added' | 'modified'

/** Branch local de um repositório, para o seletor embaixo do chat. */
export interface GitBranchInfo {
  name: string
  /** É a branch em que a pasta está agora. */
  current: boolean
  /** Pasta de outra worktree que já usa esta branch; null se estiver livre. */
  worktree: string | null
}

export interface WorkspaceDocument {
  /** Caminho relativo à pasta de trabalho, com barras /. */
  path: string
  name: string
  kind: 'file' | 'folder'
  size: number
  updatedAt: number
}

/** Conteúdo de um documento aberto dentro do aplicativo. */
export interface WorkspaceFileContent {
  path: string
  name: string
  kind: 'text' | 'markdown' | 'image' | 'binary'
  text?: string
  dataUrl?: string
  truncated?: boolean
  message?: string
}

/** Iniciar com o sistema, escondido na bandeja (para receber pedidos do celular). */
export interface BackgroundState {
  /** Só no app instalado (Windows/macOS). */
  available: boolean
  openAtLogin: boolean
}

export interface AppSettings {
  providers: ProviderConfig[]
  activeProviderId: string | null
  mcpServers: McpServerConfig[]
  systemPrompt: string
  userName: string
  /** Ferramentas com permissão permanente, chaveadas pelo nome completo (servidor__ferramenta). */
  toolPermissions: Record<string, 'always'>
  /** Sincronização de conversas com o Open WebUI. */
  openWebUi: OpenWebUiConfig
  /** Fluxos visuais. Cada um escolhe o modelo conforme o pedido. */
  flows: ModelFlow[]
  /** Fluxo ativo. Quando preenchido, vale no lugar do modelo único. */
  activeFlowId: string | null
  /** Tarefas salvas que o usuário dispara de novo pelo menu Automatização. */
  automations: Automation[]
  /** Configuração do servidor de plugins e lista de plugins instalados. */
  plugins?: PluginsConfig
  /** Comandos do terminal integrado (Claude, Copilot e Shell). */
  terminal?: TerminalCliConfig
  /** APIs de decisão (Jev, Gemini Decisions): respostas fechadas com probabilidade. */
  decisions?: DecisionsConfig
  /** Bots do OpenBot (open.bot): servidor e fluxos. */
  bots?: BotsConfig
  /** Modo de permissão das conversas novas. Ausente = Manual. */
  defaultPermissionMode?: PermissionMode
  /** Tema, cor de destaque e tamanho da interface. */
  appearance?: AppearanceSettings
}

// ---------------------------------------------------------------------------
// Bots (OpenBot, da CopilotKit — https://open.bot)
// O servidor do OpenBot roda os Bots; o app fala com ele pela API REST v2:
// /api/v2/organizations/{org}/bots, /conversations e /conversations/{id}/messages.
// Um fluxo é uma conversa em grupo: os Bots respondem na ordem da lista.
// ---------------------------------------------------------------------------

/** Onde o servidor do OpenBot roda. Só muda as dicas e o endereço sugerido. */
export type OpenBotHostMode = 'local' | 'server'

export interface OpenBotServerConfig {
  mode: OpenBotHostMode
  /** Endereço da API, ex.: http://localhost:3001. */
  url: string
  /** Organização (id ou slug). Instalações de uma pessoa usam `default`. */
  organizationId: string
  /** Chave de API (obk_…). Vazia na edição pessoal, que não tem login. */
  apiKey: string
}

export interface BotFlow {
  id: string
  name: string
  description?: string
  /** Bots na ordem em que respondem. */
  botIds: string[]
}

export interface BotsConfig {
  server: OpenBotServerConfig
  flows: BotFlow[]
}

/** Um Bot como o servidor do OpenBot devolve (só o que o app usa). */
export interface OpenBotBot {
  id: string
  name: string
  title: string
  roleDescription: string
  builtIn: boolean
  endpoint: string | null
  avatarSeed: string
}

export interface OpenBotStatus {
  ok: boolean
  /** team = organização; personal = uma pessoa, sem login. */
  edition?: 'team' | 'personal'
  bots?: OpenBotBot[]
  latencyMs?: number
  error?: string
}

export interface OpenBotMessage {
  id: string
  role: 'person' | 'bot' | 'tool' | 'system'
  botId: string | null
  text: string
  status: string
  createdAt: string | null
  reason?: string
}

// ---------------------------------------------------------------------------
// API de decisões
// Modelos de decisão não escrevem texto: recebem um conteúdo e perguntas
// fechadas (sim/não, escolha, nota) e devolvem probabilidades calibradas.
// Servem para roteamento, checagem de política, guarda de ferramentas etc.
// ---------------------------------------------------------------------------

/** Família do provedor de decisão. */
export type DecisionProviderKind = 'jev' | 'google'

/**
 * Onde o Jev (TypeSafe) é chamado. O mesmo modelo é revendido por vários
 * serviços, cada um com URL e caminho próprios.
 */
export type JevHost = 'typesafe' | 'openrouter' | 'aimlapi' | 'jevai'

export interface DecisionProviderConfig {
  id: string
  name: string
  kind: DecisionProviderKind
  /** Só para kind 'jev'. */
  host?: JevHost
  /** URL completa do endpoint de decisão (já inclui o caminho). */
  endpoint: string
  apiKey: string
  model: string
}

export interface DecisionsConfig {
  providers: DecisionProviderConfig[]
  activeProviderId: string | null
}

/** Pergunta sim/não. `yes`/`no` descrevem o que cada resposta significa. */
export interface DecisionYesNoQuestion {
  type: 'noul'
  instructions: string
  criteria?: { yes?: string; no?: string }
}

/** Escolha entre opções: chave da opção → descrição. */
export interface DecisionChoiceQuestion {
  type: 'choice'
  instructions: string
  criteria: Record<string, string>
}

/** Nota em escala ordenada, do menor para o maior. */
export interface DecisionScoreQuestion {
  type: 'score'
  instructions: string
  criteria: string[]
}

export type DecisionQuestion = DecisionYesNoQuestion | DecisionChoiceQuestion | DecisionScoreQuestion

export interface DecisionRequest {
  /** Provedor a usar; sem ele vale o ativo. */
  providerId?: string
  /** Conteúdo avaliado (texto). */
  input: string
  /** Chave da pergunta ([A-Za-z0-9_-], até 64 caracteres) → pergunta. */
  questions: Record<string, DecisionQuestion>
}

export type DecisionAnswer =
  | { type: 'noul'; /** Probabilidade de "sim", 0..1. */ yes: number; confidence: number }
  | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number }
  | {
      type: 'score'
      /** Índice esperado do nível (0-based), pode ser fracionado. */
      score: number
      probabilities: Record<string, number>
      legend: Record<string, string>
      confidence: number
    }
  /** O modelo se recusou ou não respondeu: trate como "sem resposta", não como "não". */
  | { type: 'refusal' }

export interface DecisionResult {
  providerId: string
  model: string
  answers: Record<string, DecisionAnswer>
  usage: { inputTokens: number; outputTokens: number }
  latencyMs: number
}

export type AutomationSchedule = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly'

export type AutomationHookSource =
  | 'github'
  | 'slack'
  | 'teams'
  | 'sentry'
  | 'linear'
  | 'webhook'
  | 'pagerduty'

/** Porta local que recebe os webhooks das ferramentas. */
export const AUTOMATION_HOOK_PORT = 47321

export function automationHookUrl(token: string, port = AUTOMATION_HOOK_PORT): string {
  return `http://127.0.0.1:${port}/hooks/${token}`
}

/** Quando a automatização pode ser disparada. */
export interface AutomationTrigger {
  id: string
  kind: 'manual' | 'schedule' | 'hook'
  label: string
  schedule?: AutomationSchedule
  /** Horário local "HH:MM" em que o agendamento roda. Ausente (gatilhos antigos) = intervalo desde a última vez. */
  time?: string
  /** Dia da semana do agendamento semanal (0 = domingo … 6 = sábado). */
  weekday?: number
  /** Dia do mês do agendamento mensal (1–31; nos meses mais curtos vale o último dia). */
  monthDay?: number
  source?: AutomationHookSource
  /** Segredo da URL local. Quem tem o endereço dispara a automatização. */
  token?: string
  createdAt?: number
  lastFiredAt?: number
}

/** Evento recebido de uma ferramenta ligada à automatização. */
export interface AutomationHookEvent {
  automationId: string
  triggerId: string
  source: AutomationHookSource
  summary: string
}

/** Uma execução disparada pelo usuário. */
export interface AutomationRun {
  at: number
  conversationId: string
}

/** Tarefa salva: um pedido pronto para abrir uma conversa e enviar. */
export interface Automation {
  id: string
  name: string
  prompt: string
  kind: 'chat' | 'dev'
  folder?: string
  /** Desligada não roda. Ausente nas automações antigas significa ligada. */
  enabled?: boolean
  /** Modelo desta automatização. Vazio = o modelo ativo do app. */
  providerId?: string | null
  /** Fluxo desta automatização. Se preenchido, vale no lugar do modelo. */
  flowId?: string | null
  /** Agente de CLI deste computador (Claude Code, Cursor…). Se preenchido, vale no lugar do modelo e do fluxo. */
  cliAgent?: CliAgentId | null
  /** Modelo do CLI (ex.: 'opus'). Vazio = o padrão do CLI. */
  cliModel?: string | null
  triggers?: AutomationTrigger[]
  runs?: AutomationRun[]
}

/** Conversa existente no Open WebUI (para importação). */
export interface RemoteChatStub {
  id: string
  title: string
  updatedAt: number
}

export interface SyncMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface SyncPushPayload {
  owuiId: string | null
  title: string
  model: string
  messages: SyncMessage[]
}

export type PermissionDecision = 'allow' | 'allow-always' | 'deny'

/**
 * Quanto o agente pode fazer sozinho:
 * - plan: só lê, pesquisa e escreve um plano; nada de escrita ou comando.
 * - ask: toda edição e todo comando passam pela sua aprovação.
 * - acceptEdits: edições dentro da pasta passam direto; comandos e o que está fora da pasta perguntam.
 * - auto: tudo passa direto, sem perguntar.
 */
export type PermissionMode = 'plan' | 'ask' | 'acceptEdits' | 'auto'

/** Ordem do seletor e do atalho Shift+Tab. */
export const PERMISSION_MODES: PermissionMode[] = ['ask', 'acceptEdits', 'plan', 'auto']

export const PERMISSION_MODE_LABEL: Record<PermissionMode, string> = {
  plan: 'Planejamento',
  ask: 'Manual',
  acceptEdits: 'Aceitar edições',
  auto: 'Automático'
}

export const PERMISSION_MODE_HINT: Record<PermissionMode, string> = {
  plan: 'Só lê e planeja. Nenhum arquivo é alterado e nenhum comando roda até você aprovar o plano.',
  ask: 'Pede sua aprovação para cada edição de arquivo e cada comando.',
  acceptEdits: 'Edita os arquivos da pasta sozinho; comandos e arquivos fora da pasta pedem aprovação.',
  auto: 'Edita e roda comandos sem perguntar. Use só em projetos em que você confia.'
}

/** Aceita também os modos antigos ('edit' pedia tudo, 'propose' só propunha). */
export function normalizePermissionMode(value: unknown, fallback: PermissionMode = 'ask'): PermissionMode {
  if (value === 'edit') return 'ask'
  if (value === 'propose') return 'plan'
  return typeof value === 'string' && (PERMISSION_MODES as string[]).includes(value) ? (value as PermissionMode) : fallback
}

/** O que a ferramenta faz, para decidir pelo modo. */
export type PermissionKind = 'read' | 'edit' | 'execute' | 'other'

/** O que o cartão de aprovação mostra: o diff proposto ou o comando exato. */
export type PermissionPreview =
  | { kind: 'diff'; path: string; before: string; after: string }
  | { kind: 'command'; command: string }

export interface McpToolInfo {
  name: string
  description?: string
}

export interface McpServerStatus {
  id: string
  name: string
  connected: boolean
  error?: string
  tools: McpToolInfo[]
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** Imagens desta mensagem, em data URL, para modelos que enxergam. */
  images?: { dataUrl: string }[]
}

/** O que o usuário adicionou pelo botão + do campo de mensagem. */
export type PickedAttachment =
  | { kind: 'image'; name: string; dataUrl: string }
  | { kind: 'file'; name: string; text: string }
  | { kind: 'folder'; name: string; text: string }
  /** Áudio ou vídeo: não vai direto para a conversa, abre o editor de mídia antes. */
  | { kind: 'media'; name: string; media: import('./media').MediaInfo }

/**
 * Comando de barra disponível no campo de mensagem.
 * - action: prompt pronto (.osvacode/actions/*.md ou embutido no app); `/nome args`.
 * - skill: força uma skill do projeto nesta mensagem; `/nome` (pode encadear várias).
 */
export interface SlashCommand {
  name: string
  kind: 'action' | 'skill'
  description: string
  source: 'project' | 'builtin'
}

/** Contagem de tokens devolvida pelo modelo. */
export interface ModelUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  /** Tamanho da janela de contexto, quando o servidor informa. */
  contextTokens: number | null
  /** true quando o CLI não contou tokens e o app estimou pelo tamanho do texto. */
  estimated?: boolean
}

export interface ChatSendOptions {
  /** Pasta de trabalho da conversa; habilita ferramentas de arquivo restritas a ela. */
  folder?: string | null
  /** Modo de permissão da geração (aceita os antigos 'edit' e 'propose'). Padrão: 'ask'. */
  mode?: PermissionMode | 'edit' | 'propose'
  /** Modelo desta mensagem. Vazio = o modelo ativo do app. */
  providerId?: string | null
  /** Fluxo desta mensagem. Quando preenchido, o caminho visual escolhe o modelo. */
  flowId?: string | null
  /** CLI de agente que responde no lugar do modelo. */
  cliAgent?: CliAgentId | null
  /** Modelo do CLI (ex.: 'opus'). Vazio = o padrão do CLI. */
  cliModel?: string | null
  /** Esforço do CLI (low…max). Vazio = o padrão do CLI. */
  cliEffort?: string | null
  /** Sessão do CLI a continuar e quantas mensagens ela já conhece. */
  cliSession?: { sessionId: string; seen: number } | null
  /** Conta do CLI desta conversa. Ausente = a conta ativa global; null = a conta padrão do sistema. */
  cliProfileId?: string | null
  /** Design aberto no canvas. Liga a ferramenta design_canvas. */
  design?: import('./design').DesignContext
  /** Compacta a conversa em vez de responder: o CLI resume o contexto (o Claude usa o /compact dele). */
  compact?: boolean
}

/** Eventos emitidos pelo processo principal durante uma geração. */
export type StreamEvent =
  | { type: 'token'; text: string }
  | {
      type: 'tool-permission'
      callId: string
      permissionId: string
      toolName: string
      serverName: string
      explanation: string
      /** Diff ou comando exato, quando dá para mostrar. */
      preview?: PermissionPreview
      /** O texto pode ser editado antes de aprovar (ex.: o comando do terminal). */
      editable?: boolean
    }
  | {
      type: 'tool-start'
      callId: string
      toolName: string
      serverName: string
      explanation: string
    }
  | { type: 'tool-end'; callId: string; ok: boolean; denied?: boolean; summary: string }
  | { type: 'done' }
  /** O CLI recusou a mensagem por falta de login. Vem antes do erro. */
  | { type: 'cli-login'; agent: CliAgentId }
  /** Sessão do CLI que respondeu, para continuar na próxima mensagem. */
  | { type: 'cli-session'; agent: CliAgentId; sessionId: string }
  /** Tokens contados pelo modelo nesta rodada. promptTokens é o contexto enviado. */
  | { type: 'usage'; usage: ModelUsage }
  /**
   * O contexto foi compactado. native = o próprio CLI compactou a sessão (que continua valendo);
   * senão o app pediu um resumo e a próxima mensagem abre uma sessão nova a partir dele.
   */
  | {
      type: 'compacted'
      summary: string
      trigger: 'manual' | 'auto'
      native: boolean
      preTokens: number | null
      postTokens: number | null
    }
  | { type: 'error'; message: string }
  | {
      type: 'agent-start'
      agentId: string
      name: string
      modelLabel: string
      role: string
      index: number
      total: number
    }
  | { type: 'agent-end'; agentId: string; ok: boolean; summary: string }
  /** Um agente do Multiagentes ganhou uma aba própria. Os eventos dele chegam em 'subsession'. */
  | {
      type: 'subsession-start'
      subId: string
      title: string
      /** Parte da tarefa entregue a este agente: vira a primeira mensagem da aba. */
      task: string
      cliAgent?: CliAgentId | null
      cliModel?: string | null
    }
  /** Evento de um agente do Multiagentes, para a aba dele. */
  | { type: 'subsession'; subId: string; event: StreamEvent }
  /** Arquivo da pasta de trabalho criado, editado ou removido durante a geração. */
  | { type: 'file-change'; change: FileChange }
  /** Desenho pronto para o canvas da área Design. */
  | { type: 'design-update'; design: import('./design').DesignSnapshot }
  /** Design do Canva criado ou citado por uma ferramenta do servidor MCP do Canva. */
  | { type: 'canva-design'; callId: string; design: import('./canva').CanvaDesign }
  /** Saída de um comando rodado na pasta de trabalho. */
  | { type: 'command-output'; command: string; output: string; ok: boolean }
  /** Servidor local percebido no resultado de uma ferramenta (só o main usa; não vai à janela). */
  | { type: 'dev-server'; url: string }
  /** Geração interrompida por algo externo (computador dormiu, conexão caiu): é retomável. */
  | { type: 'interrupted'; message: string }

export interface DiffLine {
  type: 'ctx' | 'add' | 'del' | 'gap'
  text: string
}

/** Diferença de um arquivo, pronta para o painel de alterações. */
export interface FileChange {
  /** Caminho relativo à pasta de trabalho, com barras /. */
  path: string
  kind: 'added' | 'modified' | 'deleted'
  additions: number
  deletions: number
  lines: DiffLine[]
  /** Conteúdo final, só para HTML, SVG e Markdown, para pré-visualizar. */
  preview?: string
  /** Texto anterior. null se o arquivo foi criado. Ausente se a reversão não cabe na memória. */
  previous?: string | null
}

/** Retângulo do navegador embutido, em pixels CSS da janela. */
export interface BrowserBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserTabInfo {
  id: string
  url: string
  title: string
  loading: boolean
}

/** Estado do navegador interno: os campos soltos são da aba ativa. */
export interface BrowserState {
  url: string
  title: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  tabs: BrowserTabInfo[]
  activeTabId: string
}

export interface ChatEventPayload {
  requestId: string
  event: StreamEvent
}

/** Estado do servidor MCP do Canva nas configurações. */
export interface CanvaStatus {
  configured: boolean
  connected: boolean
  error?: string
  tools: string[]
}

/** Situação do jogo no painel de pré-visualização. */
export type GameStatus = 'idle' | 'loading' | 'running' | 'paused' | 'crashed' | 'error'

export interface GameState {
  url: string
  title: string
  status: GameStatus
  /** Rótulo curto do que está rodando (servidor detectado ou arquivo da pasta). */
  sourceLabel: string
  muted: boolean
  paused: boolean
  /** O teclado está com o jogo (o app não recebe as teclas). */
  focused: boolean
  /** Quadros por segundo medidos pelo requestAnimationFrame; null quando o jogo não usa rAF. */
  fps: number | null
  /** Recarrega sozinho quando um arquivo da pasta servida muda. */
  autoReload: boolean
  /** A pasta servida está sendo observada (só vale para arquivos, não para servidores de dev). */
  watching: boolean
  error?: string
}

export type GameLogLevel = 'log' | 'info' | 'warn' | 'error'

export interface GameLogEntry {
  id: number
  level: GameLogLevel
  message: string
  /** Pilha ou origem (arquivo:linha) quando o jogo informa. */
  detail?: string
  at: number
  /** Mensagens iguais em sequência viram uma linha só, com contador. */
  count: number
}

export interface GameSource {
  kind: 'server' | 'file'
  /** URL do servidor (kind = server) ou caminho relativo do HTML na pasta (kind = file). */
  target: string
  label: string
  detail?: string
}

export interface GameSourceScan {
  sources: GameSource[]
  /** Dica quando o projeto tem script de dev mas nenhum servidor respondeu. */
  hint?: string
}

export type GameCommand = 'reload' | 'hard-reload' | 'pause' | 'resume' | 'mute' | 'unmute' | 'stop' | 'focus'
