#!/usr/bin/env node
// Plugin do Figma para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: FIGMA_TOKEN, preenchido na tela de Plugins do app.
// O token fica só na memória e só vai para api.figma.com. Nada além do protocolo sai no stdout.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.figma.com'
/** Arquivos grandes levam tempo para o Figma montar. */
const TIMEOUT_MS = 60_000
const MAX_TEXT = 60_000
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Falta o token do Figma. O usuário deve gerar um no Figma (Settings → Security → Personal access tokens) e colar em ' +
  'Plugins → Instalados → Figma, no OsvaCode. Não peça o token ao usuário no chat.'

// ---------------------------------------------------------------- API

function apiError(status, headers, data) {
  const message = [data?.err ?? data?.message].filter((v) => typeof v === 'string' && v)[0] ?? 'sem detalhes'
  if (status === 401 || /invalid token|token expired/i.test(message)) {
    return `O Figma recusou o token (${status}): ${message}. Gere outro em Settings → Security → Personal access tokens e troque na tela de Plugins.`
  }
  if (status === 403) return `Sem permissão no Figma (403): ${message}. Confira se a conta abre o arquivo e se o token tem o escopo necessário.`
  if (status === 404) return `Não encontrado no Figma (404): ${message}. Confira o link e se a conta tem acesso.`
  if (status === 429) {
    const wait = Number(headers.get('retry-after'))
    return `Limite de uso da API do Figma atingido. ${wait ? `Tente de novo em ${wait >= 120 ? `${Math.ceil(wait / 60)} minutos` : `${wait} segundos`}.` : 'Espere um pouco.'}`
  }
  if (status === 400 && /too large/i.test(message)) return 'O trecho pedido é grande demais. Peça um nó menor ou um "depth" menor.'
  return `O Figma respondeu com erro ${status}: ${message}`
}

async function api(path, { method = 'GET', query, body } = {}) {
  const token = (process.env.FIGMA_TOKEN || '').trim()
  if (!token) throw new Error(LOGIN_HELP)
  const url = new URL(API + path)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }
  let res
  let raw
  try {
    res = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        'X-Figma-Token': token,
        'User-Agent': 'osvacode-plugin-figma',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    raw = await res.text()
  } catch (err) {
    const unsure = method === 'GET' ? ' Peça um nó menor ou um "depth" menor.' : ' O comentário pode ter sido publicado: confira antes de repetir.'
    if (err.name === 'TimeoutError') throw new Error(`O Figma demorou demais para responder.${unsure}`)
    if (err instanceof TypeError) throw new Error(`Não foi possível falar com o Figma. Confira a internet.${method === 'GET' ? '' : unsure}`)
    throw err
  }
  let data = raw
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    // resposta sem JSON: segue como texto
  }
  if (!res.ok) throw new Error(apiError(res.status, res.headers, data))
  return data
}

// ---------------------------------------------------------------- argumentos

/** Aceita o link do Figma ou só a chave. Em link de branch, vale a chave da branch. */
function fileKey(value) {
  const text = String(value).trim()
  const match = /^https:\/\/(?:[\w-]+\.)?figma\.com\/(?:file|design|board|proto|slides|make)\/([A-Za-z0-9]+)(?:\/branch\/([A-Za-z0-9]+))?/.exec(text)
  const key = match ? (match[2] ?? match[1]) : text
  if (!/^[A-Za-z0-9]{6,128}$/.test(key)) throw new Error('Informe "file" com o link do arquivo no Figma ou a chave dele.')
  return key
}

/** IDs informados ou, sem eles, o node-id do próprio link. O link usa 1-23 e a API, 1:23. */
function nodeIds(a) {
  let ids = a.node_ids ?? []
  if (!ids.length) {
    const match = /[?&]node-id=([^&#]+)/.exec(String(a.file))
    if (match) {
      try {
        ids = [decodeURIComponent(match[1])]
      } catch {
        // link com % solto: cai no aviso abaixo
      }
    }
  }
  if (!ids.length) throw new Error('Informe "node_ids" ou um link com node-id (no Figma: botão direito → Copy link to selection).')
  return ids.map((value) => {
    const id = String(value).trim().replace(/(\d)-(?=\d)/g, '$1:')
    if (!/^I?\d+:\d+(?:;\d+:\d+)*$/.test(id)) throw new Error(`ID de nó inválido: "${value}". Ex.: 1:23.`)
    return id
  })
}

const numeric = (value, what) => {
  const id = String(value).trim()
  if (!/^\d{1,30}$/.test(id)) throw new Error(`"${what}" deve ser só números.`)
  return id
}

const filePath = (a) => `/v1/files/${fileKey(a.file)}`

// ---------------------------------------------------------------- resumo das respostas

const round = (n) => (typeof n === 'number' ? Math.round(n * 100) / 100 : undefined)

/** Cor do Figma (0 a 1) → #RRGGBB, com a transparência no fim quando houver. */
function hex(color, opacity = 1) {
  if (!color) return undefined
  const part = (n) => Math.round(Math.min(Math.max(n, 0), 1) * 255).toString(16).padStart(2, '0')
  const alpha = (color.a ?? 1) * opacity
  return `#${part(color.r)}${part(color.g)}${part(color.b)}${alpha < 0.999 ? part(alpha) : ''}`.toUpperCase()
}

const paints = (list) => {
  const result = (list ?? []).filter((p) => p.visible !== false).map((p) => {
    if (p.type === 'SOLID') return hex(p.color, p.opacity)
    if (p.type === 'IMAGE') return { image: p.imageRef, scale: p.scaleMode }
    if (p.gradientStops) return { gradient: p.type.replace('GRADIENT_', '').toLowerCase(), stops: p.gradientStops.map((s) => `${hex(s.color)} ${Math.round(s.position * 100)}%`) }
    return p.type
  })
  return result.length ? result : undefined
}

const effects = (list) => {
  const result = (list ?? []).filter((e) => e.visible !== false).map((e) => ({
    type: e.type?.toLowerCase(), color: hex(e.color), x: e.offset?.x, y: e.offset?.y, blur: e.radius, spread: e.spread || undefined
  }))
  return result.length ? result : undefined
}

function layout(n) {
  if (!n.layoutMode || n.layoutMode === 'NONE') return undefined
  const padding = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((v) => v ?? 0)
  return {
    direction: { HORIZONTAL: 'row', VERTICAL: 'column', GRID: 'grid' }[n.layoutMode] ?? n.layoutMode,
    gap: n.itemSpacing || undefined,
    row_gap: n.counterAxisSpacing ?? n.gridRowGap,
    columns: n.gridColumnCount,
    padding: padding.some(Boolean) ? padding.join(' ') : undefined,
    justify: n.primaryAxisAlignItems?.toLowerCase(),
    align: n.counterAxisAlignItems?.toLowerCase(),
    wrap: n.layoutWrap === 'WRAP' || undefined
  }
}

const textStyle = (s) => s && {
  font: s.fontFamily, size: round(s.fontSize), weight: s.fontWeight, line_height: s.lineHeightPx && round(s.lineHeightPx),
  letter_spacing: round(s.letterSpacing) || undefined, align: s.textAlignHorizontal?.toLowerCase(),
  case: s.textCase && s.textCase !== 'ORIGINAL' ? s.textCase.toLowerCase() : undefined, decoration: s.textDecoration && s.textDecoration !== 'NONE' ? s.textDecoration.toLowerCase() : undefined
}

/** Só o que serve para reproduzir a tela em código; o JSON original é dezenas de vezes maior. */
function nodeView(n, components, parent) {
  const box = n.absoluteBoundingBox
  const children = (n.children ?? []).filter((c) => c.visible !== false)
  const fills = paints(n.fills)
  return {
    id: n.id,
    name: n.name,
    type: n.type,
    size: box ? `${round(box.width)}x${round(box.height)}` : undefined,
    // Posição dentro do nó pai: na página inteira não diria nada.
    position: box && parent ? `${round(box.x - parent.x)},${round(box.y - parent.y)}` : undefined,
    sizing: n.layoutSizingHorizontal && `${n.layoutSizingHorizontal} ${n.layoutSizingVertical}`.toLowerCase(),
    absolute: n.layoutPositioning === 'ABSOLUTE' || undefined,
    layout: layout(n),
    fills,
    strokes: paints(n.strokes),
    stroke_width: n.strokes?.length ? n.strokeWeight : undefined,
    radius: n.rectangleCornerRadii?.join(' ') ?? (n.cornerRadius || undefined),
    opacity: n.opacity !== undefined && n.opacity < 1 ? round(n.opacity) : undefined,
    effects: effects(n.effects),
    text: n.characters,
    text_style: n.type === 'TEXT' ? textStyle(n.style) : undefined,
    component: n.componentId ? (components?.[n.componentId]?.name ?? n.componentId) : undefined,
    props: n.componentProperties && Object.fromEntries(Object.entries(n.componentProperties).map(([k, v]) => [k.replace(/#.*$/, ''), v.value])),
    children: children.length ? children.map((c) => nodeView(c, components, box)) : undefined
  }
}

const published = (c) => ({ name: c.name, key: c.key, node_id: c.node_id, description: c.description || undefined, page: c.containing_frame?.pageName, frame: c.containing_frame?.name })

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const list = (description) => ({ type: 'array', items: { type: 'string' }, description })
const FILE = str('Link do arquivo no Figma ou a chave dele.')
const NODES = list('IDs dos nós, ex.: ["1:23"]. Vazio = o node-id do link.')

/** [nome, descrição, propriedades, obrigatórios, execução, escreve?] */
const DEFINITIONS = [
  ['get_me', 'Mostra qual conta do Figma está conectada.', {}, [], async () => {
    const u = await api('/v1/me')
    return { id: u.id, name: u.handle, email: u.email }
  }],
  ['get_file', 'Mostra um arquivo: páginas e telas (frames) de cada uma, com os IDs. Comece por aqui se o link não apontar para uma tela.',
    { file: FILE }, ['file'], async (a) => {
      const f = await api(filePath(a), { query: { depth: 2 } })
      return {
        name: f.name, last_modified: f.lastModified, role: f.role, editor: f.editorType,
        pages: f.document.children.map((p) => ({
          id: p.id, name: p.name,
          frames: (p.children ?? []).filter((n) => n.visible !== false).map((n) => ({
            id: n.id, name: n.name, type: n.type,
            size: n.absoluteBoundingBox ? `${round(n.absoluteBoundingBox.width)}x${round(n.absoluteBoundingBox.height)}` : undefined
          }))
        }))
      }
    }],
  ['get_design', 'Mostra como uma tela ou componente foi feito: hierarquia, layout, tamanhos, cores, textos e fontes. Use para passar o design para código, junto com export_images para ver a aparência.',
    { file: FILE, node_ids: NODES, depth: int('Níveis de camadas (padrão 8). Se a resposta vier cortada, peça nós menores.', { maximum: 30 }) }, ['file'], async (a) => {
      const ids = nodeIds(a)
      const data = await api(`${filePath(a)}/nodes`, { query: { ids: ids.join(','), depth: a.depth ?? 8 } })
      const views = ids.map((id) => {
        const found = data.nodes[id]
        return found ? nodeView(found.document, found.components) : { id, error: 'Nó não encontrado neste arquivo.' }
      })
      // Sem recuo: em árvores fundas, os espaços seriam a maior parte do texto.
      return JSON.stringify(views)
    }],
  ['export_images', 'Gera imagens de telas ou camadas e devolve os endereços para baixar. Valem por tempo limitado.',
    {
      file: FILE, node_ids: NODES, format: str('Padrão: png.', { enum: ['png', 'jpg', 'svg', 'pdf'] }),
      scale: int('Escala, de 1 a 4 (padrão 1; só em png e jpg).', { maximum: 4 })
    }, ['file'], async (a) => {
      const format = a.format ?? 'png'
      const { images, err } = await api(`/v1/images/${fileKey(a.file)}`, {
        query: { ids: nodeIds(a).join(','), format, scale: format === 'png' || format === 'jpg' ? a.scale : undefined }
      })
      if (err) throw new Error(`O Figma não gerou as imagens: ${err}`)
      return Object.entries(images).map(([id, url]) => ({ node_id: id, url: url ?? 'Não foi possível gerar: nó inexistente, invisível ou vazio.' }))
    }],
  ['get_image_fills', 'Devolve os endereços das fotos e imagens usadas no arquivo. A chave é o valor "image" visto em get_design.',
    { file: FILE, refs: list('Só estas imagens.') }, ['file'], async (a) => {
      const { meta } = await api(`${filePath(a)}/images`)
      return a.refs ? Object.fromEntries(a.refs.map((r) => [r, meta.images[r] ?? 'Não encontrada.'])) : meta.images
    }],
  ['list_components', 'Lista os componentes publicados na biblioteca do arquivo.', { file: FILE }, ['file'], async (a) => {
    const path = filePath(a)
    const [components, sets] = await Promise.all([api(`${path}/components`), api(`${path}/component_sets`)])
    return { component_sets: sets.meta.component_sets.map(published), components: components.meta.components.map(published) }
  }],
  ['list_styles', 'Lista os estilos publicados (cores, textos, efeitos) na biblioteca do arquivo.', { file: FILE }, ['file'], async (a) =>
    (await api(`${filePath(a)}/styles`)).meta.styles.map((s) => ({ name: s.name, type: s.style_type, key: s.key, node_id: s.node_id, description: s.description || undefined }))],
  ['get_variables', 'Mostra as variáveis (design tokens) do arquivo em cada modo. O Figma só libera para contas Enterprise.', { file: FILE }, ['file'], async (a) => {
    const { variables, variableCollections } = (await api(`${filePath(a)}/variables/local`)).meta
    const value = (v) => (v?.type === 'VARIABLE_ALIAS' ? `{${variables[v.id]?.name ?? v.id}}` : typeof v === 'object' ? (hex(v) ?? v) : v)
    return Object.values(variableCollections).map((c) => ({
      collection: c.name,
      variables: Object.values(variables).filter((v) => v.variableCollectionId === c.id).map((v) => ({
        name: v.name, type: v.resolvedType, values: Object.fromEntries((c.modes ?? []).map((m) => [m.name, value(v.valuesByMode?.[m.modeId])]))
      }))
    }))
  }],
  ['list_comments', 'Lista os comentários de um arquivo.', { file: FILE, include_resolved: { type: 'boolean', description: 'Trazer também os resolvidos (padrão: não).' } }, ['file'],
    async (a) => (await api(`${filePath(a)}/comments`, { query: { as_md: true } })).comments
      .filter((c) => a.include_resolved || !c.resolved_at)
      .map((c) => ({
        id: c.id, reply_to: c.parent_id || undefined, author: c.user?.handle, date: c.created_at, resolved: !!c.resolved_at,
        node_id: c.client_meta?.node_id, text: c.message
      }))],
  ['add_comment', 'Publica um comentário em um arquivo, em um nó ou em resposta a outro comentário.',
    { file: FILE, text: str('Texto.'), node_id: str('Nó em que o comentário fica preso, ex.: 1:23.'), reply_to: str('ID do comentário a responder.') }, ['file', 'text'],
    async (a) => {
      if (a.node_id && a.reply_to) throw new Error('Informe "node_id" ou "reply_to", não os dois.')
      const c = await api(`${filePath(a)}/comments`, {
        method: 'POST',
        body: {
          message: a.text,
          ...(a.reply_to ? { comment_id: numeric(a.reply_to, 'reply_to') } : {}),
          ...(a.node_id ? { client_meta: { node_id: nodeIds({ node_ids: [a.node_id] })[0], node_offset: { x: 0, y: 0 } } } : {})
        }
      })
      return { id: c.id, result: 'Comentário publicado.' }
    }, true],
  ['list_versions', 'Lista o histórico de versões de um arquivo.', { file: FILE, limit: int('Quantas versões trazer (padrão 20).', { maximum: 50 }) }, ['file'],
    async (a) => (await api(`${filePath(a)}/versions`, { query: { page_size: a.limit ?? 20 } })).versions
      .map((v) => ({ id: v.id, date: v.created_at, author: v.user?.handle, label: v.label || undefined, description: v.description || undefined }))],
  ['list_dev_resources', 'Lista os links (repositório, documentação, tarefa) ligados às camadas no Dev Mode.', { file: FILE }, ['file'], async (a) =>
    (await api(`${filePath(a)}/dev_resources`)).dev_resources.map((r) => ({ name: r.name, url: r.url, node_id: r.node_id }))],
  ['list_team_folders', 'Lista as pastas (projetos) de um time.',
    { team_id: str('ID do time: o número depois de /team/ no endereço da página do time.') }, ['team_id'], async (a) => {
      const data = await api(`/v2/teams/${numeric(a.team_id, 'team_id')}/folders`)
      return { team: data.name, folders: data.folders.map((f) => ({ id: f.id, name: f.name })) }
    }],
  ['list_folder', 'Lista os arquivos e as subpastas de uma pasta (projeto).', { folder_id: str('ID da pasta (veja em list_team_folders).') }, ['folder_id'], async (a) => {
    const path = `/v2/folders/${numeric(a.folder_id, 'folder_id')}`
    const [files, sub] = await Promise.all([api(`${path}/files`), api(`${path}/folders`)])
    return {
      folder: files.name, files: files.files.map((f) => ({ key: f.key, name: f.name, last_modified: f.last_modified })),
      folders: sub.folders.map((f) => ({ id: f.id, name: f.name }))
    }
  }]
]

const TOOLS = new Map(
  DEFINITIONS.map(([name, description, properties, required, run, writes = false]) => [
    name,
    {
      run,
      spec: {
        name,
        description,
        inputSchema: { type: 'object', properties, required, additionalProperties: false },
        annotations: { readOnlyHint: !writes, destructiveHint: false, openWorldHint: true }
      }
    }
  ])
)

/** Confere os argumentos: modelos menores erram tipos, e um número em texto ainda é aproveitado. */
function checkArgs(schema, raw) {
  const args = {}
  for (const [key, value] of Object.entries(raw ?? {})) {
    const rule = schema.properties[key]
    if (!rule) throw new Error(`Argumento desconhecido: ${key}.`)
    if (value === null || value === undefined) continue
    let clean = value
    if (rule.type === 'integer' && typeof value === 'string' && /^\d+$/.test(value)) clean = Number(value)
    const valid =
      rule.type === 'integer' ? Number.isInteger(clean) && clean >= rule.minimum && clean <= (rule.maximum ?? Infinity)
      : rule.type === 'array' ? Array.isArray(clean) && clean.every((item) => typeof item === 'string')
      : typeof clean === rule.type
    if (!valid) throw new Error(`Valor inválido em "${key}".`)
    if (rule.enum && !rule.enum.includes(clean)) throw new Error(`"${key}" deve ser: ${rule.enum.join(', ')}.`)
    args[key] = clean
  }
  for (const key of schema.required) {
    if (args[key] === undefined || args[key] === '') throw new Error(`Falta o argumento "${key}".`)
  }
  return args
}

async function callTool(params) {
  try {
    const tool = TOOLS.get(params?.name)
    if (!tool) throw new Error(`Ferramenta desconhecida: ${params?.name}`)
    const result = await tool.run(checkArgs(tool.spec.inputSchema, params.arguments))
    let text = typeof result === 'string' ? result : JSON.stringify(result, null, 2)
    if (text.length > MAX_TEXT) {
      text = `${text.slice(0, MAX_TEXT)}\n\n[cortado: ${text.length - MAX_TEXT} caracteres a mais]`
    }
    return { content: [{ type: 'text', text: text || '(vazio)' }] }
  } catch (err) {
    return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }
  }
}

// ---------------------------------------------------------------- protocolo MCP (uma mensagem JSON por linha)

const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

async function onMessage(message) {
  const { id, method, params } = message
  if (id === undefined || id === null || typeof method !== 'string') return // notificação ou resposta
  if (method === 'initialize') {
    const asked = params?.protocolVersion
    return write({
      id,
      result: {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'osvacode-plugin-figma', version: VERSION }
      }
    })
  }
  if (method === 'ping') return write({ id, result: {} })
  if (method === 'tools/list') return write({ id, result: { tools: [...TOOLS.values()].map((t) => t.spec) } })
  if (method === 'tools/call') return write({ id, result: await callTool(params) })
  return write({ id, error: { code: -32601, message: `Método não suportado: ${method}` } })
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return write({ id: null, error: { code: -32700, message: 'JSON inválido.' } })
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return write({ id: null, error: { code: -32600, message: 'Mensagem inválida.' } })
  }
  void onMessage(message)
})
