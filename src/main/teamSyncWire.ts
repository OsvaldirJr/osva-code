// Sessão ao vivo: aperto de mão cifrado entre participante e Host.
//
// 1. Host → {t:'challenge', c}               (em claro, 32 bytes aleatórios)
// 2. Participante → {t:'hello-enc', cn, nonce, box}  (hello cifrado com a chave da sala do convite)
// 3. Os dois derivam sessionKey(chaveDaSala, c, cn) e passam a trocar quadros {t:'enc'} com
//    sequência (canal do acesso remoto, src/shared/remoteCrypto.ts).

import nacl from 'tweetnacl'
import type { RawData } from 'ws'
import { createRemoteCrypto, fromBase64, toBase64, toBase64Url, type RemoteChannel } from '../shared/remoteCrypto'
import { isTeamSyncClientMsg, type TeamSyncClientMsg } from '../shared/teamSync'

export const teamCrypto = createRemoteCrypto(nacl)

export type HelloMsg = Extract<TeamSyncClientMsg, { t: 'hello' }>

export interface ChallengeFrame {
  t: 'challenge'
  c: string
}

export interface HelloFrame {
  t: 'hello-enc'
  cn: string
  nonce: string
  box: string
}

export interface EncFrame {
  t: 'enc'
  n: string
  b: string
}

export function newRoomKey(): { bytes: Uint8Array; text: string } {
  const bytes = teamCrypto.random(32)
  return { bytes, text: toBase64Url(bytes) }
}

export function decodeKey(text: string): Uint8Array {
  return fromBase64(text.replace(/-/g, '+').replace(/_/g, '/'))
}

export function parseFrame(data: RawData | string): unknown {
  try {
    const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : Buffer.concat(data)).toString('utf8')
    return JSON.parse(text)
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isEncFrame(value: unknown): value is EncFrame {
  return isRecord(value) && value.t === 'enc' && typeof value.n === 'string' && typeof value.b === 'string'
}

export function isChallengeFrame(value: unknown): value is ChallengeFrame {
  return isRecord(value) && value.t === 'challenge' && typeof value.c === 'string'
}

function isHelloFrame(value: unknown): value is HelloFrame {
  return (
    isRecord(value) &&
    value.t === 'hello-enc' &&
    typeof value.cn === 'string' &&
    typeof value.nonce === 'string' &&
    typeof value.box === 'string'
  )
}

export function makeChallenge(): { bytes: Uint8Array; frame: ChallengeFrame } {
  const bytes = teamCrypto.random(32)
  return { bytes, frame: { t: 'challenge', c: toBase64(bytes) } }
}

/** Participante: responde ao desafio com o hello cifrado e já devolve o canal da sessão. */
export function makeHello(key: Uint8Array, challenge: string, hello: HelloMsg): { frame: HelloFrame; channel: RemoteChannel } {
  const clientNonce = teamCrypto.random(32)
  const { nonce, box } = teamCrypto.sealJson(key, hello)
  const channel = teamCrypto.channel(teamCrypto.sessionKey(key, fromBase64(challenge), clientNonce))
  return { frame: { t: 'hello-enc', cn: toBase64(clientNonce), nonce, box }, channel }
}

/** Host: abre o hello; null se a chave estiver errada ou a mensagem for inválida. */
export function acceptHello(key: Uint8Array, challenge: Uint8Array, raw: unknown): { hello: HelloMsg; channel: RemoteChannel } | null {
  if (!isHelloFrame(raw)) return null
  const opened = teamCrypto.openJson<unknown>(key, raw.nonce, raw.box)
  if (!isTeamSyncClientMsg(opened) || opened.t !== 'hello') return null
  let clientNonce: Uint8Array
  try {
    clientNonce = fromBase64(raw.cn)
  } catch {
    return null
  }
  if (clientNonce.length !== 32) return null
  return { hello: opened, channel: teamCrypto.channel(teamCrypto.sessionKey(key, challenge, clientNonce)) }
}
