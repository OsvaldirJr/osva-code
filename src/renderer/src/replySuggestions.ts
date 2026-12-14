/**
 * Sugestões de resposta rápida tiradas do fim da última resposta do modelo.
 *
 * Cada sugestão tem um rótulo curto (o chip) e a mensagem completa que vai ao
 * modelo. Ordem de preferência:
 *  1. lista de alternativas (numerada, com letras ou "Opção A: …") → o título
 *     de cada alternativa real;
 *  2. pergunta de ação no fim ("Quer que eu faça o commit e o push?") →
 *     "Sim, fazer commit e push", e as alternativas com "ou";
 *  3. alternativas citadas só no texto ("o plano A ou o B?");
 *  4. pergunta que não deu para entender → sim/não genérico;
 *  5. "Continuar", só quando não há nada acima.
 */

export interface ReplySuggestion {
  /** Texto curto do chip. */
  label: string
  /** Mensagem enviada ao modelo ao clicar. */
  message: string
}

const MAX_SUGGESTIONS = 5
const MAX_LABEL = 64
const MAX_MESSAGE_ITEM = 240

/** Palavras que marcam uma alternativa nomeada: "Plano A", "Opção 2". */
const NAMED_OPTION = /\b(plano|op[çc][ãa]o|alternativa|caminho|abordagem|option|plan)\s+([A-E]|[1-5])\b/gi

/**
 * Item de lista com rótulo de letra ou número, com ou sem a palavra antes:
 * "A) …", "**B.** …", "2 - …", "### Opção A — …", "- **Plano 2 (recomendado):** …".
 */
const OPTION_LINE =
  /^\s*(?:#{1,6}\s*)?(?:[-*•]\s+)?(?:\*\*|__)?\s*((?:op[çc][ãa]o|plano|alternativa|caminho|abordagem|option|plan)\s+)?([A-Ea-e]|[1-6])\s*(?:\([^)]{0,40}\))?\s*(?:\*\*|__)?\s*(?:\)|\.|:|-|–|—)\s*(?:\*\*|__)?\s*(\S.*)$/i

/** Item de lista sem rótulo: "- …", "* …", "• …". */
const BULLET_LINE = /^\s*[-*•]\s+(\S.*)$/

/** Sinais de que a lista é uma escolha, não uma sequência de passos já feitos. */
const CHOICE_HINT =
  /\b(op[çc][õo]es|op[çc][ãa]o|prefere|preferir|escolh\w*|qual (?:delas|deles|caminho|abordagem|voc[êe]|segui\w*)|alternativas|caminhos|which|options)\b/i

/** Sinais de que uma lista de tópicos são próximos passos que o usuário pode escolher. */
const NEXT_STEP_HINT =
  /(pr[óo]ximos? passos?|sugest\w*|posso (?:tamb[ée]m )?(?:fazer|seguir)|quer que eu|op[çc][õo]es|alternativas|caminhos|escolh\w*|prefere|next steps)/i

function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, '')
}

/** Tira marcação de markdown que só atrapalha no chip. */
function plain(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

/** Corta no limite sem partir palavra. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.—–-]+$/, '')}…`
}

function sentence(text: string): string {
  const trimmed = text.trim().replace(/[\s,;:]+$/, '')
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

// ---------------------------------------------------------------------------
// Verbos: "que eu faça" → "fazer"
// ---------------------------------------------------------------------------

/** Subjuntivo/imperativo (e 1ª pessoa do presente) irregulares ou ambíguos → infinitivo. */
const VERB_FORMS: Record<string, string> = {
  faça: 'fazer', refaça: 'refazer', desfaça: 'desfazer', traga: 'trazer', diga: 'dizer', veja: 'ver',
  leia: 'ler', releia: 'reler', siga: 'seguir', prossiga: 'prosseguir', consiga: 'conseguir',
  escreva: 'escrever', reescreva: 'reescrever', descreva: 'descrever', abra: 'abrir', suba: 'subir',
  remova: 'remover', mova: 'mover', resolva: 'resolver', desenvolva: 'desenvolver', escolha: 'escolher',
  mexa: 'mexer', ponha: 'pôr', mantenha: 'manter', obtenha: 'obter', dê: 'dar', vá: 'ir', seja: 'ser',
  esteja: 'estar', divida: 'dividir', decida: 'decidir', defina: 'definir', exiba: 'exibir',
  imprima: 'imprimir', assuma: 'assumir', resuma: 'resumir', insira: 'inserir', confira: 'conferir',
  sugira: 'sugerir', repita: 'repetir', descubra: 'descobrir', aprenda: 'aprender', entenda: 'entender',
  estenda: 'estender', expanda: 'expandir', responda: 'responder', esconda: 'esconder', permita: 'permitir',
  cometa: 'cometer', desça: 'descer', una: 'unir', reúna: 'reunir', parta: 'partir', reparta: 'repartir',
  emita: 'emitir', omita: 'omitir', admita: 'admitir', transmita: 'transmitir', receba: 'receber',
  devolva: 'devolver', envolva: 'envolver', revolva: 'revolver', bata: 'bater', rebata: 'rebater',
  acrescente: 'acrescentar', pesquise: 'pesquisar', compreenda: 'compreender', atenda: 'atender',
  componha: 'compor', proponha: 'propor', suponha: 'supor', exponha: 'expor', disponha: 'dispor',
  sirva: 'servir', persista: 'persistir', insista: 'insistir', exista: 'existir', resista: 'resistir',
  // 1ª pessoa do presente: "Sigo com o deploy?", "Faço o commit?"
  sigo: 'seguir', prossigo: 'prosseguir', faço: 'fazer', rodo: 'rodar', executo: 'executar',
  aplico: 'aplicar', crio: 'criar', abro: 'abrir', continuo: 'continuar', mando: 'mandar', subo: 'subir',
  gero: 'gerar', atualizo: 'atualizar', corrijo: 'corrigir', removo: 'remover', publico: 'publicar',
  envio: 'enviar', testo: 'testar', ajusto: 'ajustar', implemento: 'implementar', adiciono: 'adicionar',
  commito: 'commitar', deixo: 'deixar', instalo: 'instalar', preparo: 'preparar', escrevo: 'escrever',
  mostro: 'mostrar', ligo: 'ligar', apago: 'apagar', reverto: 'reverter', refatoro: 'refatorar',
  integro: 'integrar', migro: 'migrar', comeco: 'começar', começo: 'começar', parto: 'partir', vou: 'ir'
}

/** Converte uma forma verbal em infinitivo; null se não reconhecer com segurança. */
function toInfinitive(word: string): string | null {
  const lower = word.toLowerCase()
  if (VERB_FORMS[lower]) return VERB_FORMS[lower]
  if (/(?:ar|er|ir|or)$/.test(lower) && lower.length > 3) return lower // já é infinitivo
  if (lower.length < 3) return null
  // -er/-ir regulares que a regra cobre sem ambiguidade
  if (lower.endsWith('ua')) return `${lower.slice(0, -1)}ir` // inclua → incluir
  if (lower.endsWith('ça')) return `${lower.slice(0, -2)}cer` // ofereça → oferecer
  if (lower.endsWith('ija')) return `${lower.slice(0, -2)}gir` // corrija → corrigir
  // subjuntivo de -ar termina em -e
  if (lower.endsWith('que')) return `${lower.slice(0, -3)}car` // aplique → aplicar
  if (lower.endsWith('gue')) return `${lower.slice(0, -3)}gar` // pague → pagar
  if (lower.endsWith('ce')) return `${lower.slice(0, -2)}çar` // comece → começar
  if (lower.endsWith('e')) return `${lower.slice(0, -1)}ar` // rode → rodar, crie → criar
  return null
}

/** Verbos que, depois de " e ", vale converter sem medo de pegar substantivo. */
function looksLikeVerb(word: string): boolean {
  const lower = word.toLowerCase()
  return Boolean(VERB_FORMS[lower]) || /(?:ize|ique|ie|ue|ute|ate|ione|ente|ste|lte)$/.test(lower)
}

/** Palavra que parece verbo (infinitivo ou forma conhecida). */
function isVerb(word: string): boolean {
  return /\p{L}{2,}(?:ar|er|ir|or)$/iu.test(word) || looksLikeVerb(word)
}

/** Advérbios que aparecem colados ao verbo e não mudam a ação. */
const ADVERBS = /^(?:j[áa]|agora|tamb[ée]m|ent[ãa]o|mesmo|logo|primeiro)\s+/i

interface Action {
  /** Frase no infinitivo ("fazer o commit e o push"), se deu para converter. */
  infinitive: string | null
  /** Frase como veio (subjuntivo vale como imperativo: "faça o commit"). */
  original: string
}

function toAction(phrase: string, alreadyInfinitive: boolean): Action | null {
  let rest = plain(phrase)
    .replace(/[?!.\s]+$/, '')
    .replace(/^(?:me|te|lhe)\s+/i, '')
  while (ADVERBS.test(rest)) rest = rest.replace(ADVERBS, '')
  if (!rest) return null
  if (alreadyInfinitive) return { infinitive: rest, original: rest }
  const [first, ...others] = rest.split(' ')
  const infinitive = toInfinitive(first)
  if (!infinitive) return { infinitive: null, original: rest }
  // "faça o commit e suba a tag" → "fazer o commit e subir a tag"
  const tail = others
    .join(' ')
    .replace(/(\be\s+)(\p{L}+)/gu, (match, joint: string, word: string) =>
      looksLikeVerb(word) ? `${joint}${toInfinitive(word) ?? word}` : match
    )
  return { infinitive: tail ? `${infinitive} ${tail}` : infinitive, original: rest }
}

const SCRIPT_FILE = /([\w./\\-]+\.(?:ts|tsx|js|mjs|cjs|py|sh|ps1|bat|cmd|sql|rb|go|php))\b/i
const RUN_VERBS = /^(?:fazer|rodar|executar|chamar|disparar|usar|run|execute)\b/i

/** Rótulo curto para o chip: sem artigos supérfluos, advérbios e pronomes. */
function shortAction(phrase: string): string {
  const script = SCRIPT_FILE.exec(phrase)
  if (script && RUN_VERBS.test(phrase)) return `Executar ${script[1]}`
  let out = phrase
    .replace(/\s+(?:agora|j[áa]|para voc[êe]|pra voc[êe])\b/gi, '')
    .replace(/\s+(?:te|lhe)\s+/gi, ' ')
  // "fazer o commit e o push" → "fazer commit e push"
  out = out.replace(/^(\S+)\s+(?:o|a|os|as)\s+(?=\S)/i, '$1 ').replace(/\be\s+(?:o|a|os|as)\s+(?=\S)/gi, 'e ')
  return clip(out.replace(/\s+/g, ' ').trim(), MAX_LABEL)
}

/** Troca a pessoa nas frases que voltam ao modelo ("te mostre" → "me mostre"). */
function forModel(phrase: string): string {
  return phrase.replace(/\b(?:te|lhe)\b/gi, 'me')
}

// ---------------------------------------------------------------------------
// Perguntas do fim da resposta
// ---------------------------------------------------------------------------

type QuestionStyle = 'subjunctive' | 'infinitive' | 'lets' | 'english'

const QUESTION_PATTERNS: { pattern: RegExp; style: QuestionStyle }[] = [
  {
    pattern: /^(?:e\s+)?(?:voc[êe]\s+)?(?:quer|querem|deseja|gostaria|prefere|acha melhor|tudo bem)\s+(?:se\s+)?que\s+eu\s+(.+)$/i,
    style: 'subjunctive'
  },
  { pattern: /^(?:e\s+)?(?:posso|devo|consigo|preciso)\s+(.+)$/i, style: 'infinitive' },
  { pattern: /^(?:e\s+)?(?:voc[êe]\s+)?(?:quer|deseja|prefere|gostaria de)\s+(?!que\b)(.+)$/i, style: 'infinitive' },
  { pattern: /^(?:e\s+)?(?:vamos|bora)\s+(.+)$/i, style: 'lets' },
  {
    pattern: /^(?:do you want me to|want me to|should i|shall i|would you like me to|can i|may i)\s+(.+)$/i,
    style: 'english'
  }
]

/** "Sigo com o deploy?" / "Faço o commit?" — 1ª pessoa no começo da frase. */
const FIRST_PERSON = /^(?:e\s+)?(\p{L}+o)\s+(.*)$/iu

interface ParsedQuestion {
  style: QuestionStyle
  action: Action
  /** Alternativas ditas com "ou" dentro da mesma pergunta. */
  alternatives: Action[]
}

function parseQuestion(raw: string): ParsedQuestion | null {
  const text = plain(raw).replace(/^(?:ent[ãa]o|certo|ok|beleza)[,:]?\s+/i, '').replace(/\?+$/, '').trim()
  for (const { pattern, style } of QUESTION_PATTERNS) {
    const match = pattern.exec(text)
    if (match) return withAlternatives(match[1], style)
  }
  const first = FIRST_PERSON.exec(text)
  if (first && VERB_FORMS[first[1].toLowerCase()]) {
    return withAlternatives(`${VERB_FORMS[first[1].toLowerCase()]} ${first[2]}`.trim(), 'infinitive')
  }
  return null
}

/** Separa "A ou B" quando o "ou" junta duas ações. */
function withAlternatives(phrase: string, style: QuestionStyle): ParsedQuestion | null {
  const infinitive = style !== 'subjunctive'
  const parts = phrase.split(/,?\s+(?:ou|or)\s+/i)
  const main = toAction(parts[0], infinitive)
  if (!main) return null
  if (parts.length !== 2 || style === 'english') return { style, action: main, alternatives: [] }
  const other = parts[1].replace(/^(?:ent[ãa]o|se)\s+/i, '')
  // "… ou prefere revisar antes" / "… ou deixo para depois"
  const nested = parseQuestion(other)
  if (nested) return { style, action: main, alternatives: [nested.action] }
  // "fazer o commit ou o push" → a segunda herda o verbo; "Prisma ou Drizzle" fica como está
  const otherAction = toAction(other, true)
  if (!otherAction) return { style, action: main, alternatives: [] }
  const verb = (main.infinitive ?? main.original).split(' ')[0]
  const inherit = isVerb(verb) && !isVerb(otherAction.original.split(' ')[0])
  const inherited = inherit ? `${verb} ${otherAction.original}` : otherAction.original
  return { style, action: main, alternatives: [{ infinitive: inherited, original: inherited }] }
}

function yesSuggestion(question: ParsedQuestion): ReplySuggestion {
  const { action, style } = question
  if (style === 'english') {
    return { label: clip(`Yes, ${action.original}`, MAX_LABEL), message: `Yes, please ${sentence(action.original)}` }
  }
  if (style === 'lets') {
    return { label: clip(`Sim, vamos ${shortAction(action.original)}`, MAX_LABEL), message: `Sim, vamos ${sentence(action.original)}` }
  }
  if (action.infinitive) {
    const short = shortAction(action.infinitive)
    return {
      label: short.startsWith('Executar ') ? short : `Sim, ${short}`,
      message: `Sim, pode ${sentence(forModel(action.infinitive))}`
    }
  }
  // não deu para converter: o subjuntivo serve de imperativo ("Sim, abra o arquivo")
  return {
    label: clip(`Sim, ${action.original}`, MAX_LABEL),
    message: `Sim, ${sentence(forModel(action.original))}`
  }
}

function alternativeSuggestion(action: Action): ReplySuggestion {
  const phrase = action.infinitive ?? action.original
  return { label: capitalize(shortAction(phrase)), message: `Prefiro ${sentence(forModel(phrase))}` }
}

/** Frases que terminam em "?" nas últimas linhas da resposta. */
function finalQuestions(text: string): string[] {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
  const out: string[] = []
  for (const line of lines) {
    const clean = line.replace(/^(?:>\s*|#{1,6}\s*|[-*•]\s+)/, '')
    for (const piece of clean.split(/(?<=\?)\s+/)) {
      const segment = piece.replace(/[\s*_`)]+$/, '')
      if (!segment.endsWith('?')) continue
      // fica só a última frase: "Pronto. Quer que eu faça o commit?" → "Quer que eu…"
      const parts = segment.split(/[.!:;]\s+(?=[*_]*[A-ZÀ-Úa-zà-ú¿])/)
      out.push(parts[parts.length - 1])
    }
  }
  return out.slice(-3)
}

function questionSuggestions(questions: string[]): ReplySuggestion[] {
  const out: ReplySuggestion[] = []
  let yesCount = 0
  let english = false
  for (const question of questions) {
    // "Ou prefere que eu …?" depois de outra pergunta é uma alternativa
    const isAlternative = /^\s*(?:ou|or)\s+/i.test(plain(question)) && out.length > 0
    const parsed = parseQuestion(plain(question).replace(/^(?:ou|or)\s+/i, ''))
    if (!parsed) continue
    if (isAlternative) {
      out.push(alternativeSuggestion(parsed.action))
    } else if (parsed.alternatives.length > 0) {
      out.push(alternativeSuggestion(parsed.action))
      for (const alternative of parsed.alternatives) out.push(alternativeSuggestion(alternative))
    } else {
      out.push(yesSuggestion(parsed))
      yesCount += 1
      english = parsed.style === 'english'
    }
  }
  // uma única pergunta de sim/não: oferece também o "não"
  if (out.length === 1 && yesCount === 1) {
    out.push(
      english
        ? { label: 'No, not now', message: 'No, not for now. Leave it as is.' }
        : { label: 'Não por agora', message: 'Não, por enquanto não. Deixe como está.' }
    )
  }
  return out
}

// ---------------------------------------------------------------------------
// Listas de alternativas
// ---------------------------------------------------------------------------

interface ListItem {
  key: string
  title: string
  full: string
  named: boolean
  line: number
}

/** Título curto de um item: o negrito do começo ou o trecho antes do primeiro separador. */
function itemTitle(rest: string): string {
  const bold = /^(?:\*\*|__)(.+?)(?:\*\*|__)/.exec(rest.trim())
  const base = bold ? bold[1] : rest
  const first = plain(base)
    .split(/\s+[—–-]\s+|:\s+|\.\s+|\s+\(/)[0]
    .replace(/[:.;,]+$/, '')
    .trim()
  return clip(capitalize(first || plain(rest)), MAX_LABEL)
}

function keyIndex(key: string): number {
  return /\d/.test(key) ? Number(key) : key.toUpperCase().charCodeAt(0) - 64
}

/** Último bloco de itens com rótulo em sequência (1, 2, 3 ou A, B, C). */
function lastLabeledRun(lines: string[]): ListItem[] {
  let run: ListItem[] = []
  let best: ListItem[] = []
  lines.forEach((line, index) => {
    const match = OPTION_LINE.exec(line)
    if (!match) return
    const key = match[2].toUpperCase()
    const position = keyIndex(key)
    const item: ListItem = {
      key,
      title: itemTitle(match[3]),
      full: plain(match[3]),
      named: Boolean(match[1]),
      line: index
    }
    const previous = run[run.length - 1]
    const sameKind = previous && /\d/.test(previous.key) === /\d/.test(key)
    if (previous && sameKind && keyIndex(previous.key) + 1 === position) {
      run.push(item)
    } else if (position === 1) {
      if (run.length >= 2) best = run
      run = [item]
    }
  })
  if (run.length >= 2) best = run
  return best
}

/** Último bloco de tópicos sem rótulo, se for o fim da resposta. */
function lastBulletRun(lines: string[]): { items: ListItem[]; before: string } {
  let end = lines.length - 1
  while (end >= 0 && (!lines[end].trim() || /\?\s*[*_]*$/.test(lines[end]))) end -= 1
  const items: ListItem[] = []
  let index = end
  for (; index >= 0; index -= 1) {
    const match = BULLET_LINE.exec(lines[index])
    if (!match) break
    items.unshift({ key: '', title: itemTitle(match[1]), full: plain(match[1]), named: false, line: index })
  }
  let before = ''
  while (index >= 0 && !before) {
    before = lines[index].trim()
    index -= 1
  }
  return { items, before }
}

function listSuggestions(tail: string, questions: string[]): ReplySuggestion[] {
  const lines = tail.split('\n')
  const questionText = questions.join(' ')
  const run = lastLabeledRun(lines)
  if (run.length >= 2) {
    const lettered = /[A-E]/.test(run[0].key)
    const named = run.some((item) => item.named)
    const context = lines.slice(Math.max(0, run[0].line - 2), run[0].line).join(' ')
    const lastLine = run[run.length - 1].line
    const after = lines.slice(lastLine + 1).join('\n')
    // a lista precisa estar no fim, só com a pergunta (ou pouco texto) depois
    const nearEnd = after.trim().length < 600
    const isChoice = lettered || named || CHOICE_HINT.test(context) || CHOICE_HINT.test(questionText)
    if (nearEnd && isChoice) {
      return run.slice(0, MAX_SUGGESTIONS).map((item) => ({
        label: item.title,
        message: `Vamos com a opção ${item.key} – ${sentence(clip(item.full, MAX_MESSAGE_ITEM))}`
      }))
    }
  }
  const bullets = lastBulletRun(lines)
  if (bullets.items.length >= 2 && bullets.items.length <= 6 && NEXT_STEP_HINT.test(bullets.before)) {
    return bullets.items.slice(0, MAX_SUGGESTIONS).map((item) => ({
      label: item.title,
      message: `Pode seguir com isto: ${sentence(clip(item.full, MAX_MESSAGE_ITEM))}`
    }))
  }
  return []
}

function namedSuggestions(tail: string): ReplySuggestion[] {
  const out: ReplySuggestion[] = []
  for (const match of tail.matchAll(NAMED_OPTION)) {
    const key = match[2].toUpperCase()
    const lower = match[1].toLowerCase()
    const word = lower === 'plan' ? 'plano' : lower === 'option' || lower.startsWith('op') ? 'opção' : lower
    const feminine = word === 'opção' || word === 'alternativa' || word === 'abordagem'
    const label = feminine ? `Seguir a ${word} ${key}` : `Seguir o ${word} ${key}`
    out.push({ label, message: `${label}.` })
  }
  return out
}

// ---------------------------------------------------------------------------

export function replySuggestions(content: string): ReplySuggestion[] {
  const text = stripCode(content).trim()
  if (!text) return []
  // só o fim da resposta: é lá que o modelo pergunta e dá as opções
  const tail = text.slice(-1800)
  const questions = finalQuestions(tail)

  let out = listSuggestions(tail, questions)
  if (out.length === 0) out = questionSuggestions(questions)
  if (out.length === 0) out = namedSuggestions(tail)
  if (out.length === 0 && questions.length > 0) {
    out = [
      { label: 'Sim, pode seguir', message: 'Sim, pode seguir.' },
      { label: 'Não, prefiro outra coisa', message: 'Não, prefiro outra coisa.' }
    ]
  }
  if (out.length === 0) out = [{ label: 'Continuar', message: 'Continuar' }]

  const unique: ReplySuggestion[] = []
  for (const item of out) {
    if (!item.label || unique.some((other) => other.label.toLowerCase() === item.label.toLowerCase())) continue
    unique.push(item)
  }
  return unique.slice(0, MAX_SUGGESTIONS)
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
