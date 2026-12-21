import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'http'
import nacl from 'tweetnacl'
import { WebSocketServer } from 'ws'
// @ts-expect-error módulo JS do relay, sem tipos
import { createTeamHub } from '../../relay/team.js'
import { pinMemberKey, type TeamMember } from '../shared/team'
import { projectId } from '../shared/teamPresence'
import { readProjectInfo, TeamPresence } from './teamPresence'
import { git, tempRepo } from './teamSyncTestUtils'

const REMOTE = 'https://github.com/equipe/loja.git'
const PROJECT = projectId(REMOTE) ?? ''
const ANA = '00000-00000'
const BIA = '11111-11111'
const CAIO = '22222-22222'

interface HubConn {
  connect: (send: (msg: object) => void) => unknown
  message: (conn: unknown, raw: unknown) => void
  close: (conn: unknown) => void
}

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn()
})

async function startRelay(): Promise<string> {
  const hub: HubConn = createTeamHub()
  const server: Server = createServer()
  const wss = new WebSocketServer({ server, path: '/team' })
  wss.on('connection', (ws) => {
    const conn = hub.connect((msg) => ws.send(JSON.stringify(msg)))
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

function person(
  relay: string,
  code: string,
  name: string,
  memberCodes: string[],
  keys = nacl.box.keyPair()
): { presence: TeamPresence; warnings: string[]; members: () => TeamMember[] } {
  let members: TeamMember[] = memberCodes.map((item) => ({ code: item, name: `nome-${item}`, addedAt: '2026-12-16T00:00:00.000Z' }))
  const warnings: string[] = []
  const presence = new TeamPresence({
    relayUrl: () => relay,
    me: () => ({ code, name }),
    keys: () => keys,
    members: () => members,
    pin: (other, pub) => {
      const result = pinMemberKey(members, other, pub)
      members = result.members
      return result.verdict
    },
    onChange: () => {},
    onWarn: (text) => warnings.push(text)
  })
  cleanup.push(() => presence.stop())
  return { presence, warnings, members: () => members }
}

function repoWithOrigin(): string {
  const dir = tempRepo({ 'a.txt': '1' })
  git(dir, 'remote', 'add', 'origin', REMOTE)
  return dir
}

async function waitFor<T>(check: () => T | undefined | null | false, timeout = 8000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() - start > timeout) throw new Error('tempo esgotado')
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 30))
  }
}

describe('readProjectInfo', () => {
  it('pasta sem origin não é projeto', async () => {
    expect(await readProjectInfo(tempRepo({ 'a.txt': '1' }))).toBeNull()
  })

  it('lê projeto, branch e commit', async () => {
    const dir = repoWithOrigin()
    const info = await readProjectInfo(dir)
    expect(info).toEqual({ project: PROJECT, repo: 'github.com/equipe/loja', branch: 'main', head: git(dir, 'rev-parse', 'HEAD') })
  })
})

describe('TeamPresence', () => {
  it('colega no mesmo projeto aparece com branch e commit, e some ao sair', async () => {
    const relay = await startRelay()
    const ana = person(relay, ANA, 'Ana', [BIA])
    const bia = person(relay, BIA, 'Bia', [ANA])
    ana.presence.start()
    bia.presence.start()
    const repo = repoWithOrigin()
    await bia.presence.setFocus(repo)
    const seen = await waitFor(() => ana.presence.peersOn(PROJECT)[0])
    expect(seen).toMatchObject({ code: BIA, name: `nome-${BIA}`, branch: 'main', head: git(repo, 'rev-parse', 'HEAD') })
    bia.presence.setServing({ invite: 'osvacode-team:x', previewUrl: null })
    await waitFor(() => ana.presence.peersOn(PROJECT)[0]?.serving?.invite === 'osvacode-team:x')
    bia.presence.stop()
    await waitFor(() => ana.presence.peers().length === 0)
  })

  it('quem não está na minha equipe nunca aparece', async () => {
    const relay = await startRelay()
    const ana = person(relay, ANA, 'Ana', [BIA])
    const caio = person(relay, CAIO, 'Caio', [ANA])
    ana.presence.start()
    caio.presence.start()
    await caio.presence.setFocus(repoWithOrigin())
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 600))
    expect(ana.presence.peers()).toEqual([])
  })

  it('chave trocada é recusada com aviso', async () => {
    const relay = await startRelay()
    const ana = person(relay, ANA, 'Ana', [BIA])
    ana.presence.start()
    const bia1 = person(relay, BIA, 'Bia', [ANA])
    bia1.presence.start()
    await bia1.presence.setFocus(repoWithOrigin())
    await waitFor(() => ana.presence.peers().length === 1)
    bia1.presence.stop()
    await waitFor(() => ana.presence.peers().length === 0)
    const bia2 = person(relay, BIA, 'Bia', [ANA], nacl.box.keyPair())
    bia2.presence.start()
    await bia2.presence.setFocus(repoWithOrigin())
    await waitFor(() => ana.warnings.length > 0)
    expect(ana.warnings[0]).toBe(`A chave de nome-${BIA} mudou: ela não aparece até você remover e adicionar de novo na Equipe.`)
    expect(ana.presence.peers()).toEqual([])
  })

  it('sem projeto em foco, o colega não aparece em nenhum projeto', async () => {
    const relay = await startRelay()
    const ana = person(relay, ANA, 'Ana', [BIA])
    const bia = person(relay, BIA, 'Bia', [ANA])
    ana.presence.start()
    bia.presence.start()
    await bia.presence.setFocus(repoWithOrigin())
    await waitFor(() => ana.presence.peers().length === 1)
    await bia.presence.setFocus(null)
    await waitFor(() => ana.presence.peers().length === 0)
  })

  it('o WI da conversa chega ao colega, mesmo sem projeto', async () => {
    const relay = await startRelay()
    const ana = person(relay, ANA, 'Ana', [BIA])
    const bia = person(relay, BIA, 'Bia', [ANA])
    ana.presence.start()
    bia.presence.start()
    const workItem = { provider: 'azure-boards', id: '1234', title: 'Corrigir login', url: 'https://dev.azure.com/o/p/_workitems/edit/1234' }
    bia.presence.setWorkItem(workItem)
    await waitFor(() => ana.presence.allPeers()[0]?.workItem?.id === '1234')
    expect(ana.presence.peers()).toEqual([])
    bia.presence.setWorkItem(null)
    await waitFor(() => ana.presence.allPeers()[0]?.workItem === null)
  })
})
