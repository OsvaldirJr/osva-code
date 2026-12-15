import { app } from 'electron'
import { join } from 'path'
import { missingPluginSettings } from '../shared/types'
import type { McpServerConfig, PluginCatalogResult, PluginItem, PluginSetting } from '../shared/types'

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

  return {
    id,
    name,
    description,
    version,
    ...(author ? { author } : {}),
    ...(category ? { category } : {}),
    ...(logo ? { logo } : {}),
    ...(mcp ? { mcp } : {}),
    ...(settings.length > 0 ? { settings } : {})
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
    servers.push({
      id: `plugin-${plugin.id}`,
      name: `Plugin: ${plugin.name}`,
      command: resolved.command,
      args: resolved.args,
      // nos embutidos, o ambiente do app (modo Node, pasta de dados) não pode ser trocado pelo usuário
      env: definition.builtin ? { ...userEnv, ...resolved.env } : { ...resolved.env, ...userEnv },
      enabled: true
    })
  }
  return servers
}
