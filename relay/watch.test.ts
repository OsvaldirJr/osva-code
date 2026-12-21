import { describe, expect, it } from 'vitest'
// @ts-expect-error módulo JS do relay, sem tipos
import { createWatchHub } from './watch.js'

type Msg = Record<string, unknown>
interface Hub {
  connect: (opts: { send: (msg: Msg) => void; close: (code: number, reason: string) => void; ip: string; buffered?: () => number }) => unknown
  message: (conn: unknown, raw: unknown) => void
  close: (conn: unknown) => void
  rooms: () => number
}

interface Client {
  conn: unknown
  got: Msg[]
  closed: number | null
  say: (msg: Msg) => void
  close: () => void
}

let clock = 0
const now = (): number => clock

function client(hub: Hub, ip = '1.1.1.1', buffered = (): number => 0): Client {
  const c: Client = { conn: null, got: [], closed: null, say: () => undefined, close: () => undefined }
  c.conn = hub.connect({
    send: (msg) => c.got.push(msg),
    close: (code) => {
      if (c.closed === null) c.closed = code
      hub.close(c.conn)
    },
    ip,
    buffered
  })
  c.say = (msg) => hub.message(c.conn, msg)
  c.close = () => hub.close(c.conn)
  return c
}

const ROOM = 'r'.repeat(22)
const BOX = 'x'.repeat(40)

function setup(): { hub: Hub; host: Client } {
  clock = 0
  const hub: Hub = createWatchHub({ now })
  const host = client(hub)
  host.say({ t: 'open', v: 1, room: ROOM })
  return { hub, host }
}

function viewer(hub: Hub, code = 'BBB', ip = '2.2.2.2'): Client {
  const v = client(hub, ip)
  v.say({ t: 'join', v: 1, room: ROOM, code })
  return v
}

describe('hub /watch', () => {
  it('espectador em sala inexistente é fechado com 4404', () => {
    const hub: Hub = createWatchHub({ now })
    const v = client(hub)
    v.say({ t: 'join', v: 1, room: ROOM, code: 'BBB' })
    expect(v.closed).toBe(4404)
  })

  it('sala já aberta recusa outro host com 4409', () => {
    const { hub } = setup()
    const other = client(hub, '3.3.3.3')
    other.say({ t: 'open', v: 1, room: ROOM })
    expect(other.closed).toBe(4409)
  })

  it('host fica sabendo de quem entra e sai', () => {
    const { hub, host } = setup()
    const v = viewer(hub)
    const joined = host.got.find((m) => m.t === 'viewer')
    expect(joined).toMatchObject({ t: 'viewer', code: 'BBB' })
    v.close()
    expect(host.got).toContainEqual({ t: 'gone', vid: joined?.vid })
  })

  it('"to" entrega o quadro só ao espectador certo', () => {
    const { hub, host } = setup()
    const a = viewer(hub, 'AAA')
    const b = viewer(hub, 'BBB')
    const vidA = host.got.find((m) => m.t === 'viewer' && m.code === 'AAA')?.vid
    host.say({ t: 'to', vid: vidA, nonce: 'n', box: BOX })
    expect(a.got).toEqual([{ t: 'frame', nonce: 'n', box: BOX }])
    expect(b.got).toEqual([])
  })

  it('"up" do espectador chega ao host com o vid; grande demais é descartado', () => {
    const { hub, host } = setup()
    const v = viewer(hub)
    const vid = host.got.find((m) => m.t === 'viewer')?.vid
    v.say({ t: 'up', nonce: 'n', box: BOX })
    expect(host.got).toContainEqual({ t: 'up', vid, nonce: 'n', box: BOX })
    const before = host.got.length
    v.say({ t: 'up', nonce: 'n', box: 'y'.repeat(2000) })
    expect(host.got.length).toBe(before)
  })

  it('espectador não pode mandar "to" nem "kick"', () => {
    const { hub, host } = setup()
    const a = viewer(hub, 'AAA')
    const b = viewer(hub, 'BBB')
    const vidB = host.got.find((m) => m.t === 'viewer' && m.code === 'BBB')?.vid
    a.say({ t: 'to', vid: vidB, nonce: 'n', box: BOX })
    a.say({ t: 'kick', vid: vidB })
    expect(b.got).toEqual([])
    expect(b.closed).toBeNull()
  })

  it('kick fecha o espectador com 4403 e avisa gone', () => {
    const { hub, host } = setup()
    const v = viewer(hub)
    const vid = host.got.find((m) => m.t === 'viewer')?.vid
    host.say({ t: 'kick', vid })
    expect(v.closed).toBe(4403)
    expect(host.got).toContainEqual({ t: 'gone', vid })
  })

  it('host saindo fecha os espectadores com 4410 e libera a sala', () => {
    const { hub, host } = setup()
    const v = viewer(hub)
    host.close()
    expect(v.closed).toBe(4410)
    expect(hub.rooms()).toBe(0)
  })

  it('9º espectador é recusado', () => {
    const { hub } = setup()
    for (let index = 0; index < 8; index++) viewer(hub, `C${index}`)
    const ninth = viewer(hub, 'C9')
    expect(ninth.closed).toBe(4429)
  })

  it('no máximo 5 salas por IP', () => {
    clock = 0
    const hub: Hub = createWatchHub({ now })
    const hosts = Array.from({ length: 6 }, (_, index) => {
      const h = client(hub, '9.9.9.9')
      h.say({ t: 'open', v: 1, room: `${'s'.repeat(21)}${index}` })
      return h
    })
    expect(hosts[5].closed).toBe(4429)
    expect(hub.rooms()).toBe(5)
  })

  it('host acima de 40 quadros por segundo é fechado com 4429', () => {
    const { hub, host } = setup()
    const v = viewer(hub)
    const vid = host.got.find((m) => m.t === 'viewer')?.vid
    for (let index = 0; index < 41; index++) host.say({ t: 'to', vid, nonce: 'n', box: BOX })
    expect(host.closed).toBe(4429)
    expect(v.closed).toBe(4410)
  })

  it('a janela de taxa anda com o tempo', () => {
    const { hub, host } = setup()
    viewer(hub)
    const vid = host.got.find((m) => m.t === 'viewer')?.vid
    for (let index = 0; index < 40; index++) host.say({ t: 'to', vid, nonce: 'n', box: BOX })
    clock += 1001
    for (let index = 0; index < 40; index++) host.say({ t: 'to', vid, nonce: 'n', box: BOX })
    expect(host.closed).toBeNull()
  })

  it('espectador lento (muito atrasado) é fechado com 4408', () => {
    const { hub, host } = setup()
    const slow = client(hub, '2.2.2.2', () => 2 * 1024 * 1024)
    slow.say({ t: 'join', v: 1, room: ROOM, code: 'BBB' })
    const vid = host.got.find((m) => m.t === 'viewer')?.vid
    host.say({ t: 'to', vid, nonce: 'n', box: BOX })
    expect(slow.closed).toBe(4408)
  })

  it('mensagem antes de open/join é ignorada', () => {
    const hub: Hub = createWatchHub({ now })
    const c = client(hub)
    c.say({ t: 'to', vid: 1, nonce: 'n', box: BOX })
    c.say('lixo')
    expect(c.got).toEqual([])
  })
})
