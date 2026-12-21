import { describe, expect, it } from 'vitest'
import nacl from 'tweetnacl'
import type { RemoteMessage } from './remote'
import {
  applyOps,
  buildSnapshot,
  diffMessages,
  isWatchInvite,
  openHostFrame,
  openViewerUp,
  sealFrame,
  stripPermission,
  WATCH_SNAPSHOT_MAX_BYTES,
  type WatchHostFrame
} from './teamWatch'

const user = (id: string, content: string): RemoteMessage => ({ kind: 'user', id, content, images: 0 })
const bot = (id: string, content: string, streaming = false): RemoteMessage => ({ kind: 'assistant', id, content, streaming })

describe('diffMessages / applyOps', () => {
  it('texto que cresce vira append', () => {
    const prev = [user('1', 'oi'), bot('2', 'Olá', true)]
    const next = [user('1', 'oi'), bot('2', 'Olá, tudo bem?', true)]
    const ops = diffMessages(prev, next)
    expect(ops).toEqual([{ op: 'append', id: '2', text: ', tudo bem?' }])
    expect(applyOps(prev, ops ?? [])).toEqual(next)
  })

  it('mensagem nova e alterada viram upsert; sumida vira remove', () => {
    const prev = [user('1', 'oi'), bot('2', 'abc', true), bot('3', 'x')]
    const next = [user('1', 'oi'), bot('2', 'outra coisa', false), bot('4', 'novo')]
    const ops = diffMessages(prev, next)
    expect(ops).toEqual([
      { op: 'remove', id: '3' },
      { op: 'upsert', message: bot('2', 'outra coisa', false) },
      { op: 'upsert', message: bot('4', 'novo') }
    ])
    expect(applyOps(prev, ops ?? [])).toEqual(next)
  })

  it('ordem trocada no meio pede snapshot (null)', () => {
    expect(diffMessages([user('1', 'a'), user('2', 'b')], [user('2', 'b'), user('1', 'a')])).toBeNull()
  })

  it('nada mudou: sem operações', () => {
    expect(diffMessages([user('1', 'a')], [user('1', 'a')])).toEqual([])
  })
})

describe('buildSnapshot', () => {
  it('150 mensagens de 50 KB cabem no limite', () => {
    const big = 'x'.repeat(50_000)
    const messages = Array.from({ length: 200 }, (_, index) => bot(String(index), big))
    const snapshot = buildSnapshot({ seq: 1, title: 'T', workItem: null, expiresAt: 'z', running: false, messages })
    expect(new TextEncoder().encode(JSON.stringify(snapshot)).length).toBeLessThanOrEqual(WATCH_SNAPSHOT_MAX_BYTES)
    expect(snapshot.messages.length).toBeGreaterThan(0)
    expect(snapshot.messages.at(-1)?.id).toBe('199')
    const last = snapshot.messages.at(-1)
    expect(last?.kind === 'assistant' && last.content.length).toBeLessThanOrEqual(20_001)
  })

  it('leva no máximo as últimas 150 mensagens', () => {
    const messages = Array.from({ length: 300 }, (_, index) => user(String(index), 'oi'))
    const snapshot = buildSnapshot({ seq: 1, title: 'T', workItem: null, expiresAt: 'z', running: false, messages })
    expect(snapshot.messages).toHaveLength(150)
    expect(snapshot.messages[0].id).toBe('150')
  })
})

describe('stripPermission', () => {
  it('o espectador nunca recebe o id de aprovação', () => {
    const tool: RemoteMessage = {
      kind: 'tool',
      id: 't',
      toolName: 'bash',
      serverName: 's',
      explanation: 'rodar',
      status: 'awaiting',
      permissionId: 'p1'
    }
    expect(stripPermission(tool)).not.toHaveProperty('permissionId')
  })
})

describe('cifra', () => {
  const host = nacl.box.keyPair()
  const viewer = nacl.box.keyPair()
  const frame: WatchHostFrame = { t: 'end', reason: 'revoked' }

  it('o espectador abre o quadro do host', () => {
    const sealed = sealFrame(frame, viewer.publicKey, host.secretKey)
    expect(openHostFrame(sealed.nonce, sealed.box, host.publicKey, viewer.secretKey)).toEqual(frame)
  })

  it('outra chave não abre', () => {
    const sealed = sealFrame(frame, viewer.publicKey, host.secretKey)
    const intruso = nacl.box.keyPair()
    expect(openHostFrame(sealed.nonce, sealed.box, intruso.publicKey, viewer.secretKey)).toBeNull()
  })

  it('do espectador, o host só aceita resync e bye', () => {
    const ok = sealFrame({ t: 'resync' }, host.publicKey, viewer.secretKey)
    expect(openViewerUp(ok.nonce, ok.box, viewer.publicKey, host.secretKey)).toEqual({ t: 'resync' })
    for (const bad of [{ t: 'send', text: 'rm -rf' }, { t: 'permission', id: 'p1' }, { t: 'terminal' }]) {
      const sealed = sealFrame(bad, host.publicKey, viewer.secretKey)
      expect(openViewerUp(sealed.nonce, sealed.box, viewer.publicKey, host.secretKey)).toBeNull()
    }
    expect(openViewerUp('x', 'y', viewer.publicKey, host.secretKey)).toBeNull()
  })

  it('quadro do host malformado é recusado', () => {
    const sealed = sealFrame({ t: 'snapshot', seq: 'x' }, viewer.publicKey, host.secretKey)
    expect(openHostFrame(sealed.nonce, sealed.box, host.publicKey, viewer.secretKey)).toBeNull()
  })
})

describe('isWatchInvite', () => {
  it('valida o convite', () => {
    expect(isWatchInvite({ room: 'abcdefghijklmnopqrstuv', title: 'T', expiresAt: '2026-12-21T10:00:00.000Z' })).toBe(true)
    expect(isWatchInvite({ room: 'curta', title: 'T', expiresAt: 'x' })).toBe(false)
    expect(isWatchInvite(null)).toBe(false)
  })
})
