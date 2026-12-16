import { describe, expect, it } from 'vitest'
import {
  decodeInvite,
  encodeInvite,
  isTeamSyncClientMsg,
  isTeamSyncHostMsg,
  needsHostApproval,
  overlappingFiles,
  type PresenceEntry,
  type TeamSyncInvite
} from './teamSync'

const invite: TeamSyncInvite = {
  v: 1,
  sessionId: 'abc123',
  urls: ['ws://192.168.0.10:47821/team-sync', 'wss://x.loca.lt/team-sync'],
  key: 'q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq80',
  baseCommit: 'b22f3ee32a43541618e9e8714d2eb3bbf201232a',
  branch: 'feature/x'
}

describe('convite', () => {
  it('ida e volta preserva o convite', () => {
    expect(decodeInvite(encodeInvite(invite))).toEqual(invite)
  })

  it('aceita o convite com espaços em volta', () => {
    expect(decodeInvite(`  ${encodeInvite(invite)}\n`)).toEqual(invite)
  })

  it('texto qualquer não é convite', () => {
    expect(decodeInvite('lixo')).toBeNull()
  })

  it('objeto vazio não é convite', () => {
    expect(decodeInvite('osvacode-team:e30')).toBeNull()
  })
})

describe('needsHostApproval', () => {
  it('código comum não precisa de aprovação', () => {
    expect(needsHostApproval(['src/a.ts', 'src/components/B.tsx'])).toBe(false)
  })

  it.each([
    ['package.json'],
    ['web/pnpm-lock.yaml'],
    ['package-lock.json'],
    ['yarn.lock'],
    ['bun.lockb'],
    ['vite.config.ts'],
    ['electron.vite.config.ts'],
    ['tailwind.config.js'],
    ['tsconfig.web.json'],
    ['scripts/x.sh'],
    ['.npmrc']
  ])('%s precisa de aprovação', (path) => {
    expect(needsHostApproval(['src/a.ts', path])).toBe(true)
  })
})

describe('overlappingFiles', () => {
  it('lista só arquivos com duas ou mais pessoas', () => {
    const presence: PresenceEntry[] = [
      { code: 'A', name: 'Ana', status: 'coding', files: ['a.ts', 'b.ts'], lastSyncAt: null },
      { code: 'B', name: 'Bia', status: 'coding', files: ['b.ts'], lastSyncAt: null }
    ]
    expect(overlappingFiles(presence)).toEqual(new Map([['b.ts', ['Ana', 'Bia']]]))
  })
})

describe('validação das mensagens', () => {
  const batch = {
    id: 'l1',
    author: { code: 'A', name: 'Ana' },
    baseCommit: 'abc',
    files: [{ path: 'a.ts', baseHash: null, content: 'x', encoding: 'utf8' }],
    createdAt: '2026-12-16T00:00:00.000Z'
  }

  it('lote válido é mensagem de cliente', () => {
    expect(isTeamSyncClientMsg({ t: 'batch', batch })).toBe(true)
  })

  it('arquivo sem encoding é recusado', () => {
    const bad = { ...batch, files: [{ path: 'a.ts', baseHash: null, content: 'x' }] }
    expect(isTeamSyncClientMsg({ t: 'batch', batch: bad })).toBe(false)
  })

  it('hello e presence válidos', () => {
    expect(isTeamSyncClientMsg({ t: 'hello', code: 'A', name: 'Ana', baseCommit: 'abc' })).toBe(true)
    expect(isTeamSyncClientMsg({ t: 'presence', status: 'coding', files: ['a.ts'] })).toBe(true)
    expect(isTeamSyncClientMsg({ t: 'presence', status: 'dormindo', files: [] })).toBe(false)
  })

  it('mensagens do host', () => {
    expect(isTeamSyncHostMsg({ t: 'denied', reason: 'x' })).toBe(true)
    expect(isTeamSyncHostMsg({ t: 'batch-result', id: 'l1', result: 'applied', message: '' })).toBe(true)
    expect(isTeamSyncHostMsg({ t: 'batch-result', id: 'l1', result: 'talvez', message: '' })).toBe(false)
    expect(isTeamSyncHostMsg({ t: 'welcome', previewUrl: null, presence: [] })).toBe(true)
    expect(isTeamSyncHostMsg({ t: 'reverted', id: 'l1', paths: ['a.ts'] })).toBe(true)
    expect(isTeamSyncHostMsg({ t: 'reverted', id: 'l1' })).toBe(false)
  })
})
