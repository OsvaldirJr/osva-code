import { Menu, WebContentsView, clipboard, shell, type BrowserWindow, type Rectangle } from 'electron'
import { isAbsolute, relative, resolve } from 'path'
import { fileURLToPath } from 'url'
import type { BrowserState } from '../shared/types'
import { localAppUrl } from '../shared/localUrls'

let host: BrowserWindow | null = null
let view: WebContentsView | null = null
let getFolder: () => string | null = () => null

export function attachEmbeddedBrowser(window: BrowserWindow, folder: () => string | null): void {
  host = window
  getFolder = folder
  view = new WebContentsView({
    webPreferences: {
      partition: 'persist:osvacode-browser',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  view.setBackgroundColor('#090b10')
  window.contentView.addChildView(view)
  view.setVisible(false)
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  appliedKey = 'hidden'

  const contents = view.webContents
  contents.setWindowOpenHandler(({ url }) => {
    if (isHttp(url)) void contents.loadURL(url).catch(() => {})
    else void shell.openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (!isAllowed(url)) event.preventDefault()
  })

  const push = (): void => pushState()
  contents.on('did-start-loading', push)
  contents.on('did-stop-loading', push)
  contents.on('did-navigate', push)
  contents.on('did-navigate-in-page', push)
  contents.on('did-fail-load', push)
  contents.on('page-title-updated', push)

  window.on('closed', () => {
    detachEmbeddedBrowser()
  })
}

export function detachEmbeddedBrowser(): void {
  if (host && view) {
    try {
      host.contentView.removeChildView(view)
    } catch {
      // a janela já pode ter sido destruída
    }
  }
  const contents = view?.webContents
  if (contents && !contents.isDestroyed()) contents.close()
  view = null
  host = null
}

export function browserState(): BrowserState {
  const contents = view?.webContents
  if (!contents || contents.isDestroyed()) {
    return { url: '', title: '', canGoBack: false, canGoForward: false, loading: false }
  }
  const current = contents.getURL()
  return {
    url: current === 'about:blank' ? '' : current,
    title: contents.getTitle(),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
    loading: contents.isLoading()
  }
}

// Última posição aplicada à view nativa. No Windows, cada setBounds/setVisible move uma janela
// filha na thread da interface (a mesma que entrega teclado e mouse): chamada repetida à toa
// deixava a janela travando. Só mexe quando algo muda de verdade.
let appliedKey = 'hidden'

export function setBrowserBounds(bounds: Rectangle | null): void {
  if (!view) return
  if (!bounds || bounds.width < 8 || bounds.height < 8) {
    if (appliedKey === 'hidden') return
    appliedKey = 'hidden'
    view.setVisible(false)
    return
  }
  const rect = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height)
  }
  const key = `${rect.x},${rect.y},${rect.width},${rect.height}`
  if (key === appliedKey) return
  const wasHidden = appliedKey === 'hidden'
  appliedKey = key
  // posiciona antes de mostrar: evita um quadro na posição antiga e um segundo movimento
  view.setBounds(rect)
  if (wasHidden) view.setVisible(true)
}

export async function browserNavigate(input: string): Promise<BrowserState> {
  const url = normalizeHttp(input)
  if (!url || !view) return browserState()
  await view.webContents.loadURL(url).catch(() => {})
  pushState()
  return browserState()
}

export async function browserOpenFile(relativePath: string): Promise<BrowserState> {
  const folder = getFolder()
  const abs = folder ? insideFolder(folder, relativePath) : null
  if (!abs || !view) return browserState()
  await view.webContents.loadFile(abs).catch(() => {})
  pushState()
  return browserState()
}

export function browserCommand(command: 'back' | 'forward' | 'reload' | 'stop'): BrowserState {
  const contents = view?.webContents
  if (!contents || contents.isDestroyed()) return browserState()
  const history = contents.navigationHistory
  if (command === 'back' && history.canGoBack()) history.goBack()
  else if (command === 'forward' && history.canGoForward()) history.goForward()
  else if (command === 'reload') contents.reload()
  else if (command === 'stop') contents.stop()
  return browserState()
}

/**
 * Abre um app local (localhost) no navegador interno e pede à janela para mostrar a aba do navegador.
 * Devolve false se o endereço não for local: aí quem chamou decide (em geral, o navegador do sistema).
 */
export function revealLocalApp(input: string): boolean {
  const url = localAppUrl(input)
  if (!url || !view || !host || host.isDestroyed()) return false
  const contents = view.webContents
  if (contents.getURL() !== url) void contents.loadURL(url).catch(() => {})
  host.webContents.send('browser:reveal', url)
  pushState()
  return true
}

/**
 * Abre um link http(s) qualquer (do chat, por exemplo) no navegador interno e mostra a aba dele.
 * Devolve false se não for http(s) ou se o navegador não estiver pronto.
 */
export function revealWebUrl(input: string): boolean {
  const local = localAppUrl(input)
  if (local) return revealLocalApp(local)
  const url = /^https?:\/\//i.test(input.trim()) ? normalizeHttp(input) : null
  if (!url || !view || !host || host.isDestroyed()) return false
  const contents = view.webContents
  if (contents.getURL() !== url) void contents.loadURL(url).catch(() => {})
  host.webContents.send('browser:reveal', url)
  pushState()
  return true
}

/** Menu do botão direito de um link: abrir aqui ou no navegador do sistema, copiar. */
export function popupLinkMenu(window: BrowserWindow | null, input: string): void {
  const url = /^https?:\/\//i.test(input.trim()) ? normalizeHttp(input) : null
  if (!url) return
  Menu.buildFromTemplate([
    { label: 'Abrir no navegador interno', click: () => void revealWebUrl(url) },
    { label: 'Abrir no navegador do sistema', click: () => void shell.openExternal(url) },
    { type: 'separator' },
    { label: 'Copiar link', click: () => clipboard.writeText(url) }
  ]).popup(window ? { window } : undefined)
}

export function browserOpenExternal(): void {
  const url = browserState().url
  if (isHttp(url)) void shell.openExternal(url)
}

function pushState(): void {
  if (!host || host.isDestroyed()) return
  host.webContents.send('browser:state', browserState())
}

function normalizeHttp(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  // "site.com:8080" não tem esquema: só conta como esquema quando vem com "//"
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

function isHttp(url: string): boolean {
  return /^https?:/i.test(url)
}

function insideFolder(folder: string, input: string): string | null {
  const abs = resolve(folder, input)
  const rel = relative(folder, abs)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return abs
}

function isAllowed(url: string): boolean {
  if (url === 'about:blank' || isHttp(url)) return true
  if (!url.startsWith('file://')) return false
  const folder = getFolder()
  if (!folder) return false
  try {
    return insideFolder(folder, fileURLToPath(url)) !== null
  } catch {
    return false
  }
}

// ---------- Controle pelo agente (servidor MCP do navegador) ----------

function liveContents(): Electron.WebContents {
  const contents = view?.webContents
  if (!contents || contents.isDestroyed() || !host || host.isDestroyed()) {
    throw new Error('O navegador interno não está disponível: a janela do OsvaCode está fechada.')
  }
  return contents
}

/** Mostra a aba do navegador no painel (o agente está usando ele). */
export function revealBrowser(): void {
  if (!host || host.isDestroyed()) return
  host.webContents.send('browser:reveal', browserState().url)
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Espera a página parar de carregar (com limite). */
async function settle(contents: Electron.WebContents, timeoutMs = 15_000): Promise<void> {
  const started = Date.now()
  while (contents.isLoading() && Date.now() - started < timeoutMs) await wait(100)
}

/** Abre um endereço (ou arquivo da pasta) e espera carregar. Aceita "localhost:3000" sem esquema. */
export async function agentNavigate(input: string): Promise<BrowserState> {
  const contents = liveContents()
  const trimmed = input.trim()
  // "localhost:3000" não tem esquema (o "localhost:" não é um): apps locais vão por http
  const local = localAppUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`)
  const url = local ?? normalizeHttp(trimmed)
  if (!url) throw new Error(`Endereço inválido: ${input}`)
  revealBrowser()
  await contents.loadURL(url).catch(() => {})
  await settle(contents)
  pushState()
  return browserState()
}

export async function agentHistory(command: 'back' | 'forward' | 'reload'): Promise<BrowserState> {
  const contents = liveContents()
  browserCommand(command)
  await wait(150)
  await settle(contents)
  return browserState()
}

export async function agentEval(expression: string): Promise<unknown> {
  const contents = liveContents()
  if (!browserState().url) throw new Error('Nenhuma página aberta. Use osva_browser_navigate antes.')
  return contents.executeJavaScript(expression, true)
}

export async function agentPageText(maxChars = 20_000): Promise<string> {
  const text = (await agentEval(
    `(document.querySelector('main, article, [role=main]')?.innerText || document.body?.innerText || '')`
  )) as string
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n… (cortado em ${maxChars} caracteres)` : text
}

/** Lista os elementos clicáveis/digitáveis visíveis, com um seletor para usar em click/type. */
export async function agentElements(): Promise<string> {
  return (await agentEval(`(() => {
    const out = []
    const sel = 'a[href], button, input, textarea, select, [role=button], [role=link], [contenteditable=true], [onclick]'
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue
      if (!el.dataset.osvaRef) el.dataset.osvaRef = String((window.__osvaRefN = (window.__osvaRefN || 0) + 1))
      const label = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.name || '').trim().replace(/\\s+/g, ' ').slice(0, 80)
      const kind = el.tagName.toLowerCase() + (el.type ? '[' + el.type + ']' : '')
      out.push('[data-osva-ref="' + el.dataset.osvaRef + '"]  ' + kind + '  ' + JSON.stringify(label))
      if (out.length >= 150) break
    }
    return out.join('\\n') || 'Nenhum elemento interativo visível.'
  })()`)) as string
}

export async function agentClick(selector: string): Promise<BrowserState> {
  const contents = liveContents()
  const result = (await agentEval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return 'missing'
    el.scrollIntoView({ block: 'center' })
    el.focus?.()
    el.click()
    return 'ok'
  })()`)) as string
  if (result === 'missing') throw new Error(`Nenhum elemento encontrado para o seletor: ${selector}`)
  await wait(200)
  await settle(contents)
  return browserState()
}

export async function agentType(selector: string, text: string, submit: boolean): Promise<BrowserState> {
  const contents = liveContents()
  const result = (await agentEval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return 'missing'
    el.scrollIntoView({ block: 'center' })
    el.focus()
    if ('value' in el) {
      const proto = Object.getPrototypeOf(el)
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      setter ? setter.call(el, '') : (el.value = '')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    } else if (el.isContentEditable) {
      el.textContent = ''
    }
    return 'ok'
  })()`)) as string
  if (result === 'missing') throw new Error(`Nenhum elemento encontrado para o seletor: ${selector}`)
  // digita como teclado de verdade: frameworks (React, Vue) percebem a mudança
  await contents.insertText(text)
  if (submit) {
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
    contents.sendInputEvent({ type: 'char', keyCode: '\r' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
    await wait(200)
    await settle(contents)
  }
  return browserState()
}

export async function agentPressKey(key: string): Promise<BrowserState> {
  const contents = liveContents()
  contents.sendInputEvent({ type: 'keyDown', keyCode: key })
  if (key.length === 1 || key === 'Enter') contents.sendInputEvent({ type: 'char', keyCode: key === 'Enter' ? '\r' : key })
  contents.sendInputEvent({ type: 'keyUp', keyCode: key })
  await wait(150)
  return browserState()
}

/** Print da página em PNG (base64). O painel precisa estar visível para a página ser desenhada. */
export async function agentScreenshot(): Promise<string> {
  const contents = liveContents()
  if (!browserState().url) throw new Error('Nenhuma página aberta. Use osva_browser_navigate antes.')
  revealBrowser()
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const image = await contents.capturePage()
    if (!image.isEmpty()) {
      const size = image.getSize()
      const scaled = size.width > 1280 ? image.resize({ width: 1280 }) : image
      return scaled.toPNG().toString('base64')
    }
    await wait(200)
  }
  throw new Error('Não deu para tirar o print: o painel do navegador está fechado ou pequeno demais.')
}
