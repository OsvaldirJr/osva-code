import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import {
  CLI_AGENT_IDS,
  cliProfilesFor,
  type CliAgentId,
  type CliProfile,
  type TerminalCliConfig
} from '../shared/types'

/** Pasta base do OsvaCode. `OSVACODE_HOME` troca o lugar (útil para testes). */
export function osvaHome(): string {
  return process.env.OSVACODE_HOME?.trim() || join(homedir(), '.osvacode')
}

export function isValidProfileId(id: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,48}$/.test(id)
}

export function slugifyProfileName(name: string, existingIds: Set<string>): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'conta'
  if (!existingIds.has(base)) return base
  let n = 2
  while (existingIds.has(`${base}-${n}`)) n += 1
  return `${base}-${n}`
}

export function profileDir(agent: CliAgentId, profileId: string): string {
  if (!isValidProfileId(profileId)) throw new Error('Id de perfil inválido.')
  return join(osvaHome(), 'cli-profiles', agent, profileId)
}

export function ensureProfileDir(agent: CliAgentId, profileId: string): string {
  const dir = profileDir(agent, profileId)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (agent === 'gemini') {
    mkdirSync(join(dir, '.gemini'), { recursive: true, mode: 0o700 })
  } else if (agent === 'opencode') {
    mkdirSync(join(dir, 'data'), { recursive: true, mode: 0o700 })
    mkdirSync(join(dir, 'config'), { recursive: true, mode: 0o700 })
  }
  return dir
}

export function removeProfileDir(agent: CliAgentId, profileId: string): void {
  if (!isValidProfileId(profileId)) return
  rmSync(profileDir(agent, profileId), { recursive: true, force: true })
}

export function resolveProfileId(
  agent: CliAgentId,
  config?: TerminalCliConfig,
  overrideProfileId?: string | null
): string | null {
  const candidate = overrideProfileId !== undefined ? overrideProfileId : config?.activeProfiles?.[agent]
  if (!candidate) return null
  return cliProfilesFor(agent, config).some((profile) => profile.id === candidate) ? candidate : null
}

/**
 * Configuração com a conta escolhida na conversa no lugar da conta ativa global.
 * `undefined` mantém a global; `null` usa a conta padrão do sistema.
 * Conta que não existe mais (apagada) também mantém a global.
 */
export function withConversationProfile(
  config: TerminalCliConfig | undefined,
  agent: CliAgentId,
  profileId: string | null | undefined
): TerminalCliConfig | undefined {
  if (profileId === undefined || !config) return config
  if (profileId !== null && !cliProfilesFor(agent, config).some((profile) => profile.id === profileId)) return config
  return { ...config, activeProfiles: { ...(config.activeProfiles ?? {}), [agent]: profileId } }
}

/**
 * Variáveis de ambiente que isolam credenciais, histórico e estado do perfil.
 * Para o perfil padrão (`null`), retorna `{}` e usa os diretórios padrão do sistema.
 */
export function cliProfileEnv(
  agent: CliAgentId,
  config?: TerminalCliConfig,
  overrideProfileId?: string | null
): Record<string, string> {
  const id = resolveProfileId(agent, config, overrideProfileId)
  if (!id) return {}
  const dir = ensureProfileDir(agent, id)
  if (agent === 'claude') return { CLAUDE_CONFIG_DIR: dir }
  if (agent === 'cursor') return { CURSOR_CONFIG_DIR: dir }
  if (agent === 'copilot') return { COPILOT_HOME: dir }
  if (agent === 'gemini') return { GEMINI_CLI_HOME: dir }
  return {
    XDG_DATA_HOME: join(dir, 'data'),
    XDG_CONFIG_HOME: join(dir, 'config')
  }
}

export function customProfileDataDir(agent: CliAgentId, profileId: string): string {
  const dir = profileDir(agent, profileId)
  if (agent === 'gemini') return join(dir, '.gemini')
  if (agent === 'opencode') return join(dir, 'data', 'opencode')
  return dir
}

/** Pasta efetiva onde o CLI guarda seus dados (sessões, planos, credenciais locais, agentes). */
export function cliProfileDataDir(
  agent: CliAgentId,
  config?: TerminalCliConfig,
  overrideProfileId?: string | null
): string {
  const id = resolveProfileId(agent, config, overrideProfileId)
  if (id) return customProfileDataDir(agent, id)
  const home = homedir()
  if (agent === 'claude') return join(home, '.claude')
  if (agent === 'cursor') return join(home, '.cursor')
  if (agent === 'copilot') return join(home, '.copilot')
  if (agent === 'gemini') return join(home, '.gemini')
  return join(home, '.local', 'share', 'opencode')
}

function readJsonObject(file: string): Record<string, unknown> | null {
  try {
    if (!existsSync(file)) return null
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/**
 * Lê o estado de login/conta pelos arquivos locais para CLIs que não expõem
 * um comando `auth status` estruturado (Copilot, Gemini e OpenCode).
 */
export function readLocalCliAccount(
  agent: CliAgentId,
  config?: TerminalCliConfig,
  overrideProfileId?: string | null
): { loggedIn: boolean | null; account: string | null } {
  const id = resolveProfileId(agent, config, overrideProfileId)
  const dir = cliProfileDataDir(agent, config, id)

  if (agent === 'copilot') {
    const cfg = readJsonObject(join(dir, 'config.json'))
    const last = cfg?.last_logged_in_user
    if (last && typeof last === 'object' && !Array.isArray(last)) {
      const login = (last as Record<string, unknown>).login
      if (typeof login === 'string' && login.trim()) return { loggedIn: true, account: login.trim() }
    }
    const users = cfg?.logged_in_users
    if (Array.isArray(users)) {
      const first = users.find((item) => item && typeof item === 'object' && typeof (item as Record<string, unknown>).login === 'string') as
        | Record<string, unknown>
        | undefined
      if (first && typeof first.login === 'string' && first.login.trim()) {
        return { loggedIn: true, account: first.login.trim() }
      }
    }
    if (id !== null) return { loggedIn: false, account: null }
    return { loggedIn: null, account: null }
  }

  if (agent === 'gemini') {
    const accounts = readJsonObject(join(dir, 'google_accounts.json'))
    const active = typeof accounts?.active === 'string' ? accounts.active.trim() : ''
    if (active) return { loggedIn: true, account: active }
    if (existsSync(join(dir, 'oauth_creds.json'))) return { loggedIn: true, account: null }
    if (id !== null) return { loggedIn: false, account: null }
    return { loggedIn: null, account: null }
  }

  if (agent === 'opencode') {
    const auth = readJsonObject(join(dir, 'auth.json'))
    const keys = auth ? Object.keys(auth).filter((key) => auth[key] != null) : []
    if (keys.length > 0) return { loggedIn: true, account: keys.join(', ') }
    if (id !== null) return { loggedIn: false, account: null }
    return { loggedIn: null, account: null }
  }

  return { loggedIn: null, account: null }
}

/**
 * Remove credenciais locais apenas de um perfil customizado (nunca do perfil padrão).
 */
export function clearLocalProfileAuth(agent: CliAgentId, profileId: string): void {
  if (!isValidProfileId(profileId)) return
  const dir = customProfileDataDir(agent, profileId)
  if (agent === 'copilot') {
    const file = join(dir, 'config.json')
    const cfg = readJsonObject(file)
    if (cfg) {
      delete cfg.last_logged_in_user
      delete cfg.logged_in_users
      writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8')
    }
    return
  }
  if (agent === 'gemini') {
    rmSync(join(dir, 'oauth_creds.json'), { force: true })
    rmSync(join(dir, 'google_accounts.json'), { force: true })
    return
  }
  if (agent === 'opencode') {
    rmSync(join(dir, 'auth.json'), { force: true })
  }
}

export function normalizeTerminalConfig(raw?: Partial<TerminalCliConfig> | null): TerminalCliConfig {
  const claudeCommand = typeof raw?.claudeCommand === 'string' ? raw.claudeCommand : 'claude'
  const copilotCommand = typeof raw?.copilotCommand === 'string' ? raw.copilotCommand : ''
  const shellCommand = typeof raw?.shellCommand === 'string' ? raw.shellCommand : ''

  const profiles: CliProfile[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw?.profiles)) {
    for (const item of raw.profiles) {
      if (!item || typeof item !== 'object') continue
      const agent = item.agent
      if (!CLI_AGENT_IDS.includes(agent)) continue
      const id = typeof item.id === 'string' ? item.id.trim() : ''
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      if (!isValidProfileId(id) || !name) continue
      const key = `${agent}:${id}`
      if (seen.has(key)) continue
      seen.add(key)
      const account = typeof item.account === 'string' && item.account.trim() ? item.account.trim() : undefined
      profiles.push({ id, agent, name, ...(account ? { account } : {}) })
    }
  }

  const activeProfiles: Partial<Record<CliAgentId, string | null>> = {}
  if (raw?.activeProfiles && typeof raw.activeProfiles === 'object') {
    for (const agent of CLI_AGENT_IDS) {
      const value = raw.activeProfiles[agent]
      if (typeof value === 'string' && profiles.some((p) => p.agent === agent && p.id === value)) {
        activeProfiles[agent] = value
      }
    }
  }

  return {
    claudeCommand,
    copilotCommand,
    shellCommand,
    profiles,
    activeProfiles,
    cliAutoUpdate: raw?.cliAutoUpdate === true
  }
}

export function createCliProfile(
  config: TerminalCliConfig | undefined,
  agent: CliAgentId,
  name: string
): { profile: CliProfile; terminal: TerminalCliConfig } {
  const normalized = normalizeTerminalConfig(config)
  const cleanName = name.trim()
  if (!cleanName) throw new Error('Informe um nome para a conta.')
  const existing = new Set(cliProfilesFor(agent, normalized).map((p) => p.id))
  const id = slugifyProfileName(cleanName, existing)
  ensureProfileDir(agent, id)
  const profile: CliProfile = { id, agent, name: cleanName }
  const terminal: TerminalCliConfig = {
    ...normalized,
    profiles: [...(normalized.profiles ?? []), profile],
    activeProfiles: { ...(normalized.activeProfiles ?? {}), [agent]: id }
  }
  return { profile, terminal }
}

export function selectCliProfile(
  config: TerminalCliConfig | undefined,
  agent: CliAgentId,
  profileId: string | null
): TerminalCliConfig {
  const normalized = normalizeTerminalConfig(config)
  const nextActive = { ...(normalized.activeProfiles ?? {}) }
  if (!profileId) {
    delete nextActive[agent]
  } else {
    const exists = cliProfilesFor(agent, normalized).some((p) => p.id === profileId)
    if (!exists) throw new Error('Conta não encontrada.')
    nextActive[agent] = profileId
  }
  return { ...normalized, activeProfiles: nextActive }
}

export function renameCliProfile(
  config: TerminalCliConfig | undefined,
  agent: CliAgentId,
  profileId: string,
  name: string
): TerminalCliConfig {
  const normalized = normalizeTerminalConfig(config)
  const cleanName = name.trim()
  if (!cleanName) throw new Error('Informe um nome para a conta.')
  let found = false
  const profiles = (normalized.profiles ?? []).map((p) => {
    if (p.agent === agent && p.id === profileId) {
      found = true
      return { ...p, name: cleanName }
    }
    return p
  })
  if (!found) throw new Error('Conta não encontrada.')
  return { ...normalized, profiles }
}

export function deleteCliProfile(
  config: TerminalCliConfig | undefined,
  agent: CliAgentId,
  profileId: string
): TerminalCliConfig {
  const normalized = normalizeTerminalConfig(config)
  const profiles = (normalized.profiles ?? []).filter((p) => !(p.agent === agent && p.id === profileId))
  const nextActive = { ...(normalized.activeProfiles ?? {}) }
  if (nextActive[agent] === profileId) delete nextActive[agent]
  removeProfileDir(agent, profileId)
  return { ...normalized, profiles, activeProfiles: nextActive }
}

export function setCliProfileAccount(
  config: TerminalCliConfig | undefined,
  agent: CliAgentId,
  profileId: string,
  account: string | null | undefined
): TerminalCliConfig {
  const normalized = normalizeTerminalConfig(config)
  const clean = account?.trim() || undefined
  const profiles = (normalized.profiles ?? []).map((p) => {
    if (p.agent !== agent || p.id !== profileId) return p
    if (clean) return { ...p, account: clean }
    const rest = { id: p.id, agent: p.agent, name: p.name }
    return rest
  })
  return { ...normalized, profiles }
}
