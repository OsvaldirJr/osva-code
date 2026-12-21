import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { accessSync, constants, existsSync, readdirSync, statSync } from 'fs'
import { createRequire } from 'node:module'
import { homedir } from 'os'
import { basename, join } from 'path'
import { StringDecoder } from 'string_decoder'
import type { IPty } from 'node-pty'
import {
  activeCliProfile,
  type CliAuthAction,
  type CliUsageStatus,
  type TerminalCliConfig,
  type TerminalEvent,
  type TerminalSessionInfo,
  type TerminalTarget,
  type TerminalToolStatus
} from '../shared/types'
import { cliProfileEnv } from './cliProfiles'

const MAX_HISTORY_CHARS = 200_000
const nodeRequire = createRequire(import.meta.url)

export function loadNodePty(): typeof import('node-pty') {
  return nodeRequire('node-pty') as typeof import('node-pty')
}

function pathDelimiter(): string {
  return process.platform === 'win32' ? ';' : ':'
}

const PTY_BRIDGE_SCRIPT = `
import base64, errno, fcntl, json, os, pty, select, signal, struct, sys, termios, time

shell = sys.argv[1]
mode = sys.argv[2]
cols = max(10, int(sys.argv[3]))
rows = max(4, int(sys.argv[4]))
command = sys.argv[5] if len(sys.argv) > 5 else ""

master_fd, slave_fd = pty.openpty()
fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

pid = os.fork()
if pid == 0:
    os.close(master_fd)
    os.setsid()
    fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    try:
        os.tcsetpgrp(slave_fd, os.getpgrp())
    except OSError:
        pass
    os.dup2(slave_fd, 0)
    os.dup2(slave_fd, 1)
    os.dup2(slave_fd, 2)
    if slave_fd > 2:
        os.close(slave_fd)
    if mode == "interactive":
        argv = [shell, "-ic", command] if command else [shell, "-i"]
    else:
        argv = [shell, "-c", command]
    os.execvp(shell, argv)

os.close(slave_fd)
stdin_fd = sys.stdin.fileno()
flags = fcntl.fcntl(master_fd, fcntl.F_GETFL)
fcntl.fcntl(master_fd, fcntl.F_SETFL, flags | os.O_NONBLOCK)

# Quando o encerramento foi pedido. Depois do prazo, o processo e morto a forca.
closing_at = None
GRACE = 2.0

def emit(obj):
    # O app pode ter fechado: sem leitor, o encerramento ainda precisa continuar.
    raw = (json.dumps(obj) + "\\n").encode("utf-8")
    try:
        while raw:
            raw = raw[os.write(1, raw):]
    except OSError:
        pass

def write_all(fd, raw):
    mv = memoryview(raw)
    while mv:
        try:
            written = os.write(fd, mv)
            mv = mv[written:]
        except BlockingIOError:
            if closing_at is not None:
                break
            select.select([], [fd], [], 0.1)
        except OSError:
            break

def kill_child(sig=signal.SIGTERM):
    try:
        os.killpg(pid, sig)
    except ProcessLookupError:
        pass
    except OSError:
        try:
            os.kill(pid, sig)
        except OSError:
            pass

def begin_close():
    global closing_at
    if closing_at is None:
        closing_at = time.monotonic()
    kill_child(signal.SIGTERM)

def handle_signal(_signum, _frame):
    begin_close()

signal.signal(signal.SIGTERM, handle_signal)
signal.signal(signal.SIGHUP, handle_signal)

stdin_buf = b""
stdin_open = True
exit_code = None

while closing_at is None:
    watch = [master_fd] + ([stdin_fd] if stdin_open else [])
    try:
        readable, _, _ = select.select(watch, [], [], 0.25)
    except InterruptedError:
        continue

    if master_fd in readable:
        eof = False
        while True:
            try:
                chunk = os.read(master_fd, 4096)
                if not chunk:
                    eof = True
                    break
                emit({"type": "data", "data": base64.b64encode(chunk).decode("ascii")})
            except BlockingIOError:
                break
            except OSError as err:
                if err.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                    break
                eof = True
                break
        if eof:
            break

    if stdin_open and stdin_fd in readable:
        try:
            in_chunk = os.read(stdin_fd, 65536)
        except OSError:
            in_chunk = b""
        if not in_chunk:
            stdin_open = False
            begin_close()
            break
        stdin_buf += in_chunk
        while b"\\n" in stdin_buf:
            line, stdin_buf = stdin_buf.split(b"\\n", 1)
            if not line:
                continue
            try:
                msg = json.loads(line.decode("utf-8"))
            except Exception:
                continue
            mtype = msg.get("type")
            if mtype == "input":
                raw = base64.b64decode(msg.get("data", ""))
                if raw:
                    write_all(master_fd, raw)
            elif mtype == "resize":
                c = max(10, int(msg.get("cols", 80)))
                r = max(4, int(msg.get("rows", 24)))
                try:
                    fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
                    kill_child(signal.SIGWINCH)
                except OSError:
                    pass
            elif mtype == "kill":
                begin_close()

    if exit_code is None:
        try:
            done_pid, status = os.waitpid(pid, os.WNOHANG)
            if done_pid == pid:
                exit_code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
                break
        except ChildProcessError:
            exit_code = 0
            break

# Continua lendo o terminal ate o processo sair: com saida pendente e ninguem lendo,
# ele trava na saida e a ponte ficaria presa esperando.
if exit_code is None and closing_at is None:
    begin_close()

drained = False
killed = False
deadline = time.monotonic() + (0.2 if exit_code is not None else GRACE)
while True:
    if not drained:
        try:
            ready, _, _ = select.select([master_fd], [], [], 0.05)
            if ready:
                chunk = os.read(master_fd, 4096)
                if chunk:
                    emit({"type": "data", "data": base64.b64encode(chunk).decode("ascii")})
                    if time.monotonic() < deadline:
                        continue
                else:
                    drained = True
        except InterruptedError:
            pass
        except BlockingIOError:
            pass
        except OSError:
            drained = True
    else:
        time.sleep(0.05)

    if exit_code is None:
        try:
            done_pid, status = os.waitpid(pid, os.WNOHANG)
            if done_pid == pid:
                exit_code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
                deadline = min(deadline, time.monotonic() + 0.2)
        except ChildProcessError:
            exit_code = 0

    if exit_code is not None and (drained or time.monotonic() >= deadline):
        break
    if exit_code is None and time.monotonic() >= deadline:
        if killed:
            break
        # Fechar o terminal solta o processo preso na saida; o SIGKILL cobre quem ignora o SIGTERM.
        killed = True
        kill_child(signal.SIGKILL)
        try:
            os.close(master_fd)
        except OSError:
            pass
        drained = True
        deadline = time.monotonic() + 1.0

if exit_code is None:
    exit_code = 0

try:
    os.close(master_fd)
except OSError:
    pass

emit({"type": "exit", "code": exit_code})
`

interface ActiveSession {
  info: TerminalSessionInfo
  child: ChildProcessWithoutNullStreams | null
  pty?: IPty
  decoder: StringDecoder
  history: string
  stdoutBuffer: string
  pendingInitialInput?: string
  initialTimer?: ReturnType<typeof setTimeout>
  initialFallbackTimer?: ReturnType<typeof setTimeout>
  lineTimer?: ReturnType<typeof setTimeout>
}

/** Marcas de uma sessão do Claude que abriu o app; herdadas, confundem o CLI filho. */
export const SESSION_ENV =
  /^(CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_(ENTRYPOINT|SIMPLE|SESSION_ID|HOST_SESSION_ID|CHILD_SESSION|MESSAGING_\w+|SDK_HAS_HOST_AUTH_REFRESH))$/

const sessions = new Map<string, ActiveSession>()
let cachedEnvPath: string | null = null
let eventSink: ((event: TerminalEvent) => void) | null = null

export function setTerminalEventSink(sink: (event: TerminalEvent) => void): void {
  eventSink = sink
}

function emitEvent(event: TerminalEvent): void {
  eventSink?.(event)
}

function defaultShell(): string {
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec?.trim() || process.env.COMSPEC?.trim()
    if (comspec && existsSync(comspec)) return comspec
    const systemRoot = process.env.SystemRoot || 'C:\\Windows'
    const cmd = join(systemRoot, 'System32', 'cmd.exe')
    if (existsSync(cmd)) return cmd
    return 'cmd.exe'
  }
  const envShell = process.env.SHELL?.trim()
  if (envShell && existsSync(envShell)) return envShell
  if (existsSync('/bin/zsh')) return '/bin/zsh'
  if (existsSync('/bin/bash')) return '/bin/bash'
  return '/bin/sh'
}

function windowsLaunch(
  shell: string,
  mode: 'interactive' | 'command',
  command: string
): { file: string; args: string[] } {
  if (mode === 'command' && command && existsSync(command)) {
    return { file: command, args: [] }
  }
  const name = basename(shell).toLowerCase()
  const powershell = name === 'powershell.exe' || name === 'pwsh.exe' || name === 'powershell' || name === 'pwsh'
  if (powershell) {
    if (mode === 'command' && command) return { file: shell, args: ['-NoLogo', '-Command', command] }
    return { file: shell, args: ['-NoLogo'] }
  }
  if (mode === 'command' && command) return { file: shell, args: ['/d', '/s', '/c', command] }
  return { file: shell, args: [] }
}

function isExecutable(filePath: string): boolean {
  try {
    const info = statSync(filePath)
    if (!info.isFile()) return false
    accessSync(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function nvmBinDirs(home: string): string[] {
  const root = join(home, '.nvm', 'versions', 'node')
  if (!existsSync(root)) return []
  try {
    return readdirSync(root)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((dir) => join(root, dir, 'bin'))
      .filter((dir) => existsSync(dir))
  } catch {
    return []
  }
}

/** PATH já resolvido, sem abrir o shell de login (null se ainda não foi calculado). */
export function cachedShellPath(): string | null {
  return cachedEnvPath
}

export function resolveShellPath(forceRefresh = false): string {
  if (cachedEnvPath && !forceRefresh) return cachedEnvPath
  const home = homedir()
  const delimiter = pathDelimiter()
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming')
    const candidates = [
      join(home, '.local', 'bin'),
      join(appData, 'npm'),
      ...(process.env.PATH ? process.env.PATH.split(';') : [])
    ]
    const seen = new Set<string>()
    const unique = candidates.filter((entry) => {
      const clean = entry.trim()
      const key = clean.toLowerCase()
      if (!clean || seen.has(key)) return false
      seen.add(key)
      return true
    })
    cachedEnvPath = unique.join(delimiter)
    return cachedEnvPath
  }
  const candidates: string[] = []
  const shell = defaultShell()

  try {
    const out = execFileSync(shell, ['-ilc', 'printf "%s" "$PATH"'], {
      timeout: 2000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    if (out) candidates.push(...out.split(':'))
  } catch {
    // fallback para caminhos conhecidos caso o login shell demore ou falhe
  }

  candidates.push(
    ...nvmBinDirs(home),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    join(home, '.local', 'bin'),
    join(home, '.cargo', 'bin'),
    join(home, 'bin'),
    ...(process.env.PATH ? process.env.PATH.split(':') : [])
  )

  const seen = new Set<string>()
  const unique = candidates.filter((entry) => {
    const clean = entry.trim()
    if (!clean || seen.has(clean)) return false
    seen.add(clean)
    return true
  })

  cachedEnvPath = unique.join(delimiter)
  return cachedEnvPath
}

function binaryExtensions(): string[] {
  if (process.platform !== 'win32') return ['']
  const listed = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .map((ext) => ext.trim())
    .filter(Boolean)
  return ['', ...listed]
}

export function findBinary(name: string, envPath: string): string | null {
  return findAllBinaries(name, envPath)[0] ?? null
}

/** Todas as cópias executáveis de `name` no PATH, na ordem em que aparecem. */
export function findAllBinaries(name: string, envPath: string): string[] {
  const extensions = binaryExtensions()
  const found: string[] = []
  for (const dir of envPath.split(pathDelimiter())) {
    if (!dir) continue
    for (const ext of extensions) {
      const suffix = ext && name.toLowerCase().endsWith(ext.toLowerCase()) ? '' : ext
      const candidate = join(dir, name + suffix)
      if (!found.includes(candidate) && isExecutable(candidate)) found.push(candidate)
    }
  }
  return found
}

/** O instalador oficial do OpenCode põe o binário em ~/.opencode/bin, que nem sempre está no PATH. */
export function findOpenCode(envPath: string): string | null {
  const found = findBinary('opencode', envPath)
  if (found) return found
  const home = process.env.HOME || process.env.USERPROFILE || ''
  if (!home) return null
  for (const ext of binaryExtensions()) {
    const candidate = join(home, '.opencode', 'bin', `opencode${ext}`)
    if (isExecutable(candidate)) return candidate
  }
  return null
}

export function detectTerminalTools(): TerminalToolStatus {
  const envPath = resolveShellPath()
  return {
    claude: findBinary('claude', envPath),
    copilot: findBinary('copilot', envPath),
    gh: findBinary('gh', envPath)
  }
}

function resolveCwd(cwd?: string | null): string {
  const candidate = cwd?.trim()
  if (candidate && existsSync(candidate)) {
    try {
      if (statSync(candidate).isDirectory()) return candidate
    } catch {
      // usa home
    }
  }
  return homedir()
}

function chainAuth(
  shell: string,
  logoutCmd: string | null,
  loginCmd: string | null,
  runCmd: string
): string {
  const name = basename(shell).toLowerCase()
  const powershell = name === 'powershell.exe' || name === 'pwsh.exe' || name === 'powershell' || name === 'pwsh'
  if (powershell) {
    const parts: string[] = []
    if (logoutCmd) parts.push(logoutCmd)
    if (loginCmd) parts.push(`${loginCmd}; if ($LASTEXITCODE -eq 0) { ${runCmd} }`)
    else parts.push(runCmd)
    return parts.join('; ')
  }
  const sep = process.platform === 'win32' ? ' & ' : ' ; '
  if (logoutCmd && loginCmd) return `${logoutCmd}${sep}${loginCmd} && ${runCmd}`
  if (loginCmd) return `${loginCmd} && ${runCmd}`
  if (logoutCmd) return `${logoutCmd}${sep}${runCmd}`
  return runCmd
}

function resolveCommandSpec(
  target: TerminalTarget,
  config: TerminalCliConfig | undefined,
  tools: TerminalToolStatus,
  authAction: CliAuthAction | null,
  extraArgs: string[] = []
): { shell: string; mode: 'interactive' | 'command'; command: string; display: string; missingHint?: string } {
  const userShell = config?.shellCommand?.trim() || defaultShell()

  if (target === 'shell') {
    return {
      shell: userShell,
      mode: 'interactive',
      command: '',
      display: basename(userShell)
    }
  }

  const suffix = extraArgs.length ? ` ${extraArgs.join(' ')}` : ''
  const withAuth = (baseCmd: string, logoutArgs: string | null, loginArgs: string | null): string => {
    const runCmd = `${baseCmd}${suffix}`
    if (!authAction) return runCmd
    const logoutCmd = authAction === 'relogin' && logoutArgs ? `${baseCmd} ${logoutArgs}` : null
    const loginCmd = loginArgs ? `${baseCmd} ${loginArgs}` : null
    return chainAuth(userShell, logoutCmd, loginCmd, runCmd)
  }

  if (target === 'cursor' || target === 'gemini') {
    const envPath = resolveShellPath()
    const name = target === 'gemini' ? 'gemini' : findBinary('cursor-agent', envPath) ? 'cursor-agent' : 'agent'
    return {
      shell: userShell,
      mode: 'command',
      // O Gemini usa /auth no modo interativo; para relogin enviamos /auth após abrir.
      command: target === 'cursor' ? withAuth(name, 'logout', 'login') : `${name}${suffix}`,
      display: name,
      missingHint: findBinary(name, envPath)
        ? undefined
        : `Aviso: "${name}" não encontrado no PATH. Instale o CLI para usar aqui.\r\n`
    }
  }

  if (target === 'opencode') {
    const found = findOpenCode(resolveShellPath())
    const name = found && !findBinary('opencode', resolveShellPath()) ? `"${found}"` : 'opencode'
    return {
      shell: userShell,
      mode: 'command',
      command: withAuth(name, null, 'auth login'),
      display: 'opencode',
      missingHint: found
        ? undefined
        : 'Aviso: "opencode" não encontrado no PATH. Instale com `npm i -g opencode-ai` para usar aqui.\r\n'
    }
  }

  if (target === 'claude') {
    const custom = config?.claudeCommand?.trim()
    const base = custom || (process.platform === 'win32' && tools.claude ? tools.claude : 'claude')
    const missingHint =
      !custom && !tools.claude
        ? 'Aviso: binário "claude" não encontrado no PATH. Instale o Claude Code (`npm i -g @anthropic-ai/claude-code`) ou ajuste o comando em Configurações → Terminal.\r\n'
        : undefined
    return {
      shell: userShell,
      mode: 'command',
      command: withAuth(base, 'auth logout', 'auth login'),
      display: custom || 'claude',
      missingHint
    }
  }

  const custom = config?.copilotCommand?.trim()
  const detected = tools.copilot ? 'copilot' : tools.gh ? 'gh copilot' : 'copilot'
  const base = custom || (process.platform === 'win32' && tools.copilot ? tools.copilot : detected)
  const missingHint =
    !custom && !tools.copilot && !tools.gh
      ? 'Aviso: "copilot" e "gh" não encontrados no PATH. Instale o GitHub Copilot CLI ou ajuste o comando em Configurações → Terminal.\r\n'
      : undefined
  const command =
    authAction && /^gh\s+copilot\b/.test(base)
      ? chainAuth(userShell, null, 'gh auth login', `${base}${suffix}`)
      : withAuth(base, null, 'login')
  return {
    shell: userShell,
    mode: 'command',
    command,
    display: custom || detected,
    missingHint
  }
}

function appendHistory(session: ActiveSession, text: string): void {
  if (!text) return
  session.history += text
  if (session.history.length > MAX_HISTORY_CHARS) {
    session.history = session.history.slice(-MAX_HISTORY_CHARS)
  }
}

function sendControl(session: ActiveSession, msg: Record<string, unknown>): void {
  if (!session.child || session.child.killed || !session.child.stdin.writable) return
  try {
    session.child.stdin.write(`${JSON.stringify(msg)}\n`)
  } catch {
    // o processo já encerrou
  }
}

function clearInitialTimers(session: ActiveSession): void {
  if (session.initialTimer) {
    clearTimeout(session.initialTimer)
    session.initialTimer = undefined
  }
  if (session.initialFallbackTimer) {
    clearTimeout(session.initialFallbackTimer)
    session.initialFallbackTimer = undefined
  }
  if (session.lineTimer) {
    clearTimeout(session.lineTimer)
    session.lineTimer = undefined
  }
}

function flushInitialInput(session: ActiveSession): void {
  const pending = session.pendingInitialInput
  if (pending === undefined) return
  session.pendingInitialInput = undefined
  clearInitialTimers(session)
  if (!session.info.running) return
  sendTerminalLine(session.info.sessionId, pending)
}

export function startTerminalSession(input: {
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
  config?: TerminalCliConfig
  /** Flags do modo de permissão, anexadas ao comando do CLI. */
  extraArgs?: string[]
}): TerminalSessionInfo {
  const previous = sessions.get(input.sessionId)
  if (!input.restart && previous?.info.running) {
    if (input.initialInput !== undefined) {
      sendTerminalLine(input.sessionId, input.initialInput)
    }
    return { ...previous.info }
  }
  if (!input.restart && input.adoptSessionId && input.adoptSessionId !== input.sessionId) {
    const adopted = sessions.get(input.adoptSessionId)
    if (adopted?.info.running) {
      sessions.delete(input.adoptSessionId)
      adopted.info = { ...adopted.info, sessionId: input.sessionId }
      sessions.set(input.sessionId, adopted)
      emitEvent({ sessionId: input.adoptSessionId, type: 'exit', code: 0 })
      emitEvent({ sessionId: input.sessionId, type: 'status', session: { ...adopted.info } })
      if (input.initialInput !== undefined) {
        if (adopted.pendingInitialInput !== undefined) {
          adopted.pendingInitialInput = input.initialInput
        } else {
          sendTerminalLine(input.sessionId, input.initialInput)
        }
      }
      return { ...adopted.info }
    }
  }
  if (previous?.info.running) {
    stopTerminalSession(input.sessionId)
  }

  const tools = detectTerminalTools()
  const envPath = resolveShellPath()
  const cwd = resolveCwd(input.cwd)
  const cols = Math.max(10, Math.round(input.cols ?? 96))
  const rows = Math.max(4, Math.round(input.rows ?? 26))
  const authAction: CliAuthAction | null = input.authAction ?? (input.login === true ? 'login' : null)
  const spec = resolveCommandSpec(input.target, input.config, tools, authAction, input.extraArgs ?? [])

  const profile = input.target !== 'shell' ? activeCliProfile(input.target, input.config) : null
  const profileEnv = input.target !== 'shell' ? cliProfileEnv(input.target, input.config) : {}

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...profileEnv,
    PATH: envPath,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    FORCE_COLOR: '1'
  }
  delete env.NO_COLOR
  for (const key of Object.keys(env)) if (SESSION_ENV.test(key)) delete env[key]
  if (process.platform === 'win32') {
    for (const key of Object.keys(env)) {
      if (key !== 'PATH' && key.toLowerCase() === 'path') delete env[key]
    }
  }

  const info: TerminalSessionInfo = {
    sessionId: input.sessionId,
    target: input.target,
    cwd,
    command: spec.display,
    running: true,
    exitCode: null,
    ...(input.target !== 'shell' ? { profileId: profile?.id ?? null, profileName: profile?.name ?? null } : {})
  }

  const initialInput =
    input.initialInput !== undefined
      ? input.initialInput
      : input.target === 'gemini' && authAction === 'relogin'
        ? '/auth'
        : undefined

  const session: ActiveSession = {
    info,
    child: null,
    decoder: new StringDecoder('utf8'),
    history: '',
    stdoutBuffer: '',
    ...(initialInput !== undefined ? { pendingInitialInput: initialInput } : {})
  }
  sessions.set(input.sessionId, session)

  const profileTag = profile ? ` · ${profile.name}` : ''
  const headerLine = `\x1b[90m[${spec.display}${profileTag} · ${cwd}]\x1b[0m\r\n`
  appendHistory(session, headerLine)
  emitEvent({ sessionId: input.sessionId, type: 'status', session: { ...info } })
  emitEvent({ sessionId: input.sessionId, type: 'data', data: headerLine })

  if (spec.missingHint) {
    const warn = `\x1b[33m${spec.missingHint}\x1b[0m`
    appendHistory(session, warn)
    emitEvent({ sessionId: input.sessionId, type: 'data', data: warn })
  }

  if (session.pendingInitialInput !== undefined) {
    session.initialFallbackTimer = setTimeout(() => {
      flushInitialInput(session)
    }, input.target === 'shell' ? 450 : 1800)
  }

  const pushText = (text: string): void => {
    if (!text) return
    appendHistory(session, text)
    emitEvent({ sessionId: session.info.sessionId, type: 'data', data: text })
    if (session.pendingInitialInput !== undefined && !session.initialTimer) {
      const delay = input.target === 'shell' ? 150 : 650
      session.initialTimer = setTimeout(() => flushInitialInput(session), delay)
    }
  }

  const failStart = (message: string): void => {
    clearInitialTimers(session)
    session.info = { ...session.info, running: false, exitCode: 1 }
    const msg = `\r\n\x1b[31mErro ao iniciar terminal: ${message}\x1b[0m\r\n`
    appendHistory(session, msg)
    emitEvent({ sessionId: session.info.sessionId, type: 'data', data: msg })
    emitEvent({ sessionId: session.info.sessionId, type: 'error', message })
    emitEvent({ sessionId: session.info.sessionId, type: 'status', session: { ...session.info } })
  }

  if (process.platform === 'win32') {
    try {
      const invocation = windowsLaunch(spec.shell, spec.mode, spec.command)
      const pty = loadNodePty().spawn(invocation.file, invocation.args, {
        name: 'xterm-256color',
        cols,
        rows,
        cwd,
        env
      })
      session.pty = pty
      pty.onData((data) => pushText(data))
      pty.onExit(({ exitCode }) => {
        clearInitialTimers(session)
        if (!session.info.running) return
        const tail = session.decoder.end()
        if (tail) pushText(tail)
        session.info = { ...session.info, running: false, exitCode }
        emitEvent({ sessionId: session.info.sessionId, type: 'status', session: { ...session.info } })
        emitEvent({ sessionId: session.info.sessionId, type: 'exit', code: exitCode })
      })
    } catch (err) {
      failStart(err instanceof Error ? err.message : 'não foi possível abrir o console')
    }
    return { ...session.info }
  }

  const child = spawn(
    'python3',
    ['-u', '-c', PTY_BRIDGE_SCRIPT, spec.shell, spec.mode, String(cols), String(rows), spec.command],
    { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }
  )
  session.child = child

  child.stdout.on('data', (chunk: Buffer) => {
    session.stdoutBuffer += chunk.toString('utf8')
    let newlineIndex = session.stdoutBuffer.indexOf('\n')
    while (newlineIndex >= 0) {
      const line = session.stdoutBuffer.slice(0, newlineIndex).trim()
      session.stdoutBuffer = session.stdoutBuffer.slice(newlineIndex + 1)
      newlineIndex = session.stdoutBuffer.indexOf('\n')
      if (!line) continue
      try {
        const msg = JSON.parse(line) as { type?: string; data?: string; code?: number }
        if (msg.type === 'data' && typeof msg.data === 'string') {
          const decoded = session.decoder.write(Buffer.from(msg.data, 'base64'))
          pushText(decoded)
        } else if (msg.type === 'exit') {
          const tail = session.decoder.end()
          if (tail) pushText(tail)
          session.info = {
            ...session.info,
            running: false,
            exitCode: typeof msg.code === 'number' ? msg.code : 0
          }
          clearInitialTimers(session)
          emitEvent({ sessionId: session.info.sessionId, type: 'status', session: { ...session.info } })
          emitEvent({ sessionId: session.info.sessionId, type: 'exit', code: session.info.exitCode ?? 0 })
        }
      } catch {
        // ignora linha malformada
      }
    }
  })

  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8')
    if (text) pushText(text)
  })

  child.on('error', (err) => {
    failStart(err.message)
  })

  child.on('close', (code) => {
    clearInitialTimers(session)
    if (session.info.running) {
      const tail = session.decoder.end()
      if (tail) pushText(tail)
      session.info = { ...session.info, running: false, exitCode: code }
      emitEvent({ sessionId: session.info.sessionId, type: 'status', session: { ...session.info } })
      emitEvent({ sessionId: session.info.sessionId, type: 'exit', code })
    }
  })

  return { ...info }
}

export function writeTerminalSession(sessionId: string, data: string): void {
  const session = sessions.get(sessionId)
  if (!session || !session.info.running || !data) return
  if (session.pty) {
    try {
      session.pty.write(data)
    } catch {
      // o processo já encerrou
    }
    return
  }
  const encoded = Buffer.from(data, 'utf8').toString('base64')
  sendControl(session, { type: 'input', data: encoded })
}

export function sendTerminalLine(sessionId: string, text: string): void {
  const session = sessions.get(sessionId)
  if (!session || !session.info.running) return
  if (!text) {
    writeTerminalSession(sessionId, '\r')
    return
  }
  if (text.endsWith('\r') || text.endsWith('\n')) {
    writeTerminalSession(sessionId, text)
    return
  }
  writeTerminalSession(sessionId, text)
  if (session.lineTimer) clearTimeout(session.lineTimer)
  session.lineTimer = setTimeout(() => {
    session.lineTimer = undefined
    writeTerminalSession(sessionId, '\r')
  }, 40)
}

export function resizeTerminalSession(sessionId: string, cols: number, rows: number): void {
  const session = sessions.get(sessionId)
  if (!session || !session.info.running) return
  const nextCols = Math.max(10, Math.round(cols))
  const nextRows = Math.max(4, Math.round(rows))
  if (session.pty) {
    try {
      session.pty.resize(nextCols, nextRows)
    } catch {
      // o processo já encerrou
    }
    return
  }
  sendControl(session, { type: 'resize', cols: nextCols, rows: nextRows })
}

export function stopTerminalSession(sessionId: string): void {
  const session = sessions.get(sessionId)
  if (!session) return
  clearInitialTimers(session)
  session.pendingInitialInput = undefined
  if (session.pty) {
    try {
      session.pty.kill()
    } catch {
      // o processo já encerrou
    }
    return
  }
  if (session.info.running) {
    sendControl(session, { type: 'kill' })
    setTimeout(() => {
      if (session.child && !session.child.killed) {
        try {
          session.child.kill('SIGTERM')
        } catch {
          // processo já encerrado
        }
      }
    }, 150)
  }
}

export function getTerminalHistory(sessionId: string): { session: TerminalSessionInfo | null; buffer: string } {
  const session = sessions.get(sessionId)
  if (!session) return { session: null, buffer: '' }
  return { session: { ...session.info }, buffer: session.history }
}

/**
 * Processos abertos no Windows, lidos numa chamada só e sem travar o main.
 * Antes era um `tasklist` síncrono por CLI (5 × ~0,8 s a cada 15 s): a janela congelava.
 */
const PROCESS_LIST_TTL_MS = 10_000
let processList: { at: number; names: Set<string> } | null = null
let processListPending: Promise<Set<string>> | null = null

function runningProcesses(): Promise<Set<string>> {
  if (process.platform !== 'win32') return Promise.resolve(new Set())
  if (processList && Date.now() - processList.at < PROCESS_LIST_TTL_MS) return Promise.resolve(processList.names)
  if (processListPending) return processListPending
  const pending = new Promise<Set<string>>((resolve) => {
    execFile(
      'tasklist',
      ['/FO', 'CSV', '/NH'],
      { encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => {
        const names = new Set<string>()
        if (!error) {
          for (const line of stdout.split(/\r?\n/)) {
            const match = /^"([^"]+)"/.exec(line)
            if (match) names.add(match[1].toLowerCase())
          }
        }
        // guarda até a falha: tentar de novo a cada chamada só repetiria o custo
        processList = { at: Date.now(), names }
        resolve(names)
      }
    )
  })
  processListPending = pending
  void pending.finally(() => {
    if (processListPending === pending) processListPending = null
  })
  return pending
}

/** CLIs instalados. Procurar no PATH são milhares de checagens de disco: vale por um minuto. */
const INSTALLED_TTL_MS = 60_000
let installedCache: { at: number; value: Record<CliUsageStatus['id'], boolean> } | null = null

function installedClis(): Record<CliUsageStatus['id'], boolean> {
  if (installedCache && Date.now() - installedCache.at < INSTALLED_TTL_MS) return installedCache.value
  const envPath = resolveShellPath()
  const local = process.env.LOCALAPPDATA || ''
  const tools = detectTerminalTools()
  const value: Record<CliUsageStatus['id'], boolean> = {
    claude: Boolean(tools.claude),
    cursor: Boolean(
      (local && existsSync(join(local, 'cursor-agent', 'cursor-agent.cmd'))) ||
        findBinary('cursor-agent', envPath) ||
        findBinary('agent', envPath)
    ),
    copilot: Boolean(tools.copilot || tools.gh),
    gemini: Boolean(findBinary('gemini', envPath)),
    opencode: Boolean(findOpenCode(envPath))
  }
  installedCache = { at: Date.now(), value }
  return value
}

export async function listCliUsage(): Promise<CliUsageStatus[]> {
  const installed = installedClis()
  const sessions = listTerminalSessions()
  const processes = await runningProcesses()
  const on = (target: TerminalTarget, image: string): boolean =>
    sessions.some((item) => item.target === target && item.running) || processes.has(image)
  return [
    { id: 'claude', label: 'Claude', installed: installed.claude, running: on('claude', 'claude.exe') },
    { id: 'cursor', label: 'Cursor', installed: installed.cursor, running: on('cursor', 'agent.exe') },
    { id: 'copilot', label: 'Copilot', installed: installed.copilot, running: on('copilot', 'copilot.exe') },
    { id: 'gemini', label: 'Gemini', installed: installed.gemini, running: on('gemini', 'gemini.exe') },
    { id: 'opencode', label: 'OpenCode', installed: installed.opencode, running: on('opencode', 'opencode.exe') }
  ]
}

export function listTerminalSessions(): TerminalSessionInfo[] {
  return [...sessions.values()].map((item) => ({ ...item.info }))
}

export function closeAllTerminals(): void {
  for (const sessionId of sessions.keys()) {
    stopTerminalSession(sessionId)
  }
}
