/**
 * Integração com o Canva pelo servidor MCP oficial (https://mcp.canva.com/mcp).
 * O app não fixa os nomes das ferramentas: o Canva muda a lista com o tempo.
 * Aqui ficam só o preset do servidor e a leitura dos designs nas respostas.
 */

export interface CanvaDesign {
  designId: string
  title: string
  editUrl?: string
  viewUrl?: string
  thumbnailUrl?: string
  /** presentation, doc, whiteboard, social post… quando o Canva informa. */
  designType?: string
}

export const CANVA_SERVER_ID = 'canva'

/** Servidor remoto do Canva via mcp-remote: o login (OAuth) abre no navegador. */
export const CANVA_MCP_PRESET = {
  id: CANVA_SERVER_ID,
  name: 'Canva',
  command: 'npx',
  args: ['-y', 'mcp-remote@latest', 'https://mcp.canva.com/mcp'],
  enabled: true
}

export const CANVA_EXPORT_FORMATS = ['pdf', 'png', 'jpg', 'pptx'] as const
export type CanvaExportFormat = (typeof CANVA_EXPORT_FORMATS)[number]

export function isCanvaServer(server: { id?: string; name?: string; command?: string; args?: string[] }): boolean {
  const text = [server.id, server.name, server.command, ...(server.args ?? [])].join(' ')
  return /canva/i.test(text)
}

const DESIGN_URL = /https:\/\/(?:www\.)?canva\.com\/design\/([A-Za-z0-9_-]{6,})(?:\/[^\s"'<>)\]]*)?/g

/** Designs citados no retorno de uma ferramenta do Canva (JSON ou texto). */
export function designsFromToolResult(text: string): CanvaDesign[] {
  const found = new Map<string, CanvaDesign>()
  const merge = (design: CanvaDesign): void => {
    const previous = found.get(design.designId)
    found.set(design.designId, {
      ...previous,
      ...Object.fromEntries(Object.entries(design).filter(([, value]) => value !== undefined && value !== '')),
      title: design.title || previous?.title || 'Design do Canva'
    } as CanvaDesign)
  }

  for (const value of jsonValues(text)) walk(value, merge)

  for (const match of text.matchAll(DESIGN_URL)) {
    const url = match[0]
    if (found.has(match[1])) continue
    merge({
      designId: match[1],
      title: 'Design do Canva',
      ...(/\/edit/.test(url) ? { editUrl: url } : { viewUrl: url })
    })
  }
  return [...found.values()]
}

/** Links https de um retorno de exportação, na ordem em que aparecem. */
export function urlsFromText(text: string): string[] {
  const urls = new Set<string>()
  for (const value of jsonValues(text)) collectUrls(value, urls)
  for (const match of text.matchAll(/https:\/\/[^\s"'<>)\]]+/g)) urls.add(match[0])
  return [...urls]
}

function collectUrls(value: unknown, urls: Set<string>): void {
  if (typeof value === 'string') {
    if (/^https:\/\//.test(value)) urls.add(value)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectUrls(item, urls)
    return
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectUrls(item, urls)
  }
}

function walk(value: unknown, merge: (design: CanvaDesign) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, merge)
    return
  }
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  const design = designFromRecord(record)
  if (design) merge(design)
  for (const child of Object.values(record)) {
    if (child && typeof child === 'object') walk(child, merge)
  }
}

function designFromRecord(record: Record<string, unknown>): CanvaDesign | null {
  const urls = (record.urls && typeof record.urls === 'object' ? record.urls : {}) as Record<string, unknown>
  const editUrl = str(urls.edit_url) ?? str(record.edit_url) ?? str(record.editUrl)
  const viewUrl = str(urls.view_url) ?? str(record.view_url) ?? str(record.viewUrl) ?? str(record.url)
  const thumbnail = record.thumbnail as Record<string, unknown> | string | undefined
  const thumbnailUrl =
    (typeof thumbnail === 'string' ? thumbnail : str(thumbnail?.url)) ??
    str(record.thumbnail_url) ??
    str(record.thumbnailUrl)
  const fromUrl = (editUrl ?? viewUrl ?? '').match(/canva\.com\/design\/([A-Za-z0-9_-]+)/)?.[1]
  const designId = str(record.design_id) ?? str(record.designId) ?? fromUrl ?? (editUrl || thumbnailUrl ? str(record.id) : undefined)
  if (!designId) return null
  // um id solto, sem link nem miniatura, não basta para ser um design
  if (!editUrl && !viewUrl && !thumbnailUrl && !str(record.design_id) && !str(record.designId)) return null
  return {
    designId,
    title: str(record.title) ?? str(record.name) ?? '',
    editUrl,
    viewUrl: viewUrl && /canva\.com/.test(viewUrl) ? viewUrl : undefined,
    thumbnailUrl,
    designType: str(record.design_type) ?? str(record.designType) ?? str(record.type)
  }
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function jsonValues(text: string): unknown[] {
  const values: unknown[] = []
  try {
    values.push(JSON.parse(text))
    return values
  } catch {
    // o texto pode ter JSON no meio
  }
  for (let start = 0; start < text.length; start++) {
    const open = text[start]
    if (open !== '{' && open !== '[') continue
    const end = matchingEnd(text, start)
    if (end < 0) continue
    try {
      values.push(JSON.parse(text.slice(start, end + 1)))
      start = end
    } catch {
      // segue procurando
    }
  }
  return values
}

function matchingEnd(text: string, start: number): number {
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (inString) {
      if (char === '\\') i++
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{' || char === '[') depth++
    else if (char === '}' || char === ']') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}
