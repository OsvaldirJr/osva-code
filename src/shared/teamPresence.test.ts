import { describe, expect, it } from 'vitest'
import nacl from 'tweetnacl'
import { isPresenceNote, normalizeRemote, openNote, projectId, sealNote, type PresenceNote } from './teamPresence'

const remotes = [
  'git@github.com:OsvaldirJr/osva-code.git',
  'https://github.com/OsvaldirJr/osva-code',
  'https://user@github.com/OsvaldirJr/osva-code.git/',
  'ssh://git@github.com/OsvaldirJr/osva-code.git'
]

describe('normalizeRemote', () => {
  it.each(remotes)('%s vira github.com/osvaldirjr/osva-code', (url) => {
    expect(normalizeRemote(url)).toBe('github.com/osvaldirjr/osva-code')
  })

  it('vazio não é projeto', () => {
    expect(normalizeRemote('')).toBeNull()
    expect(normalizeRemote('   ')).toBeNull()
  })

  it('caminho local também serve', () => {
    expect(normalizeRemote(String.raw`C:\repos\Projeto\ `.trim())).toBe('c:/repos/projeto')
  })
})

describe('projectId', () => {
  it('é o mesmo para os quatro formatos e tem 32 caracteres hex', () => {
    const ids = new Set(remotes.map(projectId))
    expect(ids.size).toBe(1)
    expect([...ids][0]).toMatch(/^[0-9a-f]{32}$/)
  })

  it('projetos diferentes têm ids diferentes', () => {
    expect(projectId('https://github.com/a/b')).not.toBe(projectId('https://github.com/a/c'))
  })
})

describe('recado cifrado', () => {
  const note: PresenceNote = {
    v: 1,
    name: 'Ana',
    project: 'abc',
    repo: 'github.com/a/b',
    branch: 'feature/x',
    head: 'deadbeef',
    serving: { invite: 'osvacode-team:xyz', previewUrl: null },
    at: '2026-12-16T00:00:00.000Z'
  }
  const a = nacl.box.keyPair()
  const b = nacl.box.keyPair()

  it('quem recebe abre o que foi cifrado para ele', () => {
    const sealed = sealNote(note, b.publicKey, a.secretKey)
    expect(openNote(sealed.nonce, sealed.box, a.publicKey, b.secretKey)).toEqual(note)
  })

  it('com a chave errada não abre', () => {
    const sealed = sealNote(note, b.publicKey, a.secretKey)
    const intruso = nacl.box.keyPair()
    expect(openNote(sealed.nonce, sealed.box, intruso.publicKey, b.secretKey)).toBeNull()
    expect(openNote(sealed.nonce, sealed.box, a.publicKey, intruso.secretKey)).toBeNull()
  })

  it('lixo não abre', () => {
    expect(openNote('x', 'y', a.publicKey, b.secretKey)).toBeNull()
  })

  it('serving sem convite é recusado', () => {
    expect(isPresenceNote({ ...note, serving: { previewUrl: null } })).toBe(false)
    expect(isPresenceNote({ ...note, serving: null })).toBe(true)
  })

  it('WI é opcional e validado', () => {
    const workItem = { provider: 'azure-boards', id: '1234', title: 'Corrigir login', url: 'https://dev.azure.com/o/p/_workitems/edit/1234' }
    expect(isPresenceNote({ ...note, workItem })).toBe(true)
    expect(isPresenceNote({ ...note, workItem: null })).toBe(true)
    expect(isPresenceNote(note)).toBe(true)
    expect(isPresenceNote({ ...note, workItem: { id: '1' } })).toBe(false)
    expect(isPresenceNote({ ...note, workItem: { ...workItem, url: 'javascript:alert(1)' } })).toBe(false)
  })

  it('convite de sessão compartilhada é opcional e validado', () => {
    const watch = { room: 'abcdefghijklmnopqrstuv', title: 'Corrigir login', expiresAt: '2026-12-21T10:00:00.000Z' }
    expect(isPresenceNote({ ...note, watch })).toBe(true)
    expect(isPresenceNote({ ...note, watch: null })).toBe(true)
    expect(isPresenceNote({ ...note, watch: { room: 'x' } })).toBe(false)
  })
})
