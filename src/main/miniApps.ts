import { clipboard, shell } from 'electron'
import {
  existsSync,
  lstatSync,
  realpathSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'fs'
import { homedir } from 'os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'path'
import { randomUUID } from 'crypto'
import { Inflate, strFromU8, strToU8, zipSync, type Zippable } from 'fflate'
import {
  iconIsFile,
  MINI_APP_LIMITS,
  MINI_APP_MANIFEST_VERSION,
  MINI_APP_RESERVED_DIR,
  MINI_APP_SCHEME,
  METHOD_PERMISSION,
  parseMiniAppManifest,
  safeRelativePath,
  slugifyMiniAppId,
  templateMiniApp,
  type MiniAppCallMethod,
  type MiniAppImportPreview,
  type MiniAppManifest,
  type MiniAppPermission,
  type MiniAppSummary
} from '../shared/miniApps'
import { miniAppSdkSource } from './miniAppSdk'
import { listWorkspaceFiles, readWorkspaceFile } from './workspaceActions'

/** Pasta base do OsvaCode. OSVACODE_HOME troca o lugar (útil para testar outra instalação). */
function osvaHome(): string {
  return process.env.OSVACODE_HOME?.trim() || join(homedir(), '.osvacode')
}

export function miniAppsDir(): string {
  const dir = join(osvaHome(), 'mini-apps')
  mkdirSync(dir, { recursive: true })
  return dir
}

function dataDir(): string {
  const dir = join(osvaHome(), 'mini-apps-data')
  mkdirSync(dir, { recursive: true })
  return dir
}

function appDir(id: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)) throw new Error('Id de Mini App inválido.')
  return join(miniAppsDir(), id)
}

function dataFile(id: string): string {
  return join(dataDir(), `${id}.json`)
}

function readManifest(id: string): MiniAppManifest {
  const file = join(appDir(id), 'manifest.json')
  if (!existsSync(file)) throw new Error('Este Mini App não está instalado.')
  const manifest = parseMiniAppManifest(readFileSync(file, 'utf-8'))
  if (manifest.id !== id) throw new Error('O id do manifest.json não bate com a pasta do app.')
  return manifest
}

function folderSize(dir: string): number {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) total += folderSize(full)
    else if (entry.isFile()) total += statSync(full).size
  }
  return total
}

function summary(id: string): MiniAppSummary {
  const manifest = readManifest(id)
  const dir = appDir(id)
  const info = statSync(join(dir, 'manifest.json'))
  const data = dataFile(id)
  return {
    manifest,
    path: dir,
    installedAt: statSync(dir).birthtimeMs || info.mtimeMs,
    updatedAt: info.mtimeMs,
    size: folderSize(dir),
    dataSize: existsSync(data) ? statSync(data).size : 0,
    iconUrl: iconIsFile(manifest.icon) ? `${MINI_APP_SCHEME}://${id}/${manifest.icon}` : undefined
  }
}

/** Apps instalados, do mais recente para o mais antigo. Pastas inválidas ficam de fora. */
export function listMiniApps(): MiniAppSummary[] {
  const apps: MiniAppSummary[] = []
  for (const entry of readdirSync(miniAppsDir(), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    try {
      apps.push(summary(entry.name))
    } catch (err) {
      console.warn(`Mini App ignorado (${entry.name}):`, err instanceof Error ? err.message : err)
    }
  }
  return apps.sort((a, b) => b.updatedAt - a.updatedAt)
}

// ---------------------------------------------------------------------------
// Dados do app (localStorage do iframe)

const stores = new Map<string, Map<string, string>>()
const flushTimers = new Map<string, ReturnType<typeof setTimeout>>()

function loadStore(id: string): Map<string, string> {
  let store = stores.get(id)
  if (store) return store
  store = new Map()
  const file = dataFile(id)
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf-8')) as { items?: Record<string, unknown> }
      for (const [key, value] of Object.entries(parsed.items ?? {})) {
        if (typeof value === 'string') store.set(key, value)
      }
    } catch (err) {
      console.warn(`Dados do Mini App ${id} ilegíveis; começando do zero.`, err)
    }
  }
  stores.set(id, store)
  return store
}

function writeStore(id: string): void {
  flushTimers.delete(id)
  const store = stores.get(id)
  if (!store) return
  try {
    const file = dataFile(id)
    const temp = `${file}.tmp`
    writeFileSync(temp, JSON.stringify({ version: 1, items: Object.fromEntries(store) }), 'utf-8')
    renameSync(temp, file)
  } catch (err) {
    // disco cheio ou sem permissão: os dados ficam na memória e a próxima escrita tenta de novo
    console.error(`Não foi possível gravar os dados do Mini App ${id}:`, err)
  }
}

function scheduleWrite(id: string): void {
  if (flushTimers.has(id)) return
  flushTimers.set(
    id,
    setTimeout(() => writeStore(id), 150)
  )
}

/** Grava o que ainda está pendente. Chamado ao sair do app. */
export function flushMiniAppStores(): void {
  for (const [id, timer] of [...flushTimers]) {
    clearTimeout(timer)
    writeStore(id)
  }
}

function storeBytes(store: Map<string, string>): number {
  let total = 0
  for (const [key, value] of store) total += (key.length + value.length) * 2
  return total
}

// ---------------------------------------------------------------------------
// Protocolo osva-app://<id>/<arquivo>

const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  wasm: 'application/wasm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm'
}

function contentType(path: string): string {
  const ext = path.includes('.') ? path.slice(path.lastIndexOf('.') + 1).toLowerCase() : ''
  return CONTENT_TYPES[ext] ?? 'application/octet-stream'
}

/**
 * Política de conteúdo do app. Só os arquivos do próprio app (e data:/blob:)
 * carregam; sem a permissão "network" nenhuma requisição sai do computador.
 */
function contentSecurityPolicy(manifest: MiniAppManifest): string {
  const self = `${MINI_APP_SCHEME}://${manifest.id}`
  const network = manifest.permissions.includes('network')
  const remote = network ? ' https: http:' : ''
  return [
    `default-src ${self} data: blob:`,
    `script-src ${self} 'unsafe-inline' 'unsafe-eval' blob:${remote}`,
    `style-src ${self} 'unsafe-inline' data:${remote}`,
    `img-src ${self} data: blob:${remote}`,
    `font-src ${self} data:${remote}`,
    `media-src ${self} data: blob:${remote}`,
    `connect-src ${self} data: blob:${network ? ' https: http: wss: ws:' : ''}`,
    `frame-src ${self} data: blob:${remote}`,
    `worker-src ${self} blob:`,
    `form-action ${network ? 'https: http:' : "'none'"}`,
    "base-uri 'none'"
  ].join('; ')
}

function sdkTag(id: string): string {
  return `<script src="${MINI_APP_SCHEME}://${id}/${MINI_APP_RESERVED_DIR}/sdk.js"></script>`
}

/** Põe o SDK como primeiro script do HTML, antes de qualquer código do app. */
function injectSdk(html: string, id: string): string {
  const tag = sdkTag(id)
  const head = html.match(/<head[^>]*>/i)
  if (head && head.index !== undefined) {
    const at = head.index + head[0].length
    return html.slice(0, at) + tag + html.slice(at)
  }
  const htmlTag = html.match(/<html[^>]*>/i)
  if (htmlTag && htmlTag.index !== undefined) {
    const at = htmlTag.index + htmlTag[0].length
    return html.slice(0, at) + `<head>${tag}</head>` + html.slice(at)
  }
  const doctype = html.match(/<!doctype[^>]*>/i)
  if (doctype && doctype.index !== undefined) {
    const at = doctype.index + doctype[0].length
    return html.slice(0, at) + tag + html.slice(at)
  }
  return tag + html
}

function notFound(message = 'Arquivo não encontrado neste Mini App.'): Response {
  return new Response(message, { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
}

/** Responde às requisições osva-app:// feitas pelo iframe do app. */
export function handleMiniAppRequest(request: Request): Response {
  let manifest: MiniAppManifest
  let url: URL
  try {
    url = new URL(request.url)
    manifest = readManifest(url.hostname)
  } catch {
    return notFound('Mini App não instalado.')
  }
  const headers: Record<string, string> = {
    'content-security-policy': contentSecurityPolicy(manifest),
    'cache-control': 'no-store',
    // o iframe tem origem opaca: scripts type=module e fetch para os próprios arquivos pedem CORS
    'access-control-allow-origin': '*',
    'x-content-type-options': 'nosniff'
  }
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return notFound()
  }
  if (pathname === `/${MINI_APP_RESERVED_DIR}/sdk.js`) {
    const snapshot = Object.fromEntries(loadStore(manifest.id))
    return new Response(miniAppSdkSource(manifest, snapshot), {
      headers: { ...headers, 'content-type': 'text/javascript; charset=utf-8' }
    })
  }
  const rel = pathname === '/' || pathname === '' ? manifest.entry : safeRelativePath(pathname.slice(1))
  if (!rel) return notFound()
  const root = appDir(manifest.id)
  const candidate = resolve(root, rel)
  if (!existsSync(candidate)) return notFound()
  // links simbólicos não podem apontar para fora da pasta do app
  const file = realpathSync(candidate)
  const inside = relative(realpathSync(root), file)
  if (inside.startsWith('..') || isAbsolute(inside) || !statSync(file).isFile()) return notFound()
  const type = contentType(file)
  if (type.startsWith('text/html')) {
    const html = injectSdk(readFileSync(file, 'utf-8'), manifest.id)
    return new Response(html, { headers: { ...headers, 'content-type': type } })
  }
  return new Response(readFileSync(file), { headers: { ...headers, 'content-type': type } })
}

// ---------------------------------------------------------------------------
// Ponte (window.osva) — a permissão é conferida aqui, no processo principal.

export async function callMiniApp(
  id: string,
  method: MiniAppCallMethod,
  args: unknown[],
  folder: string | null
): Promise<unknown> {
  const manifest = readManifest(id)
  const permission: MiniAppPermission | undefined = METHOD_PERMISSION[method]
  if (!permission) throw new Error(`Função desconhecida: ${String(method)}.`)
  // guardar os próprios dados é sempre permitido
  if (permission !== 'storage' && !manifest.permissions.includes(permission)) {
    throw new Error(`O app não pediu a permissão "${permission}" no manifest.json.`)
  }
  const list = Array.isArray(args) ? args : []
  switch (method) {
    case 'storage.set': {
      const store = loadStore(id)
      const key = String(list[0])
      const value = String(list[1])
      const previous = store.get(key)
      const delta = (key.length + value.length) * 2 - (previous === undefined ? 0 : (key.length + previous.length) * 2)
      if (storeBytes(store) + delta > MINI_APP_LIMITS.maxStorageBytes) {
        throw new Error('O Mini App passou do limite de 5 MB de dados.')
      }
      store.set(key, value)
      scheduleWrite(id)
      return null
    }
    case 'storage.remove':
      loadStore(id).delete(String(list[0]))
      scheduleWrite(id)
      return null
    case 'storage.clear':
      loadStore(id).clear()
      scheduleWrite(id)
      return null
    case 'clipboard.readText':
      return clipboard.readText()
    case 'clipboard.writeText':
      clipboard.writeText(String(list[0] ?? ''))
      return null
    case 'project.info':
      return folder ? { name: basename(folder), path: folder } : null
    case 'project.list':
      if (!folder) throw new Error('Não há projeto aberto. Abra uma conversa com pasta.')
      return listWorkspaceFiles(folder)
    case 'project.readFile': {
      if (!folder) throw new Error('Não há projeto aberto. Abra uma conversa com pasta.')
      const file = readWorkspaceFile(folder, String(list[0] ?? ''))
      if (file.kind !== 'text' && file.kind !== 'markdown') {
        throw new Error(file.message || 'Só arquivos de texto podem ser lidos.')
      }
      return file.text ?? ''
    }
    default:
      throw new Error(`Função desconhecida: ${String(method)}.`)
  }
}

// ---------------------------------------------------------------------------
// Exportar e importar

/** Empacota a pasta do app (sem os dados gravados) num .osvaapp (zip). */
export function exportMiniApp(id: string): { name: string; data: Buffer } {
  const manifest = readManifest(id)
  const root = appDir(id)
  const files: Zippable = {}
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) files[relative(root, full).split(sep).join('/')] = readFileSync(full)
    }
  }
  walk(root)
  return { name: `${manifest.id}-${manifest.version}.osvaapp`, data: Buffer.from(zipSync(files, { level: 6 })) }
}

interface PendingImport {
  manifest: MiniAppManifest
  files: Map<string, Uint8Array>
  createdAt: number
}

const pendingImports = new Map<string, PendingImport>()

/** Descarta pacotes lidos e nunca confirmados (mais de 30 min). */
function prunePending(): void {
  const limit = Date.now() - 30 * 60 * 1000
  for (const [token, item] of pendingImports) if (item.createdAt < limit) pendingImports.delete(token)
}

function checkLimits(count: number, bytes: number): void {
  if (count > MINI_APP_LIMITS.maxFiles) throw new Error(`O pacote tem arquivos demais (máximo ${MINI_APP_LIMITS.maxFiles}).`)
  if (bytes > MINI_APP_LIMITS.maxTotalBytes) throw new Error('O pacote passa de 25 MB.')
}

/**
 * Valida os arquivos e guarda o pacote à espera da confirmação. Aceita o
 * manifest.json na raiz ou dentro de uma única pasta (zip baixado do GitHub).
 */
function stagePackage(raw: Map<string, Uint8Array>, source: string): MiniAppImportPreview {
  let prefix = ''
  if (!raw.has('manifest.json')) {
    const candidates = [...raw.keys()].filter((path) => /^[^/]+\/manifest\.json$/.test(path))
    if (candidates.length !== 1) throw new Error('O pacote não tem um manifest.json na raiz.')
    prefix = candidates[0].slice(0, -'manifest.json'.length)
  }
  const files = new Map<string, Uint8Array>()
  for (const [path, data] of raw) {
    if (!path.startsWith(prefix)) continue
    const rel = safeRelativePath(path.slice(prefix.length))
    if (!rel) throw new Error(`O pacote tem um caminho inválido: ${path}`)
    if (rel.split('/').some((part) => part === '.git' || part === '__MACOSX' || part === '.DS_Store')) continue
    files.set(rel, data)
  }
  const manifest = parseMiniAppManifest(strFromU8(files.get('manifest.json')!))
  if (!files.has(manifest.entry)) throw new Error(`O arquivo de entrada "${manifest.entry}" não está no pacote.`)
  const size = [...files.values()].reduce((sum, data) => sum + data.length, 0)
  checkLimits(files.size, size)
  prunePending()
  const token = randomUUID()
  pendingImports.set(token, { manifest, files, createdAt: Date.now() })
  const existing = existsSync(join(appDir(manifest.id), 'manifest.json'))
  let existingVersion: string | undefined
  if (existing) {
    try {
      existingVersion = readManifest(manifest.id).version
    } catch {
      existingVersion = '?'
    }
  }
  return { token, manifest, fileCount: files.size, size, existingVersion, source }
}

class PackageLimitError extends Error {}

/**
 * Lê as entradas do zip pelo diretório central e descompacta em partes,
 * contando os bytes reais: o tamanho declarado no cabeçalho não é confiável
 * (bomba de zip), então a leitura para assim que passa do limite.
 */
function readZip(data: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const u16 = (at: number): number => view.getUint16(at, true)
  const u32 = (at: number): number => view.getUint32(at, true)
  let eocd = -1
  for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 65535); at--) {
    if (u32(at) === 0x06054b50) {
      eocd = at
      break
    }
  }
  if (eocd < 0) throw new Error('sem diretório central')
  const count = u16(eocd + 10)
  let at = u32(eocd + 16)
  if (count === 0xffff || at === 0xffffffff) throw new Error('zip64 não suportado')
  const files = new Map<string, Uint8Array>()
  let total = 0
  const decoder = new TextDecoder()
  const limit = (bytes: number): void => {
    try {
      checkLimits(files.size + 1, bytes)
    } catch (err) {
      throw new PackageLimitError((err as Error).message)
    }
  }
  for (let index = 0; index < count; index++) {
    if (u32(at) !== 0x02014b50) throw new Error('diretório central corrompido')
    const flags = u16(at + 8)
    const method = u16(at + 10)
    const compressedSize = u32(at + 20)
    const nameLength = u16(at + 28)
    const next = at + 46 + nameLength + u16(at + 30) + u16(at + 32)
    const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLength))
    const local = u32(at + 42)
    at = next
    if (name.endsWith('/')) continue
    if (flags & 1) throw new PackageLimitError('O pacote tem arquivos com senha, que não são suportados.')
    if (u32(local) !== 0x04034b50) throw new Error('cabeçalho local corrompido')
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    const compressed = data.subarray(start, start + compressedSize)
    let output: Uint8Array
    if (method === 0) {
      limit(total + compressed.length)
      output = compressed.slice()
    } else if (method === 8) {
      const chunks: Uint8Array[] = []
      let size = 0
      const inflater = new Inflate((chunk) => {
        size += chunk.length
        limit(total + size)
        chunks.push(chunk)
      })
      const step = 16 * 1024
      for (let offset = 0; offset < compressed.length; offset += step) {
        inflater.push(compressed.subarray(offset, offset + step), offset + step >= compressed.length)
      }
      output = new Uint8Array(size)
      let offset = 0
      for (const chunk of chunks) {
        output.set(chunk, offset)
        offset += chunk.length
      }
    } else {
      throw new PackageLimitError('O pacote usa um tipo de compressão que não é suportado.')
    }
    total += output.length
    files.set(name, output)
  }
  return files
}

/** Lê um .osvaapp/.zip em memória. */
export function previewMiniAppZip(data: Uint8Array, source: string): MiniAppImportPreview {
  if (data.length > MINI_APP_LIMITS.maxTotalBytes) throw new Error('O pacote passa de 25 MB.')
  let entries: Map<string, Uint8Array>
  try {
    entries = readZip(data)
  } catch (err) {
    if (err instanceof PackageLimitError) throw new Error(err.message)
    throw new Error('O arquivo não é um pacote .osvaapp/.zip válido.')
  }
  return stagePackage(entries, source)
}

/** Lê uma pasta local com manifest.json (registrar um app em desenvolvimento). */
export function previewMiniAppFolder(folder: string): MiniAppImportPreview {
  const files = new Map<string, Uint8Array>()
  let bytes = 0
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.git' || name === '.DS_Store') continue
      const full = join(dir, name)
      const info = lstatSync(full)
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) walk(full)
      else if (info.isFile()) {
        bytes += info.size
        checkLimits(files.size + 1, bytes)
        files.set(relative(folder, full).split(sep).join('/'), readFileSync(full))
      }
    }
  }
  walk(folder)
  return stagePackage(files, folder)
}

/** Baixa um pacote de uma URL https direta. */
export async function previewMiniAppUrl(rawUrl: string): Promise<MiniAppImportPreview> {
  let url: URL
  try {
    url = new URL(rawUrl.trim())
  } catch {
    throw new Error('Endereço inválido.')
  }
  if (url.protocol !== 'https:') throw new Error('Só endereços https podem ser importados.')
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.url.startsWith('https://')) throw new Error('O endereço redirecionou para um link sem https.')
  if (!response.ok) throw new Error(`O download falhou (HTTP ${response.status}).`)
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MINI_APP_LIMITS.maxTotalBytes) throw new Error('O pacote passa de 25 MB.')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('O download veio vazio.')
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MINI_APP_LIMITS.maxTotalBytes) {
      await reader.cancel()
      throw new Error('O pacote passa de 25 MB.')
    }
    chunks.push(value)
  }
  return previewMiniAppZip(Buffer.concat(chunks), url.toString())
}

/** Instala o pacote confirmado. Com replace, substitui a versão instalada (os dados ficam). */
export function installMiniApp(token: string, replace: boolean): MiniAppSummary {
  const item = pendingImports.get(token)
  if (!item) throw new Error('O pacote expirou. Importe de novo.')
  const target = appDir(item.manifest.id)
  if (existsSync(target) && !replace) throw new Error('Já existe um Mini App com esse id.')
  const staging = join(miniAppsDir(), `.instalando-${randomUUID()}`)
  const backup = join(miniAppsDir(), `.anterior-${randomUUID()}`)
  let movedOld = false
  try {
    for (const [rel, data] of item.files) {
      const file = join(staging, ...rel.split('/'))
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, data)
    }
    // a versão instalada só é apagada depois que a nova está no lugar
    if (existsSync(target)) {
      renameSync(target, backup)
      movedOld = true
    }
    renameSync(staging, target)
  } catch (err) {
    if (movedOld && !existsSync(target)) renameSync(backup, target)
    rmSync(staging, { recursive: true, force: true })
    throw err
  }
  if (movedOld) rmSync(backup, { recursive: true, force: true })
  pendingImports.delete(token)
  return summary(item.manifest.id)
}

export function cancelMiniAppImport(token: string): void {
  pendingImports.delete(token)
}

/** Manda a pasta do app e os dados dele para a Lixeira. */
export async function removeMiniApp(id: string): Promise<void> {
  const dir = appDir(id)
  const timer = flushTimers.get(id)
  if (timer) clearTimeout(timer)
  flushTimers.delete(id)
  stores.delete(id)
  if (existsSync(dir)) await shell.trashItem(dir)
  const data = dataFile(id)
  if (existsSync(data)) await shell.trashItem(data)
}

function uniqueId(base: string): string {
  let id = base
  for (let n = 2; existsSync(appDir(id)); n++) id = `${base.slice(0, 58)}-${n}`
  return id
}

function writeApp(manifest: MiniAppManifest, html: string): MiniAppSummary {
  const dir = appDir(manifest.id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, manifest.entry), html, 'utf-8')
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8')
  return summary(manifest.id)
}

/** Salva um HTML autocontido (artefato do chat) como Mini App novo. */
export function createMiniAppFromHtml(input: {
  name: string
  description: string
  icon: string
  author: string
  permissions: MiniAppPermission[]
  html: string
}): MiniAppSummary {
  const html = String(input.html ?? '')
  if (!html.trim()) throw new Error('O HTML do app está vazio.')
  if (strToU8(html).length > MINI_APP_LIMITS.maxTotalBytes) throw new Error('O HTML passa de 25 MB.')
  const manifest = parseMiniAppManifest({
    manifestVersion: MINI_APP_MANIFEST_VERSION,
    id: uniqueId(slugifyMiniAppId(input.name)),
    name: input.name,
    description: input.description,
    version: '1.0.0',
    author: input.author,
    icon: input.icon || '🧩',
    entry: 'index.html',
    permissions: input.permissions
  })
  return writeApp(manifest, html)
}

/** Cria o app de exemplo (bloco de notas) para começar. */
export function createMiniAppFromTemplate(author: string): MiniAppSummary {
  const { manifest, html } = templateMiniApp('Bloco de notas', author)
  return writeApp({ ...manifest, id: uniqueId(manifest.id) }, html)
}
