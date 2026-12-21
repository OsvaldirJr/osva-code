/**
 * Work Items (WI): o formato padrão que o OsvaCode entende, vindo de qualquer ferramenta
 * (Azure Boards, GitHub, ClickUp…) por um plugin que declara `"provides": ["workItems"]` e
 * implementa duas ferramentas MCP de nome fixo. Funções puras: rodam no main, na tela e nos testes.
 */

import type { PluginCapability } from './types'

/** Ferramenta MCP: itens ativos de uma pessoa (`{ pessoa? }`; ausente = dono do token). */
export const WORK_ITEMS_ACTIVE_TOOL = 'workitems_ativos'
/** Ferramenta MCP: um item pelo id (`{ id, repo? }`; `repo` = origin normalizado). */
export const WORK_ITEM_BY_ID_TOOL = 'workitem_por_id'

export interface WorkItem {
  /** id do plugin que trouxe o item (preenchido pelo app). */
  provider: string
  id: string
  title: string
  state: string
  assignee: string | null
  url: string
}

/** O que a conversa guarda e o aviso de presença leva. */
export interface WorkItemRef {
  provider: string
  id: string
  title: string
  url: string
  /** Veio do nome da branch (a escolha manual nunca tem este campo). */
  detected?: true
}

const MAX_TEXT = 300
const MAX_URL = 2048

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, max = MAX_TEXT): string | null {
  return typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null
}

function httpUrl(value: unknown): string | null {
  const url = text(value, MAX_URL)
  return url && /^https?:\/\//i.test(url) ? url : null
}

function toItem(raw: unknown, provider: string): WorkItem | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'number' ? String(raw.id) : text(raw.id)
  const title = text(raw.title)
  const url = httpUrl(raw.url)
  if (!id || !title || !url) return null
  return { provider, id, title, state: text(raw.state) ?? '', assignee: text(raw.assignee), url }
}

/**
 * Lê a resposta das ferramentas: `{ "items": [...] }` ou `{ "item": {...} | null }`.
 * Itens inválidos são descartados; resposta fora do formato devolve null.
 */
export function parseWorkItemsResult(raw: string, provider: string): WorkItem[] | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(data)) return null
  if (Array.isArray(data.items)) {
    return data.items.map((entry) => toItem(entry, provider)).filter((entry): entry is WorkItem => entry !== null)
  }
  if ('item' in data) {
    if (data.item === null) return []
    const single = toItem(data.item, provider)
    return single ? [single] : []
  }
  return null
}

/** Prefixos que só marcam "isto é um WI" e não são chave de projeto (WI-12, AB#12, US-12…). */
const MARKERS = new Set(['WI', 'AB', 'US', 'BUG', 'TASK', 'FEATURE', 'ISSUE', 'FIX', 'HOTFIX'])

/**
 * Ids prováveis no nome da branch, do mais específico para o mais genérico:
 * tarefa do ClickUp (`CU-86abc12`), chave estilo Jira (`PROJ-123`, que também tenta `123`) e
 * número inteiro de 1 a 7 dígitos separado por `/`, `-`, `_` ou `#` (`feature/1234-login`, `45-fix`).
 */
export function detectBranchCandidates(branch: string): string[] {
  const found: string[] = []
  const add = (value: string): void => {
    if (!found.includes(value)) found.push(value)
  }
  for (const match of branch.matchAll(/(?:^|[/_#-])(CU-[a-z0-9]+)(?=$|[/_-])/gi)) add(`CU-${match[1].slice(3)}`)
  for (const match of branch.matchAll(/(?:^|[/_])([A-Z][A-Z0-9]+)-(\d+)(?=$|[/_-])/g)) {
    if (MARKERS.has(match[1]) || match[1] === 'CU') continue
    add(`${match[1]}-${match[2]}`)
  }
  for (const match of branch.matchAll(/(?:^|[/_#-])(\d{1,7})(?=$|[/_-])/g)) add(match[1])
  return found
}

const CAPABILITIES: readonly PluginCapability[] = ['workItems']

function isCapability(value: unknown): value is PluginCapability {
  return CAPABILITIES.some((capability) => capability === value)
}

/** `provides` do plugin.json: só capacidades conhecidas, sem repetir. */
export function normalizeProvides(raw: unknown): PluginCapability[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter(isCapability))]
}

export function toWorkItemRef(item: WorkItem, detected = false): WorkItemRef {
  return { provider: item.provider, id: item.id, title: item.title, url: item.url, ...(detected ? { detected: true } : {}) }
}

export function isWorkItemRef(value: unknown): value is WorkItemRef {
  return (
    isRecord(value) &&
    text(value.provider) !== null &&
    text(value.id) !== null &&
    text(value.title) !== null &&
    httpUrl(value.url) !== null &&
    (value.detected === undefined || value.detected === true)
  )
}
