import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { createHash, randomUUID } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs'
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { StringDecoder } from 'string_decoder'
import type {
  ChatMessage,
  CliAgentId,
  CliAuthStatus,
  CliLimit,
  CliLimits,
  FileChange,
  McpServerConfig,
  PermissionKind,
  PermissionMode,
  PermissionPreview,
  StreamEvent,
  TerminalCliConfig
} from '../shared/types'
import { CLI_AGENT_LABEL } from '../shared/types'
import { beginFileChange } from './changes'
import type { PermissionRequest } from './chat'
import {
  clearLocalProfileAuth,
  cliProfileDataDir,
  cliProfileEnv,
  readLocalCliAccount,
  resolveProfileId
} from './cliProfiles'
import { summarizeToolResult } from './humanizer'
import { acpBrowserServer, BROWSER_MCP_LABELS, BROWSER_MCP_NAME, BROWSER_MCP_SAFE_TOOLS, browserToolIn } from './browserMcp'
import { LocalServerWatcher } from '../shared/localUrls'
import { claudePermissionMode, modeDenialMessage, pickAcpMode, type ModeChannel } from './permissionModes'
import { subagentPrompt } from './subagents'
import { findAllBinaries, findBinary, findOpenCode, loadNodePty, resolveShellPath, SESSION_ENV } from './terminal'

/**
 * Conduz os CLIs de agente (Claude, Cursor, Copilot, Gemini, OpenCode) sem terminal: cada um
 * roda em modo estruturado e vira os mesmos eventos de um modelo comum do chat.
 * - Claude: JSON por linha (`--output-format stream-json`).
 * - Os outros: Agent Client Protocol (JSON-RPC por linha).
 */

export interface CliRunOptions {
  agent: CliAgentId
  config?: TerminalCliConfig
  cwd: string
  /** Pasta da conversa; null quando o chat não tem pasta. */
  folder: string | null
  systemPrompt: string
  /** Modelo pedido ao CLI (ex.: 'opus'); vazio = o padrão dele. */
  model?: string | null
  /** Esforço pedido ao CLI (low…max); vazio = o padrão dele. */
  effort?: string | null
  history: ChatMessage[]
  /** Sessão do CLI a continuar e quantas mensagens da conversa ela já conhece. */
  resume?: { sessionId: string; seen: number } | null
  /** Agente do Claude (`--agent`) ou do Cursor (prompt do .md) que conduz a sessão. */
  subagent?: string | null
  allowFileWrites: boolean
  /** Modo de permissão ao vivo: a tela pode trocá-lo no meio da resposta. */
  mode?: ModeChannel
  /** Compacta o contexto em vez de responder (o Claude usa o /compact dele; os outros resumem). */
  compact?: boolean
  /** Servidores MCP extras (plugins) entregues ao CLI; por enquanto só o Claude os recebe. */
  mcpServers?: McpServerConfig[]
  emit: (event: StreamEvent) => void
  requestPermission: (request: PermissionRequest) => Promise<'allow' | 'deny'>
  signal: AbortSignal
  /** Servidor MCP do navegador interno (só o Claude usa). */
  browserMcp?: { url: string; token: string } | null
  /** Um comando do agente anunciou um servidor local (ex.: "Local: http://localhost:5173"). */
  onLocalServer?: (url: string) => void
}

type Json = Record<string, unknown>

const running = new Map<CliAgentId, number>()

export function isCliAgentRunning(agent: CliAgentId): boolean {
  return (running.get(agent) ?? 0) > 0
}

export function findCliAgent(agent: CliAgentId, config?: TerminalCliConfig): string[] | null {
  const path = resolveShellPath()
  const custom =
    agent === 'claude' ? config?.claudeCommand?.trim() : agent === 'copilot' ? config?.copilotCommand?.trim() : ''
  if (custom) {
    if (existsSync(custom)) return [custom]
    const [name, ...args] = custom.split(/\s+/)
    const found = existsSync(name) ? name : findBinary(name, path)
    // "gh copilot" não fala o protocolo: nesse caso vale o binário próprio, abaixo.
    if (found && name !== 'gh') return [found, ...args]
  }
  if (agent === 'cursor') {
    const local = process.env.LOCALAPPDATA
    const windows = local ? join(local, 'cursor-agent', 'cursor-agent.cmd') : ''
    if (windows && existsSync(windows)) return [windows]
    const found = findBinary('cursor-agent', path) ?? findBinary('agent', path)
    return found ? [found] : null
  }
  if (agent === 'opencode') {
    const found = findOpenCode(path)
    return found ? [found] : null
  }
  if (agent === 'claude') {
    const found = newestClaude(path)
    return found ? [found] : null
  }
  const found = findBinary(agent, path)
  return found ? [found] : null
}

/** Saída de um comando curto do CLI (`--version`, `--help`), guardada por binário e data de modificação. */
const probeCache = new Map<string, string>()

function probeCli(command: string[], flag: string): string {
  const [file, ...rest] = command
  let stamp = ''
  try {
    stamp = String(statSync(file).mtimeMs)
  } catch {
    // binário fora do disco (ex.: resolvido pelo shell): sem carimbo
  }
  const key = `${command.join('\0')}\0${flag}\0${stamp}`
  const cached = probeCache.get(key)
  if (cached !== undefined) return cached
  let out = ''
  try {
    const viaShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(file)
    out = execFileSync(viaShell ? `"${file}"` : file, [...rest, flag], {
      encoding: 'utf8',
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, PATH: resolveShellPath(), NO_COLOR: '1' },
      shell: viaShell,
      windowsHide: true
    })
  } catch {
    out = ''
  }
  probeCache.set(key, out)
  return out
}

function parseVersion(text: string): number[] | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text)
  return match ? match.slice(1).map(Number) : null
}

function compareVersions(a: number[] | null, b: number[] | null): number {
  if (!a || !b) return a ? 1 : b ? -1 : 0
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

/**
 * Pode haver mais de um `claude` no PATH (Homebrew, nvm, instalador nativo). Uma cópia velha
 * esquecida não aceita flags que o app usa, então vale a versão mais nova.
 */
function newestClaude(path: string): string | null {
  const all = findAllBinaries('claude', path)
  if (all.length <= 1) return all[0] ?? null
  let best = all[0]
  let bestVersion = parseVersion(probeCli([best], '--version'))
  for (const candidate of all.slice(1)) {
    const version = parseVersion(probeCli([candidate], '--version'))
    if (compareVersions(version, bestVersion) > 0) {
      best = candidate
      bestVersion = version
    }
  }
  return best
}

/** `--append-system-prompt-file` só existe nas versões mais novas do Claude Code. */
function supportsPromptFile(command: string[]): boolean {
  return /--append-system-prompt(-file|\[-file\])/.test(probeCli(command, '--help'))
}

/**
 * Flags do modo de permissão para o CLI aberto no terminal interativo (PTY).
 * Só entram as que o `--help` do binário instalado confirma; 'ask' é o padrão de todos.
 */
export function ptyModeArgs(agent: CliAgentId, mode: PermissionMode, config?: TerminalCliConfig): string[] {
  if (mode === 'ask') return []
  const command = findCliAgent(agent, config)
  if (!command) return []
  const help = probeCli(command, '--help')
  if (agent === 'claude') {
    if (!/--permission-mode/.test(help)) return mode === 'auto' && /--dangerously-skip-permissions/.test(help) ? ['--dangerously-skip-permissions'] : []
    const args = ['--permission-mode', claudePermissionMode(mode, help)]
    if (mode === 'auto' && /--allow-dangerously-skip-permissions/.test(help)) args.push('--allow-dangerously-skip-permissions')
    return args
  }
  if (agent === 'gemini') {
    if (/--approval-mode/.test(help)) {
      const value =
        mode === 'auto'
          ? 'yolo'
          : mode === 'acceptEdits'
            ? 'auto_edit'
            : /--approval-mode[^\n]*(\n\s{8,}[^\n-][^\n]*)*\bplan\b/.test(help)
              ? 'plan'
              : 'default'
      return ['--approval-mode', value]
    }
    return mode === 'auto' && /--yolo/.test(help) ? ['--yolo'] : []
  }
  if (mode !== 'auto') return []
  if (agent === 'copilot' && /--allow-all-tools/.test(help)) return ['--allow-all-tools']
  if (agent === 'cursor' && /--force/.test(help)) return ['--force']
  return []
}

const INSTALL_HINT: Record<CliAgentId, string> = {
  claude: 'Instale com `npm i -g @anthropic-ai/claude-code`.',
  cursor: 'Instale o Cursor CLI (`cursor-agent`) pelo site do Cursor.',
  copilot: 'Instale com `npm i -g @github/copilot`.',
  gemini: 'Instale com `npm i -g @google/gemini-cli`.',
  opencode: 'Instale com `npm i -g opencode-ai` ou `curl -fsSL https://opencode.ai/install | bash`.'
}

const LOGIN_HINT: Record<CliAgentId, string> = {
  claude: 'rode `claude auth login`',
  cursor: 'rode `cursor-agent login`',
  copilot: 'rode `copilot` e digite `/login`',
  gemini: 'rode `gemini` e faça o login',
  opencode: 'rode `opencode auth login`'
}

function needsLogin(raw: string): boolean {
  return /authenticat|not logged in|unauthori[sz]ed|oauth|\/login|api key|-32000/i.test(raw)
}

function friendlyCliError(agent: CliAgentId, raw: string): string {
  const label = CLI_AGENT_LABEL[agent]
  if (needsLogin(raw)) {
    return `O ${label} precisa de login neste computador. Clique em Fazer login, ou ${LOGIN_HINT[agent]} num terminal, e envie a mensagem de novo.`
  }
  if (/rate.?limit|usage limit|quota|429/i.test(raw)) {
    return `O limite de uso do ${label} foi atingido. ${raw}`.trim()
  }
  return `O ${label} encerrou com erro: ${raw.trim().slice(-600) || 'sem detalhes'}`
}

function launch(
  command: string[],
  cwd: string,
  extraEnv?: Record<string, string>
): ChildProcessWithoutNullStreams {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (SESSION_ENV.test(key) || key === 'ELECTRON_RUN_AS_NODE' || key.toLowerCase() === 'path') continue
    env[key] = value
  }
  if (extraEnv) Object.assign(env, extraEnv)
  env.PATH = resolveShellPath()
  env.NO_COLOR = '1'
  const [file, ...args] = command
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
    // Arquivos .cmd só rodam pelo shell. Os argumentos são fixos, sem texto do usuário.
    const line = [file, ...args].map((part) => `"${part}"`).join(' ')
    return spawn(line, { cwd, env, shell: true, windowsHide: true })
  }
  return spawn(file, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32' })
}

function killTree(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {})
    return
  }
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
}

/** Pergunta ao CLI se há login e qual conta está ativa. */
export async function cliAuthStatus(
  agent: CliAgentId,
  config?: TerminalCliConfig,
  profileId?: string | null
): Promise<CliAuthStatus> {
  const resolvedId = resolveProfileId(agent, config, profileId)
  const command = findCliAgent(agent, config)
  if (!command) return { agent, installed: false, loggedIn: null, account: null, profileId: resolvedId }
  const extraEnv = cliProfileEnv(agent, config, resolvedId)

  if (agent === 'copilot' || agent === 'gemini' || agent === 'opencode') {
    const local = readLocalCliAccount(agent, config, resolvedId)
    return { agent, installed: true, loggedIn: local.loggedIn, account: local.account, profileId: resolvedId }
  }

  const args = agent === 'claude' ? ['auth', 'status'] : ['status']
  const output = await new Promise<string>((resolve) => {
    const child = launch([...command, ...args], tmpdir(), extraEnv)
    let text = ''
    const timer = setTimeout(() => killTree(child), 10_000)
    child.stdout.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
    child.on('error', () => resolve(''))
    child.on('close', () => {
      clearTimeout(timer)
      resolve(text)
    })
  })
  let loggedIn: boolean | null = null
  let account: string | null = null
  if (agent === 'claude') {
    try {
      const parsed = JSON.parse(output.trim()) as Record<string, unknown>
      if (typeof parsed.loggedIn === 'boolean') loggedIn = parsed.loggedIn
      const email = typeof parsed.email === 'string' ? parsed.email.trim() : ''
      const org = typeof parsed.orgName === 'string' ? parsed.orgName.trim() : ''
      if (email || org) account = email || org
    } catch {
      // fallback abaixo
    }
  }
  if (loggedIn === null) {
    if (/"loggedIn":\s*false|not (logged in|authenticated)/i.test(output)) loggedIn = false
    else if (/"loggedIn":\s*true|logged in/i.test(output)) loggedIn = true
  }
  if (!account && loggedIn) {
    const emailMatch = /"email"\s*:\s*"([^"]+)"/.exec(output)
    const cursorMatch = /logged in(?:\s+as)?\s+([^\s,()]+)/i.exec(output)
    const anyEmail = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.exec(output)
    account = emailMatch?.[1] || (cursorMatch?.[1] && cursorMatch[1] !== 'to' ? cursorMatch[1] : null) || anyEmail?.[0] || null
  }
  return { agent, installed: true, loggedIn, account, profileId: resolvedId }
}

/** Limpa o cache de limites (por agente ou de todos) após trocar de conta. */
export function clearCliLimitsCache(agent?: CliAgentId): void {
  if (agent) limitsState.delete(agent)
  else limitsState.clear()
}

export async function logoutCliAgent(
  agent: CliAgentId,
  config?: TerminalCliConfig,
  profileId?: string | null
): Promise<{ ok: boolean; message?: string }> {
  const resolvedId = resolveProfileId(agent, config, profileId)
  const extraEnv = cliProfileEnv(agent, config, resolvedId)
  if (agent === 'claude' || agent === 'cursor') {
    const command = findCliAgent(agent, config)
    if (!command) return { ok: false, message: `O ${CLI_AGENT_LABEL[agent]} não está instalado.` }
    const args = agent === 'claude' ? ['auth', 'logout'] : ['logout']
    const ok = await new Promise<boolean>((resolve) => {
      const child = launch([...command, ...args], tmpdir(), extraEnv)
      const timer = setTimeout(() => {
        killTree(child)
        resolve(false)
      }, 10_000)
      child.on('error', () => {
        clearTimeout(timer)
        resolve(false)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve(code === 0)
      })
    })
    clearCliLimitsCache(agent)
    return ok ? { ok: true } : { ok: false, message: `Não foi possível sair da conta do ${CLI_AGENT_LABEL[agent]}.` }
  }
  if (resolvedId !== null) {
    clearLocalProfileAuth(agent, resolvedId)
    clearCliLimitsCache(agent)
    return { ok: true }
  }
  return { ok: false, message: 'Use Trocar login no terminal para mudar a conta padrão.' }
}

/** Uma leitura vale por este tempo; um pedido explícito aceita uma mais recente. */
const LIMITS_TTL_MS = 55_000
const LIMITS_MIN_GAP_MS = 10_000

interface LimitsState {
  cache: CliLimits
  triedAt: number
  pending: Promise<CliLimits> | null
}

const limitsState = new Map<CliAgentId, LimitsState>()

function limitLabel(kind: string, scope: unknown): string {
  if (kind === 'session') return 'Sessão'
  if (kind === 'weekly_all') return 'Semana'
  const item = obj(scope)
  const model = obj(item.model)
  const name = str(scope) || str(model.display_name) || str(model.name) || str(item.display_name) || str(item.model)
  return `Semana · ${name || kind.replace(/^weekly_/, '')}`
}

function limitsFromText(text: string): CliLimit[] {
  return [...text.matchAll(/^Current (session|week)(?: \(([^)]*)\))?: (\d+)% used/gm)].map((match) => ({
    kind: match[1],
    label: match[1] === 'session' ? 'Sessão' : !match[2] || match[2] === 'all models' ? 'Semana' : `Semana · ${match[2]}`,
    percent: Number(match[3]),
    resetsAt: null
  }))
}

/** `/usage` é respondido pelo próprio CLI: não chama o modelo nem gasta tokens. */
async function fetchClaudeLimits(config?: TerminalCliConfig): Promise<CliLimits> {
  const command = findCliAgent('claude', config)
  if (!command) return { agent: 'claude', limits: [], updatedAt: 0, problem: 'unsupported' }
  const temp = mkdtempSync(join(tmpdir(), 'osvacode-'))
  const settingsFile = join(temp, 'settings.json')
  writeFileSync(settingsFile, JSON.stringify({ disableAllHooks: true }))
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--settings', settingsFile
  ]
  try {
    return await new Promise<CliLimits>((resolve) => {
      const child = launch([...command, ...args], temp, cliProfileEnv('claude', config))
      live.add(child)
      let limits: CliLimit[] = []
      let text = ''
      const timer = setTimeout(() => killTree(child), 20_000)
      const finish = (): void => {
        clearTimeout(timer)
        live.delete(child)
        if (limits.length === 0) limits = limitsFromText(text)
        resolve(
          limits.length > 0
            ? { agent: 'claude', limits, updatedAt: Date.now() }
            : { agent: 'claude', limits: [], updatedAt: 0, problem: 'failed' }
        )
      }
      child.on('error', finish)
      child.on('close', finish)
      child.stdin.on('error', () => {})
      child.stderr.resume()
      readLines(child, (message) => {
        const rates = obj(obj(message.usage_report).rate_limits)
        const found = list(rates.limits).filter((item) => typeof item.percent === 'number')
        if (found.length > 0) {
          limits = found.map((item) => ({
            kind: str(item.kind),
            label: limitLabel(str(item.kind), item.scope),
            percent: num(item.percent),
            resetsAt: str(item.resets_at) || null
          }))
        }
        if (message.type === 'result') text = str(message.result)
      })
      writeLine(child, {
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: '/usage' }] }
      })
      child.stdin.end()
    })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/**
 * Abre um CLI num terminal oculto, digita um comando de barra (`/usage`, `/stats`) e devolve
 * o texto da tela. Esses comandos só existem no modo interativo e não chamam o modelo.
 */
const USAGE_SCREEN_SCRIPT = `
import os, pty, select, signal, struct, sys, time, fcntl, termios

slash = sys.argv[1].encode()
stop_words = [word.encode() for word in sys.argv[2].split("|") if word]
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[3], sys.argv[3:])

fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
out = b""
started = time.monotonic()

def pump(until, idle=None, stop=None, since=0):
    global out
    last = time.monotonic()
    while time.monotonic() < until:
        ready, _, _ = select.select([fd], [], [], 0.2)
        if ready:
            try:
                chunk = os.read(fd, 65536)
            except OSError:
                return
            if not chunk:
                return
            out += chunk
            last = time.monotonic()
            if stop and any(word in out[since:] for word in stop):
                return
        elif idle and out and time.monotonic() - last > idle:
            return

pump(started + 12, idle=1.5)
# Copilot e Gemini perguntam se confiam na pasta; a primeira opção vale só para ela
if b"Do you trust" in out:
    os.write(fd, b"\\r")
    pump(time.monotonic() + 8, idle=1.5)
mark = len(out)
os.write(fd, slash)
pump(time.monotonic() + 1.2)
os.write(fd, b"\\r")
pump(time.monotonic() + 15, stop=stop_words, since=mark)
pump(time.monotonic() + 1.0)
try:
    os.killpg(pid, signal.SIGTERM)
except OSError:
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        pass
sys.stdout.buffer.write(out)
`

function usageScreenEnv(extraEnv?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (SESSION_ENV.test(key) || key === 'ELECTRON_RUN_AS_NODE' || key.toLowerCase() === 'path') continue
    env[key] = value
  }
  if (extraEnv) Object.assign(env, extraEnv)
  env.PATH = resolveShellPath()
  // a data de renovação sai no formato do idioma; em inglês ela é fácil de ler
  env.LANG = 'en_US.UTF-8'
  env.LC_ALL = 'en_US.UTF-8'
  env.TERM = 'xterm-256color'
  return env
}

interface UsageScreen {
  command: string[]
  cwd: string
  slash: string
  /** Textos que indicam que a tela terminou de carregar. */
  stop: string[]
  extraEnv?: Record<string, string>
}

function usageScreenUnix({ command, cwd, slash, stop, extraEnv }: UsageScreen): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn('python3', ['-u', '-c', USAGE_SCREEN_SCRIPT, slash, stop.join('|'), ...command], {
      cwd,
      env: usageScreenEnv(extraEnv),
      detached: true
    })
    live.add(child)
    let text = ''
    const timer = setTimeout(() => killTree(child), 35_000)
    child.stdout.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
    child.stderr.resume()
    const finish = (): void => {
      clearTimeout(timer)
      live.delete(child)
      resolve(text)
    }
    child.on('error', finish)
    child.on('close', finish)
  })
}

function usageScreenWindows({ command, cwd, slash, stop, extraEnv }: UsageScreen): Promise<string> {
  return new Promise((resolve) => {
    const [file, ...args] = command
    let text = ''
    let done = false
    const pty = loadNodePty().spawn(file, args, {
      name: 'xterm-256color',
      cols: 120,
      rows: 40,
      cwd,
      env: usageScreenEnv(extraEnv) as Record<string, string>
    })
    let lastData = Date.now()
    let phase: 'start' | 'trust' | 'typed' | 'sent' = 'start'
    let mark = 0
    const startedAt = Date.now()
    const finish = (): void => {
      if (done) return
      done = true
      clearInterval(poll)
      try {
        pty.kill()
      } catch {
        // já encerrou
      }
      resolve(text)
    }
    pty.onData((data) => {
      text += data
      lastData = Date.now()
      if (phase === 'sent' && stop.some((word) => text.slice(mark).includes(word))) {
        setTimeout(finish, 400)
      }
    })
    pty.onExit(() => finish())
    const poll = setInterval(() => {
      const now = Date.now()
      if (phase === 'start' && text && text.includes('Do you trust') && now - lastData > 1500) {
        phase = 'trust'
        pty.write('\r')
        lastData = now
        return
      }
      if ((phase === 'start' || phase === 'trust') && text && (now - lastData > 1500 || now - startedAt > 20_000)) {
        phase = 'typed'
        mark = text.length
        pty.write(slash)
        setTimeout(() => {
          phase = 'sent'
          pty.write('\r')
        }, 1200)
      }
      if (now - startedAt > 35_000) finish()
    }, 200)
  })
}

function readUsageScreen(screen: UsageScreen): Promise<string> {
  return process.platform === 'win32' ? usageScreenWindows(screen) : usageScreenUnix(screen)
}

/** Tira cores e movimentos de cursor, deixando só o texto da tela. */
function plainScreen(screen: string): string {
  // eslint-disable-next-line no-control-regex
  return screen.replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[()][A-Z0-9]|\x1b[=>78]/g, '')
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** "Resets Dec 15" → próxima ocorrência dessa data (o CLI mostra em UTC). */
function cursorResetDate(text: string): string | null {
  const match = /Resets\s+([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2})/.exec(text)
  if (!match) return null
  const month = MONTHS.indexOf(match[1].toLowerCase())
  if (month < 0) return null
  const now = new Date()
  let date = new Date(Date.UTC(now.getUTCFullYear(), month, Number(match[2])))
  if (date.getTime() < now.getTime() - 86_400_000) date = new Date(Date.UTC(now.getUTCFullYear() + 1, month, Number(match[2])))
  return date.toISOString()
}

export function parseCursorUsage(screen: string): CliLimits {
  const plain = plainScreen(screen)
  const at = plain.lastIndexOf('Usage •')
  const text = at >= 0 ? plain.slice(at) : plain
  if (/Not logged in/i.test(plain)) return { agent: 'cursor', limits: [], updatedAt: 0, problem: 'login' }
  if (/Usage details are not available|spend details are not available/i.test(plain)) {
    return { agent: 'cursor', limits: [], updatedAt: 0, problem: 'unsupported' }
  }
  const resetsAt = cursorResetDate(text)
  const row = (name: string): number | null => {
    const match = new RegExp(`^\\s*${name}\\s+(\\d+(?:\\.\\d+)?)% used`, 'm').exec(text)
    return match ? Number(match[1]) : null
  }
  const included = row('Included')
  if (included == null) return { agent: 'cursor', limits: [], updatedAt: 0, problem: 'failed' }
  const limits: CliLimit[] = [{ kind: 'cursor_included', label: 'Plano', percent: included, resetsAt }]
  const auto = row('Auto')
  if (auto != null) limits.push({ kind: 'cursor_auto', label: 'Auto', percent: auto, resetsAt, detail: true })
  const api = row('API')
  if (api != null) limits.push({ kind: 'cursor_api', label: 'API', percent: api, resetsAt, detail: true })
  const onDemand = /On-Demand\s+\$([\d,.]+)\s*\/\s*\$([\d,.]+)/.exec(text)
  if (onDemand) {
    const used = Number(onDemand[1].replace(/,/g, ''))
    const limit = Number(onDemand[2].replace(/,/g, ''))
    if (limit > 0) {
      limits.push({ kind: 'cursor_on_demand', label: 'Avulso', percent: (used / limit) * 100, resetsAt, detail: true })
    }
  }
  return { agent: 'cursor', limits, updatedAt: Date.now() }
}

async function fetchCursorLimits(config?: TerminalCliConfig): Promise<CliLimits> {
  const command = findCliAgent('cursor', config)
  if (!command) return { agent: 'cursor', limits: [], updatedAt: 0, problem: 'unsupported' }
  // pasta fixa: o Cursor registra cada pasta aberta, e uma nova a cada leitura encheria o histórico dele
  const folder = join(tmpdir(), 'osvacode-cursor-usage')
  mkdirSync(folder, { recursive: true })
  const screen = await readUsageScreen({
    command: [...command, '--trust'],
    cwd: folder,
    slash: '/usage',
    stop: ['Esc to close', 'Not logged in', 'Failed to load', 'not available'],
    extraEnv: cliProfileEnv('cursor', config)
  })
  // cada abertura deixa uma conversa vazia em <cursorDir>/chats/<md5 da pasta>; essa pasta só é usada aqui
  try {
    const hash = createHash('md5').update(realpathSync(folder)).digest('hex')
    rmSync(join(cliProfileDataDir('cursor', config), 'chats', hash), { recursive: true, force: true })
  } catch {
    // sem histórico para limpar
  }
  return parseCursorUsage(screen)
}

/** "resets in 1 day 3 hours" → data aproximada. */
function relativeReset(text: string | undefined): string | null {
  if (!text) return null
  const units: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }
  let total = 0
  for (const match of text.matchAll(/(\d+)\s*(mo|min|m|hours?|hrs?|h|days?|d|weeks?|w)/gi)) {
    const unit = match[2].toLowerCase()
    const key = unit === 'mo' ? 'mo' : unit.startsWith('mi') || unit === 'm' ? 'm' : unit[0]
    total += Number(match[1]) * (key === 'mo' ? 30 * units.d : units[key] ?? 0)
  }
  return total > 0 ? new Date(Date.now() + total).toISOString() : null
}

export function parseCopilotUsage(screen: string): CliLimits {
  const plain = plainScreen(screen)
  if (/not (logged in|authenticated)|please (run )?\/?login|copilot login/i.test(plain)) {
    return { agent: 'copilot', limits: [], updatedAt: 0, problem: 'login' }
  }
  const at = plain.lastIndexOf('Active account/provider usage')
  const text = at >= 0 ? plain.slice(at) : plain
  const labels: Record<string, string> = { Plan: 'Plano', Session: 'Sessão', Weekly: 'Semana' }
  const limits: CliLimit[] = []
  for (const match of text.matchAll(/(?:^|[\n┃│])\s*(Plan|Session|Weekly)\b[^\n%]*?(\d+(?:\.\d+)?)% used(?:\s*•\s*resets in ([^┃│\n]+))?/g)) {
    const kind = match[1]
    if (limits.some((limit) => limit.kind === `copilot_${kind.toLowerCase()}`)) continue
    limits.push({
      kind: `copilot_${kind.toLowerCase()}`,
      label: labels[kind],
      percent: Number(match[2]),
      resetsAt: relativeReset(match[3])
    })
  }
  if (limits.length === 0) return { agent: 'copilot', limits: [], updatedAt: 0, problem: at >= 0 ? 'unsupported' : 'failed' }
  return { agent: 'copilot', limits, updatedAt: Date.now() }
}

/** Apaga as sessões que o Copilot salvou para a pasta usada só nas leituras de uso. */
function forgetCopilotSessions(folder: string, config?: TerminalCliConfig): void {
  const root = join(cliProfileDataDir('copilot', config), 'session-state')
  const paths = new Set([folder])
  try {
    paths.add(realpathSync(folder))
  } catch {
    // sem caminho real
  }
  let entries: string[] = []
  try {
    entries = readdirSync(root)
  } catch {
    return
  }
  for (const entry of entries) {
    try {
      const yaml = readFileSync(join(root, entry, 'workspace.yaml'), 'utf8')
      const cwd = /^cwd:\s*(.+)$/m.exec(yaml)?.[1]?.trim()
      if (cwd && paths.has(cwd)) rmSync(join(root, entry), { recursive: true, force: true })
    } catch {
      // não é uma sessão
    }
  }
}

async function fetchCopilotLimits(config?: TerminalCliConfig): Promise<CliLimits> {
  const command = findCliAgent('copilot', config)
  if (!command) return { agent: 'copilot', limits: [], updatedAt: 0, problem: 'unsupported' }
  const folder = join(tmpdir(), 'osvacode-copilot-usage')
  mkdirSync(folder, { recursive: true })
  try {
    const screen = await readUsageScreen({
      command,
      cwd: folder,
      slash: '/usage',
      stop: ['% used', 'additional usage', 'not logged in', 'Not logged in', 'copilot login'],
      extraEnv: cliProfileEnv('copilot', config)
    })
    return parseCopilotUsage(screen)
  } finally {
    forgetCopilotSessions(folder, config)
  }
}

/**
 * O Gemini CLI não aceita mais o login pessoal do Google; a cota do Gemini agora vem do
 * Antigravity CLI (`agy`), pelo `/usage` dele. Ele mostra quanto RESTA de cada limite.
 */
export function parseAntigravityUsage(screen: string): CliLimits {
  const plain = plainScreen(screen)
  const at = plain.lastIndexOf('Models & Quota')
  if (at < 0) {
    const signedOut = /not signed in/i.test(plain) && !/Google AI|Account:/.test(plain)
    return { agent: 'gemini', limits: [], updatedAt: 0, problem: signedOut ? 'login' : 'failed' }
  }
  const text = plain.slice(at)
  const groups = [...text.matchAll(/^\s*([A-Z][A-Z &/]*MODELS)\s*$/gm)]
  const limits: CliLimit[] = []
  groups.forEach((group, index) => {
    const section = text.slice(group.index, groups[index + 1]?.index ?? text.length)
    const name = group[1]
      .replace(/\s*MODELS$/, '')
      .split(/\s+AND\s+/)
      .map((part) => (part.length <= 3 ? part : part.charAt(0) + part.slice(1).toLowerCase()))
      .join('/')
    const main = index === 0
    for (const match of section.matchAll(/(Weekly|Five Hour) Limit Remaining[\s\S]*?(\d+(?:\.\d+)?)%[^\n]*\n\s*(?:Refreshes in ([^\n]+)|Quota available)?/g)) {
      const base = match[1] === 'Weekly' ? 'Semana' : '5 h'
      limits.push({
        kind: `agy_${index}_${match[1] === 'Weekly' ? 'weekly' : 'five_hour'}`,
        label: main ? base : `${base} · ${name}`,
        percent: Math.round(Math.max(0, Math.min(100, 100 - Number(match[2]))) * 100) / 100,
        resetsAt: relativeReset(match[3]),
        ...(main ? {} : { detail: true })
      })
    }
  })
  if (limits.length === 0) return { agent: 'gemini', limits: [], updatedAt: 0, problem: 'failed' }
  return { agent: 'gemini', limits, updatedAt: Date.now() }
}

async function fetchAntigravityLimits(): Promise<CliLimits> {
  const agy = findBinary('agy', resolveShellPath())
  if (!agy) return { agent: 'gemini', limits: [], updatedAt: 0, problem: 'unsupported' }
  const folder = join(tmpdir(), 'osvacode-agy-usage')
  mkdirSync(folder, { recursive: true })
  const startedAt = Date.now()
  try {
    const screen = await readUsageScreen({
      command: [agy],
      cwd: folder,
      slash: '/usage',
      stop: ['esc Close', 'Sign in with', 'not signed in']
    })
    return parseAntigravityUsage(screen)
  } finally {
    forgetAntigravityRun(folder, startedAt)
  }
}

/** Cada abertura do agy grava um log e uma linha de histórico; apaga os desta leitura. */
function forgetAntigravityRun(folder: string, startedAt: number): void {
  const root = join(homedir(), '.gemini', 'antigravity-cli')
  const logs = join(root, 'log')
  try {
    for (const name of readdirSync(logs)) {
      const file = join(logs, name)
      try {
        if (statSync(file).mtimeMs < startedAt - 1000) continue
        if (readFileSync(file, 'utf8').includes(folder)) rmSync(file, { force: true })
      } catch {
        // log em uso ou já apagado
      }
    }
  } catch {
    // sem pasta de logs
  }
  const history = join(root, 'history.jsonl')
  try {
    const lines = readFileSync(history, 'utf8').split('\n')
    const paths = [folder]
    try {
      paths.push(realpathSync(folder))
    } catch {
      // sem caminho real
    }
    const kept = lines.filter((line) => !paths.some((path) => line.includes(`"workspace":${JSON.stringify(path)}`)))
    if (kept.length !== lines.length) writeFileSync(history, kept.join('\n'))
  } catch {
    // sem histórico
  }
}

async function readAgentLimits(
  agent: CliAgentId,
  fresh: boolean,
  read: () => Promise<CliLimits>,
  onFailed: (state: LimitsState, failed: CliLimits) => Promise<CliLimits>,
  ttl = { normal: LIMITS_TTL_MS, fresh: LIMITS_MIN_GAP_MS }
): Promise<CliLimits> {
  let state = limitsState.get(agent)
  if (!state) {
    state = { cache: { agent, limits: [], updatedAt: 0 }, triedAt: 0, pending: null }
    limitsState.set(agent, state)
  }
  const current = state
  const age = Date.now() - current.triedAt
  if (!current.pending && age > (fresh ? ttl.fresh : ttl.normal)) {
    current.triedAt = Date.now()
    current.pending = (async () => {
      const result = await read().catch((): CliLimits => ({ agent, limits: [], updatedAt: 0, problem: 'failed' }))
      return result.problem === 'failed' ? onFailed(current, result) : result
    })().finally(() => {
      current.pending = null
    })
  }
  if (current.pending) current.cache = await current.pending
  return current.cache
}

/** Claude, Cursor, Copilot e Gemini (pelo Antigravity CLI) trazem números. */
export async function readCliLimits(config: TerminalCliConfig | undefined, fresh: boolean): Promise<CliLimits[]> {
  return Promise.all([
    readAgentLimits('claude', fresh, () => fetchClaudeLimits(config), async (state, failed) => {
      const auth = await cliAuthStatus('claude', config)
      // sem login os números antigos podem ser de outra conta
      if (auth.loggedIn === false) return { ...failed, problem: 'login' as const }
      return { ...state.cache, problem: 'failed' as const }
    }),
    // abrir o Cursor CLI é pesado e o uso dele é mensal: uma leitura vale por mais tempo
    readAgentLimits(
      'cursor',
      fresh,
      () => fetchCursorLimits(config),
      async (state) => ({ ...state.cache, problem: 'failed' as const }),
      { normal: 5 * 60_000, fresh: 30_000 }
    ),
    readAgentLimits(
      'copilot',
      fresh,
      () => fetchCopilotLimits(config),
      async (state) => ({ ...state.cache, problem: 'failed' as const }),
      { normal: 5 * 60_000, fresh: 30_000 }
    ),
    readAgentLimits(
      'gemini',
      fresh,
      fetchAntigravityLimits,
      async (state) => ({ ...state.cache, problem: 'failed' as const }),
      { normal: 5 * 60_000, fresh: 30_000 }
    )
  ])
}

const live = new Set<ChildProcessWithoutNullStreams>()

/** Encerra os CLIs em andamento quando o app fecha. */
export function closeAllCliAgents(): void {
  for (const child of live) killTree(child)
}

function readLines(child: ChildProcessWithoutNullStreams, onMessage: (message: Json) => void): void {
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += decoder.write(chunk)
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        continue // aviso solto do CLI
      }
      if (message && typeof message === 'object') onMessage(message as Json)
    }
  })
}

function writeLine(child: ChildProcessWithoutNullStreams, message: Json): void {
  if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`)
}

function obj(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(obj) : []
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join('\n')
  const item = obj(value)
  return str(item.text) || (item.content ? textOf(item.content) : '')
}

function isCliCommand(text: string): boolean {
  return /^\/[\w:-]+(\s|$)/.test(text)
}

/** Saída de comando vem em colunas simples: mantém uma linha por linha no Markdown. */
function commandText(text: string): string {
  return /^#|^\||^[-*] /m.test(text) ? text : text.replace(/\n/g, '  \n')
}

/** Só o que a sessão ainda não viu; numa sessão nova, a conversa inteira. */
function buildPrompt(history: ChatMessage[], seen: number): { text: string; images: { mime: string; data: string }[] } {
  const last = history[history.length - 1]
  const start = Math.min(Math.max(0, seen), Math.max(0, history.length - 1))
  const request = last?.content ?? ''
  // Comando do CLI (/usage, /context…) só vale sozinho, no começo da mensagem.
  const prior = isCliCommand(request) ? [] : history.slice(start, -1).filter((message) => message.content.trim())
  const text = prior.length
    ? 'Contexto desta conversa até aqui:\n\n' +
      prior.map((m) => `${m.role === 'user' ? 'Usuário' : 'Assistente'}: ${m.content}`).join('\n\n') +
      `\n\n---\nMensagem atual do usuário:\n${request}`
    : request
  const images: { mime: string; data: string }[] = []
  for (const image of last?.images ?? []) {
    const match = /^data:([^;,]+);base64,(.+)$/s.exec(image.dataUrl)
    if (match) images.push({ mime: match[1], data: match[2] })
  }
  return { text, images }
}

const TOOL_LABEL: Record<string, string> = {
  Bash: 'Rodar comando',
  Read: 'Ler arquivo',
  Write: 'Criar arquivo',
  Edit: 'Editar arquivo',
  MultiEdit: 'Editar arquivo',
  NotebookEdit: 'Editar notebook',
  Glob: 'Procurar arquivos',
  Grep: 'Buscar no código',
  WebFetch: 'Abrir página',
  WebSearch: 'Pesquisar na web',
  Task: 'Delegar etapa',
  Agent: 'Delegar etapa',
  TodoWrite: 'Organizar tarefas',
  Skill: 'Usar skill'
}

const KIND_LABEL: Record<string, string> = {
  read: 'Ler arquivo',
  edit: 'Editar arquivo',
  delete: 'Apagar arquivo',
  move: 'Mover arquivo',
  search: 'Buscar no código',
  execute: 'Rodar comando',
  fetch: 'Abrir página',
  think: 'Pensar'
}

const BROWSER_TOOL_PREFIX = `mcp__${BROWSER_MCP_NAME}__`

/** Rótulo do cartão; as ferramentas do navegador interno ganham nome em português. */
function toolLabel(name: string): string {
  if (name.startsWith(BROWSER_TOOL_PREFIX)) {
    return BROWSER_MCP_LABELS[name.slice(BROWSER_TOOL_PREFIX.length)] ?? name.slice(BROWSER_TOOL_PREFIX.length)
  }
  return TOOL_LABEL[name] ?? name
}

function explainInput(name: string, input: Json): string {
  const detail =
    str(input.command) || str(input.file_path) || str(input.path) || str(input.pattern) || str(input.query) || str(input.url)
  const description = str(input.description)
  const lines = [description, detail].filter(Boolean)
  if (lines.length === 0) {
    const raw = JSON.stringify(input)
    if (raw !== '{}') lines.push(raw.length > 300 ? `${raw.slice(0, 300)}…` : raw)
  }
  return lines.join('\n') || name
}

const CLAUDE_EDIT = /^(Edit|Write|MultiEdit|NotebookEdit)$/
const CLAUDE_EXECUTE = /^(Bash|BashOutput|KillShell|KillBash)$/
const CLAUDE_READ = /^(Read|Glob|Grep|LS|NotebookRead|WebFetch|WebSearch|TodoWrite|ToolSearch)$/

function claudeKind(name: string): PermissionKind {
  if (CLAUDE_EDIT.test(name)) return 'edit'
  if (CLAUDE_EXECUTE.test(name)) return 'execute'
  return CLAUDE_READ.test(name) ? 'read' : 'other'
}

/** Diff ou comando que o Claude quer aplicar, para o cartão de aprovação. */
function claudePreview(name: string, input: Json): PermissionPreview | undefined {
  const path = str(input.file_path) || str(input.notebook_path)
  if (name === 'Bash') return str(input.command) ? { kind: 'command', command: str(input.command) } : undefined
  if (name === 'Write') return { kind: 'diff', path, before: '', after: str(input.content) }
  if (name === 'Edit') return { kind: 'diff', path, before: str(input.old_string), after: str(input.new_string) }
  if (name === 'MultiEdit') {
    const edits = list(input.edits)
    return {
      kind: 'diff',
      path,
      before: edits.map((e) => str(e.old_string)).join('\n…\n'),
      after: edits.map((e) => str(e.new_string)).join('\n…\n')
    }
  }
  if (name === 'NotebookEdit') return { kind: 'diff', path, before: '', after: str(input.new_source) }
  return undefined
}

function acpKind(kind: string): PermissionKind {
  if (kind === 'edit' || kind === 'delete' || kind === 'move') return 'edit'
  if (kind === 'execute') return 'execute'
  return kind === 'read' || kind === 'search' || kind === 'fetch' || kind === 'think' ? 'read' : 'other'
}

function acpPreview(tool: Json): PermissionPreview | undefined {
  const diff = list(tool.content).find((item) => item.type === 'diff')
  if (diff) return { kind: 'diff', path: str(diff.path), before: str(diff.oldText), after: str(diff.newText) }
  const command = str(obj(tool.rawInput).command)
  return str(tool.kind) === 'execute' && command ? { kind: 'command', command } : undefined
}

class ToolCards {
  private open = new Set<string>()
  private denied = new Set<string>()
  private finishers = new Map<string, () => FileChange[]>()

  constructor(private options: CliRunOptions) {}

  start(callId: string, toolName: string, explanation: string): void {
    this.open.add(callId)
    this.options.emit({ type: 'tool-start', callId, toolName, serverName: this.label(), explanation })
  }

  /** Guarda o arquivo antes da escrita para montar o diff depois. */
  watch(callId: string, path: string): void {
    if (!path || this.finishers.has(callId)) return
    const finish = beginFileChange(this.options.folder, true, 'write_file', { path })
    if (finish) this.finishers.set(callId, finish)
  }

  async ask(
    callId: string,
    permissionKey: string,
    toolName: string,
    explanation: string,
    extra: Pick<PermissionRequest, 'kind' | 'path' | 'preview' | 'applyEdit'> = {}
  ): Promise<boolean> {
    const decision = await this.options.requestPermission({
      callId,
      fullName: `cli:${this.options.agent}:${permissionKey}`,
      toolName,
      serverName: this.label(),
      explanation,
      ...extra
    })
    this.open.add(callId)
    if (decision === 'allow') {
      this.start(callId, toolName, explanation)
      return true
    }
    this.denied.add(callId)
    this.end(callId, false, '')
    return false
  }

  end(callId: string, ok: boolean, text: string): void {
    if (!this.open.delete(callId)) return
    const finish = this.finishers.get(callId)
    this.finishers.delete(callId)
    if (this.denied.has(callId)) {
      this.options.emit({
        type: 'tool-end',
        callId,
        ok: false,
        denied: true,
        summary:
          this.options.mode?.get() === 'plan'
            ? 'Bloqueado pelo modo Planejamento — nada foi alterado.'
            : 'Você não autorizou esta ação — sigo sem executá-la.'
      })
      return
    }
    if (ok && finish) for (const change of finish()) this.options.emit({ type: 'file-change', change })
    this.options.emit({
      type: 'tool-end',
      callId,
      ok,
      summary: ok && !text.trim() ? 'Pronto.' : summarizeToolResult(ok, text)
    })
  }

  closeAll(): void {
    for (const callId of [...this.open]) this.end(callId, false, 'a resposta terminou antes desta etapa.')
  }

  private label(): string {
    return CLI_AGENT_LABEL[this.options.agent]
  }
}

class StaleSession extends Error {}

export const COMPACT_PROMPT =
  'Compacte esta conversa: escreva um resumo completo e objetivo de tudo o que foi pedido, decidido e feito até aqui ' +
  '(objetivo, arquivos e trechos relevantes, decisões, pendências e o próximo passo). ' +
  'Esse resumo vai substituir o histórico, então não deixe de fora nada necessário para continuar. ' +
  'Responda só com o resumo, sem usar ferramentas e sem alterar arquivos.'

/**
 * Compactação feita pelo app: a resposta ao COMPACT_PROMPT vira o resumo e sai só como o
 * evento 'compacted' — não aparece como mensagem, nem conta como uso.
 */
export function compactEmit(emit: (event: StreamEvent) => void, signal: AbortSignal): (event: StreamEvent) => void {
  let summary = ''
  return (event) => {
    if (event.type === 'token') summary += event.text
    else if (event.type === 'done') {
      if (summary.trim()) {
        emit({
          type: 'compacted',
          summary: summary.trim(),
          trigger: 'manual',
          native: false,
          preTokens: null,
          postTokens: estimateTokens(summary)
        })
      } else if (!signal.aborted) {
        emit({ type: 'error', message: 'O modelo não devolveu o resumo; a conversa não foi compactada.' })
      }
      emit(event)
    } else if (event.type === 'error' || event.type === 'cli-login' || event.type === 'interrupted') emit(event)
  }
}

function summaryRun(options: CliRunOptions): CliRunOptions {
  return {
    ...options,
    history: [...options.history, { role: 'user', content: COMPACT_PROMPT }],
    allowFileWrites: false,
    requestPermission: async () => 'deny',
    emit: compactEmit(options.emit, options.signal)
  }
}

/** ~4 caracteres por token: só para quando o CLI não conta. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/** Janela usada na estimativa, quando o CLI não informa a dele. */
const FALLBACK_WINDOW: Record<CliAgentId, number> = {
  claude: 200_000,
  cursor: 200_000,
  copilot: 128_000,
  gemini: 1_000_000,
  opencode: 200_000
}

export async function runCliAgent(options: CliRunOptions): Promise<void> {
  const { agent, signal } = options
  let { emit } = options
  const command = findCliAgent(agent, options.config)
  if (!command) {
    emit({
      type: 'error',
      message: `O ${CLI_AGENT_LABEL[agent]} não está instalado neste computador. ${INSTALL_HINT[agent]}`
    })
    return
  }
  // O login abre o navegador e espera no terminal: não funciona no modo estruturado.
  if (/^\/login(\s|$)/.test(options.history[options.history.length - 1]?.content ?? '')) {
    emit({ type: 'cli-login', agent })
    emit({ type: 'error', message: friendlyCliError(agent, '/login') })
    return
  }
  if (agent === 'cursor' && options.subagent) {
    const prompt = subagentPrompt('cursor', options.subagent, options.folder, options.config)
    if (prompt === null) {
      emit({
        type: 'error',
        message: `Não encontrei o agente “${options.subagent}” do Cursor em .cursor/agents (da pasta ou pessoal).`
      })
      return
    }
    options = {
      ...options,
      systemPrompt:
        `${options.systemPrompt}\n\nVocê está atuando como o agente “${options.subagent}”. ` +
        `Siga estas instruções do agente:\n${prompt}`
    }
  }
  if (options.compact) {
    const native = agent === 'claude' && Boolean(options.resume)
    options = native
      ? { ...options, history: [...options.history, { role: 'user', content: '/compact' }] }
      : summaryRun(options)
    emit = options.emit
  }
  const cards = new ToolCards(options)
  running.set(agent, (running.get(agent) ?? 0) + 1)
  const attempt = (resume: CliRunOptions['resume']): Promise<void> =>
    agent === 'claude'
      ? runClaude(command, { ...options, resume }, cards)
      : runAcp(command, { ...options, resume }, cards)
  try {
    try {
      await attempt(options.resume)
    } catch (err) {
      // A sessão guardada sumiu (outra pasta, outro computador): recomeça com a conversa inteira.
      if (!(err instanceof StaleSession) || signal.aborted) throw err
      await attempt(null)
    }
    cards.closeAll()
    emit({ type: 'done' })
  } catch (err) {
    cards.closeAll()
    if (signal.aborted) emit({ type: 'done' })
    else {
      const raw = err instanceof Error ? err.message : String(err)
      if (needsLogin(raw)) emit({ type: 'cli-login', agent })
      emit({ type: 'error', message: friendlyCliError(agent, raw) })
    }
  } finally {
    running.set(agent, Math.max(0, (running.get(agent) ?? 1) - 1))
  }
}

/**
 * Ciclo de vida comum: lança o processo, resolve quando `finish` é chamado e
 * rejeita se o processo morrer antes.
 */
function drive(
  command: string[],
  options: CliRunOptions,
  onAbort: (child: ChildProcessWithoutNullStreams) => void,
  body: (child: ChildProcessWithoutNullStreams, finish: (err?: Error) => void, stderr: () => string) => void
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (options.signal.aborted) {
      reject(new Error('cancelado'))
      return
    }
    const child = launch(command, options.cwd, cliProfileEnv(options.agent, options.config))
    live.add(child)
    let errText = ''
    let settled = false
    const abort = (): void => {
      onAbort(child)
      finish(new Error('cancelado'))
    }
    const finish = (err?: Error): void => {
      if (settled) return
      settled = true
      options.signal.removeEventListener('abort', abort)
      child.stdin.end()
      setTimeout(() => killTree(child), 1500)
      if (err) reject(err)
      else resolve()
    }
    options.signal.addEventListener('abort', abort, { once: true })
    child.stdin.on('error', () => {})
    child.stderr.on('data', (chunk: Buffer) => {
      errText = (errText + chunk.toString('utf8')).slice(-4000)
    })
    child.on('error', (err) => {
      live.delete(child)
      finish(err)
    })
    child.on('close', (code) => {
      live.delete(child)
      finish(new Error(errText || `o processo terminou (código ${code ?? '?'}) sem responder.`))
    })
    body(child, finish, () => errText)
  })
}

// ---------- Claude: stream-json ----------

/** O que o modelo responde quando acha que o turno é só um aviso automático, sem pedido do usuário. */
const NO_RESPONSE_REPLY = 'no response requested.'
const RETRY_NOTE =
  'A mensagem anterior era minha (do usuário), não só um aviso automático. Responda a ela:\n\n'

async function runClaude(command: string[], options: CliRunOptions, cards: ToolCards): Promise<void> {
  const { emit, resume } = options
  const temp = mkdtempSync(join(tmpdir(), 'osvacode-'))
  const promptFile = join(temp, 'system.md')
  writeFileSync(promptFile, options.systemPrompt, { encoding: 'utf8', mode: 0o600 })

  // Perguntas e planos dependem da tela do CLI; aqui ele pergunta em texto.
  const blocked = ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode']
  const help = probeCli(command, '--help')
  // Com --permission-mode o modo pode mudar no meio da resposta; sem ele, o plano trava as ferramentas de escrita.
  const liveModes = Boolean(options.mode) && /--permission-mode/.test(help)
  if (!options.allowFileWrites && !liveModes) blocked.push('Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash')
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool', 'stdio',
    '--disallowedTools', blocked.join(',')
  ]
  if (liveModes && options.mode) {
    const startMode = options.allowFileWrites ? options.mode.get() : 'plan'
    args.push('--permission-mode', claudePermissionMode(startMode, help))
    // deixa a troca para Automático no meio da resposta possível, sem ligá-la de início
    if (/--allow-dangerously-skip-permissions/.test(help)) args.push('--allow-dangerously-skip-permissions')
  }
  // Versões antigas não conhecem o `-file`; aí o texto vai direto no argumento.
  if (supportsPromptFile(command)) args.push('--append-system-prompt-file', promptFile)
  else args.push('--append-system-prompt', options.systemPrompt)
  if (options.model && /^[\w.-]+$/.test(options.model)) args.push('--model', options.model)
  if (options.effort && /^[a-z]+$/.test(options.effort)) args.push('--effort', options.effort)
  if (resume && /^[\w-]+$/.test(resume.sessionId)) args.push('--resume', resume.sessionId)
  if (options.subagent && /^[\w:.-]+$/.test(options.subagent)) args.push('--agent', options.subagent)
  // navegador interno e MCPs dos plugins entram junto com os MCPs do usuário (sem --strict-mcp-config)
  const mcpServers: Record<string, unknown> = {}
  for (const server of options.mcpServers ?? []) {
    if (server.enabled) mcpServers[server.id] = { command: server.command, args: server.args, env: server.env ?? {} }
  }
  if (options.browserMcp) {
    mcpServers[BROWSER_MCP_NAME] = {
      type: 'http',
      url: options.browserMcp.url,
      headers: { Authorization: `Bearer ${options.browserMcp.token}` }
    }
  }
  if (Object.keys(mcpServers).length > 0 && /--mcp-config/.test(help)) {
    // o arquivo tem tokens: só do usuário, apagado junto com a pasta temporária
    const mcpFile = join(temp, 'mcp.json')
    writeFileSync(mcpFile, JSON.stringify({ mcpServers }), { encoding: 'utf8', mode: 0o600 })
    args.push('--mcp-config', mcpFile)
    if (options.browserMcp) {
      args.push('--allowedTools', BROWSER_MCP_SAFE_TOOLS.map((tool) => `${BROWSER_TOOL_PREFIX}${tool}`).join(','))
    }
  }

  try {
    await drive([...command, ...args], options, killTree, (child, finish, stderr) => {
      if (liveModes && options.mode) {
        // a troca de modo na tela chega ao processo que já está rodando
        const stop = options.mode.subscribe((mode) =>
          writeLine(child, {
            type: 'control_request',
            request_id: randomUUID(),
            request: { subtype: 'set_permission_mode', mode: claudePermissionMode(mode, help) }
          })
        )
        child.once('close', stop)
      }
      let streamed = false
      let answered = false
      let needsBreak = false
      // Ao retomar a sessão, o CLI pode pôr antes da mensagem um aviso automático (tarefa em
      // segundo plano que parou etc.) dizendo que não há entrada do usuário; o modelo então
      // responde só "No response requested.". O começo da resposta fica guardado até dar para
      // saber se é isso; se for (ou se vier vazia, sem ferramentas), a mensagem é reenviada uma vez.
      let holding = !options.compact
      let held = ''
      let usedTools = false
      let retried = false
      let lastUsage: Json = {}
      let boundary: { trigger: 'manual' | 'auto'; pre: number | null; post: number | null } | null = null
      const flushCompact = (summary: string): void => {
        if (!boundary) return
        emit({
          type: 'compacted',
          summary,
          trigger: boundary.trigger,
          native: true,
          preTokens: boundary.pre,
          postTokens: boundary.post
        })
        boundary = null
      }
      const emitText = (text: string): void => {
        answered = true
        emit({ type: 'token', text: needsBreak ? `\n\n${text}` : text })
        needsBreak = false
      }
      const releaseHeld = (): void => {
        holding = false
        const text = held
        held = ''
        if (text) emitText(text)
      }
      const writeText = (text: string): void => {
        if (!text) return
        if (holding) {
          held += text
          if (NO_RESPONSE_REPLY.startsWith(held.trimStart().toLowerCase())) return
          releaseHeld()
          return
        }
        emitText(text)
      }
      const prompt = buildPrompt(options.history, resume?.seen ?? 0)
      const commandOutputs = new Set<string>()
      const serverWatcher = new LocalServerWatcher()

      readLines(child, (message) => {
        if (options.signal.aborted) return
        const nested = Boolean(message.parent_tool_use_id)
        if (boundary) {
          // o resumo do /compact vem na mensagem logo depois da fronteira
          const content = obj(message.message).content
          const text = message.type === 'user' && typeof content === 'string' ? content : ''
          const at = text.indexOf('Summary:')
          if (at >= 0) {
            flushCompact(text.slice(at + 'Summary:'.length).trim())
            return
          }
          if (message.type !== 'user') flushCompact('')
        }
        switch (message.type) {
          case 'system': {
            if (message.subtype !== 'compact_boundary' || nested) break
            const meta = obj(message.compact_metadata)
            boundary = {
              trigger: meta.trigger === 'auto' ? 'auto' : 'manual',
              pre: num(meta.pre_tokens) || null,
              post: num(meta.post_tokens) || null
            }
            break
          }
          case 'stream_event': {
            if (nested) break
            const event = obj(message.event)
            if (event.type === 'message_start') streamed = false
            if (event.type === 'content_block_delta') {
              const delta = obj(event.delta)
              if (delta.type === 'text_delta') {
                streamed = true
                writeText(str(delta.text))
              }
            }
            if (event.type === 'content_block_stop' && streamed) needsBreak = true
            break
          }
          case 'assistant': {
            const body = obj(message.message)
            if (!nested && body.usage) lastUsage = obj(body.usage)
            for (const block of list(body.content)) {
              // Erros de API também chegam como texto; esses saem pelo resultado.
              const apiError = message.is_api_error_message === true || Boolean(message.error)
              if (block.type === 'text' && !nested && !streamed && !apiError) {
                const local = Boolean(message.local_command_source)
                writeText(local ? commandText(str(block.text)) : str(block.text))
              }
              if (block.type === 'tool_use') {
                usedTools = true
                releaseHeld()
                const name = str(block.name)
                if (name === 'ToolSearch') continue
                const input = obj(block.input)
                // o modo plano do Claude grava o plano em ~/.claude/plans (ou no perfil): é dele, não é alteração do projeto
                const filePath = str(input.file_path)
                const claudePlansDir = join(cliProfileDataDir('claude', options.config), 'plans')
                if (/[\\/]\.claude[\\/]plans[\\/]/.test(filePath) || filePath.startsWith(claudePlansDir)) continue
                if (/^(Edit|Write|MultiEdit)$/.test(name)) cards.watch(str(block.id), str(input.file_path))
                // saída de comando: Bash direto, ou a de um comando em segundo plano lida depois
                const output = /^(Bash|BashOutput|TaskOutput)$/.test(name) || (name === 'Read' && /\.output$/.test(filePath))
                if (output) commandOutputs.add(str(block.id))
                cards.start(str(block.id), toolLabel(name), explainInput(name, input))
                needsBreak = false // o cartão já separa os textos
              }
            }
            break
          }
          case 'user':
            for (const block of list(obj(message.message).content)) {
              if (block.type === 'tool_result') {
                const output = textOf(block.content)
                cards.end(str(block.tool_use_id), block.is_error !== true, output)
                // servidor de dev que o agente subiu: o endereço abre no navegador interno
                if (options.onLocalServer && commandOutputs.has(str(block.tool_use_id)) && output) {
                  const urls = serverWatcher.push(`${output}\n`)
                  if (urls.length > 0) options.onLocalServer(urls[0])
                }
              }
            }
            break
          case 'control_request': {
            const request = obj(message.request)
            const reply = (response: Json): void =>
              writeLine(child, {
                type: 'control_response',
                response: { subtype: 'success', request_id: message.request_id, response }
              })
            if (request.subtype !== 'can_use_tool') {
              writeLine(child, {
                type: 'control_response',
                response: { subtype: 'error', request_id: message.request_id, error: 'Não suportado.' }
              })
              break
            }
            const name = str(request.tool_name)
            let input = obj(request.input)
            const callId = str(request.tool_use_id) || randomUUID()
            const kind = claudeKind(name)
            void cards
              .ask(callId, name, toolLabel(name), explainInput(name, input), {
                kind,
                path: str(input.file_path) || str(input.notebook_path) || undefined,
                preview: claudePreview(name, input),
                // o comando pode ser corrigido antes de rodar
                applyEdit: name === 'Bash' ? (text) => (input = { ...input, command: text }) : undefined
              })
              .then((allowed) =>
                reply(
                  allowed
                    ? { behavior: 'allow', updatedInput: input }
                    : { behavior: 'deny', message: modeDenialMessage(options.mode?.get() ?? 'ask') }
                )
              )
            break
          }
          case 'result': {
            const errors = Array.isArray(message.errors) ? message.errors.map(String).join('\n') : ''
            const failure = errors || str(message.result) || str(message.subtype)
            if (message.is_error === true) {
              finish(
                resume && /no conversation found/i.test(failure) ? new StaleSession(failure) : new Error(failure)
              )
              break
            }
            const sessionId = str(message.session_id)
            flushCompact('')
            const last = options.history[options.history.length - 1]?.content ?? ''
            const silent = held.trim().replace(/\.$/, '').toLowerCase() === NO_RESPONSE_REPLY.replace(/\.$/, '')
            if (
              !retried &&
              !usedTools &&
              !options.compact &&
              !isCliCommand(last) &&
              (silent || (!answered && !held && !str(message.result).trim()))
            ) {
              // Mesma sessão, mesmo processo: o segundo turno já não tem o aviso na frente.
              retried = true
              held = ''
              holding = false
              writeLine(child, {
                type: 'user',
                message: { role: 'user', content: [{ type: 'text', text: `${RETRY_NOTE}${prompt.text || 'Veja o anexo.'}` }] }
              })
              break
            }
            releaseHeld()
            // Rede de segurança: nunca terminar em silêncio se o CLI respondeu algo.
            if (!answered && !options.compact) writeText(commandText(str(message.result)) || 'O Claude terminou sem escrever uma resposta.')
            // Um comando não leva o contexto pendente; a sessão só avança se não havia nenhum.
            const pendingContext = (resume?.seen ?? 0) < options.history.length - 1
            if (sessionId && !(isCliCommand(last) && pendingContext)) emit({ type: 'cli-session', agent: 'claude', sessionId })
            const totals = obj(message.usage)
            // contexto = entrada da última chamada ao modelo (a do fim do turno)
            const iterations = list(totals.iterations)
            const final = iterations.length ? iterations[iterations.length - 1] : lastUsage
            const inputOf = (usage: Json): number =>
              num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens)
            const promptTokens = inputOf(final) || inputOf(lastUsage)
            const completionTokens = num(totals.output_tokens)
            const windows = Object.values(obj(message.modelUsage)).map((item) => num(obj(item).contextWindow))
            if (promptTokens > 0) {
              emit({
                type: 'usage',
                usage: {
                  promptTokens,
                  completionTokens,
                  totalTokens: promptTokens + completionTokens,
                  contextTokens: Math.max(0, ...windows) || null
                }
              })
            }
            finish()
            break
          }
        }
      })
      // Sessão inexistente pode sair só pelo stderr, sem resultado.
      child.prependListener('close', () => {
        if (resume && /no conversation found/i.test(stderr())) finish(new StaleSession(stderr()))
      })

      writeLine(child, {
        type: 'user',
        message: {
          role: 'user',
          content: [
            ...prompt.images.map((image) => ({
              type: 'image',
              source: { type: 'base64', media_type: image.mime, data: image.data }
            })),
            { type: 'text', text: prompt.text || 'Veja o anexo.' }
          ]
        }
      })
    })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// ---------- Cursor, Copilot, Gemini e OpenCode: Agent Client Protocol ----------

const ACP_ARGS: Record<Exclude<CliAgentId, 'claude'>, string[]> = {
  cursor: ['acp'],
  copilot: ['--acp'],
  gemini: ['--experimental-acp'],
  opencode: ['acp']
}

const WRITE_KINDS = new Set(['edit', 'delete', 'move', 'execute'])

async function runAcp(command: string[], options: CliRunOptions, cards: ToolCards): Promise<void> {
  const { agent, emit, resume, signal } = options
  const pending = new Map<number, { resolve: (value: Json) => void; reject: (err: Error) => void }>()
  let nextId = 1
  let sessionId = ''
  let replaying = false
  let cancel = (): void => {}
  // uso informado pelo CLI (usage_update / resposta do prompt); sem ele, o app estima
  let reported: { used: number; size: number | null } | null = null
  let output = 0

  await drive(
    [...command, ...ACP_ARGS[agent as Exclude<CliAgentId, 'claude'>]],
    options,
    (child) => {
      cancel()
      setTimeout(() => killTree(child), 800)
    },
    (child, finish) => {
      const call = (method: string, params: Json): Promise<Json> =>
        new Promise((resolve, reject) => {
          const id = nextId++
          pending.set(id, { resolve, reject })
          writeLine(child, { jsonrpc: '2.0', id, method, params })
        })
      cancel = () => {
        if (sessionId) writeLine(child, { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } })
      }

      const browserTool = (tool: Json): string | null => browserToolIn(`${str(tool.title)} ${str(tool.toolName)}`)
      const toolName = (tool: Json): string => {
        const browser = browserTool(tool)
        if (browser) return BROWSER_MCP_LABELS[browser] ?? browser
        return KIND_LABEL[str(tool.kind)] ?? (str(tool.title) || 'Ferramenta')
      }
      // saída de comando: um servidor de dev anunciado ali abre no navegador interno
      const serverWatcher = new LocalServerWatcher()
      const commandTools = new Set<string>()
      const watchServer = (tool: Json): void => {
        const id = str(tool.toolCallId)
        if (str(tool.kind) === 'execute') commandTools.add(id)
        if (!options.onLocalServer || !commandTools.has(id)) return
        const raw = tool.rawOutput
        const text = [textOf(tool.content), typeof raw === 'string' ? raw : textOf(obj(raw).output ?? obj(raw).stdout)]
          .filter(Boolean)
          .join('\n')
        if (!text) return
        const urls = serverWatcher.push(`${text}\n`)
        if (urls.length > 0) options.onLocalServer(urls[0])
      }
      const explain = (tool: Json): string => {
        const title = str(tool.title)
        const input = obj(tool.rawInput)
        const detail = Object.keys(input).length > 0 ? explainInput(title, input) : ''
        return [title, detail !== title ? detail : ''].filter(Boolean).join('\n') || toolName(tool)
      }
      const watch = (tool: Json): void => {
        if (!WRITE_KINDS.has(str(tool.kind))) return
        const path =
          str(list(tool.locations)[0]?.path) || str(list(tool.content).find((item) => item.type === 'diff')?.path)
        cards.watch(str(tool.toolCallId), path)
      }
      const settle = (tool: Json): void => {
        if (tool.status === 'completed' || tool.status === 'failed') {
          cards.end(str(tool.toolCallId), tool.status === 'completed', textOf(tool.content))
        }
      }

      const onPermission = async (id: unknown, params: Json): Promise<void> => {
        const tool = obj(params.toolCall)
        const choices = list(params.options)
        const pick = (prefix: string): string =>
          str((choices.find((o) => o.kind === `${prefix}_once`) ?? choices.find((o) => str(o.kind).startsWith(prefix)))?.optionId)
        const callId = str(tool.toolCallId) || randomUUID()
        watch(tool)
        const path =
          str(list(tool.locations)[0]?.path) || str(list(tool.content).find((item) => item.type === 'diff')?.path)
        // sem canal de modo (ex.: resumo da compactação) vale a regra antiga: nada de escrita
        const browser = browserTool(tool)
        const allowed =
          browser && BROWSER_MCP_SAFE_TOOLS.includes(browser)
            ? true // abrir, ler e tirar print no navegador interno não pede permissão
            : !options.mode && !options.allowFileWrites && WRITE_KINDS.has(str(tool.kind))
            ? false
            : await cards.ask(callId, str(tool.kind) || str(tool.title) || 'other', toolName(tool), explain(tool), {
                kind: acpKind(str(tool.kind)),
                path: path || undefined,
                preview: acpPreview(tool)
              })
        const optionId = pick(allowed ? 'allow' : 'reject')
        writeLine(child, {
          jsonrpc: '2.0',
          id,
          result: { outcome: optionId && !signal.aborted ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } }
        })
      }

      readLines(child, (message) => {
        const id = message.id
        if (typeof message.method !== 'string') {
          const waiter = typeof id === 'number' ? pending.get(id) : undefined
          if (!waiter) return
          pending.delete(id as number)
          const error = message.error ? obj(message.error) : null
          if (error) waiter.reject(new Error(`${str(error.message)} ${textOf(error.data)} (${num(error.code)})`))
          else waiter.resolve(obj(message.result))
          return
        }
        const params = obj(message.params)
        if (message.method === 'session/request_permission') {
          void onPermission(id, params)
          return
        }
        if (id !== undefined) {
          writeLine(child, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Método não suportado.' } })
          return
        }
        if (message.method !== 'session/update' || replaying || signal.aborted) return
        const update = obj(params.update)
        if (update.sessionUpdate === 'usage_update') {
          const used = num(update.used) || num(update.usedTokens) || num(update.totalTokens)
          const size = num(update.size) || num(update.contextWindow) || num(update.maxTokens)
          if (used > 0) reported = { used, size: size || null }
        } else if (update.sessionUpdate === 'agent_message_chunk') {
          const text = textOf(update.content)
          output += text.length
          if (text) emit({ type: 'token', text })
        } else if (update.sessionUpdate === 'tool_call') {
          watch(update)
          cards.start(str(update.toolCallId), toolName(update), explain(update))
          watchServer(update)
          settle(update)
        } else if (update.sessionUpdate === 'tool_call_update') {
          watch(update)
          watchServer(update)
          settle(update)
        }
      })

      const talk = async (): Promise<void> => {
        const init = await call('initialize', {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
        })
        const capabilities = obj(init.agentCapabilities)
        const canLoad = capabilities.loadSession === true
        // o navegador interno entra como servidor MCP da sessão (HTTP se o CLI aceitar, senão stdio)
        const mcpServers = options.browserMcp
          ? [acpBrowserServer(options.browserMcp, obj(capabilities.mcpCapabilities).http === true)]
          : []
        const openSession = async (): Promise<Json> => {
          if (resume && canLoad) {
            replaying = true // o CLI repete a conversa antiga, que já está na tela
            try {
              const loaded = await call('session/load', { sessionId: resume.sessionId, cwd: options.cwd, mcpServers })
              sessionId = resume.sessionId
              return loaded
            } catch (err) {
              if (/auth|-32000/i.test(String(err))) throw err
              throw new StaleSession(String(err))
            } finally {
              replaying = false
            }
          }
          const created = await call('session/new', { cwd: options.cwd, mcpServers })
          sessionId = str(created.sessionId)
          return created
        }
        let opened: Json
        try {
          opened = await openSession()
        } catch (err) {
          const method = list(init.authMethods).find((item) => str(item.id) === 'cursor_login')
          if (!method || err instanceof StaleSession || !/auth|-32000/i.test(String(err))) throw err
          await call('authenticate', { methodId: str(method.id) })
          opened = await openSession()
        }

        // O modo do app vira o modo de sessão do CLI (plan/ask, default, autoEdit, yolo…), na abertura e a cada troca.
        const modes = obj(opened.modes)
        const available = list(modes.availableModes).map((mode) => ({ id: str(mode.id), name: str(mode.name) }))
        let currentMode = str(modes.currentModeId)
        const applyMode = async (mode: PermissionMode): Promise<void> => {
          const target = pickAcpMode(mode, available)
          if (!target || target === currentMode) return
          await call('session/set_mode', { sessionId, modeId: target })
          currentMode = target
        }
        const startMode: PermissionMode = options.allowFileWrites ? (options.mode?.get() ?? 'ask') : 'plan'
        await applyMode(startMode).catch(() => {})
        if (options.mode) {
          const stop = options.mode.subscribe((mode) => void applyMode(mode).catch(() => {}))
          child.once('close', stop)
        }

        const continuing = Boolean(resume && canLoad)
        const prompt = buildPrompt(options.history, continuing ? resume!.seen : 0)
        // a sessão retomada guarda as regras antigas: diz sempre o modo atual
        const rules =
          startMode === 'plan'
            ? 'Modo Planejamento: só leia e pesquise; não altere arquivos nem rode comandos. Responda com um plano em passos numerados.\n\n'
            : 'O modo Planejamento terminou: agora você pode editar arquivos e rodar comandos, conforme as permissões do app.\n\n'
        const text = continuing
          ? `${rules}${prompt.text}`
          : `Instruções do aplicativo:\n${options.systemPrompt}\n\n---\n${prompt.text}`
        const imageOk = obj(capabilities.promptCapabilities).image === true
        const reply = await call('session/prompt', {
          sessionId,
          prompt: [
            ...(imageOk ? prompt.images.map((image) => ({ type: 'image', mimeType: image.mime, data: image.data })) : []),
            { type: 'text', text }
          ]
        })
        if (canLoad) emit({ type: 'cli-session', agent, sessionId })
        emitAcpUsage(reply, text, continuing)
        if (reply.stopReason === 'refusal') throw new Error('o agente recusou este pedido.')
      }
      /**
       * Prefere o que o CLI contou: usage_update (ocupação da janela) e depois o uso da resposta.
       * Sem nenhum dos dois, estima pelo texto da conversa inteira.
       */
      const emitAcpUsage = (reply: Json, sent: string, continuing: boolean): void => {
        const usage = obj(reply.usage)
        const completion = num(usage.outputTokens) || Math.ceil(output / 4)
        if (reported) {
          emit({
            type: 'usage',
            usage: {
              promptTokens: reported.used,
              completionTokens: completion,
              totalTokens: reported.used + completion,
              contextTokens: reported.size
            }
          })
          return
        }
        const input = num(usage.inputTokens) + num(usage.cachedReadTokens) + num(usage.cachedWriteTokens)
        if (input > 0) {
          emit({
            type: 'usage',
            usage: { promptTokens: input, completionTokens: completion, totalTokens: input + completion, contextTokens: null }
          })
          return
        }
        const whole = continuing
          ? options.history.map((message) => message.content).join('\n') + options.systemPrompt
          : sent
        const prompt = estimateTokens(whole) + completion
        emit({
          type: 'usage',
          usage: {
            promptTokens: prompt,
            completionTokens: completion,
            totalTokens: prompt + completion,
            contextTokens: FALLBACK_WINDOW[agent],
            estimated: true
          }
        })
      }

      talk().then(() => finish(), finish)
    }
  )
}
