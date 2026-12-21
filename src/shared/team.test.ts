import { describe, expect, it } from 'vitest'
import { REMOTE_DEFAULT_RELAY_URL } from './remote'
import { normalizeTeamMembers, normalizeTeamRelay, pinMemberKey, type TeamMember } from './team'

const ana: TeamMember = { code: '00000-00000', name: 'Ana', addedAt: '2026-12-16T00:00:00.000Z' }

describe('pinMemberKey', () => {
  it('guarda a chave na primeira vez', () => {
    const result = pinMemberKey([ana], ana.code, 'chave-1')
    expect(result.verdict).toBe('pinned')
    expect(result.members[0].publicKey).toBe('chave-1')
  })

  it('mesma chave confere', () => {
    const result = pinMemberKey([{ ...ana, publicKey: 'chave-1' }], ana.code, 'chave-1')
    expect(result.verdict).toBe('match')
  })

  it('chave diferente é recusada e nada muda', () => {
    const members = [{ ...ana, publicKey: 'chave-1' }]
    const result = pinMemberKey(members, ana.code, 'chave-2')
    expect(result.verdict).toBe('mismatch')
    expect(result.members).toEqual(members)
  })

  it('quem não está na equipe é desconhecido', () => {
    expect(pinMemberKey([ana], '11111-11111', 'x').verdict).toBe('unknown')
  })
})

describe('normalizeTeamMembers', () => {
  it('mantém a chave guardada', () => {
    expect(normalizeTeamMembers([{ ...ana, publicKey: 'k' }])[0].publicKey).toBe('k')
  })
})

describe('normalizeTeamRelay', () => {
  it('padrão: desligado e no relay da VPS', () => {
    expect(normalizeTeamRelay(undefined)).toEqual({ enabled: false, url: REMOTE_DEFAULT_RELAY_URL })
  })

  it('lê o que foi gravado e completa endereço vazio', () => {
    expect(normalizeTeamRelay({ enabled: true, url: '' })).toEqual({ enabled: true, url: REMOTE_DEFAULT_RELAY_URL })
    expect(normalizeTeamRelay({ enabled: true, url: 'wss://meu.relay' })).toEqual({ enabled: true, url: 'wss://meu.relay' })
  })
})
