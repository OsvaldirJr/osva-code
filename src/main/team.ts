import { app } from 'electron'
import { createHash, randomBytes } from 'crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import nacl from 'tweetnacl'
import type { AuthSession } from '../shared/types'
import { fromBase64, toBase64 } from '../shared/remoteCrypto'
import {
  normalizeTeamCode,
  normalizeTeamMembers,
  normalizeTeamRelay,
  pinMemberKey,
  teamCodeFromBytes,
  type KeyVerdict,
  type TeamMember,
  type TeamRelay,
  type TeamState
} from '../shared/team'

/**
 * Equipe de pessoas, guardada em `<userData>/team.json`, uma entrada por usuário.
 *
 * O código pessoal é gerado UMA vez e gravado; depois disso é só lido, então não muda nem se a
 * regra de geração mudar. Com conta, ele vem do hash do servidor + id do usuário: o mesmo em
 * qualquer computador onde a pessoa entrar. Sem conta, é aleatório e vale só neste computador.
 * A lista oficial dos códigos vai ficar na VPS; por enquanto tudo fica aqui.
 */

interface TeamEntry {
  code: string
  members: TeamMember[]
  relay: TeamRelay
  /** Par de chaves nacl.box da presença da equipe (base64), gerado na primeira vez. */
  keys?: { publicKey: string; secretKey: string }
}

export const TEAM_RELAY_REQUIRED = 'Ligue o relay da equipe para adicionar pessoas.'

function readKeys(raw: unknown): TeamEntry['keys'] {
  if (typeof raw !== 'object' || raw === null) return undefined
  const publicKey = 'publicKey' in raw && typeof raw.publicKey === 'string' ? raw.publicKey : ''
  const secretKey = 'secretKey' in raw && typeof raw.secretKey === 'string' ? raw.secretKey : ''
  return publicKey && secretKey ? { publicKey, secretKey } : undefined
}

interface TeamFile {
  users: Record<string, TeamEntry>
}

const MAX_NAME = 80

function filePath(): string {
  return join(app.getPath('userData'), 'team.json')
}

function readFile(): TeamFile {
  try {
    if (existsSync(filePath())) {
      const raw = JSON.parse(readFileSync(filePath(), 'utf-8')) as { users?: unknown }
      if (raw.users && typeof raw.users === 'object') {
        const users: Record<string, TeamEntry> = {}
        for (const [key, value] of Object.entries(raw.users as Record<string, unknown>)) {
          const entry = value as { code?: unknown; members?: unknown; relay?: unknown; keys?: unknown } | null
          const code = typeof entry?.code === 'string' ? normalizeTeamCode(entry.code) : null
          const keys = readKeys(entry?.keys)
          if (code) {
            users[key] = {
              code,
              members: normalizeTeamMembers(entry?.members),
              relay: normalizeTeamRelay(entry?.relay),
              ...(keys ? { keys } : {})
            }
          }
        }
        return { users }
      }
    }
  } catch (err) {
    console.error('Falha ao ler team.json:', err)
  }
  return { users: {} }
}

function writeFile(data: TeamFile): void {
  const target = filePath()
  const temp = `${target}.tmp`
  writeFileSync(temp, JSON.stringify(data, null, 2), 'utf-8')
  renameSync(temp, target)
}

function isLinked(session: AuthSession | null): session is AuthSession {
  return Boolean(session && session.user.id && session.user.id !== 'local' && session.serverUrl)
}

function userKey(session: AuthSession | null): string {
  return isLinked(session) ? `${session.serverUrl}|${session.user.id}` : 'local'
}

function newCode(session: AuthSession | null): string {
  if (isLinked(session)) {
    const hash = createHash('sha256').update(`osvacode-team\n${session.serverUrl}\n${session.user.id}`).digest()
    return teamCodeFromBytes(hash)
  }
  return teamCodeFromBytes(randomBytes(8))
}

/** Entrada do usuário atual; cria (e grava) o código na primeira vez. */
function entryFor(session: AuthSession | null): { data: TeamFile; key: string; entry: TeamEntry } {
  const data = readFile()
  const key = userKey(session)
  let entry = data.users[key]
  if (!entry) {
    entry = { code: newCode(session), members: [], relay: normalizeTeamRelay(undefined) }
    data.users[key] = entry
    writeFile(data)
  }
  return { data, key, entry }
}

function toState(session: AuthSession | null, entry: TeamEntry): TeamState {
  return {
    code: entry.code,
    linkedToAccount: isLinked(session),
    members: entry.members,
    relay: entry.relay,
    publicKey: entry.keys?.publicKey ?? null
  }
}

export function getTeam(session: AuthSession | null): TeamState {
  teamKeyPair(session) // a tela mostra o código de segurança, que precisa da minha chave
  const { entry } = entryFor(session)
  return toState(session, entry)
}

/**
 * Marca (ou desmarca) a chave do colega como conferida pelo código de segurança. Só vale para a
 * chave guardada agora: se ela mudar, a confirmação cai sozinha.
 */
export function confirmTeamKey(session: AuthSession | null, rawCode: string, confirmed: boolean): TeamState {
  const { data, key, entry } = entryFor(session)
  const code = normalizeTeamCode(rawCode)
  const member = entry.members.find((item) => item.code === code)
  if (!member) throw new Error('Essa pessoa não está na sua equipe.')
  if (confirmed && !member.publicKey) throw new Error('A chave aparece quando a pessoa ficar online pela primeira vez.')
  const next: TeamEntry = {
    ...entry,
    members: entry.members.map((item) => {
      if (item.code !== code) return item
      const { confirmedKey: _old, ...rest } = item
      return confirmed && item.publicKey ? { ...rest, confirmedKey: item.publicKey } : rest
    })
  }
  data.users[key] = next
  writeFile(data)
  return toState(session, next)
}

export function addTeamMember(session: AuthSession | null, rawCode: string, rawName: string): TeamState {
  const { data, key, entry } = entryFor(session)
  const code = normalizeTeamCode(rawCode)
  if (!entry.relay.enabled) throw new Error(TEAM_RELAY_REQUIRED)
  if (!code) throw new Error('Código inválido. Confira se digitou os 10 caracteres certinho.')
  if (code === entry.code) throw new Error('Esse é o seu próprio código.')
  if (entry.members.some((member) => member.code === code)) throw new Error('Essa pessoa já está na sua equipe.')
  const name = rawName.trim().slice(0, MAX_NAME) || code
  const next: TeamEntry = {
    ...entry,
    members: [...entry.members, { code, name, addedAt: new Date().toISOString() }]
  }
  data.users[key] = next
  writeFile(data)
  return toState(session, next)
}

export function renameTeamMember(session: AuthSession | null, rawCode: string, rawName: string): TeamState {
  const { data, key, entry } = entryFor(session)
  const code = normalizeTeamCode(rawCode)
  const name = rawName.trim().slice(0, MAX_NAME)
  if (!code || !name) return toState(session, entry)
  const next: TeamEntry = {
    ...entry,
    members: entry.members.map((member) => (member.code === code ? { ...member, name } : member))
  }
  data.users[key] = next
  writeFile(data)
  return toState(session, next)
}

export function removeTeamMember(session: AuthSession | null, rawCode: string): TeamState {
  const { data, key, entry } = entryFor(session)
  const code = normalizeTeamCode(rawCode)
  const next: TeamEntry = { ...entry, members: entry.members.filter((member) => member.code !== code) }
  data.users[key] = next
  writeFile(data)
  return toState(session, next)
}

/** Liga/desliga o relay da equipe e troca o endereço (vazio = o da VPS). */
export function setTeamRelay(session: AuthSession | null, enabled: boolean, url?: string): TeamState {
  const { data, key, entry } = entryFor(session)
  const relay = normalizeTeamRelay({ enabled, url: url ?? entry.relay.url })
  const next: TeamEntry = { ...entry, relay }
  data.users[key] = next
  writeFile(data)
  return toState(session, next)
}

/** Par de chaves da presença da equipe; gera e grava na primeira vez. */
export function teamKeyPair(session: AuthSession | null): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const { data, key, entry } = entryFor(session)
  if (entry.keys) return { publicKey: fromBase64(entry.keys.publicKey), secretKey: fromBase64(entry.keys.secretKey) }
  const pair = nacl.box.keyPair()
  data.users[key] = { ...entry, keys: { publicKey: toBase64(pair.publicKey), secretKey: toBase64(pair.secretKey) } }
  writeFile(data)
  return pair
}

export function teamMembers(session: AuthSession | null): TeamMember[] {
  return entryFor(session).entry.members
}

export function teamRelay(session: AuthSession | null): TeamRelay {
  return entryFor(session).entry.relay
}

/** Guarda a chave do colega na primeira vez; depois só confere. Remover o colega apaga a chave. */
export function pinTeamKey(session: AuthSession | null, rawCode: string, publicKey: string): KeyVerdict {
  const { data, key, entry } = entryFor(session)
  const code = normalizeTeamCode(rawCode)
  if (!code) return 'unknown'
  const result = pinMemberKey(entry.members, code, publicKey)
  if (result.verdict === 'pinned') {
    data.users[key] = { ...entry, members: result.members }
    writeFile(data)
  }
  return result.verdict
}
