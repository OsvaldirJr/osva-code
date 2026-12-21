/**
 * Presença da equipe pelo relay: o recado que cada OsvaCode manda a cada colega, cifrado com
 * nacl.box só para ele, dizendo em que projeto está e se está servindo o projeto para o time.
 * O relay só entrega a caixa (relay/team.js). Funções puras: rodam no main e nos testes.
 */

import nacl from 'tweetnacl'
import { fromBase64, toBase64, utf8Decode, utf8Encode } from './remoteCrypto'
import { isWorkItemRef, type WorkItemRef } from './workItems'
import { isWatchInvite, type WatchInvite } from './teamWatch'

export interface PresenceServing {
  /** Convite da sessão ao vivo (osvacode-team:…), só para quem recebe o recado. */
  invite: string
  previewUrl: string | null
}

/** Colega da Equipe online, com o projeto que está aberto no app dele. */
export interface TeamPeer {
  code: string
  name: string
  project: string
  repo: string
  branch: string | null
  head: string
  serving: PresenceServing | null
  /** Work Item da conversa aberta no app do colega. */
  workItem: WorkItemRef | null
  /** Sessão que o colega está compartilhando comigo (só vem se eu fui escolhido). */
  watch: WatchInvite | null
  at: string
}

export interface PresenceNote {
  v: 1
  name: string
  /** projectId do origin; vazio = sem projeto em foco. */
  project: string
  /** origin normalizado, para mostrar (ex.: github.com/ana/loja). */
  repo: string
  branch: string | null
  head: string
  serving: PresenceServing | null
  /** WI da conversa aberta (opcional: apps antigos não mandam). */
  workItem?: WorkItemRef | null
  /** Convite para assistir à sessão compartilhada (opcional; só no aviso de quem foi escolhido). */
  watch?: WatchInvite | null
  at: string
}

/**
 * Endereço do origin em forma comparável: sem esquema, usuário, porta, ".git" e barra final, em
 * minúsculas. git@host:dono/repo e https://host/dono/repo dão o mesmo resultado.
 */
export function normalizeRemote(url: string): string | null {
  let text = url.trim().replace(/\\/g, '/')
  if (!text) return null
  const drive = /^[a-zA-Z]:\//.test(text)
  if (!drive) {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?(\/.*)?$/i.exec(text)
    const scp = /^(?:[^@/]+@)?([^/:]+):(?!\/)(.*)$/.exec(text)
    if (withScheme) text = `${withScheme[1]}${withScheme[2] ?? ''}`
    else if (scp) text = `${scp[1]}/${scp[2]}`
  }
  text = text
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
    .toLowerCase()
  return text || null
}

function hex(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0')
  return out
}

/** Identificador do projeto: 16 bytes do SHA-512 do origin normalizado, em hex. */
export function projectId(remoteUrl: string): string | null {
  const normalized = normalizeRemote(remoteUrl)
  return normalized ? hex(nacl.hash(utf8Encode(normalized)).subarray(0, 16)) : null
}

export function sealNote(note: PresenceNote, theirPub: Uint8Array, mySecret: Uint8Array): { nonce: string; box: string } {
  const nonce = nacl.randomBytes(nacl.box.nonceLength)
  const box = nacl.box(utf8Encode(JSON.stringify(note)), nonce, theirPub, mySecret)
  return { nonce: toBase64(nonce), box: toBase64(box) }
}

export function openNote(nonce: string, box: string, theirPub: Uint8Array, mySecret: Uint8Array): PresenceNote | null {
  try {
    const opened = nacl.box.open(fromBase64(box), fromBase64(nonce), theirPub, mySecret)
    if (!opened) return null
    const parsed: unknown = JSON.parse(utf8Decode(opened))
    return isPresenceNote(parsed) ? parsed : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isServing(value: unknown): value is PresenceServing | null {
  if (value === null) return true
  return (
    isRecord(value) &&
    typeof value.invite === 'string' &&
    value.invite.length > 0 &&
    (value.previewUrl === null || typeof value.previewUrl === 'string')
  )
}

export function isPresenceNote(value: unknown): value is PresenceNote {
  if (!isRecord(value)) return false
  return (
    value.v === 1 &&
    typeof value.name === 'string' &&
    typeof value.project === 'string' &&
    typeof value.repo === 'string' &&
    (value.branch === null || typeof value.branch === 'string') &&
    typeof value.head === 'string' &&
    isServing(value.serving) &&
    (value.workItem === undefined || value.workItem === null || isWorkItemRef(value.workItem)) &&
    (value.watch === undefined || value.watch === null || isWatchInvite(value.watch)) &&
    typeof value.at === 'string'
  )
}
