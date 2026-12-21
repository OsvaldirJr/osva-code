/**
 * Equipe de pessoas: cada usuário tem um código pessoal, único e fixo, que passa aos colegas.
 *
 * Formato: 10 caracteres do alfabeto Crockford base32 (sem I, L, O e U, que se confundem),
 * mostrados como `XXXXX-XXXXX`. Os 9 primeiros vêm de 45 bits do identificador do usuário e
 * o último é um dígito verificador, que pega erro de digitação ao adicionar um colega.
 * Funções puras: o main gera e guarda o código; a tela só valida e formata.
 */

import nacl from 'tweetnacl'
import { REMOTE_DEFAULT_RELAY_URL } from './remote'
import { utf8Encode } from './remoteCrypto'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const DATA_LENGTH = 9

/** Um colega adicionado pelo código pessoal dele. */
export interface TeamMember {
  code: string
  name: string
  addedAt: string
  /** Chave pública (nacl.box, base64) guardada na primeira vez que o colega apareceu no relay. */
  publicKey?: string
  /** A chave que as duas pessoas conferiram pelo código de segurança e marcaram como confirmada. */
  confirmedKey?: string
}

/** Relay da equipe: por onde os colegas se acham (separado do acesso remoto por código). */
export interface TeamRelay {
  enabled: boolean
  url: string
}

export function normalizeTeamRelay(raw: unknown): TeamRelay {
  const item = typeof raw === 'object' && raw !== null ? raw : {}
  const enabled = 'enabled' in item && item.enabled === true
  const url = 'url' in item && typeof item.url === 'string' && item.url.trim() ? item.url.trim() : REMOTE_DEFAULT_RELAY_URL
  return { enabled, url }
}

export type KeyVerdict = 'pinned' | 'match' | 'mismatch' | 'unknown'

/** Confiança na primeira vez: guarda a chave do colega; depois só aceita a mesma. */
export function pinMemberKey(members: TeamMember[], code: string, publicKey: string): { members: TeamMember[]; verdict: KeyVerdict } {
  const member = members.find((item) => item.code === code)
  if (!member) return { members, verdict: 'unknown' }
  if (member.publicKey === publicKey) return { members, verdict: 'match' }
  if (member.publicKey) return { members, verdict: 'mismatch' }
  return {
    members: members.map((item) => (item.code === code ? { ...item, publicKey } : item)),
    verdict: 'pinned'
  }
}

/** O que a tela Equipe mostra. */
export interface TeamState {
  /** Código pessoal deste usuário, já formatado (`XXXXX-XXXXX`). */
  code: string
  /** true = código ligado à conta (o mesmo em qualquer computador); false = modo sem conta. */
  linkedToAccount: boolean
  members: TeamMember[]
  relay: TeamRelay
  /** Minha chave pública da equipe (base64); null até ser gerada. */
  publicKey: string | null
}

/** Confirmado = a chave conferida é a mesma guardada agora (chave trocada perde a confirmação). */
export function isKeyConfirmed(member: TeamMember): boolean {
  return Boolean(member.publicKey && member.confirmedKey === member.publicKey)
}

/**
 * Código de segurança que as duas pessoas comparam (por chamada ou pessoalmente): SHA-512 das
 * duas chaves em ordem, primeiros 100 bits em Crockford base32, `XXXXX-XXXXX-XXXXX-XXXXX`.
 * 100 bits: quem controla o relay não consegue gerar uma chave falsa que dê o mesmo código.
 */
export function safetyCode(keyA: string, keyB: string): string {
  const [first, second] = [keyA, keyB].sort()
  const hash = nacl.hash(utf8Encode(`osvacode-team-safety\n${first}\n${second}`))
  let out = ''
  for (let index = 0; index < 20; index++) {
    let value = 0
    for (let bit = index * 5; bit < index * 5 + 5; bit++) value = (value << 1) | ((hash[bit >> 3] >> (7 - (bit & 7))) & 1)
    out += ALPHABET[value]
  }
  return out.match(/.{5}/g)?.join('-') ?? out
}

function checkChar(values: number[]): string {
  // pesos ímpares: todos primos com 32, então qualquer troca de um caractere muda o dígito
  const sum = values.reduce((total, value, index) => total + (2 * index + 1) * value, 0)
  return ALPHABET[sum % 32]
}

function format(raw: string): string {
  return `${raw.slice(0, 5)}-${raw.slice(5)}`
}

/** Gera o código a partir de bytes (hash do usuário ou aleatórios). Precisa de pelo menos 6 bytes. */
export function teamCodeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 6) throw new Error('Bytes insuficientes para o código da equipe.')
  const values: number[] = []
  for (let index = 0; index < DATA_LENGTH; index++) {
    let value = 0
    for (let bit = index * 5; bit < index * 5 + 5; bit++) {
      value = (value << 1) | ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1)
    }
    values.push(value)
  }
  return format(values.map((value) => ALPHABET[value]).join('') + checkChar(values))
}

/**
 * Aceita o código como a pessoa digitou (minúsculas, espaços, sem hífen, O no lugar de 0…)
 * e devolve formatado, ou null se não for um código válido.
 */
export function normalizeTeamCode(input: string): string | null {
  const raw = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  if (raw.length !== DATA_LENGTH + 1) return null
  const values: number[] = []
  for (const char of raw.slice(0, DATA_LENGTH)) {
    const value = ALPHABET.indexOf(char)
    if (value < 0) return null
    values.push(value)
  }
  if (checkChar(values) !== raw[DATA_LENGTH]) return null
  return format(raw)
}

export function isTeamMember(value: unknown): value is TeamMember {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.code === 'string' && typeof item.name === 'string' && typeof item.addedAt === 'string'
}

/** Limpa a lista lida do disco: códigos válidos, sem repetição, nome aparado. */
export function normalizeTeamMembers(raw: unknown): TeamMember[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const members: TeamMember[] = []
  for (const item of raw) {
    if (!isTeamMember(item)) continue
    const code = normalizeTeamCode(item.code)
    if (!code || seen.has(code)) continue
    seen.add(code)
    const publicKey = 'publicKey' in item && typeof item.publicKey === 'string' ? item.publicKey : undefined
    const confirmedKey = 'confirmedKey' in item && typeof item.confirmedKey === 'string' ? item.confirmedKey : undefined
    members.push({
      code,
      name: item.name.trim() || code,
      addedAt: item.addedAt,
      ...(publicKey ? { publicKey } : {}),
      ...(confirmedKey ? { confirmedKey } : {})
    })
  }
  return members
}
