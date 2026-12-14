// Links osvacode:// abertos pelo navegador (ex.: botão "Instalar no OsvaCode" do site de plugins).
// O app nunca instala nada sozinho: aqui só se lê e valida o manifesto; a janela pede confirmação.

import type { PluginInstallRequest } from '../shared/types'
import { normalizePlugin } from './plugins'

export const DEEP_LINK_SCHEME = 'osvacode'

const MAX_LINK_LENGTH = 2048
const MAX_MANIFEST_BYTES = 64 * 1024
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export type DeepLink = { kind: 'plugin-install'; manifestUrl: URL }

/** Acha um link osvacode:// nos argumentos (Windows e Linux passam o link assim). */
export function findDeepLink(argv: readonly string[]): string | null {
  const prefix = `${DEEP_LINK_SCHEME}://`
  return argv.find((arg) => arg.toLowerCase().startsWith(prefix)) ?? null
}

/** Só https, ou http no próprio computador (para testar o site localmente). */
function allowedManifestUrl(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:') return url
    if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return url
    return null
  } catch {
    return null
  }
}

/** osvacode://plugin/install?manifest=<url> → pedido; qualquer outra coisa é ignorada. */
export function parseDeepLink(raw: string): DeepLink | null {
  if (raw.length > MAX_LINK_LENGTH) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== `${DEEP_LINK_SCHEME}:`) return null
  // O Windows às vezes acrescenta uma barra no fim do link.
  const route = `${url.hostname}${url.pathname}`.replace(/\/+$/, '').toLowerCase()
  if (route !== 'plugin/install') return null
  const manifestUrl = allowedManifestUrl(url.searchParams.get('manifest') ?? '')
  return manifestUrl ? { kind: 'plugin-install', manifestUrl } : null
}

/** Baixa e valida o manifesto do plugin apontado pelo link. */
export async function loadPluginInstallRequest(link: DeepLink): Promise<PluginInstallRequest> {
  const source = link.manifestUrl.host
  try {
    const response = await fetch(link.manifestUrl, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    })
    if (!response.ok) {
      return { ok: false, source, error: `O site respondeu com status ${response.status}.` }
    }
    const body = await response.text()
    if (body.length > MAX_MANIFEST_BYTES) {
      return { ok: false, source, error: 'O manifesto do plugin é grande demais.' }
    }
    const plugin = normalizePlugin(JSON.parse(body) as unknown)
    if (!plugin) return { ok: false, source, error: 'O manifesto do plugin é inválido.' }
    return { ok: true, source, plugin }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return { ok: false, source, error: `Não consegui baixar o plugin (${detail}).` }
  }
}
