/**
 * Sessão ao vivo em equipe (Live Team Sync): tipos do protocolo e funções puras.
 *
 * O Host roda o projeto numa worktree de integração e recebe dos participantes, já validados,
 * os arquivos alterados. Este arquivo roda no main e no renderer: nada de imports do Node.
 * O desenho está em docs/superpowers/specs/2026-12-16-live-team-sync-design.md.
 */

import { fromBase64, toBase64Url, utf8Decode, utf8Encode } from './remoteCrypto'
import type { TeamPeer } from './teamPresence'
import type { TeamChatEvent } from './teamSyncFeed'

export const TEAM_SYNC_MAX_FILES = 200
export const TEAM_SYNC_MAX_BYTES = 8 * 1024 * 1024
export const TEAM_SYNC_WS_PATH = '/team-sync'
export const TEAM_SYNC_DEFAULT_PORT = 47821
/** Projeto sem typecheck/lint/test: o automático não envia e o manual pede confirmação. */
export const TEAM_SYNC_NO_GATE =
  'Este projeto não tem typecheck, lint nem test no package.json: o envio vai sem checagem.'
export const TEAM_SYNC_BASE_MISMATCH =
  'Seu commit é diferente do Host. Atualize a branch (git pull) e entre de novo.'

const INVITE_PREFIX = 'osvacode-team:'

export type MemberStatus = 'coding' | 'validating' | 'synced' | 'blocked' | 'offline'
const MEMBER_STATUSES: readonly MemberStatus[] = ['coding', 'validating', 'synced', 'blocked', 'offline']

export type SyncEncoding = 'utf8' | 'base64'

/** Um arquivo do envio. content null = apagado; baseHash null = não existia no commit base. */
export interface SyncFile {
  path: string
  baseHash: string | null
  content: string | null
  encoding: SyncEncoding
}

export interface SyncAuthor {
  code: string
  name: string
}

export interface SyncBatch {
  id: string
  author: SyncAuthor
  baseCommit: string
  files: SyncFile[]
  createdAt: string
}

export interface PresenceEntry {
  code: string
  name: string
  status: MemberStatus
  files: string[]
  lastSyncAt: string | null
}

export interface TeamSyncInvite {
  v: 1
  sessionId: string
  urls: string[]
  /** Chave da sala: 32 bytes em base64url. */
  key: string
  baseCommit: string
  branch: string | null
}

export type BatchResultKind = 'applied' | 'pending' | 'conflict' | 'rejected'
const BATCH_RESULTS: readonly BatchResultKind[] = ['applied', 'pending', 'conflict', 'rejected']

export type TeamSyncClientMsg =
  | { t: 'hello'; code: string; name: string; baseCommit: string }
  | { t: 'presence'; status: MemberStatus; files: string[] }
  | { t: 'batch'; batch: SyncBatch }

export type TeamSyncHostMsg =
  | { t: 'welcome'; previewUrl: string | null; presence: PresenceEntry[] }
  | { t: 'denied'; reason: string }
  | { t: 'presence'; presence: PresenceEntry[] }
  | { t: 'preview'; url: string | null }
  | { t: 'batch-result'; id: string; result: BatchResultKind; message: string }
  /** O Host reverteu um envio deste participante: esses arquivos voltam a ser enviados. */
  | { t: 'reverted'; id: string; paths: string[] }

/** Um envio aplicado no Host, com o conteúdo anterior de cada arquivo para reverter. */
export interface SyncHistoryEntry {
  batchId: string
  author: SyncAuthor
  appliedAt: string
  files: { path: string; previous: string | null; encoding: SyncEncoding }[]
  reverted: boolean
}

export interface TeamSyncHostState {
  running: boolean
  sessionId: string | null
  invite: string | null
  lanUrls: string[]
  tunnelUrl: string | null
  previewUrl: string | null
  worktree: string | null
  /** Pasta em que o Host programa (de onde saem os envios dele). */
  folder: string | null
  presence: PresenceEntry[]
  history: SyncHistoryEntry[]
  pending: SyncBatch[]
  devLog: string[]
}

export interface TeamSyncGateState {
  running: boolean
  failed: string | null
  output: string
}

export interface TeamSyncClientState {
  connected: boolean
  status: 'connecting' | 'connected' | 'offline' | 'denied'
  message: string | null
  previewUrl: string | null
  presence: PresenceEntry[]
  myStatus: MemberStatus
  gate: TeamSyncGateState | null
  lastResult: { result: BatchResultKind; message: string } | null
  autoSync: boolean
  folder: string | null
}

export interface TeamSyncState {
  host: TeamSyncHostState | null
  client: TeamSyncClientState | null
  /** Colegas da Equipe no mesmo projeto da conversa em foco. */
  peers: TeamPeer[]
  /** Todos os colegas da Equipe online (qualquer projeto), com o WI de cada um. */
  team: TeamPeer[]
  /** Acontecimentos para o chat (cartões efêmeros). */
  events: TeamChatEvent[]
}

// ---------------------------------------------------------------------------
// Convite
// ---------------------------------------------------------------------------

export function encodeInvite(invite: TeamSyncInvite): string {
  return INVITE_PREFIX + toBase64Url(utf8Encode(JSON.stringify(invite)))
}

export function decodeInvite(text: string): TeamSyncInvite | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith(INVITE_PREFIX)) return null
  const body = trimmed.slice(INVITE_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/')
  let parsed: unknown
  try {
    parsed = JSON.parse(utf8Decode(fromBase64(body)))
  } catch {
    return null
  }
  return isInvite(parsed) ? parsed : null
}

function isInvite(value: unknown): value is TeamSyncInvite {
  if (!isRecord(value)) return false
  return (
    value.v === 1 &&
    typeof value.sessionId === 'string' &&
    isStringArray(value.urls) &&
    value.urls.length > 0 &&
    typeof value.key === 'string' &&
    typeof value.baseCommit === 'string' &&
    (value.branch === null || typeof value.branch === 'string')
  )
}

// ---------------------------------------------------------------------------
// Regras
// ---------------------------------------------------------------------------

const LOCKFILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'npm-shrinkwrap.json'])

function pathNeedsApproval(path: string): boolean {
  const normalized = path.replace(/\\/g, '/')
  const parts = normalized.split('/')
  const name = parts[parts.length - 1] ?? ''
  if (name === 'package.json' || name === '.npmrc' || LOCKFILES.has(name)) return true
  if (/^tsconfig.*\.json$/.test(name)) return true
  if (/\.config\.(js|ts|mjs|cjs|mts|cts)$/.test(name)) return true
  return parts.slice(0, -1).includes('scripts')
}

/** Envio que pode rodar código na máquina do Host (dependências, build, scripts) espera aprovação. */
export function needsHostApproval(paths: string[]): boolean {
  return paths.some(pathNeedsApproval)
}

/** Arquivo → nomes de quem está mexendo nele, só quando há duas ou mais pessoas. */
export function overlappingFiles(presence: PresenceEntry[]): Map<string, string[]> {
  const byFile = new Map<string, string[]>()
  for (const entry of presence) {
    for (const file of entry.files) {
      const names = byFile.get(file) ?? []
      names.push(entry.name)
      byFile.set(file, names)
    }
  }
  for (const [file, names] of byFile) {
    if (names.length < 2) byFile.delete(file)
  }
  return byFile
}

// ---------------------------------------------------------------------------
// Validação das mensagens
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isMemberStatus(value: unknown): value is MemberStatus {
  return typeof value === 'string' && MEMBER_STATUSES.some((status) => status === value)
}

function isSyncFile(value: unknown): value is SyncFile {
  if (!isRecord(value)) return false
  return (
    typeof value.path === 'string' &&
    (value.baseHash === null || typeof value.baseHash === 'string') &&
    (value.content === null || typeof value.content === 'string') &&
    (value.encoding === 'utf8' || value.encoding === 'base64')
  )
}

function isAuthor(value: unknown): value is SyncAuthor {
  return isRecord(value) && typeof value.code === 'string' && typeof value.name === 'string'
}

export function isSyncBatch(value: unknown): value is SyncBatch {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    isAuthor(value.author) &&
    typeof value.baseCommit === 'string' &&
    Array.isArray(value.files) &&
    value.files.every(isSyncFile) &&
    typeof value.createdAt === 'string'
  )
}

function isPresenceEntry(value: unknown): value is PresenceEntry {
  if (!isRecord(value)) return false
  return (
    typeof value.code === 'string' &&
    typeof value.name === 'string' &&
    isMemberStatus(value.status) &&
    isStringArray(value.files) &&
    (value.lastSyncAt === null || typeof value.lastSyncAt === 'string')
  )
}

function isPresenceList(value: unknown): value is PresenceEntry[] {
  return Array.isArray(value) && value.every(isPresenceEntry)
}

export function isTeamSyncClientMsg(value: unknown): value is TeamSyncClientMsg {
  if (!isRecord(value)) return false
  switch (value.t) {
    case 'hello':
      return typeof value.code === 'string' && typeof value.name === 'string' && typeof value.baseCommit === 'string'
    case 'presence':
      return isMemberStatus(value.status) && isStringArray(value.files)
    case 'batch':
      return isSyncBatch(value.batch)
    default:
      return false
  }
}

export function isTeamSyncHostMsg(value: unknown): value is TeamSyncHostMsg {
  if (!isRecord(value)) return false
  switch (value.t) {
    case 'welcome':
      return (value.previewUrl === null || typeof value.previewUrl === 'string') && isPresenceList(value.presence)
    case 'denied':
      return typeof value.reason === 'string'
    case 'presence':
      return isPresenceList(value.presence)
    case 'preview':
      return value.url === null || typeof value.url === 'string'
    case 'batch-result':
      return (
        typeof value.id === 'string' &&
        typeof value.message === 'string' &&
        typeof value.result === 'string' &&
        BATCH_RESULTS.some((kind) => kind === value.result)
      )
    case 'reverted':
      return typeof value.id === 'string' && isStringArray(value.paths)
    default:
      return false
  }
}
