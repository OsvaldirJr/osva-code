// Criptografia do acesso remoto, igual no host (Electron) e no app (React Native).
// Não importa nada: quem usa passa o `tweetnacl` (nacl) na criação. Assim o app mobile
// importa este arquivo direto, sem Buffer, TextEncoder ou módulos do Node.

import type { RemotePairingPayload } from './remote'
import {
  RELAY_PATH_CONNECT,
  REMOTE_PAIR_URL_PREFIX,
  REMOTE_PROTOCOL_VERSION,
  REMOTE_TOKEN_OFFER_ID
} from './remote'

/** O pedaço do tweetnacl que usamos. */
export interface NaclLike {
  randomBytes: (length: number) => Uint8Array
  secretbox: {
    (message: Uint8Array, nonce: Uint8Array, key: Uint8Array): Uint8Array
    open: (box: Uint8Array, nonce: Uint8Array, key: Uint8Array) => Uint8Array | null
    nonceLength: number
    keyLength: number
  }
  hash: (message: Uint8Array) => Uint8Array
}

// ---------------------------------------------------------------------------
// base64 e UTF-8 sem depender do ambiente
// ---------------------------------------------------------------------------

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const LOOKUP: Record<string, number> = {}
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET[i]] = i
LOOKUP['-'] = 62
LOOKUP['_'] = 63

export function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    const n = (a << 16) | (b << 8) | c
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63]
    out += i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '='
    out += i + 2 < bytes.length ? ALPHABET[n & 63] : '='
  }
  return out
}

/** Aceita base64 padrão ou base64url, com ou sem '='. Lança erro se tiver caractere inválido. */
export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let buffer = 0
  let bits = 0
  let index = 0
  for (const char of clean) {
    const value = LOOKUP[char]
    if (value === undefined) throw new Error('base64 inválido')
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[index++] = (buffer >> bits) & 0xff
    }
  }
  return out.subarray(0, index)
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function utf8Encode(text: string): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
        i++
      }
    }
    if (code < 0x80) out.push(code)
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63))
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
    else
      out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
  }
  return Uint8Array.from(out)
}

export function utf8Decode(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  while (i < bytes.length) {
    const a = bytes[i++]
    let code: number
    if (a < 0x80) code = a
    else if (a >= 0xf0) code = ((a & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)
    else if (a >= 0xe0) code = ((a & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)
    else code = ((a & 31) << 6) | (bytes[i++] & 63)
    if (code > 0xffff) {
      code -= 0x10000
      out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 1023))
    } else {
      out += String.fromCharCode(code)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Link do QR
// ---------------------------------------------------------------------------

export function encodePairingLink(payload: RemotePairingPayload): string {
  return REMOTE_PAIR_URL_PREFIX + toBase64Url(utf8Encode(JSON.stringify(payload)))
}

/** Lê o link do QR (ou só o trecho depois de p=). Null se não for um link do OsvaCode. */
export function decodePairingLink(link: string): RemotePairingPayload | null {
  const trimmed = link.trim()
  const raw = trimmed.startsWith(REMOTE_PAIR_URL_PREFIX) ? trimmed.slice(REMOTE_PAIR_URL_PREFIX.length) : trimmed
  try {
    const parsed = JSON.parse(utf8Decode(fromBase64(raw))) as Partial<RemotePairingPayload>
    if (
      typeof parsed.v !== 'number' ||
      typeof parsed.offerId !== 'string' ||
      typeof parsed.key !== 'string' ||
      !Array.isArray(parsed.urls) ||
      typeof parsed.expiresAt !== 'number'
    ) {
      return null
    }
    return {
      v: parsed.v,
      host: typeof parsed.host === 'string' ? parsed.host : 'Computador',
      urls: parsed.urls.filter((url): url is string => typeof url === 'string'),
      offerId: parsed.offerId,
      key: parsed.key,
      expiresAt: parsed.expiresAt
    }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Código de acesso pelo relay: ID do computador (9 dígitos) + token (16 caracteres)
// ---------------------------------------------------------------------------

export const RELAY_HOST_ID_DIGITS = 9
export const ACCESS_TOKEN_LENGTH = 16
/** Base32 de Crockford: sem I, L, O e U, para não confundir na hora de digitar. */
const TOKEN_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/**
 * ID novo do computador: 9 dígitos, o primeiro diferente de zero. Não é segredo (é o
 * "endereço" no relay); a proteção fica no token e no segredo de registro.
 */
export function generateHostId(random: (length: number) => Uint8Array): string {
  const bytes = random(RELAY_HOST_ID_DIGITS * 2)
  let id = ''
  for (let i = 0; i < RELAY_HOST_ID_DIGITS; i++) {
    const value = (bytes[i * 2] << 8) | bytes[i * 2 + 1]
    id += i === 0 ? String(1 + (value % 9)) : String(value % 10)
  }
  return id
}

/** Token novo: 16 caracteres de base32 = 80 bits aleatórios. */
export function generateAccessToken(random: (length: number) => Uint8Array): string {
  const bytes = random(10)
  let bits = 0
  let buffer = 0
  let out = ''
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += TOKEN_ALPHABET[(buffer >> bits) & 31]
    }
  }
  return out
}

/** Token como a pessoa digitou: maiúsculas, sem separadores, letras parecidas trocadas. */
export function normalizeAccessToken(text: string): string {
  return text
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

export function formatHostId(id: string): string {
  return id.replace(/(\d{3})(?=\d)/g, '$1 ')
}

export function formatAccessToken(token: string): string {
  return token.replace(/(.{4})(?=.)/g, '$1-')
}

/** Código completo para passar a alguém: "482 915 337 · K7MQ-3XZP-9TRA-B2WD". */
export function formatAccessCode(hostId: string, token: string): string {
  return `${formatHostId(hostId)} · ${formatAccessToken(token)}`
}

/** Lê o código digitado (com ou sem espaços, traços e pontos). Null se não for um código. */
export function parseAccessCode(text: string): { hostId: string; token: string } | null {
  const clean = normalizeAccessToken(text)
  if (clean.length !== RELAY_HOST_ID_DIGITS + ACCESS_TOKEN_LENGTH) return null
  const hostId = clean.slice(0, RELAY_HOST_ID_DIGITS)
  const token = clean.slice(RELAY_HOST_ID_DIGITS)
  if (!/^[1-9]\d{8}$/.test(hostId)) return null
  if ([...token].some((char) => !TOKEN_ALPHABET.includes(char))) return null
  return { hostId, token }
}

/**
 * Endereço do relay como a pessoa digitou → wss://… sem barra no fim. Sem esquema vira wss.
 * Null se não der para entender.
 */
export function normalizeRelayUrl(text: string): string | null {
  let value = text.trim().replace(/\/+$/, '')
  if (!value) return null
  if (/^https:\/\//i.test(value)) value = `wss://${value.slice(8)}`
  else if (/^http:\/\//i.test(value)) value = `ws://${value.slice(7)}`
  else if (!/^wss?:\/\//i.test(value)) value = `wss://${value}`
  try {
    const url = new URL(value)
    if (!url.hostname) return null
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

/**
 * Endereço de acesso a um computador pelo relay. Vai para os aparelhos pareados, que não
 * precisam do código da assinatura: ele fica só neste computador.
 */
export function relayConnectUrl(relayUrl: string, hostId: string): string {
  const base = relayUrl.replace(/\/+$/, '').replace(/\/OSVA-[0-9A-Z-]+$/i, '')
  return `${base}${RELAY_PATH_CONNECT}?id=${encodeURIComponent(hostId)}`
}

/** Monta o pareamento por código: mesmo fluxo do QR, com a chave derivada do token. */
export function accessCodePairing(
  crypto: RemoteCrypto,
  relayUrl: string,
  code: { hostId: string; token: string }
): RemotePairingPayload {
  return {
    v: REMOTE_PROTOCOL_VERSION,
    host: `computador ${formatHostId(code.hostId)}`,
    urls: [relayConnectUrl(relayUrl, code.hostId)],
    offerId: REMOTE_TOKEN_OFFER_ID,
    key: toBase64(crypto.tokenKey(code.token)),
    // o token não vence; o prazo só limita esta tentativa
    expiresAt: Date.now() + 5 * 60_000
  }
}

// ---------------------------------------------------------------------------
// Caixas cifradas
// ---------------------------------------------------------------------------

export interface RemoteCrypto {
  random: (length: number) => Uint8Array
  /** Cifra um objeto JSON com nonce novo. */
  sealJson: (key: Uint8Array, value: unknown) => { nonce: string; box: string }
  /** Decifra; null se a chave estiver errada ou o conteúdo adulterado. */
  openJson: <T>(key: Uint8Array, nonce: string, box: string) => T | null
  /** Chave da sessão: primeiros 32 bytes de SHA-512(deviceKey ‖ challenge ‖ clientNonce). */
  sessionKey: (deviceKey: Uint8Array, challenge: Uint8Array, clientNonce: Uint8Array) => Uint8Array
  /** Canal com sequência: cada `seal` usa s = 1, 2, 3...; `open` exige a próxima sequência. */
  channel: (key: Uint8Array) => RemoteChannel
  /** Chave de pareamento do token de acesso: primeiros 32 bytes de SHA-512("osvacode-token-v1:" ‖ token). */
  tokenKey: (token: string) => Uint8Array
}

export interface RemoteChannel {
  seal: (message: unknown) => { t: 'enc'; n: string; b: string }
  /** Lança erro se o quadro não decifrar ou vier fora de ordem (repetido ou pulado). */
  open: <T>(frame: { n: string; b: string }) => T
}

export function createRemoteCrypto(nacl: NaclLike): RemoteCrypto {
  const sealJson = (key: Uint8Array, value: unknown): { nonce: string; box: string } => {
    const nonce = nacl.randomBytes(nacl.secretbox.nonceLength)
    const box = nacl.secretbox(utf8Encode(JSON.stringify(value)), nonce, key)
    return { nonce: toBase64(nonce), box: toBase64(box) }
  }

  const openJson = <T>(key: Uint8Array, nonce: string, box: string): T | null => {
    try {
      const opened = nacl.secretbox.open(fromBase64(box), fromBase64(nonce), key)
      if (!opened) return null
      return JSON.parse(utf8Decode(opened)) as T
    } catch {
      return null
    }
  }

  return {
    random: (length) => nacl.randomBytes(length),
    sealJson,
    openJson,
    sessionKey: (deviceKey, challenge, clientNonce) => {
      const joined = new Uint8Array(deviceKey.length + challenge.length + clientNonce.length)
      joined.set(deviceKey, 0)
      joined.set(challenge, deviceKey.length)
      joined.set(clientNonce, deviceKey.length + challenge.length)
      return nacl.hash(joined).subarray(0, nacl.secretbox.keyLength)
    },
    tokenKey: (token) =>
      nacl.hash(utf8Encode(`osvacode-token-v1:${normalizeAccessToken(token)}`)).subarray(0, nacl.secretbox.keyLength),
    channel: (key) => {
      let sent = 0
      let received = 0
      return {
        seal: (message) => {
          sent += 1
          const { nonce, box } = sealJson(key, { s: sent, m: message })
          return { t: 'enc', n: nonce, b: box }
        },
        open: <T>(frame: { n: string; b: string }): T => {
          const envelope = openJson<{ s: number; m: T }>(key, frame.n, frame.b)
          if (!envelope) throw new Error('Quadro cifrado inválido')
          if (envelope.s !== received + 1) throw new Error('Quadro fora de ordem')
          received = envelope.s
          return envelope.m
        }
      }
    }
  }
}
