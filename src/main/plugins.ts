import { app } from 'electron'
import { createHash } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'path'
import { promisify } from 'util'
import { gunzip } from 'zlib'
import { missingPluginSettings } from '../shared/types'
import { normalizeProvides } from '../shared/workItems'
import type { McpServerConfig, PluginCatalogResult, PluginItem, PluginSetting } from '../shared/types'

const gunzipAsync = promisify(gunzip)

const BUILTIN_PREFIX = 'builtin:'

/** Plugins que vêm com o app: aparecem no catálogo mesmo sem servidor de plugins. */
export const BUILTIN_PLUGINS: PluginItem[] = [
  {
    id: 'clickup',
    name: 'ClickUp',
    description:
      'Lê as conversas do dia no OsvaCode e cria cards no ClickUp com o resumo do que foi feito. Use o comando /clickup-dia.',
    version: '1.0.0',
    author: 'OsvaCode',
    category: 'Produtividade',
    builtin: true,
    provides: ['workItems'],
    mcp: { command: `${BUILTIN_PREFIX}clickup`, args: [] },
    settings: [
      {
        key: 'CLICKUP_API_TOKEN',
        label: 'Token da API do ClickUp',
        secret: true,
        required: true,
        placeholder: 'pk_…',
        help: 'No ClickUp: avatar → Configurações → Apps → API Token → Gerar/Copiar.'
      },
      {
        key: 'CLICKUP_LIST_ID',
        label: 'ID da lista padrão (opcional)',
        placeholder: '901234567890',
        help: 'Lista onde os cards são criados. Sem ela, o assistente pergunta qual lista usar.'
      }
    ]
  }
]

/** Arquivo de cada servidor embutido, gerado pelo build ao lado do index.js do processo principal. */
const BUILTIN_SERVERS: Record<string, string> = {
  clickup: 'clickup-mcp.js'
}

/** Comando real de um servidor MCP de plugin; os embutidos rodam com o próprio Electron em modo Node. */
function resolveMcp(mcp: NonNullable<PluginItem['mcp']>): { command: string; args: string[]; env: Record<string, string> } | null {
  if (!mcp.command.startsWith(BUILTIN_PREFIX)) return { command: mcp.command, args: mcp.args ?? [], env: mcp.env ?? {} }
  const file = BUILTIN_SERVERS[mcp.command.slice(BUILTIN_PREFIX.length)]
  if (!file) return null
  return {
    command: process.execPath,
    args: [join(__dirname, file)],
    env: { ELECTRON_RUN_AS_NODE: '1', OSVACODE_DATA_DIR: app.getPath('userData') }
  }
}

function normalizeSettings(raw: unknown): PluginSetting[] {
  if (!Array.isArray(raw)) return []
  const list: PluginSetting[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const obj = entry as Record<string, unknown>
    const key = typeof obj.key === 'string' ? obj.key.trim() : ''
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue
    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : key
    list.push({
      key,
      label,
      ...(obj.secret === true ? { secret: true } : {}),
      ...(obj.required === true ? { required: true } : {}),
      ...(typeof obj.placeholder === 'string' ? { placeholder: obj.placeholder } : {}),
      ...(typeof obj.help === 'string' ? { help: obj.help } : {})
    })
  }
  return list
}

function normalizeServerUrl(raw?: string): string {
  let url = (raw ?? '').trim()
  if (!url) return ''
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  return url.replace(/\/+$/, '')
}

/** Só imagem embutida: uma URL faria o app acessar servidores de terceiros. Mesmas regras do site de plugins. */
const LOGO_RE = /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/
const MAX_LOGO = 44_000

export function normalizePlugin(entry: unknown): PluginItem | null {
  if (!entry || typeof entry !== 'object') return null
  const obj = entry as Record<string, unknown>
  const id = typeof obj.id === 'string' ? obj.id.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  if (!id || !name) return null
  const description = typeof obj.description === 'string' ? obj.description.trim() : ''
  const version = typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : '1.0.0'
  const author = typeof obj.author === 'string' && obj.author.trim() ? obj.author.trim() : undefined
  const category = typeof obj.category === 'string' && obj.category.trim() ? obj.category.trim() : undefined
  const rawLogo = typeof obj.logo === 'string' ? obj.logo.trim() : ''
  const logo = rawLogo.length <= MAX_LOGO && LOGO_RE.test(rawLogo) ? rawLogo : undefined

  let mcp: PluginItem['mcp']
  if (obj.mcp && typeof obj.mcp === 'object') {
    const rawMcp = obj.mcp as Record<string, unknown>
    const command = typeof rawMcp.command === 'string' ? rawMcp.command.trim() : ''
    const args = Array.isArray(rawMcp.args)
      ? rawMcp.args.filter((item): item is string => typeof item === 'string')
      : []
    if (command) {
      mcp = { command, args }
    }
  }

  const settings = normalizeSettings(obj.settings)
  const provides = normalizeProvides(obj.provides)

  return {
    id,
    name,
    description,
    version,
    ...(author ? { author } : {}),
    ...(category ? { category } : {}),
    ...(logo ? { logo } : {}),
    ...(mcp ? { mcp } : {}),
    ...(settings.length > 0 ? { settings } : {}),
    ...(provides.length > 0 ? { provides } : {})
  }
}

/** Embutidos primeiro; um plugin do servidor com o mesmo id não substitui o embutido. */
function withBuiltins(plugins: PluginItem[]): PluginItem[] {
  const ids = new Set(BUILTIN_PLUGINS.map((plugin) => plugin.id))
  return [...BUILTIN_PLUGINS, ...plugins.filter((plugin) => !ids.has(plugin.id))]
}

/**
 * Consulta o servidor de plugins configurado pelo usuário.
 * Aceita respostas no formato `{ plugins: [...] }` ou `[...]` em `/plugins`, `/plugins.json` ou na raiz da URL.
 */
export async function fetchPluginsCatalog(rawUrl?: string): Promise<PluginCatalogResult> {
  const base = normalizeServerUrl(rawUrl)
  if (!base) {
    return {
      online: false,
      message: 'Mostrando os plugins que vêm com o OsvaCode. Informe a URL de um servidor de plugins para ver mais.',
      plugins: withBuiltins([])
    }
  }

  const endpoints = [`${base}/plugins`, `${base}/plugins.json`, base]
  let lastError = ''

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000)
      })
      if (!response.ok) {
        lastError = `Servidor respondeu com status ${response.status}.`
        continue
      }
      const data = (await response.json()) as unknown
      const list = Array.isArray(data)
        ? data
        : data && typeof data === 'object' && Array.isArray((data as { plugins?: unknown }).plugins)
          ? (data as { plugins: unknown[] }).plugins
          : null
      if (!list) {
        lastError = 'Formato de catálogo inválido retornado pelo servidor.'
        continue
      }
      const plugins = list.map(normalizePlugin).filter((item): item is PluginItem => item !== null)
      return {
        online: true,
        message:
          plugins.length === 0
            ? 'Servidor conectado · nenhum plugin publicado no catálogo ainda.'
            : `Servidor conectado · ${plugins.length} plugin${plugins.length === 1 ? '' : 's'} disponível${plugins.length === 1 ? '' : 'is'}.`,
        plugins: withBuiltins(plugins)
      }
    } catch (err) {
      lastError =
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar ao servidor de plugins.'
    }
  }

  return {
    online: false,
    message: `Não foi possível conectar ao servidor (${base}): ${lastError}`,
    plugins: withBuiltins([])
  }
}

/**
 * Converte plugins instalados e habilitados que possuem configuração MCP em servidores MCP ativos.
 * Os valores preenchidos pelo usuário (token etc.) entram como variáveis de ambiente.
 * Plugin publicado como `npx -y https://….tgz` roda da cópia baixada por preparePluginPackages,
 * quando ela já existe; até lá, segue pelo npx.
 */
export function pluginMcpServers(installed: PluginItem[] | undefined): McpServerConfig[] {
  if (!Array.isArray(installed)) return []
  const servers: McpServerConfig[] = []
  for (const plugin of installed) {
    if (plugin.enabled === false) continue
    // embutidos usam sempre a definição desta versão do app, não a cópia de quando foram instalados
    const definition = plugin.builtin ? (BUILTIN_PLUGINS.find((item) => item.id === plugin.id) ?? plugin) : plugin
    if (!definition.mcp?.command) continue
    // falta token (ou outro campo obrigatório): o servidor só falharia; a tela de Plugins avisa o que preencher
    if (missingPluginSettings(definition.settings, plugin.config).length > 0) continue
    const resolved = resolveMcp(definition.mcp)
    if (!resolved) continue
    const userEnv: Record<string, string> = {}
    for (const setting of definition.settings ?? []) {
      const value = plugin.config?.[setting.key]?.trim()
      if (value) userEnv[setting.key] = value
    }
    const url = definition.builtin ? null : npxTarballUrl(definition.mcp)
    const local = url ? readyEntry(packageDir(plugin.id, url), url) : null
    servers.push({
      id: `plugin-${plugin.id}`,
      name: `Plugin: ${plugin.name}`,
      // cópia local: roda com o próprio Electron em modo Node, sem npx, rede nem Node instalado
      command: local ? process.execPath : resolved.command,
      args: local ? [local] : resolved.args,
      // nos embutidos e na cópia local, o modo Node do app não pode ser trocado pelo usuário
      env: definition.builtin
        ? { ...userEnv, ...resolved.env }
        : local
          ? { ...resolved.env, ...userEnv, ELECTRON_RUN_AS_NODE: '1' }
          : { ...resolved.env, ...userEnv },
      enabled: true
    })
  }
  return servers
}

/* ---------------------------------------------------------------------------
 * Pacotes de plugin baixados uma vez.
 *
 * Com `npx -y https://….tgz`, cada subida do servidor (no app e em cada sessão do
 * Claude CLI) consultava a URL e montava o pacote de novo: ~4 s e rede toda vez.
 * Agora o .tgz é baixado uma vez para <userData>/plugin-packages/<plugin>/<hash da URL>
 * e roda de lá. Só pacotes sem dependências (um `npm install` ficaria para depois).
 * A confiança é a mesma do npx: o código vem da URL publicada no plugin, só por https.
 * ------------------------------------------------------------------------- */

const PACKAGE_MAX_BYTES = 20 * 1024 * 1024
/** Falhou ao baixar ou o pacote não serve: só tenta de novo depois disso. */
const PACKAGE_RETRY_MS = 10 * 60_000
const READY_FILE = '.osvacode-ready.json'

function packagesRoot(): string {
  return join(app.getPath('userData'), 'plugin-packages')
}

function safeSegment(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'plugin'
}

function packageDir(pluginId: string, url: string): string {
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 16)
  return join(packagesRoot(), safeSegment(pluginId), hash)
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** URL do pacote quando o comando é exatamente `npx -y https://….tgz`; senão null. */
function npxTarballUrl(mcp: { command: string; args?: string[] }): string | null {
  const command = basename(mcp.command).toLowerCase().replace(/\.(cmd|exe)$/, '')
  if (command !== 'npx') return null
  const rest = (mcp.args ?? []).filter((arg) => arg !== '-y' && arg !== '--yes')
  if (rest.length !== 1) return null
  try {
    const url = new URL(rest[0])
    return url.protocol === 'https:' && url.pathname.endsWith('.tgz') ? url.toString() : null
  } catch {
    return null
  }
}

/** Pastas já prontas → arquivo de entrada. Só guarda acertos: um download novo é visto na próxima leitura. */
const readyCache = new Map<string, string>()

function readyEntry(dir: string, url: string): string | null {
  const cached = readyCache.get(dir)
  if (cached) return cached
  try {
    const data = JSON.parse(readFileSync(join(dir, READY_FILE), 'utf8')) as { url?: unknown; entry?: unknown }
    if (data.url !== url || typeof data.entry !== 'string') return null
    const file = resolve(dir, data.entry)
    if (!isInside(dir, file) || !existsSync(file)) return null
    readyCache.set(dir, file)
    return file
  } catch {
    return null
  }
}

interface TarEntry {
  path: string
  kind: 'file' | 'dir'
  data: Buffer
}

/** Lê um .tar (formato do `npm pack`). Links e tipos especiais ficam de fora. */
function tarEntries(buffer: Buffer): TarEntry[] {
  const entries: TarEntry[] = []
  let offset = 0
  let longPath: string | null = null
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const field = (start: number, length: number): string => {
      const raw = header.subarray(start, start + length)
      const end = raw.indexOf(0)
      return raw.subarray(0, end === -1 ? length : end).toString('utf8')
    }
    const size = parseInt(field(124, 12).trim() || '0', 8)
    if (!Number.isFinite(size) || size < 0) throw new Error('Pacote corrompido.')
    const type = field(156, 1) || '0'
    const prefix = field(257, 6).startsWith('ustar') ? field(345, 155) : ''
    const name = field(0, 100)
    const start = offset + 512
    const data = buffer.subarray(start, start + size)
    if (data.length < size) throw new Error('Pacote cortado.')
    offset = start + Math.ceil(size / 512) * 512
    if (type === 'x') {
      // cabeçalho PAX: o caminho longo vale para a próxima entrada
      longPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'))?.[1] ?? null
      continue
    }
    if (type === 'L') {
      longPath = data.toString('utf8').replace(/\0[\s\S]*$/, '')
      continue
    }
    const path = longPath ?? (prefix ? `${prefix}/${name}` : name)
    longPath = null
    if (type === '0' || type === '7') entries.push({ path, kind: 'file', data })
    else if (type === '5') entries.push({ path, kind: 'dir', data })
  }
  return entries
}

/** Caminho de destino dentro da pasta; o primeiro nível ("package/") sai. Fora da pasta = null. */
function extractTarget(dir: string, raw: string): string | null {
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.')
  parts.shift()
  if (parts.length === 0 || parts.includes('..')) return null
  const target = resolve(dir, ...parts)
  return isInside(dir, target) ? target : null
}

/** Arquivo que o npx rodaria: o `bin` do package.json (ou o `main`). */
function packageEntry(pkg: Record<string, unknown>): string | null {
  const name = typeof pkg.name === 'string' ? pkg.name : ''
  if (typeof pkg.bin === 'string') return pkg.bin
  if (pkg.bin && typeof pkg.bin === 'object') {
    const bins = pkg.bin as Record<string, unknown>
    const chosen = bins[name.replace(/^@[^/]+\//, '')] ?? Object.values(bins)[0]
    if (typeof chosen === 'string') return chosen
  }
  return typeof pkg.main === 'string' ? pkg.main : null
}

async function downloadPackage(url: string, dir: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`O servidor respondeu ${response.status}.`)
  if (Number(response.headers.get('content-length') ?? 0) > PACKAGE_MAX_BYTES) throw new Error('Pacote grande demais.')
  const packed = Buffer.from(await response.arrayBuffer())
  if (packed.length > PACKAGE_MAX_BYTES) throw new Error('Pacote grande demais.')
  const tar = await gunzipAsync(packed, { maxOutputLength: PACKAGE_MAX_BYTES * 5 })

  const staging = `${dir}.tmp-${process.pid}-${Date.now()}`
  await mkdir(staging, { recursive: true })
  try {
    for (const entry of tarEntries(tar)) {
      const target = extractTarget(staging, entry.path)
      if (!target) continue
      if (entry.kind === 'dir') {
        await mkdir(target, { recursive: true })
        continue
      }
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, entry.data)
    }
    const pkg = JSON.parse(await readFile(join(staging, 'package.json'), 'utf8')) as Record<string, unknown>
    const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies) : []
    if (deps.length > 0) throw new Error('O pacote tem dependências; segue pelo npx.')
    const entry = packageEntry(pkg)
    const file = entry ? resolve(staging, entry) : ''
    if (!file || !isInside(staging, file) || !existsSync(file)) throw new Error('O pacote não diz qual arquivo rodar.')
    // a marca de pronto é o último arquivo: pasta sem ela nunca é usada
    await writeFile(join(staging, READY_FILE), JSON.stringify({ url, entry: relative(staging, file) }))
    await rm(dir, { recursive: true, force: true })
    await rename(staging, dir)
  } catch (err) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }
}

const preparing = new Map<string, Promise<boolean>>()
const failedAt = new Map<string, number>()

/**
 * Baixa, em segundo plano, os pacotes dos plugins que rodam por `npx -y https://….tgz`
 * e apaga cópias de versões e plugins que saíram. Devolve true se algum ficou pronto
 * agora (aí vale sincronizar os servidores MCP para trocar o npx pela cópia local).
 */
export async function preparePluginPackages(installed: PluginItem[] | undefined): Promise<boolean> {
  if (!Array.isArray(installed)) return false
  const wanted = new Map<string, string>()
  for (const plugin of installed) {
    if (plugin.enabled === false || plugin.builtin || !plugin.mcp?.command) continue
    const url = npxTarballUrl(plugin.mcp)
    if (url) wanted.set(packageDir(plugin.id, url), url)
  }

  const results = await Promise.all(
    [...wanted].map(([dir, url]) => {
      if (readyEntry(dir, url)) return false
      const last = failedAt.get(dir)
      if (last && Date.now() - last < PACKAGE_RETRY_MS) return false
      let job = preparing.get(dir)
      if (!job) {
        job = downloadPackage(url, dir)
          .then(() => {
            failedAt.delete(dir)
            return true
          })
          .catch((err: unknown) => {
            failedAt.set(dir, Date.now())
            console.warn(`[plugins] cópia local de ${url} indisponível:`, err instanceof Error ? err.message : err)
            return false
          })
          .finally(() => preparing.delete(dir))
        preparing.set(dir, job)
      }
      return job
    })
  )

  // limpeza só sem download em andamento, para não apagar a pasta temporária de outro
  if (preparing.size === 0) await removeUnusedPackages(new Set(wanted.keys()))
  return results.some(Boolean)
}

async function removeUnusedPackages(keep: Set<string>): Promise<void> {
  const root = packagesRoot()
  const plugins = await readdir(root).catch(() => [] as string[])
  for (const pluginFolder of plugins) {
    const folder = join(root, pluginFolder)
    const versions = await readdir(folder).catch(() => [] as string[])
    for (const version of versions) {
      const dir = join(folder, version)
      if (keep.has(dir)) continue
      readyCache.delete(dir)
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
    if ((await readdir(folder).catch(() => ['?'])).length === 0) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}
