import { describe, expect, it } from 'vitest'
import { pushEvent, type TeamChatEvent } from './teamSyncFeed'

let n = 0
const at = '2026-12-16T00:00:00.000Z'
const sent = (): TeamChatEvent => ({ id: `s${++n}`, at, kind: 'sent', text: 'ok', ok: true })
const devSeen = (folder: string, url: string): TeamChatEvent => ({
  id: `d${++n}`,
  at,
  kind: 'dev-seen',
  folder,
  url,
  servingPeer: null
})

describe('pushEvent', () => {
  it('guarda no máximo 30, os mais novos', () => {
    let list: TeamChatEvent[] = []
    for (let i = 0; i < 35; i += 1) list = pushEvent(list, sent())
    expect(list).toHaveLength(30)
    expect(list[list.length - 1].id).toBe(`s${n}`)
  })

  it('servidor percebido de novo na mesma pasta substitui o cartão anterior', () => {
    let list: TeamChatEvent[] = []
    list = pushEvent(list, devSeen('/p', 'http://localhost:5173/'))
    list = pushEvent(list, devSeen('/p', 'http://localhost:5174/'))
    list = pushEvent(list, devSeen('/q', 'http://localhost:3000/'))
    expect(list.map((item) => (item.kind === 'dev-seen' ? `${item.folder} ${item.url}` : ''))).toEqual([
      '/p http://localhost:5174/',
      '/q http://localhost:3000/'
    ])
  })

  it('colega servindo de novo substitui o aviso anterior dele na mesma pasta', () => {
    const peer = { code: 'A', name: 'Ana', sameHead: true }
    let list: TeamChatEvent[] = []
    list = pushEvent(list, { id: 'p1', at, kind: 'peer-serving', folder: '/p', peer })
    list = pushEvent(list, { id: 'p2', at, kind: 'peer-serving', folder: '/p', peer: { ...peer, sameHead: false } })
    expect(list.map((item) => item.id)).toEqual(['p2'])
  })

  it('envios não se substituem', () => {
    let list: TeamChatEvent[] = []
    list = pushEvent(list, sent())
    list = pushEvent(list, sent())
    expect(list).toHaveLength(2)
  })
})
