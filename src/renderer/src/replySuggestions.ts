/**
 * Sugestões de resposta rápida tiradas da última resposta do modelo:
 * opções que ele ofereceu ("Opção A", "Plano B", "1) …"), sim/não quando
 * termina com pergunta, e "Continuar" sempre. O usuário aceita com Tab.
 */

const MAX_SUGGESTIONS = 5

/** Palavras que marcam uma alternativa nomeada: "Plano A", "Opção 2". */
const NAMED_OPTION = /\b(plano|op[çc][ãa]o|alternativa|caminho|abordagem|option|plan)\s+([A-E]|[1-5])\b/gi

/** Linha de lista com rótulo de letra ou número: "A) …", "**B.** …", "2 - …". */
const LIST_OPTION = /^\s*(?:[-*•]\s+)?(?:\*\*|__)?\s*([A-Ea-e]|[1-5])\s*(?:\)|\.|:|-|–|—)(?:\*\*|__)?\s+\S/

/** Sinais de que a lista numerada é uma escolha, não uma sequência de passos. */
const CHOICE_HINT = /\b(op[çc][õo]es|op[çc][ãa]o|prefere|preferir|escolh|qual (?:delas|deles|caminho|abordagem|voc[êe])|alternativas|qual segui|which)\b/i

function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, '')
}

function lastQuestion(tail: string): boolean {
  const trimmed = tail.replace(/[\s*_`)]+$/g, '')
  return trimmed.endsWith('?')
}

function wordFor(raw: string): string {
  const lower = raw.toLowerCase()
  if (lower === 'plan') return 'plano'
  if (lower === 'option' || lower.startsWith('op')) return 'opção'
  return lower
}

export function replySuggestions(content: string): string[] {
  const text = stripCode(content).trim()
  if (!text) return []
  // só o fim da resposta: é lá que o modelo pergunta e dá as opções
  const tail = text.slice(-1800)
  const out: string[] = []
  const push = (value: string): void => {
    if (!out.some((item) => item.toLowerCase() === value.toLowerCase())) out.push(value)
  }

  for (const match of tail.matchAll(NAMED_OPTION)) {
    const label = match[2].toUpperCase()
    const word = wordFor(match[1])
    const feminine = word === 'opção' || word === 'alternativa' || word === 'abordagem'
    push(feminine ? `Seguir a ${word} ${label}` : `Seguir ${word} ${label}`)
  }

  const question = lastQuestion(tail)
  if (out.length === 0) {
    const lines = tail.split('\n')
    const labels: string[] = []
    for (const line of lines) {
      const match = LIST_OPTION.exec(line)
      if (match) labels.push(match[1].toUpperCase())
    }
    const lettered = labels.filter((label) => /[A-E]/.test(label))
    const chosen = lettered.length >= 2 ? lettered : labels
    if (chosen.length >= 2 && (lettered.length >= 2 || question || CHOICE_HINT.test(tail))) {
      for (const label of chosen.slice(0, 4)) push(`Seguir a opção ${label}`)
    }
  }

  // com opções na mesa, sim/não não responde nada
  if (question && out.length === 0) {
    push('Sim, pode seguir')
    push('Não, prefiro outra coisa')
  }
  push('Continuar')
  return out.slice(0, MAX_SUGGESTIONS)
}

/** Monta a mensagem com o trecho citado em bloco de citação, antes do texto. */
export function quoteReply(excerpt: string, text: string): string {
  const quote = excerpt
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
  return `${quote}\n\n${text}`
}

/** Separa a citação (linhas "> " do começo) do resto da mensagem do usuário. */
export function splitQuote(content: string): { quote: string; rest: string } {
  const lines = content.split('\n')
  let index = 0
  while (index < lines.length && /^>( |$)/.test(lines[index])) index += 1
  if (index === 0) return { quote: '', rest: content }
  return {
    quote: lines
      .slice(0, index)
      .map((line) => line.replace(/^> ?/, ''))
      .join('\n')
      .trim(),
    rest: lines.slice(index).join('\n').trim()
  }
}

export const REPLY_EXCERPT_LIMIT = 600

/** Recorta o trecho citado num tamanho que não pese no contexto. */
export function clipExcerpt(text: string): string {
  const clean = text.replace(/\n{3,}/g, '\n\n').trim()
  return clean.length > REPLY_EXCERPT_LIMIT ? `${clean.slice(0, REPLY_EXCERPT_LIMIT).trimEnd()}…` : clean
}
