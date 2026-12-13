// Endereços de apps rodando no próprio computador (localhost e afins): esses abrem no navegador
// interno do OsvaCode; o resto da web continua indo para o navegador do sistema.

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]|[a-z0-9-]+\.localhost)$/i

/** URL http(s) de um app local, já pronta para abrir; null para qualquer outra coisa. */
export function localAppUrl(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  if (!LOCAL_HOSTS.test(host)) return null
  // 0.0.0.0 e [::] são "todas as interfaces": o servidor escuta nelas, mas o navegador quer localhost.
  if (host === '0.0.0.0' || host === '[::]') url.hostname = 'localhost'
  return url.toString()
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g
const URL_IN_TEXT = /https?:\/\/(?:\[[0-9a-f:.]+\])?[^\s'"`<>()[\]{}]+/gi
/** Palavras que servidores de dev usam ao anunciar o endereço (Vite, Next, CRA, Express, Django…). */
const SERVER_HINT = /\b(local|listening|running|ready|started|starting|serving|server)\b/i

/** Acha URLs em texto solto, como uma mensagem ou uma linha do terminal. */
export function findUrls(text: string): { url: string; index: number }[] {
  const found: { url: string; index: number }[] = []
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = match[0].replace(/[.,;:!?'"]+$/, '')
    found.push({ url, index: match.index ?? 0 })
  }
  return found
}

/**
 * Lê a saída de um terminal aos pedaços e devolve os endereços locais que um servidor acabou de
 * anunciar ("Local: http://localhost:5173/"). Cada endereço sai uma vez só por terminal.
 */
export class LocalServerWatcher {
  private partial = ''
  private readonly seen = new Set<string>()

  push(chunk: string): string[] {
    const text = (this.partial + chunk).replace(ANSI, '')
    const lines = text.split(/[\r\n]+/)
    this.partial = (lines.pop() ?? '').slice(-2048)
    const out: string[] = []
    for (const line of lines) {
      if (!SERVER_HINT.test(line)) continue
      for (const { url } of findUrls(line)) {
        const local = localAppUrl(url)
        // Só com porta explícita: servidor de dev sempre diz a porta, texto solto sobre "localhost" não.
        if (!local || !new URL(local).port || this.seen.has(local)) continue
        this.seen.add(local)
        out.push(local)
      }
    }
    return out
  }
}

/**
 * Primeiro link da web (http/https) citado numa resposta em markdown: link [texto](url) ou
 * endereço solto. Ignora blocos e trechos de código e imagens.
 */
export function firstWebLink(markdown: string): string | null {
  const text = markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  const markdownLink = /\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i
  const candidates: { url: string; index: number }[] = []
  const linked = markdownLink.exec(text)
  if (linked) candidates.push({ url: linked[1], index: linked.index })
  const bare = findUrls(text)[0]
  if (bare) candidates.push(bare)
  candidates.sort((a, b) => a.index - b.index)
  return candidates[0]?.url ?? null
}
