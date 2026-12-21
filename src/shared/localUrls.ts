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

// O navegador interno só abre por ação explícita do usuário (clique num link, menu do link ou
// pedido ao agente): endereços citados em respostas ou anunciados no terminal não o abrem.

const URL_IN_TEXT = /https?:\/\/(?:\[[0-9a-f:.]+\])?[^\s'"`<>()[\]{}]+/gi

/** Acha URLs em texto solto, como uma mensagem ou uma linha do terminal. */
export function findUrls(text: string): { url: string; index: number }[] {
  const found: { url: string; index: number }[] = []
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = match[0].replace(/[.,;:!?'"]+$/, '')
    found.push({ url, index: match.index ?? 0 })
  }
  return found
}
