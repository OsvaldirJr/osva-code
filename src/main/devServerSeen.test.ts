import { describe, expect, it } from 'vitest'
import { DevServerSeen } from './devServerSeen'

function make(): { seen: DevServerSeen; got: { folder: string; url: string }[]; clock: { now: number } } {
  const got: { folder: string; url: string }[] = []
  const clock = { now: 1_000_000 }
  return { seen: new DevServerSeen((item) => got.push(item), () => clock.now), got, clock }
}

describe('DevServerSeen', () => {
  it('acha o endereço mesmo partido entre dois pedaços', () => {
    const { seen, got } = make()
    seen.feed('/p', '  ➜  Local:   http://local')
    seen.feed('/p', 'host:5173/\n')
    expect(got).toEqual([{ folder: '/p', url: 'http://localhost:5173/' }])
  })

  it('mesma pasta e endereço só avisa uma vez em 10 minutos', () => {
    const { seen, got, clock } = make()
    seen.feed('/p', 'Local: http://localhost:5173/\n')
    seen.feed('/p', 'Local: http://localhost:5173/\n')
    expect(got).toHaveLength(1)
    clock.now += 10 * 60_000 + 1
    seen.feed('/p', 'Local: http://localhost:5173/\n')
    expect(got).toHaveLength(2)
  })

  it('outra porta avisa de novo', () => {
    const { seen, got } = make()
    seen.feed('/p', 'http://localhost:5173/\n')
    seen.feed('/p', 'http://localhost:5174/\n')
    expect(got.map((item) => item.url)).toEqual(['http://localhost:5173/', 'http://localhost:5174/'])
  })

  it('texto sem endereço não avisa', () => {
    const { seen, got } = make()
    seen.feed('/p', 'compilando…\npronto\n')
    expect(got).toEqual([])
  })

  it('pastas diferentes não se misturam', () => {
    const { seen, got } = make()
    seen.feed('/a', 'Local: http://local')
    seen.feed('/b', 'nada\n')
    seen.feed('/a', 'host:3000\n')
    expect(got).toEqual([{ folder: '/a', url: 'http://localhost:3000' }])
  })
})
