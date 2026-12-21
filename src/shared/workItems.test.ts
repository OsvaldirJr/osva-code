import { describe, expect, it } from 'vitest'
import { detectBranchCandidates, isWorkItemRef, normalizeProvides, parseWorkItemsResult, toWorkItemRef } from './workItems'

const item = { id: '1234', title: 'Corrigir login', state: 'Active', assignee: 'Ana', url: 'https://dev.azure.com/o/p/_workitems/edit/1234' }

describe('parseWorkItemsResult', () => {
  it('lê a lista e preenche o provedor', () => {
    expect(parseWorkItemsResult(JSON.stringify({ items: [item] }), 'azure-boards')).toEqual([{ ...item, provider: 'azure-boards' }])
  })

  it('descarta item sem título', () => {
    const bad = { ...item, title: '' }
    expect(parseWorkItemsResult(JSON.stringify({ items: [bad, item] }), 'x')).toHaveLength(1)
  })

  it('aceita responsável ausente como null', () => {
    const { assignee: _ignored, ...rest } = item
    expect(parseWorkItemsResult(JSON.stringify({ items: [rest] }), 'x')?.[0].assignee).toBeNull()
  })

  it('texto que não é JSON devolve null', () => {
    expect(parseWorkItemsResult('não sei', 'x')).toBeNull()
    expect(parseWorkItemsResult(JSON.stringify({ outra: 1 }), 'x')).toBeNull()
  })

  it('lê o formato de item único', () => {
    expect(parseWorkItemsResult(JSON.stringify({ item: null }), 'x')).toEqual([])
    expect(parseWorkItemsResult(JSON.stringify({ item }), 'x')).toEqual([{ ...item, provider: 'x' }])
  })
})

describe('detectBranchCandidates', () => {
  it.each([
    ['feature/1234-login', ['1234']],
    ['AB#77-x', ['77']],
    ['wi-1234', ['1234']],
    ['CU-86abc12', ['CU-86abc12']],
    ['feature/PROJ-123-x', ['PROJ-123', '123']],
    ['45-fix', ['45']],
    ['main', []],
    ['develop', []],
    ['release/v2', []]
  ])('%s → %j', (branch, expected) => {
    expect(detectBranchCandidates(branch)).toEqual(expected)
  })
})

describe('WorkItemRef', () => {
  it('converte e valida', () => {
    const ref = toWorkItemRef({ ...item, provider: 'github' }, true)
    expect(ref).toEqual({ provider: 'github', id: '1234', title: 'Corrigir login', url: item.url, detected: true })
    expect(isWorkItemRef(ref)).toBe(true)
    expect(isWorkItemRef({ provider: 'x', id: '1' })).toBe(false)
    expect(isWorkItemRef(null)).toBe(false)
  })
})

describe('normalizeProvides', () => {
  it('mantém só capacidades conhecidas, sem repetir', () => {
    expect(normalizeProvides(['workItems', 'outra', 'workItems', 3])).toEqual(['workItems'])
    expect(normalizeProvides('workItems')).toEqual([])
    expect(normalizeProvides(undefined)).toEqual([])
  })
})
