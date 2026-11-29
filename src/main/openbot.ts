// Cliente do servidor do OpenBot (CopilotKit, https://open.bot).
// Fala com a API REST v2 (api/openapi.yaml do repositório CopilotKit/OpenBot):
//   GET  /api/v2/organizations/{org}/deployment                → edição, sem login
//   GET  /api/v2/organizations/{org}/bots                      → lista de Bots
//   POST /api/v2/organizations/{org}/conversations             → { botIds, group }
//   POST /api/v2/organizations/{org}/conversations/{id}/messages → { id, text, botId? }
//   GET  /api/v2/organizations/{org}/conversations/{id}/messages → mais novas primeiro
// A chave (obk_…) vai em Authorization: Bearer. A edição pessoal não tem login
// nem chaves: as requisições vão sem cabeçalho e caem na organização `default`.
import { randomUUID } from 'crypto'
import type { OpenBotBot, OpenBotMessage, OpenBotServerConfig, OpenBotStatus } from '../shared/types'
import { DEFAULT_OPENBOT_SERVER } from '../shared/bots'

const TIMEOUT_MS = 20_000

function baseUrl(server: OpenBotServerConfig): string {
  const url = (server.url || DEFAULT_OPENBOT_SERVER.url).trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(url)) throw new Error('O endereço do servidor precisa começar com http:// ou https://.')
  return url
}

function orgPath(server: OpenBotServerConfig, path: string): string {
  const org = encodeURIComponent(server.organizationId.trim() || 'default')
  return `${baseUrl(server)}/api/v2/organizations/${org}${path}`
}

async function call<T>(
  server: OpenBotServerConfig,
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean } = {}
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'OpenBot-Client': 'osvacode/0.1.0' }
  if (server.apiKey.trim()) headers.Authorization = `Bearer ${server.apiKey.trim()}`
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  // toda escrita da API v2 pede Idempotency-Key
  if (init.method && init.method !== 'GET') headers['Idempotency-Key'] = randomUUID()

  let res: Response
  try {
    res = await fetch(orgPath(server, path), {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/timeout|aborted/i.test(msg)) throw new Error('O servidor do OpenBot não respondeu a tempo.')
    throw new Error(
      `Não consegui falar com ${baseUrl(server)}. O servidor está no ar? (${msg.replace(/^fetch failed:?\s*/, '') || 'sem conexão'})`
    )
  }
  if (!res.ok) throw new Error(await describeError(res))
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** Erros da API vêm como application/problem+json: { title, detail, code }. */
async function describeError(res: Response): Promise<string> {
  let detail = ''
  try {
    const body = (await res.json()) as { detail?: string; title?: string; code?: string }
    detail = body.detail || body.title || body.code || ''
  } catch {
    // corpo vazio ou não-JSON
  }
  const hint =
    res.status === 401
      ? 'A chave de API está faltando ou é inválida. Crie uma no OpenBot em Settings → API keys.'
      : res.status === 403
        ? 'A chave não tem permissão nesta organização.'
        : res.status === 404
          ? 'Organização ou recurso não encontrado. Confira a organização (normalmente "default").'
          : `O servidor respondeu ${res.status}.`
  return detail ? `${hint} ${detail}` : hint
}

interface RawBot {
  id: string
  name: string
  title?: string
  roleDescription?: string
  builtIn?: boolean
  endpoint?: string | null
  avatarSeed?: string
}

function toBot(raw: RawBot): OpenBotBot {
  return {
    id: raw.id,
    name: raw.name,
    title: raw.title ?? '',
    roleDescription: raw.roleDescription ?? '',
    builtIn: Boolean(raw.builtIn),
    endpoint: raw.endpoint ?? null,
    avatarSeed: raw.avatarSeed ?? raw.id
  }
}

export async function listBots(server: OpenBotServerConfig): Promise<OpenBotBot[]> {
  const bots: OpenBotBot[] = []
  let cursor: string | null = null
  for (let page = 0; page < 10; page++) {
    const query: string = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : '?limit=100'
    const res: { bots: RawBot[]; nextCursor: string | null } = await call(server, `/bots${query}`)
    bots.push(...res.bots.map(toBot))
    cursor = res.nextCursor
    if (!cursor) break
  }
  return bots
}

/** Lê a edição (sem login) e depois a lista de Bots, que confere a chave. */
export async function testOpenBot(server: OpenBotServerConfig): Promise<OpenBotStatus> {
  const started = Date.now()
  try {
    const deployment = await call<{ edition?: 'team' | 'personal' }>(server, '/deployment')
    const bots = await listBots(server)
    return { ok: true, edition: deployment.edition, bots, latencyMs: Date.now() - started }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), latencyMs: Date.now() - started }
  }
}

/** Abre (ou reaproveita, o servidor devolve a mesma) a conversa com esses Bots. */
export async function openBotConversation(server: OpenBotServerConfig, botIds: string[]): Promise<string> {
  if (botIds.length === 0) throw new Error('Escolha pelo menos um Bot.')
  const res = await call<{ id: string }>(server, '/conversations', {
    method: 'POST',
    body: { botIds, group: botIds.length > 1 }
  })
  return res.id
}

/** Manda a mensagem; o servidor roda os Bots sem precisar de janela aberta. */
export async function sendBotMessage(
  server: OpenBotServerConfig,
  conversationId: string,
  text: string,
  botId: string | null
): Promise<void> {
  await call(server, `/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    body: { id: randomUUID(), text, ...(botId ? { botId } : {}) }
  })
}

/** Mensagens em ordem cronológica. botId só em conversa de um Bot. */
export async function listBotMessages(
  server: OpenBotServerConfig,
  conversationId: string,
  botId: string | null
): Promise<OpenBotMessage[]> {
  const query = botId ? `?botId=${encodeURIComponent(botId)}` : ''
  const res = await call<{ messages: OpenBotMessage[] }>(
    server,
    `/conversations/${encodeURIComponent(conversationId)}/messages${query}`
  )
  return res.messages.filter((m) => m.role === 'person' || m.role === 'bot').reverse()
}
