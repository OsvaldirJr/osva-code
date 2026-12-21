import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { WebSocket } from 'ws'
import {
  decodeInvite,
  isTeamSyncHostMsg,
  TEAM_SYNC_BASE_MISMATCH,
  type TeamSyncHostMsg,
  type TeamSyncInvite
} from '../shared/teamSync'
import { TeamSyncClient } from './teamSyncClient'
import { TeamSyncHost } from './teamSyncHost'
import { hashContent } from './teamSyncLocal'
import { git, tempDir, tempRepo, writeFile } from './teamSyncTestUtils'
import { decodeKey, isEncFrame, makeHello, parseFrame } from './teamSyncWire'

const hosts: TeamSyncHost[] = []
afterEach(() => {
  for (const host of hosts.splice(0)) host.stop({ removeWorktree: true })
})

async function startHost(): Promise<{ host: TeamSyncHost; invite: TeamSyncInvite; repo: string }> {
  const repo = tempRepo({ 'a.txt': '1' })
  const host = new TeamSyncHost(() => {}, { code: 'HOST1-00000', name: 'Hugo' })
  hosts.push(host)
  const state = await host.start({ folder: repo, devCommand: '', port: 0, useTunnel: false, worktreeRoot: tempDir('wt') })
  const invite = state.invite ? decodeInvite(state.invite) : null
  if (!invite) throw new Error('sem convite')
  return { host, invite, repo }
}

function localUrl(invite: TeamSyncInvite): string {
  const url = invite.urls.find((item) => item.includes('127.0.0.1'))
  if (!url) throw new Error('sem url local')
  return url
}

/** Cliente cru: faz o aperto de mão e junta as mensagens do Host. */
async function rawClient(
  invite: TeamSyncInvite,
  baseCommit: string,
  key = decodeKey(invite.key)
): Promise<{ ws: WebSocket; messages: TeamSyncHostMsg[]; send: (msg: unknown) => void; closed: Promise<void> }> {
  const ws = new WebSocket(localUrl(invite))
  const messages: TeamSyncHostMsg[] = []
  let send: (msg: unknown) => void = () => {}
  const closed = new Promise<void>((resolvePromise) => ws.on('close', () => resolvePromise()))
  ws.on('message', (data) => {
    const frame = parseFrame(data)
    if (frame && typeof frame === 'object' && 't' in frame && frame.t === 'challenge' && 'c' in frame && typeof frame.c === 'string') {
      const { frame: hello, channel } = makeHello(key, frame.c, { t: 'hello', code: 'ANA00-00000', name: 'Ana', baseCommit })
      ws.send(JSON.stringify(hello))
      send = (msg) => ws.send(JSON.stringify(channel.seal(msg)))
      ws.on('message', (next) => {
        const enc = parseFrame(next)
        if (!isEncFrame(enc)) return
        const msg: unknown = channel.open(enc)
        if (isTeamSyncHostMsg(msg)) messages.push(msg)
      })
    }
  })
  await new Promise<void>((resolvePromise, reject) => {
    ws.once('open', () => resolvePromise())
    ws.once('error', reject)
  })
  return { ws, messages, send: (msg) => send(msg), closed }
}

async function waitFor<T>(check: () => T | undefined | null | false, timeout = 5000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() - start > timeout) throw new Error('tempo esgotado')
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25))
  }
}

describe('TeamSyncHost', () => {
  it('commit diferente é recusado e a conexão fecha', async () => {
    const { invite } = await startHost()
    const client = await rawClient(invite, 'outro-commit')
    const denied = await waitFor(() => client.messages.find((msg) => msg.t === 'denied'))
    expect(denied).toEqual({ t: 'denied', reason: TEAM_SYNC_BASE_MISMATCH })
    await client.closed
  })

  it('entra, publica presença e aparece no estado', async () => {
    const { host, invite } = await startHost()
    const client = await rawClient(invite, invite.baseCommit)
    await waitFor(() => client.messages.find((msg) => msg.t === 'welcome'))
    client.send({ t: 'presence', status: 'coding', files: ['a.txt'] })
    const entry = await waitFor(() =>
      host.state().presence.find((item) => item.code === 'ANA00-00000' && item.files.length > 0)
    )
    expect(entry).toMatchObject({ name: 'Ana', status: 'coding', files: ['a.txt'] })
    client.ws.close()
  })

  it('lote válido é aplicado na worktree e volta o resultado', async () => {
    const { host, invite } = await startHost()
    const client = await rawClient(invite, invite.baseCommit)
    await waitFor(() => client.messages.find((msg) => msg.t === 'welcome'))
    client.send({
      t: 'batch',
      batch: {
        id: 'l1',
        author: { code: 'FALSO-00000', name: 'Impostor' },
        baseCommit: invite.baseCommit,
        files: [{ path: 'a.txt', baseHash: hashContent(Buffer.from('1')), content: '2', encoding: 'utf8' }],
        createdAt: new Date().toISOString()
      }
    })
    const result = await waitFor(() => client.messages.find((msg) => msg.t === 'batch-result'))
    expect(result).toMatchObject({ t: 'batch-result', id: 'l1', result: 'applied' })
    const worktree = host.state().worktree
    if (!worktree) throw new Error('sem worktree')
    expect(readFileSync(join(worktree, 'a.txt'), 'utf8')).toBe('2')
    expect(host.state().history[0].author).toEqual({ code: 'ANA00-00000', name: 'Ana' })
    client.ws.close()
  })

  it('reverter avisa o autor', async () => {
    const { host, invite } = await startHost()
    const client = await rawClient(invite, invite.baseCommit)
    await waitFor(() => client.messages.find((msg) => msg.t === 'welcome'))
    client.send({
      t: 'batch',
      batch: {
        id: 'l1',
        author: { code: 'ANA00-00000', name: 'Ana' },
        baseCommit: invite.baseCommit,
        files: [{ path: 'b.txt', baseHash: null, content: 'b', encoding: 'utf8' }],
        createdAt: new Date().toISOString()
      }
    })
    await waitFor(() => client.messages.find((msg) => msg.t === 'batch-result'))
    host.revertLast()
    const reverted = await waitFor(() => client.messages.find((msg) => msg.t === 'reverted'))
    expect(reverted).toEqual({ t: 'reverted', id: 'l1', paths: ['b.txt'] })
    client.ws.close()
  })

  it('disconnect derruba o participante e marca offline', async () => {
    const { host, invite } = await startHost()
    const client = await rawClient(invite, invite.baseCommit)
    await waitFor(() => client.messages.find((msg) => msg.t === 'welcome'))
    host.disconnect('ANA00-00000')
    await client.closed
    const entry = await waitFor(() => host.state().presence.find((item) => item.code === 'ANA00-00000' && item.status === 'offline'))
    expect(entry.files).toEqual([])
  })

  it('chave errada derruba só a conexão', async () => {
    const { host, invite } = await startHost()
    const client = await rawClient(invite, invite.baseCommit, new Uint8Array(32))
    await client.closed
    expect(host.state().running).toBe(true)
    expect(host.state().presence.map((item) => item.code)).toEqual(['HOST1-00000'])
  })
})

// ---------------------------------------------------------------------------
// Participante de verdade (TeamSyncClient) contra o Host
// ---------------------------------------------------------------------------

const clients: TeamSyncClient[] = []
afterEach(() => {
  for (const client of clients.splice(0)) client.leave()
})

/** Origem com checagem (npm run test → node check.js) e um clone do participante no mesmo commit. */
async function startPair(): Promise<{ host: TeamSyncHost; client: TeamSyncClient; invite: string; clone: string; worktree: string }> {
  const origin = tempRepo({
    'a.txt': '1',
    'check.js': 'process.exit(0)\n',
    'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node check.js' } })
  })
  const clone = tempDir('clone')
  git(clone, 'clone', '-q', origin, '.')
  const host = new TeamSyncHost(() => {}, { code: 'HOST1-00000', name: 'Hugo' })
  hosts.push(host)
  const state = await host.start({ folder: origin, devCommand: '', port: 0, useTunnel: false, worktreeRoot: tempDir('wt') })
  if (!state.invite || !state.worktree) throw new Error('sessão sem convite')
  const client = new TeamSyncClient(() => {}, { code: 'ANA00-00000', name: 'Ana' })
  clients.push(client)
  return { host, client, invite: state.invite, clone, worktree: state.worktree }
}

describe('TeamSyncClient', () => {
  it('pasta em outro commit nem chega a conectar', async () => {
    const { client, invite, clone } = await startPair()
    writeFile(clone, 'z.txt', 'z')
    git(clone, 'add', '-A')
    git(clone, '-c', 'user.email=a@b', '-c', 'user.name=A', 'commit', '-q', '-m', 'outro')
    const state = await client.join(invite, clone)
    expect(state.status).toBe('denied')
    expect(state.message).toBe(TEAM_SYNC_BASE_MISMATCH)
  })

  it('envio com checagem passando chega no Host', async () => {
    const { client, invite, clone, worktree } = await startPair()
    expect((await client.join(invite, clone)).status).toBe('connected')
    writeFile(clone, 'a.txt', '2')
    const state = await client.sync({ auto: false, allowNoGate: false })
    expect(state.lastResult?.result).toBe('applied')
    expect(state.myStatus).toBe('synced')
    expect(readFileSync(join(worktree, 'a.txt'), 'utf8')).toBe('2')
    const again = await client.sync({ auto: false, allowNoGate: false })
    expect(again.message).toBe('Nada novo para enviar.')
  })

  it('checagem falhando bloqueia e o Host fica igual', async () => {
    const { client, invite, clone, worktree } = await startPair()
    await client.join(invite, clone)
    writeFile(clone, 'a.txt', 'quebrado')
    writeFile(clone, 'check.js', 'console.log("erro de tipo"); process.exit(1)\n')
    const state = await client.sync({ auto: true, allowNoGate: false })
    expect(state.myStatus).toBe('blocked')
    expect(state.gate?.failed).toBe('test')
    expect(state.gate?.output).toContain('erro de tipo')
    expect(readFileSync(join(worktree, 'a.txt'), 'utf8')).toBe('1')
  })

  it('cai, reconecta sozinho e manda o envio guardado', async () => {
    const { host, client, invite, clone, worktree } = await startPair()
    await client.join(invite, clone)
    host.disconnect('ANA00-00000')
    await waitFor(() => client.state().status === 'offline')
    writeFile(clone, 'a.txt', '3')
    const queued = await client.sync({ auto: false, allowNoGate: false })
    expect(queued.message).toContain('Sem conexão')
    await waitFor(() => client.state().status === 'connected', 8000)
    await waitFor(() => client.state().lastResult?.result === 'applied', 15_000)
    expect(readFileSync(join(worktree, 'a.txt'), 'utf8')).toBe('3')
  })

  it('reverter no Host faz o arquivo voltar a ser enviado', async () => {
    const { host, client, invite, clone, worktree } = await startPair()
    await client.join(invite, clone)
    writeFile(clone, 'a.txt', '2')
    await client.sync({ auto: false, allowNoGate: false })
    host.revertLast()
    await waitFor(() => readFileSync(join(worktree, 'a.txt'), 'utf8') === '1')
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 200))
    const state = await client.sync({ auto: false, allowNoGate: false })
    expect(state.lastResult?.result).toBe('applied')
    expect(readFileSync(join(worktree, 'a.txt'), 'utf8')).toBe('2')
  })
})
