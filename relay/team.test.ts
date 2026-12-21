import { describe, expect, it } from 'vitest'
// @ts-expect-error módulo JS do relay, sem tipos
import { createTeamHub } from './team.js'

type Msg = Record<string, unknown>
interface Hub {
  connect: (send: (msg: Msg) => void) => unknown
  message: (conn: unknown, raw: unknown) => void
  close: (conn: unknown) => void
}

function client(hub: Hub): { conn: unknown; got: Msg[]; say: (msg: Msg) => void; close: () => void } {
  const got: Msg[] = []
  const conn = hub.connect((msg) => got.push(msg))
  return { conn, got, say: (msg) => hub.message(conn, msg), close: () => hub.close(conn) }
}

const pubA = 'A'.repeat(44)
const pubB = 'B'.repeat(44)

describe('hub /team', () => {
  it('watch avisa quem entra depois', () => {
    const hub: Hub = createTeamHub()
    const a = client(hub)
    a.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    a.say({ t: 'watch', codes: ['BBB'] })
    const b = client(hub)
    b.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    expect(a.got).toContainEqual({ t: 'joined', code: 'BBB', pub: pubB })
  })

  it('watch avisa na hora quem já está online', () => {
    const hub: Hub = createTeamHub()
    const a = client(hub)
    a.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    const b = client(hub)
    b.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    b.say({ t: 'watch', codes: ['AAA'] })
    expect(b.got).toContainEqual({ t: 'joined', code: 'AAA', pub: pubA })
  })

  it('recado guardado é entregue quando o destinatário chega', () => {
    const hub: Hub = createTeamHub()
    const a = client(hub)
    a.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    a.say({ t: 'post', to: 'BBB', nonce: 'n1', box: 'caixa' })
    const b = client(hub)
    b.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    expect(b.got).toContainEqual({ t: 'post', from: 'AAA', pub: pubA, nonce: 'n1', box: 'caixa' })
  })

  it('recado novo substitui o anterior do mesmo par e vai na hora', () => {
    const hub: Hub = createTeamHub()
    const a = client(hub)
    const b = client(hub)
    a.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    b.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    a.say({ t: 'post', to: 'BBB', nonce: 'n1', box: 'um' })
    a.say({ t: 'post', to: 'BBB', nonce: 'n2', box: 'dois' })
    expect(b.got.filter((msg) => msg.t === 'post').map((msg) => msg.box)).toEqual(['um', 'dois'])
    const late = client(hub)
    late.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    expect(late.got.filter((msg) => msg.t === 'post').map((msg) => msg.box)).toEqual(['dois'])
  })

  it('quem sai avisa os vigias e leva os recados junto', () => {
    const hub: Hub = createTeamHub()
    const a = client(hub)
    const b = client(hub)
    a.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    b.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    b.say({ t: 'watch', codes: ['AAA'] })
    a.say({ t: 'post', to: 'BBB', nonce: 'n1', box: 'x' })
    a.close()
    expect(b.got).toContainEqual({ t: 'left', from: 'AAA' })
    const again = client(hub)
    again.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    expect(again.got.some((msg) => msg.t === 'post')).toBe(false)
  })

  it('ignora mensagem antes do hello, caixa grande e watch exagerado', () => {
    const hub: Hub = createTeamHub()
    const a = client(hub)
    a.say({ t: 'post', to: 'BBB', nonce: 'n', box: 'antes' })
    a.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    a.say({ t: 'post', to: 'BBB', nonce: 'n', box: 'x'.repeat(16 * 1024 + 1) })
    a.say({ t: 'watch', codes: Array.from({ length: 65 }, (_, i) => `C${i}`) })
    a.say({ t: 'qualquer' })
    const b = client(hub)
    b.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    expect(b.got).toEqual([])
    const c = client(hub)
    c.say({ t: 'hello', v: 1, code: 'C0', pub: pubB })
    expect(a.got).toEqual([])
  })

  it('segundo hello do mesmo código derruba a conexão antiga e mantém os recados', () => {
    const hub: Hub = createTeamHub()
    const a1 = client(hub)
    a1.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    a1.say({ t: 'post', to: 'BBB', nonce: 'n', box: 'guardado' })
    const a2 = client(hub)
    a2.say({ t: 'hello', v: 1, code: 'AAA', pub: pubA })
    expect(a1.got).toContainEqual({ t: 'replaced' })
    a1.close()
    const b = client(hub)
    b.say({ t: 'hello', v: 1, code: 'BBB', pub: pubB })
    expect(b.got).toContainEqual({ t: 'post', from: 'AAA', pub: pubA, nonce: 'n', box: 'guardado' })
  })
})
