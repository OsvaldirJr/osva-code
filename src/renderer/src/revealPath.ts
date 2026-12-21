import type { MouseEvent } from 'react'

const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent

/** Rótulo do botão que mostra o arquivo no gerenciador de arquivos do sistema. */
export const REVEAL_LABEL = ua.includes('Mac')
  ? 'Mostrar no Finder'
  : ua.includes('Windows')
    ? 'Mostrar no Explorador'
    : 'Mostrar na pasta'

/**
 * Diz se um texto do chat (código inline ou link) parece um caminho de arquivo:
 * absoluto, `~/`, `./`, `C:\`, `file://`, com barra, ou um nome com extensão.
 */
export function looksLikePath(raw: string): boolean {
  const text = raw.trim().replace(/^[`'"]+|[`'"]+$/g, '')
  if (!text || text.length > 1024 || /[\n<>|*?]/.test(text)) return false
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text.startsWith('file://')
  if (/^(~|\.{1,2})?[\\/]/.test(text) || /^[A-Za-z]:[\\/]/.test(text)) return true
  if (/\s/.test(text)) return false
  if (/[\\/]/.test(text)) return true
  return /^[\w@.-]+\.[A-Za-z0-9]{1,8}(:\d+(:\d+)?)?$/.test(text) && !/^\d+(\.\d+)+$/.test(text)
}

/** Abre o menu nativo do botão direito (Mostrar no Finder, Abrir pasta, Copiar caminho). */
export function openItemMenu(event: MouseEvent, folder: string | null | undefined, path: string): void {
  event.preventDefault()
  event.stopPropagation()
  void window.api.workspaceItemMenu(folder ?? null, path)
}

/**
 * Botão direito no chat: se o clique foi num código inline ou link que parece caminho
 * de arquivo, abre o menu do arquivo; senão deixa o menu normal do sistema.
 */
export function chatPathContextMenu(event: MouseEvent, folder: string | null | undefined): void {
  const target = event.target as HTMLElement | null
  if (!target?.closest('.markdown')) return
  const code = target.closest('code')
  if (code && !code.closest('pre')) {
    const text = code.textContent ?? ''
    if (looksLikePath(text)) openItemMenu(event, folder, text)
    return
  }
  const link = target.closest('a')
  const href = link?.getAttribute('href') ?? ''
  if (/^https?:\/\//i.test(href)) {
    // link da web: abrir no navegador interno, no do sistema ou copiar
    event.preventDefault()
    event.stopPropagation()
    void window.api.linkMenu(href)
    return
  }
  if (href && !/^(https?|mailto):/i.test(href) && !href.startsWith('#')) {
    let path = href
    try {
      if (!href.startsWith('file://')) path = decodeURIComponent(href)
    } catch {
      path = href
    }
    if (looksLikePath(path)) openItemMenu(event, folder, path)
  }
}
