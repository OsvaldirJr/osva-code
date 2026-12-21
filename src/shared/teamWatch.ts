/**
 * Sessão compartilhada só leitura: o que vai dentro de cada caixa cifrada pelo canal /watch do
 * relay (relay/watch.js). Só mensagens e resumos das ferramentas, no formato RemoteMessage do
 * espelho do celular, sem o id de aprovação. Funções puras: rodam no main e nos testes.
 */

import nacl from 'tweetnacl'
import type { RemoteMessage } from './remote'
import { fromBase64, toBase64, utf8Decode, utf8Encode } from './remoteCrypto'
import { isWorkItemRef, type WorkItemRef } from './workItems'

export const WATCH_MAX_MESSAGES = 150
export const WATCH_MAX_TEXT = 20_000
/** JSON do snapshot: cifra + base64 aumentam ~1/3 e o quadro do relay vai até 256 KB. */
export const WATCH_SNAPSHOT_MAX_BYTES = 150 * 1024
export const WATCH_DURATIONS_MIN = [30, 60, 240] as const
export const WATCH_DEFAULT_MIN = 60

/** Convite que vai no aviso de presença, só para os colegas escolhidos e confirmados. */
export interface WatchInvite {
  room: string
  title: string
  expiresAt: string
}

export type WatchOp =
  | { op: 'upsert'; message: RemoteMessage }
  | { op: 'append'; id: string; text: string }
  | { op: 'remove'; id: string }

export interface WatchSnapshot {
  t: 'snapshot'
  seq: number
  title: string
  workItem: WorkItemRef | null
  expiresAt: string
  running: boolean
  messages: RemoteMessage[]
}

export type WatchEndReason = 'revoked' | 'expired' | 'stopped'

export type WatchHostFrame =
  | WatchSnapshot
  | { t: 'patch'; seq: number; running: boolean; ops: WatchOp[] }
  | { t: 'end'; reason: WatchEndReason }

/** Tudo o que o espectador pode pedir. Qualquer outra coisa é descartada. */
export type WatchViewerFrame = { t: 'resync' } | { t: 'bye' }

// ---------------------------------------------------------------------------
// Mensagens

/** O espectador nunca recebe o id de aprovação de ferramenta. */
export function stripPermission(message: RemoteMessage): RemoteMessage {
  if (message.kind !== 'tool' || message.permissionId === undefined) return message
  const { permissionId: _hidden, ...rest } = message
  return rest
}

function clip(text: string): string {
  return text.length > WATCH_MAX_TEXT ? `${text.slice(0, WATCH_MAX_TEXT)}…` : text
}

function clipMessage(message: RemoteMessage): RemoteMessage {
  switch (message.kind) {
    case 'user':
    case 'assistant':
    case 'error':
      return { ...message, content: clip(message.content) }
    case 'tool':
      return {
        ...message,
        explanation: clip(message.explanation),
        ...(message.summary !== undefined ? { summary: clip(message.summary) } : {})
      }
    case 'compact':
      return { ...message, summary: clip(message.summary) }
    case 'agent':
      return message.summary !== undefined ? { ...message, summary: clip(message.summary) } : message
  }
}

/** Prepara a lista que vai ao espectador: últimas 150, sem aprovação, textos cortados. */
export function watchMessages(messages: RemoteMessage[]): RemoteMessage[] {
  return messages.slice(-WATCH_MAX_MESSAGES).map((message) => clipMessage(stripPermission(message)))
}

function bytes(value: unknown): number {
  return utf8Encode(JSON.stringify(value)).length
}

export function buildSnapshot(input: Omit<WatchSnapshot, 't'>): WatchSnapshot {
  const snapshot: WatchSnapshot = { t: 'snapshot', ...input, messages: watchMessages(input.messages) }
  // grande demais: tira as mais antigas até caber
  while (snapshot.messages.length > 1 && bytes(snapshot) > WATCH_SNAPSHOT_MAX_BYTES) {
    const drop = Math.max(1, Math.ceil(snapshot.messages.length / 10))
    snapshot.messages = snapshot.messages.slice(drop)
  }
  return snapshot
}

function contentOf(message: RemoteMessage): string | null {
  return message.kind === 'user' || message.kind === 'assistant' || message.kind === 'error' ? message.content : null
}

/** Mesma mensagem, só com mais texto no fim? Devolve o pedaço novo. */
function appended(prev: RemoteMessage, next: RemoteMessage): string | null {
  const before = contentOf(prev)
  const after = contentOf(next)
  if (before === null || after === null || prev.kind !== next.kind || !after.startsWith(before)) return null
  return JSON.stringify({ ...next, content: before }) === JSON.stringify(prev) ? after.slice(before.length) : null
}

/**
 * Operações que levam `prev` a `next`. Devolve null quando a ordem mudou de um jeito que as
 * operações não reproduzem (aí vai um snapshot).
 */
export function diffMessages(prev: RemoteMessage[], next: RemoteMessage[]): WatchOp[] | null {
  const before = new Map(prev.map((message) => [message.id, message]))
  const after = new Set(next.map((message) => message.id))
  const kept = next.filter((message) => before.has(message.id)).map((message) => message.id)
  const keptBefore = prev.filter((message) => after.has(message.id)).map((message) => message.id)
  if (kept.join('\n') !== keptBefore.join('\n')) return null
  // mensagem nova só no fim: applyOps acrescenta as novas depois das que já existem
  let sawNew = false
  for (const message of next) {
    if (!before.has(message.id)) sawNew = true
    else if (sawNew) return null
  }
  const ops: WatchOp[] = prev.filter((message) => !after.has(message.id)).map((message) => ({ op: 'remove', id: message.id }))
  for (const message of next) {
    const old = before.get(message.id)
    if (old && JSON.stringify(old) === JSON.stringify(message)) continue
    const text = old ? appended(old, message) : null
    ops.push(text !== null ? { op: 'append', id: message.id, text } : { op: 'upsert', message })
  }
  return ops
}

export function applyOps(messages: RemoteMessage[], ops: WatchOp[]): RemoteMessage[] {
  let list = [...messages]
  for (const op of ops) {
    if (op.op === 'remove') list = list.filter((message) => message.id !== op.id)
    else if (op.op === 'upsert') {
      const index = list.findIndex((message) => message.id === op.message.id)
      if (index >= 0) list[index] = op.message
      else list.push(op.message)
    } else {
      list = list.map((message) => {
        if (message.id !== op.id) return message
        if (message.kind === 'user' || message.kind === 'assistant' || message.kind === 'error') {
          return { ...message, content: message.content + op.text }
        }
        return message
      })
    }
  }
  return list.slice(-WATCH_MAX_MESSAGES)
}

// ---------------------------------------------------------------------------
// Validação (o que chega de fora nunca é confiável)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const optionalString = (value: unknown): boolean => value === undefined || typeof value === 'string'

export function isRemoteMessage(value: unknown): value is RemoteMessage {
  if (!isRecord(value) || typeof value.id !== 'string') return false
  switch (value.kind) {
    case 'user':
      return typeof value.content === 'string' && typeof value.images === 'number'
    case 'assistant':
      return typeof value.content === 'string' && typeof value.streaming === 'boolean'
    case 'error':
      return typeof value.content === 'string'
    case 'tool':
      return (
        typeof value.toolName === 'string' &&
        typeof value.serverName === 'string' &&
        typeof value.explanation === 'string' &&
        ['awaiting', 'running', 'ok', 'error', 'denied'].includes(String(value.status)) &&
        optionalString(value.summary)
      )
    case 'compact':
      return typeof value.summary === 'string'
    case 'agent':
      return (
        typeof value.name === 'string' &&
        typeof value.role === 'string' &&
        ['running', 'ok', 'error'].includes(String(value.status)) &&
        optionalString(value.summary)
      )
    default:
      return false
  }
}

function isOp(value: unknown): value is WatchOp {
  if (!isRecord(value)) return false
  if (value.op === 'upsert') return isRemoteMessage(value.message)
  if (value.op === 'append') return typeof value.id === 'string' && typeof value.text === 'string'
  if (value.op === 'remove') return typeof value.id === 'string'
  return false
}

export function isWatchHostFrame(value: unknown): value is WatchHostFrame {
  if (!isRecord(value)) return false
  if (value.t === 'end') return value.reason === 'revoked' || value.reason === 'expired' || value.reason === 'stopped'
  if (value.t === 'patch') {
    return Number.isInteger(value.seq) && typeof value.running === 'boolean' && Array.isArray(value.ops) && value.ops.every(isOp)
  }
  if (value.t === 'snapshot') {
    return (
      Number.isInteger(value.seq) &&
      typeof value.title === 'string' &&
      (value.workItem === null || isWorkItemRef(value.workItem)) &&
      typeof value.expiresAt === 'string' &&
      typeof value.running === 'boolean' &&
      Array.isArray(value.messages) &&
      value.messages.every(isRemoteMessage)
    )
  }
  return false
}

export function isWatchInvite(value: unknown): value is WatchInvite {
  return (
    isRecord(value) &&
    typeof value.room === 'string' &&
    /^[A-Za-z0-9_-]{16,64}$/.test(value.room) &&
    typeof value.title === 'string' &&
    value.title.length <= 300 &&
    typeof value.expiresAt === 'string' &&
    !Number.isNaN(Date.parse(value.expiresAt))
  )
}

// ---------------------------------------------------------------------------
// Cifra (nacl.box entre as chaves guardadas dos dois colegas)

export function sealFrame(frame: unknown, theirPub: Uint8Array, mySecret: Uint8Array): { nonce: string; box: string } {
  const nonce = nacl.randomBytes(nacl.box.nonceLength)
  const box = nacl.box(utf8Encode(JSON.stringify(frame)), nonce, theirPub, mySecret)
  return { nonce: toBase64(nonce), box: toBase64(box) }
}

function openJson(nonce: string, box: string, theirPub: Uint8Array, mySecret: Uint8Array): unknown {
  try {
    const opened = nacl.box.open(fromBase64(box), fromBase64(nonce), theirPub, mySecret)
    return opened ? JSON.parse(utf8Decode(opened)) : null
  } catch {
    return null
  }
}

/** Lado do espectador: quadro do host, validado. */
export function openHostFrame(nonce: string, box: string, theirPub: Uint8Array, mySecret: Uint8Array): WatchHostFrame | null {
  const data = openJson(nonce, box, theirPub, mySecret)
  return isWatchHostFrame(data) ? data : null
}

/** Lado do host: só `resync` e `bye` passam; o resto (mensagem, aprovação, terminal…) é descartado. */
export function openViewerUp(nonce: string, box: string, theirPub: Uint8Array, mySecret: Uint8Array): WatchViewerFrame | null {
  const data = openJson(nonce, box, theirPub, mySecret)
  if (!isRecord(data) || Object.keys(data).length !== 1) return null
  if (data.t === 'resync') return { t: 'resync' }
  if (data.t === 'bye') return { t: 'bye' }
  return null
}

// ---------------------------------------------------------------------------
// Estado mostrado na tela

export interface WatchPerson {
  code: string
  name: string
}

/** Quem compartilha: a conversa, o prazo, quem pode e quem está assistindo agora. */
export interface WatchHostState {
  conversationId: string
  title: string
  expiresAt: string
  allowed: WatchPerson[]
  viewers: WatchPerson[]
}

/** Quem assiste: a sessão do colega, só leitura. */
export interface WatchViewerState {
  peerCode: string
  name: string
  title: string
  workItem: WorkItemRef | null
  expiresAt: string
  running: boolean
  messages: RemoteMessage[]
  status: 'connecting' | 'live' | 'ended'
  endedText: string | null
}

export interface TeamWatchState {
  host: WatchHostState | null
  viewer: WatchViewerState | null
}

/** Endereço do canal /watch a partir do relay da equipe. */
export function relayWatchUrl(base: string): string {
  return `${base.replace(/\/+$/, '').replace(/^http/, 'ws')}/watch`
}
