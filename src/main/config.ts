import { app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { userInfo } from 'os'
import type { AppSettings } from '../shared/types'
import { normalizePermissionMode } from '../shared/types'
import { EMPTY_BOTS_CONFIG, normalizeBotsConfig } from '../shared/bots'
import { DEFAULT_APPEARANCE, normalizeAppearance } from '../shared/appearance'
import { normalizeTerminalConfig } from './cliProfiles'

/**
 * URL padrão do Open WebUI. Fonte ÚNICA deste valor no app: os handlers de
 * login/cadastro em index.ts também a consomem daqui.
 * Pode ser sobrescrita por ambiente (OSVACODE_OPENWEBUI_URL) para instâncias
 * self-hosted, ou pelo usuário em Configurações → Open WebUI.
 */
export const DEFAULT_OPENWEBUI_URL =
  process.env.OSVACODE_OPENWEBUI_URL?.trim() || 'https://chat.srv842877.hstgr.cloud'

const DEFAULT_SYSTEM_PROMPT = [
  'Você é um assistente prestativo que responde sempre em português claro e acessível.',
  'Prefira explicações simples; quando usar termos técnicos, explique-os em uma frase.',
  'Quando usar ferramentas, avise o usuário do que está fazendo em linguagem simples.'
].join(' ')

const DEFAULT_SETTINGS: AppSettings = {
  providers: [
    {
      id: 'ollama-local',
      name: 'Meu modelo (Ollama local)',
      baseURL: 'http://localhost:11434/v1',
      apiKey: '',
      model: 'meu-modelo'
    }
  ],
  activeProviderId: 'ollama-local',
  mcpServers: [],
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  userName: defaultUserName(),
  toolPermissions: {},
  openWebUi: {
    url: DEFAULT_OPENWEBUI_URL,
    apiKey: '',
    enabled: false
  },
  teams: [],
  flows: [],
  activeFlowId: null,
  automations: [],
  plugins: {
    serverUrl: process.env.OSVACODE_PLUGINS_URL?.trim() || '',
    installed: []
  },
  terminal: {
    claudeCommand: 'claude',
    copilotCommand: '',
    shellCommand: ''
  },
  decisions: {
    providers: [],
    activeProviderId: null
  },
  bots: EMPTY_BOTS_CONFIG,
  appearance: DEFAULT_APPEARANCE
}

function defaultUserName(): string {
  try {
    const name = userInfo().username
    return name.charAt(0).toUpperCase() + name.slice(1)
  } catch {
    return 'Você'
  }
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function loadSettings(): AppSettings {
  try {
    if (existsSync(settingsPath())) {
      const raw = JSON.parse(readFileSync(settingsPath(), 'utf-8')) as Partial<AppSettings>
      return {
        ...DEFAULT_SETTINGS,
        ...raw,
        teams: Array.isArray(raw.teams) ? raw.teams : [],
        flows: Array.isArray(raw.flows) ? raw.flows : [],
        activeFlowId: typeof raw.activeFlowId === 'string' ? raw.activeFlowId : null,
        automations: Array.isArray(raw.automations) ? raw.automations : [],
        plugins: {
          serverUrl:
            typeof raw.plugins?.serverUrl === 'string'
              ? raw.plugins.serverUrl
              : (DEFAULT_SETTINGS.plugins?.serverUrl ?? ''),
          installed: Array.isArray(raw.plugins?.installed) ? raw.plugins.installed : []
        },
        terminal: normalizeTerminalConfig(raw.terminal),
        decisions: {
          providers: Array.isArray(raw.decisions?.providers) ? raw.decisions.providers : [],
          activeProviderId:
            typeof raw.decisions?.activeProviderId === 'string' ? raw.decisions.activeProviderId : null
        },
        bots: normalizeBotsConfig(raw.bots),
        defaultPermissionMode: normalizePermissionMode(raw.defaultPermissionMode),
        appearance: normalizeAppearance(raw.appearance)
      }
    }
  } catch (err) {
    console.error('Falha ao ler settings.json, usando padrões:', err)
  }
  return structuredClone(DEFAULT_SETTINGS)
}

export function saveSettings(settings: AppSettings): void {
  writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf-8')
}
