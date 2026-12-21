import { describe, expect, it } from 'vitest'
import { detectWorkItem, getWorkItemById, listActiveWorkItems, type WorkItemDeps } from './workItems'

const wi = (id: string): { id: string; title: string; state: string; assignee: string; url: string } => ({
  id,
  title: `Item ${id}`,
  state: 'Active',
  assignee: 'Ana',
  url: `https://example.com/${id}`
})

function deps(
  handlers: Record<string, (tool: string, args: Record<string, unknown>) => Promise<string>>,
  calls: string[] = []
): WorkItemDeps {
  return {
    providers: () => Object.keys(handlers).map((id) => ({ id, name: id.toUpperCase() })),
    call: (provider, tool, args) => {
      calls.push(`${provider}:${tool}:${String(args.id ?? '')}`)
      return handlers[provider](tool, args)
    },
    timeoutMs: 50
  }
}

describe('listActiveWorkItems', () => {
  it('um provedor com erro não esconde os outros', async () => {
    const result = await listActiveWorkItems(
      deps({
        azure: async () => JSON.stringify({ items: [wi('1')] }),
        github: async () => {
          throw new Error('token inválido')
        },
        clickup: async () => 'isto não é json'
      })
    )
    expect(result).toEqual([
      { provider: 'azure', name: 'AZURE', items: [{ ...wi('1'), provider: 'azure' }], error: null },
      { provider: 'github', name: 'GITHUB', items: [], error: 'token inválido' },
      { provider: 'clickup', name: 'CLICKUP', items: [], error: 'Resposta fora do formato de Work Items.' }
    ])
  })

  it('provedor lento vira erro de tempo', async () => {
    const [result] = await listActiveWorkItems(deps({ azure: () => new Promise(() => undefined) }))
    expect(result.error).toMatch(/demorou/)
  })
})

describe('getWorkItemById', () => {
  it('primeiro provedor que acha vence', async () => {
    const found = await getWorkItemById(
      deps({
        azure: async () => JSON.stringify({ item: null }),
        github: async (_tool, args) => JSON.stringify({ item: wi(String(args.id)) })
      }),
      '45',
      'github.com/ana/loja'
    )
    expect(found).toEqual({ ...wi('45'), provider: 'github' })
  })
})

describe('detectWorkItem', () => {
  it('tenta os candidatos da branch em ordem', async () => {
    const calls: string[] = []
    const found = await detectWorkItem(
      deps({ azure: async (_tool, args) => JSON.stringify({ item: args.id === '123' ? wi('123') : null }) }, calls),
      'feature/PROJ-123-x',
      null
    )
    expect(found?.id).toBe('123')
    expect(calls).toEqual(['azure:workitem_por_id:PROJ-123', 'azure:workitem_por_id:123'])
  })

  it('branch sem número não chama ninguém', async () => {
    const calls: string[] = []
    expect(await detectWorkItem(deps({ azure: async () => '{}' }, calls), 'main', null)).toBeNull()
    expect(calls).toEqual([])
  })
})
