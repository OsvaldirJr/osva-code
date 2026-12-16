import { app } from 'electron'
import { createHash, randomBytes } from 'crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { AuthSession } from '../shared/types'
import { normalizeTeamCode, normalizeTeamMembers, teamCodeFromBytes, type TeamMember, type TeamState } from '../shared/team'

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
          const entry = value as { code?: unknown; members?: unknown } | null
          const code = typeof entry?.code === 'string' ? normalizeTeamCode(entry.code) : null
          if (code) users[key] = { code, members: normalizeTeamMembers(entry?.members) }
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
    entry = { code: newCode(session), members: [] }
    data.users[key] = entry
    writeFile(data)
  }
  return { data, key, entry }
}

function toState(session: AuthSession | null, entry: TeamEntry): TeamState {
  return { code: entry.code, linkedToAccount: isLinked(session), members: entry.members }
}

export function getTeam(session: AuthSession | null): TeamState {
  const { entry } = entryFor(session)
  return toState(session, entry)
}

export function addTeamMember(session: AuthSession | null, rawCode: string, rawName: string): TeamState {
  const { data, key, entry } = entryFor(session)
  const code = normalizeTeamCode(rawCode)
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
