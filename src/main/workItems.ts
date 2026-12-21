// Work Items pelos plugins: o app chama direto as ferramentas de nome fixo de cada plugin que
// fornece WIs (sem passar pelo agente) e junta o resultado no formato padrão.
// Sem Electron aqui: index.ts liga as dependências ao McpManager.

import {
  detectBranchCandidates,
  parseWorkItemsResult,
  WORK_ITEM_BY_ID_TOOL,
  WORK_ITEMS_ACTIVE_TOOL,
  type WorkItem
} from '../shared/workItems'

const DEFAULT_TIMEOUT_MS = 10_000

export interface WorkItemProvider {
  /** id do plugin */
  id: string
  name: string
}

export interface WorkItemDeps {
  providers: () => WorkItemProvider[]
  call: (provider: string, tool: string, args: Record<string, unknown>) => Promise<string>
  timeoutMs?: number
}

export interface WorkItemProviderResult {
  provider: string
  name: string
  items: WorkItem[]
  error: string | null
}

function withTimeout<T>(promise: Promise<T>, ms: number, name: string): Promise<T> {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => reject(new Error(`${name} demorou demais para responder.`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolvePromise(value)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    )
  })
}

async function ask(
  deps: WorkItemDeps,
  provider: WorkItemProvider,
  tool: string,
  args: Record<string, unknown>
): Promise<WorkItem[]> {
  const text = await withTimeout(deps.call(provider.id, tool, args), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS, provider.name)
  const items = parseWorkItemsResult(text, provider.id)
  if (!items) throw new Error('Resposta fora do formato de Work Items.')
  return items
}

/** Meus itens ativos em cada ferramenta; o erro de uma não esconde as outras. */
export async function listActiveWorkItems(deps: WorkItemDeps): Promise<WorkItemProviderResult[]> {
  return Promise.all(
    deps.providers().map(async (provider) => {
      try {
        return { provider: provider.id, name: provider.name, items: await ask(deps, provider, WORK_ITEMS_ACTIVE_TOOL, {}), error: null }
      } catch (err) {
        return { provider: provider.id, name: provider.name, items: [], error: err instanceof Error ? err.message : String(err) }
      }
    })
  )
}

/** Um item pelo id; tenta as ferramentas na ordem dos plugins e o primeiro acerto vence. */
export async function getWorkItemById(deps: WorkItemDeps, id: string, repo: string | null = null): Promise<WorkItem | null> {
  const clean = id.trim()
  if (!clean) return null
  for (const provider of deps.providers()) {
    try {
      const [item] = await ask(deps, provider, WORK_ITEM_BY_ID_TOOL, repo ? { id: clean, repo } : { id: clean })
      if (item) return item
    } catch {
      // ferramenta fora do ar ou id de outro formato: tenta a próxima
    }
  }
  return null
}

/** WI provável da branch: cada candidato do nome é conferido nas ferramentas. */
export async function detectWorkItem(deps: WorkItemDeps, branch: string, repo: string | null): Promise<WorkItem | null> {
  for (const candidate of detectBranchCandidates(branch)) {
    const item = await getWorkItemById(deps, candidate, repo)
    if (item) return item
  }
  return null
}
