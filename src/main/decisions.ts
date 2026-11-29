// Cliente das APIs de decisão (Jev / TypeSafe e Gemini Decisions).
// Os dois falam quase o mesmo dialeto: conteúdo + mapa de perguntas fechadas
// (noul, choice, score) → mapa de respostas com probabilidades. Aqui fica a
// tradução entre o formato do app (DecisionRequest/DecisionResult) e o de cada
// serviço, para o resto do código não precisar saber qual provedor está ativo.
import type {
  AppSettings,
  DecisionAnswer,
  DecisionProviderConfig,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult
} from '../shared/types'
import { DECISION_TEST_QUESTIONS, decisionPreset } from '../shared/decisions'

const QUESTION_KEY = /^[A-Za-z0-9_-]{1,64}$/
const TIMEOUT_MS = 30_000

export function activeDecisionProvider(
  settings: AppSettings,
  providerId?: string
): DecisionProviderConfig | null {
  const cfg = settings.decisions
  if (!cfg) return null
  const id = providerId ?? cfg.activeProviderId
  return cfg.providers.find((p) => p.id === id) ?? cfg.providers[0] ?? null
}

export async function runDecision(settings: AppSettings, req: DecisionRequest): Promise<DecisionResult> {
  const provider = activeDecisionProvider(settings, req.providerId)
  if (!provider) throw new Error('Nenhuma API de decisão configurada. Adicione uma em Configurações → Decisões.')
  return callProvider(provider, req.input, req.questions)
}

/** Faz uma pergunta simples para conferir URL, chave e modelo. */
export async function testDecisionProvider(provider: DecisionProviderConfig): Promise<DecisionResult> {
  return callProvider(provider, 'Olá, tudo bem?', DECISION_TEST_QUESTIONS)
}

async function callProvider(
  provider: DecisionProviderConfig,
  input: string,
  questions: Record<string, DecisionQuestion>
): Promise<DecisionResult> {
  validate(input, questions)
  const preset = decisionPreset(provider)
  const body: Record<string, unknown> = {
    model: provider.model || preset.model,
    [preset.inputField]: input,
    questions: Object.fromEntries(
      Object.entries(questions).map(([key, q]) => [key, toWireQuestion(provider, q)])
    )
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (provider.kind === 'google') headers['x-goog-api-key'] = provider.apiKey
  else headers.Authorization = `Bearer ${provider.apiKey}`

  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(provider.endpoint || preset.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    })
  } catch (err) {
    throw new Error(
      controller.signal.aborted
        ? `A API de decisão não respondeu em ${TIMEOUT_MS / 1000}s.`
        : `Não foi possível falar com a API de decisão: ${(err as Error).message}`
    )
  } finally {
    clearTimeout(timer)
  }

  const text = await res.text()
  let json: Record<string, unknown> = {}
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    // resposta não-JSON: cai no erro abaixo com o texto cru
  }
  if (!res.ok) throw new Error(`API de decisão respondeu ${res.status}: ${errorMessage(json) ?? text.slice(0, 300)}`)

  if (preset.envelope) {
    if (json.code !== 0) throw new Error(`API de decisão recusou: ${String(json.message ?? 'erro desconhecido')}`)
    json = (json.data as Record<string, unknown>) ?? {}
  }

  const rawAnswers = (json.answers as Record<string, unknown>) ?? {}
  const answers: Record<string, DecisionAnswer> = {}
  for (const key of Object.keys(questions)) answers[key] = fromWireAnswer(rawAnswers[key])

  const usage = (json.usage as Record<string, number>) ?? {}
  return {
    providerId: provider.id,
    model: String(json.model ?? body.model),
    answers,
    usage: {
      inputTokens: usage.input_tokens ?? usage.total_input_tokens ?? 0,
      outputTokens: usage.output_tokens ?? usage.total_output_tokens ?? 0
    },
    latencyMs: Date.now() - started
  }
}

function validate(input: string, questions: Record<string, DecisionQuestion>): void {
  if (!input.trim()) throw new Error('O conteúdo a avaliar está vazio.')
  const keys = Object.keys(questions)
  if (keys.length === 0) throw new Error('Envie ao menos uma pergunta.')
  if (keys.length > 1000) throw new Error('No máximo 1.000 perguntas por chamada.')
  for (const key of keys) {
    if (!QUESTION_KEY.test(key)) throw new Error(`Chave de pergunta inválida: "${key}" (use letras, números, _ ou -, até 64).`)
    const q = questions[key]
    if (q.type === 'choice' && Object.keys(q.criteria).length < 2)
      throw new Error(`A pergunta "${key}" precisa de ao menos 2 opções.`)
    if (q.type === 'score' && q.criteria.length < 2)
      throw new Error(`A pergunta "${key}" precisa de ao menos 2 níveis.`)
  }
}

/** Só o sim/não muda de nome entre os provedores. */
function toWireQuestion(provider: DecisionProviderConfig, q: DecisionQuestion): Record<string, unknown> {
  if (q.type !== 'noul') return { type: q.type, instructions: q.instructions, criteria: q.criteria }
  const out: Record<string, unknown> = { type: 'noul', instructions: q.instructions }
  if (q.criteria?.yes || q.criteria?.no) {
    out.criteria =
      provider.kind === 'google'
        ? { true_description: q.criteria.yes ?? '', false_description: q.criteria.no ?? '' }
        : { true: q.criteria.yes ?? '', false: q.criteria.no ?? '' }
  }
  return out
}

function fromWireAnswer(raw: unknown): DecisionAnswer {
  if (!raw || typeof raw !== 'object') return { type: 'refusal' }
  const a = raw as Record<string, unknown>
  switch (a.type) {
    case 'noul': {
      const yes = Number(a.noul)
      if (!Number.isFinite(yes)) return { type: 'refusal' }
      // nem todo provedor manda confidence no sim/não; o Google define como max(p, 1-p)
      const confidence = typeof a.confidence === 'number' ? a.confidence : Math.max(yes, 1 - yes)
      return { type: 'noul', yes, confidence }
    }
    case 'choice': {
      const probabilities = (a.probabilities as Record<string, number>) ?? {}
      const choice = String(a.choice ?? '')
      return { type: 'choice', choice, probabilities, confidence: Number(a.confidence ?? probabilities[choice] ?? 0) }
    }
    case 'score': {
      const probabilities = (a.probabilities as Record<string, number>) ?? {}
      const top = Math.max(0, ...Object.values(probabilities))
      return {
        type: 'score',
        score: Number(a.score ?? 0),
        probabilities,
        legend: (a.legend as Record<string, string>) ?? {},
        confidence: Number(a.confidence ?? top)
      }
    }
    default:
      return { type: 'refusal' }
  }
}

function errorMessage(json: Record<string, unknown>): string | null {
  const err = json.error
  if (typeof err === 'string') return err
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>
    return [e.code, e.message].filter(Boolean).join(': ') || null
  }
  return typeof json.message === 'string' ? json.message : null
}
