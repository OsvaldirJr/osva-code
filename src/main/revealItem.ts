import { BrowserWindow, Menu, clipboard, shell, type MenuItemConstructorOptions } from 'electron'
import { existsSync, statSync } from 'fs'
import { homedir } from 'os'
import { dirname, isAbsolute, join, resolve } from 'path'

/** Nome do gerenciador de arquivos do sistema, para os rótulos do menu. */
export const REVEAL_LABEL =
  process.platform === 'darwin'
    ? 'Mostrar no Finder'
    : process.platform === 'win32'
      ? 'Mostrar no Explorador de Arquivos'
      : 'Mostrar na pasta'

/**
 * Transforma o texto de um caminho (do painel de documentos ou do chat) num caminho
 * absoluto que existe no disco. Aceita caminho absoluto, `~/`, `file://` e relativo
 * à pasta de trabalho; tira aspas e o sufixo `:linha(:coluna)`. Null se não existir.
 */
export function resolveItemPath(folder: string | null, input: string): string | null {
  let text = input.trim().replace(/^[`'"]+|[`'"]+$/g, '')
  if (!text || text.includes('\n') || text.length > 1024) return null
  if (text.startsWith('file://')) {
    try {
      text = decodeURIComponent(new URL(text).pathname)
      if (process.platform === 'win32') text = text.replace(/^\/([A-Za-z]:)/, '$1')
    } catch {
      return null
    }
  }
  if (text === '~' || text.startsWith('~/') || text.startsWith('~\\')) text = join(homedir(), text.slice(1))
  const candidates = [text]
  const withoutLine = text.replace(/:\d+(?::\d+)?$/, '')
  if (withoutLine !== text) candidates.push(withoutLine)
  for (const candidate of candidates) {
    let abs = candidate
    if (!isAbsolute(abs)) {
      if (!folder) continue
      abs = resolve(folder, abs)
    }
    if (existsSync(abs)) return abs
  }
  return null
}

function isDirectory(abs: string): boolean {
  try {
    return statSync(abs).isDirectory()
  } catch {
    return false
  }
}

/** Mostra o item no Finder/Explorador ou abre a pasta dele. */
export async function revealItem(
  folder: string | null,
  input: string,
  mode: 'reveal' | 'folder'
): Promise<{ ok: boolean; error?: string }> {
  const abs = resolveItemPath(folder, input)
  if (!abs) return { ok: false, error: 'Arquivo não encontrado no disco.' }
  if (mode === 'reveal') {
    shell.showItemInFolder(abs)
    return { ok: true }
  }
  const error = await shell.openPath(isDirectory(abs) ? abs : dirname(abs))
  return error ? { ok: false, error } : { ok: true }
}

/**
 * Menu do botão direito de um arquivo ou pasta: mostrar no Finder, abrir a pasta e
 * copiar o caminho. Não abre o arquivo em si (um .app ou script vindo do chat rodaria).
 */
export function popupItemMenu(window: BrowserWindow | null, folder: string | null, input: string): { ok: boolean } {
  const abs = resolveItemPath(folder, input)
  const template: MenuItemConstructorOptions[] = abs
    ? [
        { label: REVEAL_LABEL, click: () => shell.showItemInFolder(abs) },
        {
          label: isDirectory(abs) ? 'Abrir pasta' : 'Abrir pasta do arquivo',
          click: () => void shell.openPath(isDirectory(abs) ? abs : dirname(abs))
        },
        { type: 'separator' },
        { label: 'Copiar caminho', click: () => clipboard.writeText(abs) }
      ]
    : [
        { label: 'Não encontrado no disco', enabled: false },
        { type: 'separator' },
        { label: 'Copiar texto', click: () => clipboard.writeText(input.trim()) }
      ]
  Menu.buildFromTemplate(template).popup(window ? { window } : undefined)
  return { ok: Boolean(abs) }
}
