import { dialog, type BrowserWindow } from 'electron'
import { writeFileSync } from 'fs'
import { basename, join } from 'path'
import type { McpManager, NamespacedTool } from './mcp'
import { isCanvaServer, urlsFromText, type CanvaExportFormat } from '../shared/canva'
import type { CanvaStatus, McpServerConfig } from '../shared/types'

function safeName(name: string): string {
  return basename(String(name)).replace(/[\\/:*?"<>|]/g, '-') || 'artefato.html'
}

/** Grava o artefato onde o usuário escolher, começando na pasta do projeto. */
export async function saveArtifactFile(
  window: BrowserWindow,
  folder: string | null,
  defaultName: string,
  content: string,
  downloadsDir: string
): Promise<string | null> {
  const name = safeName(defaultName)
  const ext = name.includes('.') ? name.split('.').pop()! : 'html'
  const result = await dialog.showSaveDialog(window, {
    title: folder ? 'Salvar artefato no projeto' : 'Salvar artefato',
    buttonLabel: 'Salvar',
    defaultPath: join(folder || downloadsDir, name),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
  })
  if (result.canceled || !result.filePath) return null
  writeFileSync(result.filePath, String(content), 'utf-8')
  return result.filePath
}

/** Baixa um link https (exportação do Canva) para o arquivo que o usuário escolher. */
export async function downloadUrlTo(
  window: BrowserWindow,
  url: string,
  defaultName: string,
  folder: string | null,
  downloadsDir: string
): Promise<string | null> {
  if (!/^https:\/\//i.test(url)) throw new Error('Só links https podem ser baixados.')
  const name = safeName(defaultName)
  const result = await dialog.showSaveDialog(window, {
    title: 'Salvar exportação',
    buttonLabel: 'Salvar',
    defaultPath: join(folder || downloadsDir, name)
  })
  if (result.canceled || !result.filePath) return null
  const response = await fetch(url)
  if (!response.ok) throw new Error(`O download falhou (HTTP ${response.status}). O link pode ter expirado.`)
  writeFileSync(result.filePath, Buffer.from(await response.arrayBuffer()))
  return result.filePath
}


export function canvaStatus(mcp: McpManager, servers: McpServerConfig[]): CanvaStatus {
  const config = servers.find((server) => isCanvaServer(server))
  if (!config) return { configured: false, connected: false, tools: [] }
  const status = mcp.status([config])[0]
  return {
    configured: true,
    connected: Boolean(status?.connected),
    error: config.enabled ? status?.error : 'O servidor do Canva está desativado nas Configurações.',
    tools: status?.tools.map((tool) => tool.name) ?? []
  }
}

function canvaTools(mcp: McpManager, servers: McpServerConfig[]): NamespacedTool[] {
  const ids = new Set(servers.filter((server) => isCanvaServer(server)).map((server) => server.id))
  return mcp.listNamespacedTools().filter((entry) => ids.has(entry.serverId))
}

type Schema = { properties?: Record<string, { type?: string; enum?: unknown[]; properties?: Record<string, unknown> }>; required?: string[] }

function propertyNamed(schema: Schema, pattern: RegExp): string | undefined {
  return Object.keys(schema.properties ?? {}).find((key) => pattern.test(key))
}

function formatValue(schema: Schema, key: string, format: CanvaExportFormat): unknown {
  const property = schema.properties?.[key]
  if (property?.type === 'object' || property?.properties) return { type: format }
  const option = property?.enum?.find((value) => String(value).toLowerCase() === format)
  return option ?? format
}

function jobIdFrom(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const job = (parsed.job ?? parsed) as Record<string, unknown>
    const id = job.id ?? job.job_id ?? job.jobId ?? parsed.job_id ?? parsed.jobId
    return typeof id === 'string' ? id : null
  } catch {
    return text.match(/job[_ ]?id["':\s]+([A-Za-z0-9_-]{6,})/i)?.[1] ?? null
  }
}

/**
 * Exporta um design pelas ferramentas do servidor MCP do Canva. Os nomes das
 * ferramentas e dos argumentos vêm do esquema que o próprio servidor publica.
 */
export async function canvaExport(
  mcp: McpManager,
  servers: McpServerConfig[],
  designId: string,
  format: CanvaExportFormat
): Promise<{ urls: string[]; text: string }> {
  const tools = canvaTools(mcp, servers)
  if (tools.length === 0) {
    throw new Error('O Canva não está conectado. Abra Configurações → MCP e conecte o Canva.')
  }
  const exporter =
    tools.find((entry) => /^export[-_]?design$/i.test(entry.tool.name)) ??
    tools.find((entry) => /export/i.test(entry.tool.name) && !/(get|status|format)/i.test(entry.tool.name))
  if (!exporter) throw new Error('O servidor do Canva não oferece uma ferramenta de exportação.')

  const schema = (exporter.tool.inputSchema ?? {}) as Schema
  const idKey = propertyNamed(schema, /design.?id/i) ?? propertyNamed(schema, /^id$/i) ?? 'design_id'
  const formatKey = propertyNamed(schema, /format|file.?type/i) ?? 'format'
  const args: Record<string, unknown> = {
    [idKey]: designId,
    [formatKey]: formatValue(schema, formatKey, format)
  }
  let text = await mcp.callTool(exporter.fullName, args)
  let urls = exportUrls(text)

  const jobId = urls.length === 0 ? jobIdFrom(text) : null
  const poller = tools.find(
    (entry) => entry !== exporter && /export/i.test(entry.tool.name) && /(get|status|job)/i.test(entry.tool.name)
  )
  if (jobId && poller) {
    const pollSchema = (poller.tool.inputSchema ?? {}) as Schema
    const jobKey = propertyNamed(pollSchema, /job.?id|export.?id|^id$/i) ?? 'job_id'
    for (let attempt = 0; attempt < 30 && urls.length === 0; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      text = await mcp.callTool(poller.fullName, { [jobKey]: jobId })
      urls = exportUrls(text)
      if (/"status"\s*:\s*"failed"/i.test(text)) throw new Error('O Canva não conseguiu exportar este design.')
    }
  }
  if (urls.length === 0) throw new Error('O Canva não devolveu um link de download. Tente pelo chat.')
  return { urls, text }
}

/** Links de arquivo exportado: descarta os de edição e visualização do próprio Canva. */
function exportUrls(text: string): string[] {
  return urlsFromText(text).filter((url) => !/canva\.com\/design\//i.test(url))
}
