import { tmpdir } from 'os'
import type { CliAgentId, CliUpdateInfo, TerminalCliConfig } from '../shared/types'
import { CLI_AGENT_IDS, CLI_AGENT_LABEL } from '../shared/types'
import {
  clearCliLimitsCache,
  clearCliProbeCache,
  compareVersions,
  findCliAgent,
  isCliAgentRunning,
  killTree,
  launch,
  parseVersion
} from './cliAgents'
import { findBinary, listCliUsage, resolveShellPath } from './terminal'

/**
 * Atualização dos CLIs de agente, à mão (botão na aba Terminal) ou sozinha (de tempos em tempos).
 * - Claude, Copilot, Cursor e OpenCode têm comando próprio (`claude update`, `copilot update`,
 *   `cursor-agent update`, `opencode upgrade`), que serve para qualquer forma de instalação.
 * - O Gemini só é atualizado pelo npm, e só quando foi instalado por ele; senão o app não mexe
 *   (seria instalar uma segunda cópia) e mostra o comando para a pessoa rodar.
 * - Depois do comando, a versão é conferida de novo: código 0 sem a versão mudar e ainda atrás
 *   da publicada conta como falha, com a saída do comando, em vez de "já está na mais nova".
 */

const NPM_PACKAGE: Partial<Record<CliAgentId, string>> = {
  claude: '@anthropic-ai/claude-code',
  copilot: '@github/copilot',
  gemini: '@google/gemini-cli',
  opencode: 'opencode-ai'
}

const SELF_UPDATE: Partial<Record<CliAgentId, string[]>> = {
  claude: ['update'],
  copilot: ['update'],
  cursor: ['update'],
  opencode: ['upgrade']
}

const VERSION_TIMEOUT = 15_000
const UPDATE_TIMEOUT = 10 * 60_000
const LATEST_TTL = 60 * 60_000
const AUTO_FIRST_DELAY = 2 * 60_000
const AUTO_INTERVAL = 6 * 60 * 60_000

interface UpdateState {
  status: CliUpdateInfo['status']
  message?: string
  finishedAt?: number
}

const states = new Map<CliAgentId, UpdateState>()
const latestCache = new Map<string, { version: string | null; at: number }>()
let npmPrefix: { value: string | null; at: number } | null = null
let notify: (() => void) | null = null

/** Roda um comando curto e devolve a saída (stdout + stderr) e o código de saída. */
function run(command: string[], timeout: number): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    let output = ''
    let child: ReturnType<typeof launch>
    try {
      child = launch(command, tmpdir())
    } catch (err) {
      resolve({ code: null, output: err instanceof Error ? err.message : String(err) })
      return
    }
    // sem terminal ninguém responde: uma pergunta do CLI travaria até o tempo limite
    child.stdin.end()
    const timer = setTimeout(() => killTree(child), timeout)
    const collect = (chunk: Buffer): void => {
      output = (output + chunk.toString('utf8')).slice(-8000)
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ code: null, output: `${output}\n${err.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output })
    })
  })
}

function versionText(version: number[] | null): string | null {
  return version ? version.join('.') : null
}

async function installedVersion(command: string[]): Promise<string | null> {
  const { output } = await run([...command, '--version'], VERSION_TIMEOUT)
  return versionText(parseVersion(output))
}

async function latestVersion(pkg: string, fresh: boolean): Promise<string | null> {
  const cached = latestCache.get(pkg)
  if (cached && !fresh && Date.now() - cached.at < LATEST_TTL) return cached.version
  let version: string | null = null
  try {
    const response = await fetch(`https://registry.npmjs.org/${pkg}/latest`, { signal: AbortSignal.timeout(10_000) })
    if (response.ok) {
      const data = (await response.json()) as { version?: unknown }
      version = typeof data.version === 'string' ? versionText(parseVersion(data.version)) : null
    }
  } catch {
    // sem internet: segue sem saber a última versão
  }
  latestCache.set(pkg, { version, at: Date.now() })
  return version
}

function npmCommand(): string[] | null {
  // no Windows, ao lado do npm.cmd há um `npm` sem extensão (script de bash) que não roda daqui
  const npm = findBinary(process.platform === 'win32' ? 'npm.cmd' : 'npm', resolveShellPath())
  return npm ? [npm] : null
}

/** Pasta global do npm (`npm prefix -g`), para saber se um CLI foi instalado por ele. */
async function globalNpmPrefix(): Promise<string | null> {
  if (npmPrefix && Date.now() - npmPrefix.at < LATEST_TTL) return npmPrefix.value
  const npm = npmCommand()
  let value: string | null = null
  if (npm) {
    const { code, output } = await run([...npm, 'prefix', '-g'], VERSION_TIMEOUT)
    const line = output.trim().split(/\r?\n/).pop()?.trim() ?? ''
    if (code === 0 && line) value = line
  }
  npmPrefix = { value, at: Date.now() }
  return value
}

function samePathPrefix(file: string, prefix: string): boolean {
  const norm = (text: string): string => text.replace(/\\/g, '/').replace(/\/+$/, '')
  const a = norm(file)
  const b = norm(prefix)
  return process.platform === 'win32' ? a.toLowerCase().startsWith(`${b.toLowerCase()}/`) : a.startsWith(`${b}/`)
}

interface Plan {
  method: CliUpdateInfo['method']
  run: string[] | null
  command: string
}

async function updatePlan(agent: CliAgentId, binary: string[]): Promise<Plan> {
  const self = SELF_UPDATE[agent]
  if (self) return { method: 'self', run: [...binary, ...self], command: `${commandName(agent)} ${self.join(' ')}` }
  const pkg = NPM_PACKAGE[agent]
  const npmText = `npm i -g ${pkg}@latest`
  const prefix = pkg ? await globalNpmPrefix() : null
  const npm = npmCommand()
  if (pkg && prefix && npm && samePathPrefix(binary[0], prefix)) {
    return { method: 'npm', run: [...npm, 'install', '-g', `${pkg}@latest`], command: npmText }
  }
  return { method: null, run: null, command: pkg ? npmText : '' }
}

function commandName(agent: CliAgentId): string {
  return agent === 'cursor' ? 'cursor-agent' : agent
}

async function infoFor(agent: CliAgentId, config: TerminalCliConfig | undefined, fresh: boolean): Promise<CliUpdateInfo> {
  const state = states.get(agent) ?? { status: 'idle' as const }
  const binary = findCliAgent(agent, config)
  if (!binary) {
    return { agent, installed: false, current: null, latest: null, outdated: false, method: null, command: '', ...state }
  }
  const pkg = NPM_PACKAGE[agent]
  const [current, latest, plan] = await Promise.all([
    installedVersion(binary),
    pkg ? latestVersion(pkg, fresh) : Promise.resolve(null),
    updatePlan(agent, binary)
  ])
  const outdated = compareVersions(parseVersion(latest ?? ''), parseVersion(current ?? '')) > 0 && Boolean(current)
  return { agent, installed: true, current, latest, outdated, method: plan.method, command: plan.command, ...state }
}

/** Versão instalada, última publicada e estado da atualização de cada CLI. */
export async function listCliUpdates(config: TerminalCliConfig | undefined, fresh = false): Promise<CliUpdateInfo[]> {
  return Promise.all(CLI_AGENT_IDS.map((agent) => infoFor(agent, config, fresh)))
}

function setState(agent: CliAgentId, state: UpdateState): void {
  states.set(agent, state)
  notify?.()
}

/** Atualiza um CLI. Devolve a situação depois da atualização. */
export async function updateCli(agent: CliAgentId, config: TerminalCliConfig | undefined): Promise<CliUpdateInfo> {
  const label = CLI_AGENT_LABEL[agent]
  if (states.get(agent)?.status === 'updating') return infoFor(agent, config, false)
  const binary = findCliAgent(agent, config)
  if (!binary) {
    setState(agent, { status: 'failed', message: `O ${label} não está instalado neste computador.`, finishedAt: Date.now() })
    return infoFor(agent, config, false)
  }
  if (isCliAgentRunning(agent)) {
    setState(agent, {
      status: 'failed',
      message: `O ${label} está respondendo uma conversa agora. Tente de novo quando ele terminar.`,
      finishedAt: Date.now()
    })
    return infoFor(agent, config, false)
  }
  const plan = await updatePlan(agent, binary)
  if (!plan.run) {
    setState(agent, {
      status: 'failed',
      message: `O ${label} foi instalado por outro meio, então o app não o atualiza.${plan.command ? ` Rode \`${plan.command}\` ou use o mesmo instalador.` : ''}`,
      finishedAt: Date.now()
    })
    return infoFor(agent, config, false)
  }

  const before = await installedVersion(binary)
  setState(agent, { status: 'updating' })
  const { code, output } = await run(plan.run, UPDATE_TIMEOUT)
  clearCliProbeCache()
  clearCliLimitsCache()
  // o comando pode ter trocado o binário de lugar (ex.: npm → instalador nativo)
  const pkg = NPM_PACKAGE[agent]
  const [after, latest] = await Promise.all([
    installedVersion(findCliAgent(agent, config) ?? binary),
    pkg ? latestVersion(pkg, true) : Promise.resolve(null)
  ])
  const detail = output.trim().split(/\r?\n/).filter((line) => line.trim()).slice(-6).join('\n')
  const changed = Boolean(before && after && before !== after)
  const behind = Boolean(after && latest) && compareVersions(parseVersion(latest ?? ''), parseVersion(after ?? '')) > 0
  if (code !== 0) {
    setState(agent, {
      status: 'failed',
      message: `Não deu para atualizar o ${label}${detail ? `:\n${detail}` : '.'}`,
      finishedAt: Date.now()
    })
  } else if (!changed && behind) {
    setState(agent, {
      status: 'failed',
      message: `O comando terminou, mas o ${label} continua na ${after} (a mais nova publicada é ${latest}).${detail ? `\n${detail}` : ''}`,
      finishedAt: Date.now()
    })
  } else {
    setState(agent, {
      status: 'done',
      message: changed
        ? `${label} atualizado de ${before} para ${after}. Sessões já abertas continuam na versão antiga até serem reabertas.`
        : `O ${label} já está na versão mais nova${after ? ` (${after})` : ''}.`,
      finishedAt: Date.now()
    })
  }
  return infoFor(agent, config, true)
}

/**
 * Atualização automática: 2 min depois de abrir e a cada 6 h, se a opção estiver ligada.
 * Só mexe nos CLIs com versão nova conhecida (o Cursor, sem versão publicada no npm, roda o
 * próprio `update`) e que não estão abertos agora — nem no app nem fora dele.
 */
export function startCliAutoUpdates(getConfig: () => TerminalCliConfig | undefined, onChange: () => void): void {
  notify = onChange
  const tick = async (): Promise<void> => {
    const config = getConfig()
    if (!config?.cliAutoUpdate) return
    const [infos, usage] = await Promise.all([listCliUpdates(config, true), listCliUsage().catch(() => [])])
    for (const info of infos) {
      if (!info.installed || !info.method || info.status === 'updating') continue
      if (!info.outdated && !(info.agent === 'cursor' && info.latest === null)) continue
      const busy = usage.some((item) => item.id === info.agent && item.running) || isCliAgentRunning(info.agent)
      if (busy) continue
      await updateCli(info.agent, config)
    }
  }
  const safeTick = (): void => {
    tick().catch((err) => console.error('Falha na atualização automática dos CLIs:', err))
  }
  setTimeout(safeTick, AUTO_FIRST_DELAY)
  setInterval(safeTick, AUTO_INTERVAL)
}
