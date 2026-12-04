// Criptografia do acesso remoto, igual no host (Electron) e no app (React Native).
// Não importa nada: quem usa passa o `tweetnacl` (nacl) na criação. Assim o app mobile
// importa este arquivo direto, sem Buffer, TextEncoder ou módulos do Node.

import type { RemotePairingPayload } from './remote'
import { REMOTE_PAIR_URL_PREFIX } from './remote'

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
