import { WebContentsView, session, shell, type BrowserWindow, type Rectangle } from 'electron'
import { createReadStream, promises as fs, watch, type FSWatcher } from 'fs'
import { createServer, get, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'path'
import { GAME_SHIM, GAME_SHIM_MARK } from '../shared/gameShim'
import type {
  GameCommand,
  GameLogEntry,
  GameLogLevel,
  GameSource,
  GameSourceScan,
  GameState
} from '../shared/types'

const PARTITION = 'persist:osvacode-game'
const MAX_LOGS = 500
/** Portas em que os servidores de dev mais usados para jogos web costumam subir. */
const DEV_PORTS = [5173, 5174, 5175, 3000, 3001, 8080, 8081, 8000, 8001, 5500, 5501, 4173, 4200, 1234, 9000, 8888, 8060, 7456]
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', '.next', '.cache', '.turbo', 'coverage', 'out'])

let host: BrowserWindow | null = null
let view: WebContentsView | null = null
let preloadPath = ''
let bounds: Rectangle | null = null

let sourceLabel = ''
let status: GameState['status'] = 'idle'
let lastError: string | undefined
let paused = false
let focused = false
let fps: number | null = null
let autoReload = true
let shimSeen = false
/** Pausado automaticamente porque o painel ficou escondido (retoma quando volta). */
let autoPaused = false

let logs: GameLogEntry[] = []
let nextLogId = 1
let logsTimer: NodeJS.Timeout | null = null

let server: Server | null = null
let serverPort = 0
let serverRoot: string | null = null

let watcher: FSWatcher | null = null
let watchTimer: NodeJS.Timeout | null = null

export function attachGamePreview(window: BrowserWindow, preload: string): void {
  host = window
  preloadPath = preload
  const gameSession = session.fromPartition(PARTITION)
  // jogos precisam de pointer lock; o resto (câmera, microfone, localização…) fica negado
  gameSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'pointerLock' || permission === 'clipboard-sanitized-write')
  })
  // 404 de fetch/XHR/assets não chega ao console do Chromium: registra pela rede
  gameSession.webRequest.onCompleted((details) => {
    if (details.statusCode < 400 || details.webContentsId !== liveContents()?.id) return
    if (/\/favicon\.ico(\?|$)/i.test(details.url)) return
    addLog('error', `HTTP ${details.statusCode} ao carregar ${shortSource(details.url)}`, details.url)
  })
  gameSession.webRequest.onErrorOccurred((details) => {
    if (details.webContentsId !== liveContents()?.id || details.error === 'net::ERR_ABORTED') return
    if (details.resourceType === 'mainFrame') return // did-fail-load já registra
    addLog('error', `${details.error} ao carregar ${shortSource(details.url)}`, details.url)
  })
  window.on('closed', () => {
    detachGamePreview()
  })
}

export function detachGamePreview(): void {
  stopWatching()
  destroyView()
  server?.close()
  server = null
  serverPort = 0
  serverRoot = null
  host = null
}

export function gameState(): GameState {
  const contents = liveContents()
  const current = contents?.getURL() ?? ''
  return {
    url: current === 'about:blank' ? '' : current,
    title: contents?.getTitle() ?? '',
    status,
    sourceLabel,
    muted: contents?.isAudioMuted() ?? false,
    paused,
    focused,
    fps,
    autoReload,
    watching: watcher !== null,
    error: lastError
  }
}

export function gameLogs(): GameLogEntry[] {
  return logs
}

export function clearGameLogs(): void {
  logs = []
  pushLogs()
}

export function setGameBounds(next: Rectangle | null): void {
  bounds = next && next.width >= 8 && next.height >= 8 ? next : null
  applyBounds()
}

export async function loadGame(source: GameSource, folder: string | null): Promise<GameState> {
  let url: string
  if (source.kind === 'server') {
    const parsed = parseHttp(source.target)
    if (!parsed) return fail('Endereço inválido. Use http:// ou https://.')
    url = parsed
    stopWatching()
    serverRoot = null
  } else {
    if (!folder) return fail('Escolha uma pasta de trabalho para abrir um HTML do projeto.')
    const abs = insideFolder(folder, source.target)
    if (!abs) return fail('O arquivo precisa estar dentro da pasta de trabalho.')
    const info = await fs.stat(abs).catch(() => null)
    if (!info?.isFile()) return fail(`Não encontrei ${source.target} na pasta.`)
    serverRoot = dirname(abs)
    const port = await ensureServer()
    url = `http://127.0.0.1:${port}/${encodeURIComponent(basename(abs))}`
    startWatching(serverRoot)
  }

  let contents: Electron.WebContents
  try {
    contents = ensureView()
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Não consegui abrir o jogo.')
  }
  autoPaused = false
  sourceLabel = source.label
  lastError = undefined
  paused = false
  fps = null
  shimSeen = false
  status = 'loading'
  logs = []
  pushLogs()
  pushState()
  await contents.loadURL(url).catch(() => {})
  contents.focus()
  pushState()
  return gameState()
}

export function gameCommand(command: GameCommand): GameState {
  const contents = liveContents()
  if (!contents) return gameState()
  switch (command) {
    case 'reload':
      restart(false)
      break
    case 'hard-reload':
      restart(true)
      break
    case 'pause':
    case 'resume':
      autoPaused = false
      void setShimPaused(command === 'pause')
        .then((result) => {
          if (result === null) {
            addLog('warn', 'Este jogo não aceita pausa: o script do painel não carregou nele.')
            return
          }
          paused = result
          if (status === 'running' || status === 'paused') status = paused ? 'paused' : 'running'
          pushState()
        })
      break
    case 'mute':
    case 'unmute':
      contents.setAudioMuted(command === 'mute')
      break
    case 'stop':
      stopWatching()
      destroyView()
      serverRoot = null
      autoPaused = false
      status = 'idle'
      sourceLabel = ''
      paused = false
      fps = null
      lastError = undefined
      break
    case 'focus':
      contents.focus()
      break
  }
  pushState()
  return gameState()
}

export function setGameAutoReload(enabled: boolean): GameState {
  autoReload = enabled
  if (enabled && serverRoot && liveContents()) startWatching(serverRoot)
  else if (!enabled) stopWatching()
  pushState()
  return gameState()
}

// ---------- detecção ----------

export async function detectGameSources(folder: string | null): Promise<GameSourceScan> {
  const own = new Set<number>([serverPort])
  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (rendererUrl) {
    const port = Number(new URL(rendererUrl).port)
    if (port) own.add(port) // o próprio OsvaCode em modo dev
  }
  const [servers, files] = await Promise.all([
    Promise.all(DEV_PORTS.filter((port) => !own.has(port)).map(probePort)),
    folder ? findHtmlFiles(folder) : Promise.resolve([])
  ])
  const sources: GameSource[] = [
    ...servers.filter((item): item is GameSource => item !== null),
    ...files.map<GameSource>((path) => ({ kind: 'file', target: path, label: path, detail: 'Arquivo da pasta' }))
  ]
  let hint: string | undefined
  if (folder && !sources.some((item) => item.kind === 'server')) {
    const script = await devScript(folder)
    if (script) hint = `Nenhum servidor de dev respondeu. Rode \`${script}\` no terminal e procure de novo.`
  }
  return { sources, hint }
}

async function probePort(port: number): Promise<GameSource | null> {
  for (const hostname of ['127.0.0.1', '::1']) {
    const page = await fetchPage(hostname, port)
    if (!page) continue
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(page.body)?.[1]?.trim()
    return {
      kind: 'server',
      target: `http://localhost:${port}/`,
      label: title || `localhost:${port}`,
      detail: `${serverKind(page)} · porta ${port}`
    }
  }
  return null
}

function fetchPage(hostname: string, port: number): Promise<{ body: string; headers: IncomingMessage['headers'] } | null> {
  return new Promise((done) => {
    const request = get({ hostname, port, path: '/', timeout: 700, headers: { accept: 'text/html' } }, (response) => {
      const type = String(response.headers['content-type'] ?? '')
      if ((response.statusCode ?? 500) >= 400 || !type.includes('html')) {
        response.resume()
        done(null)
        return
      }
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => {
        body += chunk
        if (body.length > 65536) response.destroy()
      })
      response.on('close', () => done({ body, headers: response.headers }))
      response.on('error', () => done({ body, headers: response.headers }))
    })
    request.on('timeout', () => request.destroy())
    request.on('error', () => done(null))
  })
}

function serverKind(page: { body: string; headers: IncomingMessage['headers'] }): string {
  const body = page.body
  if (body.includes('/@vite/client')) return 'Vite'
  if (/webpack-dev-server|webpack/i.test(body)) return 'Webpack'
  if (/live-server|livereload/i.test(body)) return 'Live Server'
  if (/parcel/i.test(body)) return 'Parcel'
  const powered = String(page.headers['x-powered-by'] ?? page.headers.server ?? '')
  return powered ? powered.split('/')[0] : 'Servidor local'
}

async function findHtmlFiles(folder: string): Promise<string[]> {
  const found: string[] = []
  let visited = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 4 || visited > 1500 || found.length >= 40) return
    visited++
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.isFile() && /\.html?$/i.test(entry.name) && (depth === 0 || /^index\.html?$/i.test(entry.name))) {
        found.push(relative(folder, join(dir, entry.name)).split('\\').join('/'))
      }
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) {
        await walk(join(dir, entry.name), depth + 1)
      }
    }
  }
  await walk(folder, 0)
  // index.html primeiro, depois os de build (dist, build, export…), e os mais rasos antes
  const score = (path: string): number => {
    const name = basename(path).toLowerCase()
    const built = /^(dist|build|export|exports|web|html5|public)\//i.test(path) ? 0 : 1
    return (name.startsWith('index.') ? 0 : 10) + path.split('/').length * 2 + built
  }
  return found.sort((a, b) => score(a) - score(b) || a.localeCompare(b)).slice(0, 12)
}

async function devScript(folder: string): Promise<string | null> {
  try {
    const pkg = JSON.parse(await fs.readFile(join(folder, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>
    }
    for (const name of ['dev', 'start', 'serve']) {
      if (pkg.scripts?.[name]) return name === 'start' ? 'npm start' : `npm run ${name}`
    }
  } catch {
    // sem package.json
  }
  return null
}

// ---------- servidor local dos arquivos ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.ktx2': 'image/ktx2',
  '.basis': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream',
  '.data': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'text/plain; charset=utf-8',
  '.fbx': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.fnt': 'text/plain; charset=utf-8',
  '.atlas': 'text/plain; charset=utf-8',
  '.tmx': 'application/xml; charset=utf-8',
  '.tsx': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8'
}

function ensureServer(): Promise<number> {
  if (server && serverPort) return Promise.resolve(serverPort)
  return new Promise((done, reject) => {
    const created = createServer((request, response) => void serveFile(request, response))
    created.on('error', reject)
    created.listen(0, '127.0.0.1', () => {
      const address = created.address()
      server = created
      serverPort = typeof address === 'object' && address ? address.port : 0
      done(serverPort)
    })
  })
}

async function serveFile(request: IncomingMessage, response: ServerResponse): Promise<void> {
  // só atende pelo próprio endereço: barra DNS rebinding de páginas de fora
  const hostHeader = request.headers.host ?? ''
  if (hostHeader !== `127.0.0.1:${serverPort}` && hostHeader !== `localhost:${serverPort}`) {
    response.writeHead(403).end()
    return
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405).end()
    return
  }
  const root = serverRoot
  if (!root) {
    response.writeHead(404).end()
    return
  }
  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname)
  } catch {
    response.writeHead(400).end()
    return
  }
  let abs = resolve(root, `.${pathname}`)
  const rel = relative(root, abs)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    response.writeHead(403).end()
    return
  }
  let info = await fs.stat(abs).catch(() => null)
  if (info?.isDirectory()) {
    abs = join(abs, 'index.html')
    info = await fs.stat(abs).catch(() => null)
  }
  if (!info?.isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`Não encontrado: ${pathname}`)
    return
  }
  const headers: Record<string, string | number> = {
    'Content-Type': MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
    // isolamento de origem: libera SharedArrayBuffer (Godot 4 com threads) sem barrar CDNs
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'credentialless',
    'Cross-Origin-Resource-Policy': 'same-origin'
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ''))
  if (range && (range[1] || range[2])) {
    const size = info.size
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
    let end = range[1] && range[2] ? Number(range[2]) : size - 1
    end = Math.min(end, size - 1)
    if (start > end || start >= size) {
      response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
      return
    }
    start = Math.max(0, start)
    response.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 })
    if (request.method === 'HEAD') response.end()
    else createReadStream(abs, { start, end }).on('error', () => response.destroy()).pipe(response)
    return
  }
  response.writeHead(200, { ...headers, 'Content-Length': info.size })
  if (request.method === 'HEAD') response.end()
  else createReadStream(abs).on('error', () => response.destroy()).pipe(response)
}

// ---------- recarga ao salvar ----------

function startWatching(root: string): void {
  stopWatching()
  if (!autoReload) return
  try {
    watcher = watch(root, { recursive: true }, (_event, file) => {
      const name = String(file ?? '')
      if (!name || name.split(/[/\\]/).some((part) => part.startsWith('.') || SKIP_DIRS.has(part))) return
      if (watchTimer) clearTimeout(watchTimer)
      watchTimer = setTimeout(() => {
        watchTimer = null
        if (!liveContents()) return
        addLog('info', `Arquivo alterado (${name.split('\\').join('/')}): recarregando o jogo.`)
        restart(false)
      }, 250)
    })
    watcher.on('error', () => stopWatching())
  } catch {
    watcher = null
  }
}

function stopWatching(): void {
  if (watchTimer) clearTimeout(watchTimer)
  watchTimer = null
  watcher?.close()
  watcher = null
}

// ---------- view ----------

function ensureView(): Electron.WebContents {
  const existing = liveContents()
  if (existing) return existing
  if (!host || host.isDestroyed()) throw new Error('Janela do OsvaCode indisponível.')
  view = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  view.setBackgroundColor('#000000')
  host.contentView.addChildView(view)
  applyBounds()

  const contents = view.webContents
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (!/^https?:/i.test(url) && url !== 'about:blank') event.preventDefault()
  })
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = input.key.toLowerCase()
    // F5 / ⌘R / Ctrl+R recarregam o jogo (com Shift, sem cache) em vez de recarregar o app
    if (key === 'f5' || ((input.meta || input.control) && key === 'r')) {
      event.preventDefault()
      restart(input.shift)
    }
  })
  contents.on('did-start-loading', () => {
    if (status !== 'crashed') status = 'loading'
    pushState()
  })
  contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return
    paused = false
    autoPaused = false
    fps = null
    shimSeen = false
  })
  contents.on('dom-ready', () => {
    // garante o script mesmo se o preload não conseguiu injetar
    void contents.executeJavaScript(GAME_SHIM).catch(() => {})
  })
  contents.on('did-stop-loading', () => {
    if (status === 'loading') status = paused ? 'paused' : 'running'
    pushState()
  })
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return // -3: navegação abortada (ex.: recarregar no meio)
    status = 'error'
    lastError = `${description} (${code}) ao abrir ${url}`
    addLog('error', `Falha ao carregar: ${description}`, url)
    pushState()
  })
  contents.on('render-process-gone', (_event, details) => {
    status = 'crashed'
    lastError = `O processo do jogo parou (${details.reason}).`
    addLog('error', lastError, `código de saída ${details.exitCode}`)
    pushState()
  })
  contents.on('unresponsive', () => addLog('warn', 'O jogo parou de responder (loop travado?).'))
  contents.on('responsive', () => addLog('info', 'O jogo voltou a responder.'))
  contents.on('page-title-updated', () => pushState())
  contents.on('focus', () => {
    focused = true
    pushState()
  })
  contents.on('blur', () => {
    focused = false
    pushState()
  })
  contents.on('console-message', (_event, level, message, line, sourceId) => {
    if (message.startsWith(GAME_SHIM_MARK)) {
      handleShim(message.slice(GAME_SHIM_MARK.length))
      return
    }
    // com o script ativo, os erros não tratados já chegam com a pilha completa
    if (shimSeen && level === 3 && /^Uncaught /.test(message)) return
    // ruído: aviso de segurança do Electron (só sem empacotar) e falhas de rede (vêm do webRequest)
    if (message.includes('Electron Security Warning') || /^Failed to load resource/.test(message)) return
    const where = sourceId ? `${shortSource(sourceId)}:${line}` : undefined
    addLog(LEVELS[level] ?? 'log', message, where)
  })
  return contents
}

const LEVELS: GameLogLevel[] = ['log', 'info', 'warn', 'error']

function handleShim(raw: string): void {
  const split = raw.indexOf(':')
  if (split < 0) return
  const kind = raw.slice(0, split)
  let payload: unknown
  try {
    payload = JSON.parse(raw.slice(split + 1))
  } catch {
    return
  }
  if (kind === 'ready') {
    shimSeen = true
  } else if (kind === 'fps' && typeof payload === 'number') {
    const next = payload < 0 ? null : payload
    if (next !== fps) {
      fps = next
      pushState()
    }
  } else if (kind === 'paused' && typeof payload === 'boolean') {
    paused = payload
    if (status === 'running' || status === 'paused') status = paused ? 'paused' : 'running'
    pushState()
  } else if (kind === 'error' && payload && typeof payload === 'object') {
    const { message, detail } = payload as { message?: unknown; detail?: unknown }
    const text = String(message ?? 'Erro')
    let stack = typeof detail === 'string' ? detail : ''
    // a pilha do V8 começa repetindo a mensagem
    if (stack.startsWith(text)) stack = stack.slice(text.length).replace(/^\n/, '')
    addLog('error', text, stack.trim() ? stack : undefined)
  }
}

function restart(hard: boolean): void {
  const contents = liveContents()
  if (!contents) return
  lastError = undefined
  if (status === 'crashed' || status === 'error') status = 'loading'
  if (hard) contents.reloadIgnoringCache()
  else contents.reload()
}

function destroyView(): void {
  if (!view) return
  const contents = view.webContents
  if (host && !host.isDestroyed()) {
    try {
      host.contentView.removeChildView(view)
    } catch {
      // a janela já pode ter sido destruída
    }
  }
  if (!contents.isDestroyed()) contents.close()
  view = null
  focused = false
}

function setShimPaused(value: boolean): Promise<boolean | null> {
  const contents = liveContents()
  if (!contents) return Promise.resolve(null)
  return contents
    .executeJavaScript(`window.__osvacodeGame ? window.__osvacodeGame.setPaused(${value}) : null`)
    .then((result: unknown) => (typeof result === 'boolean' ? result : null))
    .catch(() => null)
}

function applyBounds(): void {
  if (!view) return
  if (!bounds) {
    view.setVisible(false)
    // escondido, o jogo para de desenhar mas o áudio seguiria tocando sem controles à vista
    if (!paused && (status === 'running' || status === 'loading')) {
      autoPaused = true
      void setShimPaused(true)
    }
    return
  }
  if (autoPaused) {
    autoPaused = false
    void setShimPaused(false)
  }
  view.setVisible(true)
  view.setBounds({
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height)
  })
}

function liveContents(): Electron.WebContents | null {
  const contents = view?.webContents
  return contents && !contents.isDestroyed() ? contents : null
}

// ---------- estado e console ----------

function fail(message: string): GameState {
  lastError = message
  addLog('error', message)
  pushState()
  return gameState()
}

function addLog(level: GameLogLevel, message: string, detail?: string): void {
  const last = logs[logs.length - 1]
  if (last && last.level === level && last.message === message && last.detail === detail) {
    logs = [...logs.slice(0, -1), { ...last, count: last.count + 1, at: Date.now() }]
  } else {
    logs = [...logs, { id: nextLogId++, level, message, detail, at: Date.now(), count: 1 }]
    if (logs.length > MAX_LOGS) logs = logs.slice(-MAX_LOGS)
  }
  if (!logsTimer) logsTimer = setTimeout(pushLogs, 120)
}

function pushLogs(): void {
  if (logsTimer) clearTimeout(logsTimer)
  logsTimer = null
  if (!host || host.isDestroyed()) return
  host.webContents.send('game:logs', logs)
}

function pushState(): void {
  if (!host || host.isDestroyed()) return
  host.webContents.send('game:state', gameState())
}

function shortSource(source: string): string {
  try {
    const url = new URL(source)
    return url.pathname.split('/').filter(Boolean).slice(-2).join('/') || url.host
  } catch {
    return source
  }
}

function parseHttp(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  try {
    const url = new URL(withScheme)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

function insideFolder(folder: string, input: string): string | null {
  const abs = resolve(folder, input)
  const rel = relative(folder, abs)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return abs
}
