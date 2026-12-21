import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'http'
import nacl from 'tweetnacl'
import { WebSocketServer } from 'ws'
// @ts-expect-error módulo JS do relay, sem tipos
import { createWatchHub } from '../../relay/watch.js'
import type { RemoteMessage } from '../shared/remote'
import { toBase64 } from '../shared/remoteCrypto'
import type { TeamMember } from '../shared/team'
import type { WatchInvite } from '../shared/teamWatch'
import { TeamWatchHost } from './teamWatchHost'
import { TeamWatchViewer } from './teamWatchViewer'

const ANA = '00000-00000'
const BIA = '11111-11111'
const CAIO = '22222-22222'

interface WatchHub {
  connect: (opts: { send: (msg: object) => void; close: (code: number, reason: string) => void; ip: string }) => unknown
  message: (conn: unknown, raw: unknown) => void
  close: (conn: unknown) => void
}

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn()
})

async function startRelay(): Promise<string> {
  const hub: WatchHub = createWatchHub()
  const server: Server = createServer()
  const wss = new WebSocketServer({ server, path: '/watch' })
  wss.on('connection', (ws) => {
    const conn = hub.connect({
      send: (msg) => ws.send(JSON.stringify(msg)),
      close: (code, reason) => ws.close(code, reason),
      ip: '127.0.0.1'
    })
    ws.on('message', (data) => hub.message(conn, JSON.parse(data.toString())))
    ws.on('close', () => hub.close(conn))
  })
  await new Promise<void>((resolvePromise) => server.listen(0, '127.0.0.1', () => resolvePromise()))
  cleanup.push(() => {
    for (const client of wss.clients) client.terminate()
    wss.close()
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('sem porta')
  return `ws://127.0.0.1:${address.port}`
}

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('tempo esgotado')
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
  }
}

const anaKeys = nacl.box.keyPair()
const biaKeys = nacl.box.keyPair()
const caioKeys = nacl.box.keyPair()
const pub = (keys: nacl.BoxKeyPair): string => toBase64(keys.publicKey)
const confirmed = (code: string, name: string, keys: nacl.BoxKeyPair): TeamMember => ({
  code,
  name,
  addedAt: 'x',
  publicKey: pub(keys),
  confirmedKey: pub(keys)
})

/** Ana compartilha; o convite que iria na presença fica guardado aqui. */
function anaHost(relay: string, members: TeamMember[]): { host: TeamWatchHost; invite: (code: string) => WatchInvite | null } {
  let inviteFn: ((code: string) => WatchInvite | null) | null = null
  const host = new TeamWatchHost({
    relayUrl: () => relay,
    keys: () => anaKeys,
    members: () => members,
    setInvite: (fn) => {
      inviteFn = fn
    },
    onChange: () => {},
    onWarn: () => {}
  })
  cleanup.push(() => host.stop())
  return { host, invite: (code) => inviteFn?.(code) ?? null }
}

function viewerFor(relay: string, code: string, keys: nacl.BoxKeyPair, invite: () => WatchInvite | null, anaMember: TeamMember): TeamWatchViewer {
  const viewer = new TeamWatchViewer({
    relayUrl: () => relay,
    me: () => ({ code }),
    keys: () => keys,
    members: () => [anaMember],
    invite: (peer) => (peer === ANA ? invite() : null),
    onChange: () => {}
  })
  cleanup.push(() => viewer.leave())
  return viewer
}

const user = (id: string, content: string): RemoteMessage => ({ kind: 'user', id, content, images: 0 })
const bot = (id: string, content: string): RemoteMessage => ({ kind: 'assistant', id, content, streaming: true })

describe('sessão compartilhada só leitura', () => {
  it('Bia confirmada assiste ao vivo, recebe o texto crescendo e sai quando Ana revoga', async () => {
    const relay = await startRelay()
    const { host, invite } = anaHost(relay, [confirmed(BIA, 'Bia', biaKeys)])
    await host.start({ conversationId: 'c1', title: 'Login', workItem: null, allowed: [BIA], minutes: 60, running: true, messages: [user('1', 'oi')] })
    expect(invite(BIA)?.title).toBe('Login')
    expect(invite(CAIO)).toBeNull()

    const bia = viewerFor(relay, BIA, biaKeys, () => invite(BIA), confirmed(ANA, 'Ana', anaKeys))
    bia.watch(ANA)
    await waitFor(() => bia.state()?.status === 'live' && bia.state()?.messages.length === 1)
    await waitFor(() => host.state()?.viewers.some((v) => v.code === BIA) === true)

    host.publish({ conversationId: 'c1', title: 'Login', workItem: null, running: true, messages: [user('1', 'oi'), bot('2', 'Olá')] })
    await waitFor(() => bia.state()?.messages.length === 2)
    host.publish({ conversationId: 'c1', title: 'Login', workItem: null, running: true, messages: [user('1', 'oi'), bot('2', 'Olá, Bia')] })
    await waitFor(() => {
      const last = bia.state()?.messages.at(-1)
      return last?.kind === 'assistant' && last.content === 'Olá, Bia'
    })

    host.revoke(BIA)
    await waitFor(() => bia.state()?.status === 'ended')
    expect(invite(BIA)).toBeNull()
    expect(host.state()?.viewers).toEqual([])
  })

  it('quem não está confirmado nem escolhido é derrubado pelo host', async () => {
    const relay = await startRelay()
    const caioUnconfirmed: TeamMember = { code: CAIO, name: 'Caio', addedAt: 'x', publicKey: pub(caioKeys) }
    const { host, invite } = anaHost(relay, [confirmed(BIA, 'Bia', biaKeys), caioUnconfirmed])
    await host.start({ conversationId: 'c1', title: 'T', workItem: null, allowed: [BIA, CAIO], minutes: 30, running: false, messages: [] })
    expect(invite(CAIO)).toBeNull()
    // Caio tenta entrar com o id da sala que conseguiu de algum jeito
    const leaked = invite(BIA)
    const caio = viewerFor(relay, CAIO, caioKeys, () => leaked, confirmed(ANA, 'Ana', anaKeys))
    caio.watch(ANA)
    await waitFor(() => caio.state()?.status === 'ended')
    expect(host.state()?.viewers).toEqual([])
  })

  it('o espectador não abre sessão de colega não confirmado', () => {
    const viewer = new TeamWatchViewer({
      relayUrl: () => 'ws://127.0.0.1:1',
      me: () => ({ code: BIA }),
      keys: () => biaKeys,
      members: () => [{ code: ANA, name: 'Ana', addedAt: 'x', publicKey: pub(anaKeys) }],
      invite: () => ({ room: 'abcdefghijklmnopqrstuv', title: 'T', expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      onChange: () => {}
    })
    expect(() => viewer.watch(ANA)).toThrow(/confirme a chave/i)
  })

  it('a sessão vence sozinha', async () => {
    const relay = await startRelay()
    const { host, invite } = anaHost(relay, [confirmed(BIA, 'Bia', biaKeys)])
    await host.start({ conversationId: 'c1', title: 'T', workItem: null, allowed: [BIA], minutes: 0.005, running: false, messages: [] })
    await waitFor(() => host.state() === null, 3000)
    expect(invite(BIA)).toBeNull()
  })
})
