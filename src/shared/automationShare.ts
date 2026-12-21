import type {
  Automation,
  AutomationHookSource,
  AutomationSchedule,
  AutomationTrigger,
  ModelFlow,
  ProviderConfig
} from './types'
import { cliAgentLabel, cliChoiceValue, parseCliChoice, parseCliModel } from './types'
import { parseScheduleTime, scheduleLabel } from './automationSchedule'

/**
 * Compartilhamento de automatizações.
 *
 * O pacote exportado carrega só o que outra pessoa precisa para recriar a
 * automatização: nome, pedido, tipo e gatilhos. Tudo que é deste computador
 * (ids, pasta, tokens de webhook, histórico, modelo configurado) fica de fora,
 * e o pedido passa por uma limpeza de chaves, tokens e caminhos locais.
 */

export const SHARE_FORMAT = 'osvacode.automation'
export const SHARE_VERSION = 1
/** Prefixo do código copiável. O resto é o JSON em base64url. */
export const SHARE_CODE_PREFIX = 'osvacode-automation:'

const SCHEDULES: AutomationSchedule[] = ['hourly', 'daily', 'weekdays', 'weekly', 'monthly']
const HOOK_SOURCES: AutomationHookSource[] = [
  'github',
  'slack',
  'teams',
  'sentry',
  'linear',
  'webhook',
  'pagerduty'
]
const MAX_PROMPT = 50_000
const MAX_NAME = 200
const MAX_TRIGGERS = 20

export interface SharedTrigger {
  kind: 'manual' | 'schedule' | 'hook'
  label: string
  schedule?: AutomationSchedule
  /** Horário "HH:MM" do agendamento. */
  time?: string
  weekday?: number
  monthDay?: number
  source?: AutomationHookSource
}

/** Horário e dia do agendamento, só os valores válidos. */
function scheduleFields(raw: { time?: unknown; weekday?: unknown; monthDay?: unknown }): Pick<
  SharedTrigger,
  'time' | 'weekday' | 'monthDay'
> {
  const time = typeof raw.time === 'string' && parseScheduleTime(raw.time) ? raw.time.trim() : undefined
  const weekday =
    typeof raw.weekday === 'number' && Number.isInteger(raw.weekday) && raw.weekday >= 0 && raw.weekday <= 6
      ? raw.weekday
      : undefined
  const monthDay =
    typeof raw.monthDay === 'number' && Number.isInteger(raw.monthDay) && raw.monthDay >= 1 && raw.monthDay <= 31
      ? raw.monthDay
      : undefined
  return {
    ...(time ? { time } : {}),
    ...(weekday !== undefined ? { weekday } : {}),
    ...(monthDay !== undefined ? { monthDay } : {})
  }
}

export interface SharedAutomation {
  format: typeof SHARE_FORMAT
  version: number
  exportedAt: string
  automation: {
    name: string
    prompt: string
    kind: 'chat' | 'dev'
    /** Só o nome do modelo/orquestração, como dica. Nunca o id ou a chave. */
    modelHint?: string
    /** Agente de CLI escolhido, no formato da lista de modelos (ex.: "cli:claude:opus"). */
    cli?: string
    triggers: SharedTrigger[]
  }
}

export interface ExportResult {
  data: SharedAutomation
  /** O que foi retirado ou trocado, para avisar quem exporta. */
  removed: string[]
}

const SECRET_PATTERNS: { label: string; pattern: RegExp }[] = [
  { label: 'chave da Anthropic', pattern: /\bsk-ant-[A-Za-z0-9_-]{10,}/g },
  { label: 'chave de API', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/g },
  { label: 'token do GitHub', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { label: 'token do Slack', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { label: 'chave da AWS', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { label: 'chave do Google', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { label: 'token JWT', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { label: 'token Bearer', pattern: /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{16,}/gi },
  {
    label: 'segredo em variável',
    pattern:
      /\b([A-Za-z0-9_]*(?:api[_-]?key|secret|token|password|passwd|senha)[A-Za-z0-9_]*)(\s*[:=]\s*)(["']?)[^\s"']{6,}\3/gi
  },
  { label: 'credencial em URL', pattern: /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi }
]

const PATH_PATTERNS: RegExp[] = [
  // macOS e Linux: /Users/fulano/..., /home/fulano/...
  /(?:\/Users|\/home)\/[^/\s"'`]+/g,
  // Windows: C:\Users\fulano\...
  /\b[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\\\s"'`]+/g
]

/** Troca segredos e caminhos pessoais do texto. Devolve o texto limpo e o que foi trocado. */
export function sanitizeText(text: string): { text: string; removed: string[] } {
  const removed = new Set<string>()
  let out = text
  for (const { label, pattern } of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, ...groups) => {
      removed.add(label)
      if (label === 'token Bearer') return `${groups[0]} <REMOVIDO>`
      if (label === 'segredo em variável') return `${groups[0]}${groups[1]}<REMOVIDO>`
      if (label === 'credencial em URL') return `${groups[0]}<REMOVIDO>@`
      void match
      return '<REMOVIDO>'
    })
  }
  for (const pattern of PATH_PATTERNS) {
    out = out.replace(pattern, () => {
      removed.add('caminho local')
      return '~'
    })
  }
  return { text: out, removed: [...removed] }
}

export function exportAutomation(
  automation: Automation,
  providers: ProviderConfig[],
  flows: ModelFlow[]
): ExportResult {
  const removed = new Set<string>()
  const name = sanitizeText(automation.name || 'Sem título')
  const prompt = sanitizeText(automation.prompt || '')
  for (const item of [...name.removed, ...prompt.removed]) removed.add(item)

  if (automation.folder) removed.add('pasta do projeto')
  if ((automation.runs ?? []).length) removed.add('histórico de execuções')
  const triggers = (automation.triggers ?? []).map((trigger): SharedTrigger => {
    if (trigger.token) removed.add('URL secreta do webhook')
    return {
      kind: trigger.kind,
      label: sanitizeText(trigger.label).text,
      ...(trigger.schedule ? { schedule: trigger.schedule, ...scheduleFields(trigger) } : {}),
      ...(trigger.source ? { source: trigger.source } : {})
    }
  })

  const cliAgent = automation.cliAgent ?? null
  const flow =
    !cliAgent && automation.flowId ? flows.find((item) => item.id === automation.flowId) : undefined
  const provider =
    !cliAgent && automation.providerId ? providers.find((item) => item.id === automation.providerId) : undefined
  const modelHint = cliAgent
    ? cliAgentLabel(cliAgent, automation.cliModel)
    : (flow?.name || provider?.name || '').trim()
  const cli = cliAgent ? cliChoiceValue(cliAgent, automation.cliModel) : ''

  return {
    data: {
      format: SHARE_FORMAT,
      version: SHARE_VERSION,
      exportedAt: new Date().toISOString(),
      automation: {
        name: name.text,
        prompt: prompt.text,
        kind: automation.kind === 'dev' ? 'dev' : 'chat',
        ...(modelHint ? { modelHint } : {}),
        ...(cli ? { cli } : {}),
        triggers
      }
    },
    removed: [...removed]
  }
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(code: string): string {
  const base64 = code.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

export function toShareJson(data: SharedAutomation): string {
  return JSON.stringify(data, null, 2)
}

export function toShareCode(data: SharedAutomation): string {
  return SHARE_CODE_PREFIX + toBase64Url(JSON.stringify(data))
}

export class ShareImportError extends Error {}

function fail(message: string): never {
  throw new ShareImportError(message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Lê o texto colado (código ou JSON) e valida o pacote. Lança ShareImportError com o motivo. */
export function parseShared(input: string): SharedAutomation {
  const text = input.trim()
  if (!text) fail('Cole um código ou escolha um arquivo.')

  let raw: unknown
  if (text.startsWith(SHARE_CODE_PREFIX)) {
    try {
      raw = JSON.parse(fromBase64Url(text.slice(SHARE_CODE_PREFIX.length).replace(/\s+/g, '')))
    } catch {
      fail('O código está incompleto ou corrompido.')
    }
  } else {
    try {
      raw = JSON.parse(text)
    } catch {
      fail('Não é um código nem um JSON válido de automatização.')
    }
  }

  if (!isRecord(raw) || raw.format !== SHARE_FORMAT) fail('Este conteúdo não é uma automatização do OsvaCode.')
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) {
    fail('Versão do arquivo ausente ou inválida.')
  }
  if (raw.version > SHARE_VERSION) {
    fail('A automatização foi exportada por uma versão mais nova do OsvaCode. Atualize o app para importar.')
  }

  const item = raw.automation
  if (!isRecord(item)) fail('O arquivo não traz a automatização.')
  if (typeof item.name !== 'string') fail('Campo "name" ausente ou inválido.')
  if (typeof item.prompt !== 'string') fail('Campo "prompt" ausente ou inválido.')
  if (item.prompt.length > MAX_PROMPT) fail('O pedido da automatização é grande demais.')
  if (item.kind !== 'chat' && item.kind !== 'dev') fail('Campo "kind" deve ser "chat" ou "dev".')
  if (item.modelHint !== undefined && typeof item.modelHint !== 'string') fail('Campo "modelHint" inválido.')
  if (item.cli !== undefined && (typeof item.cli !== 'string' || !parseCliChoice(item.cli))) {
    fail('Campo "cli" inválido.')
  }
  if (!Array.isArray(item.triggers)) fail('Campo "triggers" deve ser uma lista.')
  if (item.triggers.length > MAX_TRIGGERS) fail('Gatilhos demais na automatização.')

  const triggers = item.triggers.map((trigger, index): SharedTrigger => {
    const where = `Gatilho ${index + 1}`
    if (!isRecord(trigger)) fail(`${where} inválido.`)
    const label = typeof trigger.label === 'string' ? trigger.label.slice(0, MAX_NAME) : ''
    if (trigger.kind === 'manual') return { kind: 'manual', label: label || 'Quando eu rodar' }
    if (trigger.kind === 'schedule') {
      if (!SCHEDULES.includes(trigger.schedule as AutomationSchedule)) fail(`${where}: agendamento desconhecido.`)
      return {
        kind: 'schedule',
        label: label || String(trigger.schedule),
        schedule: trigger.schedule as AutomationSchedule,
        ...scheduleFields(trigger)
      }
    }
    if (trigger.kind === 'hook') {
      if (!HOOK_SOURCES.includes(trigger.source as AutomationHookSource)) fail(`${where}: ferramenta desconhecida.`)
      return { kind: 'hook', label: label || String(trigger.source), source: trigger.source as AutomationHookSource }
    }
    fail(`${where}: tipo desconhecido.`)
  })

  return {
    format: SHARE_FORMAT,
    version: raw.version,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
    automation: {
      name: item.name.trim().slice(0, MAX_NAME) || 'Sem título',
      prompt: item.prompt,
      kind: item.kind,
      ...(item.modelHint ? { modelHint: item.modelHint.slice(0, MAX_NAME) } : {}),
      ...(typeof item.cli === 'string' ? { cli: item.cli.slice(0, MAX_NAME) } : {}),
      triggers
    }
  }
}

/**
 * Cria a automatização local a partir do pacote. Ela entra desligada, com ids e
 * tokens novos; o modelo é o da dica, se existir aqui com o mesmo nome, ou o ativo.
 */
export function automationFromShared(
  shared: SharedAutomation,
  context: {
    providers: ProviderConfig[]
    flows: ModelFlow[]
    activeProviderId: string | null
    activeFlowId: string | null
    newId: () => string
  }
): Automation {
  const { providers, flows, activeProviderId, activeFlowId, newId } = context
  const cliAgent = shared.automation.cli ? parseCliChoice(shared.automation.cli) : null
  const cliModel = cliAgent && shared.automation.cli ? parseCliModel(shared.automation.cli) : null
  const hint = shared.automation.modelHint?.trim().toLowerCase()
  const flow = hint ? flows.find((item) => item.name.trim().toLowerCase() === hint) : undefined
  const provider = hint && !flow ? providers.find((item) => item.name.trim().toLowerCase() === hint) : undefined
  const now = Date.now()

  const triggers: AutomationTrigger[] = shared.automation.triggers.map((trigger) => {
    const created: AutomationTrigger = {
      id: newId(),
      kind: trigger.kind,
      label: trigger.label,
      ...(trigger.schedule ? { schedule: trigger.schedule, ...scheduleFields(trigger) } : {}),
      ...(trigger.source ? { source: trigger.source } : {}),
      ...(trigger.kind === 'hook' ? { token: newId().replace(/-/g, '') } : {}),
      createdAt: now
    }
    // o texto do agendamento é refeito aqui: o do pacote pode não bater com o horário
    return created.kind === 'schedule' ? { ...created, label: scheduleLabel(created) } : created
  })

  return {
    id: newId(),
    name: shared.automation.name,
    prompt: shared.automation.prompt,
    kind: shared.automation.kind,
    enabled: false,
    ...(cliAgent
      ? { cliAgent, cliModel, providerId: null, flowId: null }
      : {
          providerId: flow ? null : provider ? provider.id : activeFlowId ? null : activeProviderId,
          flowId: flow ? flow.id : provider ? null : activeFlowId
        }),
    triggers: triggers.length ? triggers : [{ id: newId(), kind: 'manual', label: 'Quando eu rodar', createdAt: now }],
    runs: []
  }
}

/** Nome de arquivo seguro para o JSON exportado. */
export function shareFileName(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${slug || 'automatizacao'}.osvacode.json`
}
