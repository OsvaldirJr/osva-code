// Servidor MCP local que entrega o navegador interno do OsvaCode aos agentes (Claude CLI).
// Escuta só em 127.0.0.1, numa porta livre, e exige um token aleatório gerado a cada abertura do app.

import { createServer, type IncomingMessage, type Server as HttpServer } from 'http'
import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { existsSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import {
  agentClick,
  agentElements,
  agentEval,
  agentHistory,
  agentNavigate,
  agentPageText,
  agentPressKey,
  agentScreenshot,
  agentType,
  browserState
} from './browser'

export const BROWSER_MCP_NAME = 'osvacode-browser'

/** Ferramentas que só leem ou abrem páginas: rodam sem pedir permissão. */
export const BROWSER_MCP_SAFE_TOOLS = [
  'osva_browser_navigate',
  'osva_browser_state',
  'osva_browser_get_text',
  'osva_browser_elements',
  'osva_browser_screenshot',
  'osva_browser_history'
]

/** Nomes amigáveis para os cartões de ferramenta do chat. */
export const BROWSER_MCP_LABELS: Record<string, string> = {
  osva_browser_navigate: 'Abrir no navegador',
  osva_browser_state: 'Ver navegador',
  osva_browser_get_text: 'Ler página',
  osva_browser_elements: 'Ver elementos da página',
  osva_browser_screenshot: 'Print do navegador',
  osva_browser_history: 'Navegar no histórico',
  osva_browser_click: 'Clicar na página',
  osva_browser_type: 'Digitar na página',
  osva_browser_press_key: 'Apertar tecla na página',
  osva_browser_eval: 'Rodar JS na página'
}

const TOOLS = [
  {
    name: 'osva_browser_navigate',
    description:
      'Abre um endereço no navegador interno do OsvaCode (o painel ao lado do chat, que o usuário está vendo) e espera carregar. ' +
      'Use para apps locais (ex.: http://localhost:5173) e qualquer site. Aceita "localhost:3000" sem esquema.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Endereço a abrir.' } },
      required: ['url']
    }
  },
  {
    name: 'osva_browser_state',
    description: 'Endereço e título da página aberta no navegador interno.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'osva_browser_get_text',
    description: 'Texto visível da página aberta no navegador interno. Prefira a um print para ler conteúdo.',
    inputSchema: {
      type: 'object',
      properties: { max_chars: { type: 'number', description: 'Limite de caracteres (padrão 20000).' } }
    }
  },
  {
    name: 'osva_browser_elements',
    description:
      'Lista os elementos interativos visíveis (links, botões, campos) com um seletor CSS pronto para osva_browser_click e osva_browser_type.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'osva_browser_screenshot',
    description: 'Print da página aberta no navegador interno, como imagem PNG.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'osva_browser_history',
    description: 'Volta, avança ou recarrega a página do navegador interno.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['back', 'forward', 'reload'] } },
      required: ['action']
    }
  },
  {
    name: 'osva_browser_click',
    description: 'Clica no elemento indicado por um seletor CSS (veja osva_browser_elements).',
    inputSchema: {
      type: 'object',
      properties: { selector: { type: 'string', description: 'Seletor CSS do elemento.' } },
      required: ['selector']
    }
  },
  {
    name: 'osva_browser_type',
    description: 'Apaga o campo indicado pelo seletor CSS e digita o texto nele. submit=true aperta Enter no fim.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'Seletor CSS do campo.' },
        text: { type: 'string', description: 'Texto a digitar.' },
        submit: { type: 'boolean', description: 'Apertar Enter depois de digitar.' }
      },
      required: ['selector', 'text']
    }
  },
  {
    name: 'osva_browser_press_key',
    description: 'Aperta uma tecla no elemento com foco (ex.: Enter, Escape, Tab, ArrowDown).',
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key']
    }
  },
  {
    name: 'osva_browser_eval',
    description:
      'Roda uma expressão JavaScript na página do navegador interno e devolve o resultado (serializado em JSON). Para inspeção e depuração.',
    inputSchema: {
      type: 'object',
      properties: { expression: { type: 'string' } },
      required: ['expression']
    }
  }
] as const

type ToolResult = {
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]
  isError?: boolean
}

function text(value: string): ToolResult {
  return { content: [{ type: 'text', text: value }] }
}

function stateText(): string {
  const state = browserState()
  const page = state.url ? `Página: ${state.url}\nTítulo: ${state.title || '(sem título)'}` : 'Nenhuma página aberta.'
  if (state.tabs.length < 2) return page
  // as ferramentas agem sempre na aba ativa; as outras abas são do usuário
  const others = state.tabs
    .filter((tab) => tab.id !== state.activeTabId)
    .map((tab) => `- ${tab.title || tab.url || '(aba em branco)'}`)
  return `${page}\n(aba ativa; outras ${others.length} abas abertas:)\n${others.join('\n')}`
}

function argString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Falta o parâmetro "${key}".`)
  return value
}

async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  switch (name) {
    case 'osva_browser_navigate':
      await agentNavigate(argString(args, 'url'))
      return text(stateText())
    case 'osva_browser_state':
      return text(stateText())
    case 'osva_browser_get_text': {
      const max = typeof args.max_chars === 'number' && args.max_chars > 0 ? args.max_chars : undefined
      return text(`${stateText()}\n\n${await agentPageText(max)}`)
    }
    case 'osva_browser_elements':
      return text(await agentElements())
    case 'osva_browser_screenshot':
      return { content: [{ type: 'image', data: await agentScreenshot(), mimeType: 'image/png' }, { type: 'text', text: stateText() }] }
    case 'osva_browser_history': {
      const action = argString(args, 'action')
      if (action !== 'back' && action !== 'forward' && action !== 'reload') throw new Error('action: back, forward ou reload.')
      await agentHistory(action)
      return text(stateText())
    }
    case 'osva_browser_click':
      await agentClick(argString(args, 'selector'))
      return text(`Clicado.\n${stateText()}`)
    case 'osva_browser_type':
      await agentType(argString(args, 'selector'), String(args.text ?? ''), args.submit === true)
      return text(`Digitado.\n${stateText()}`)
    case 'osva_browser_press_key':
      await agentPressKey(argString(args, 'key'))
      return text(`Tecla enviada.\n${stateText()}`)
    case 'osva_browser_eval': {
      const value = await agentEval(argString(args, 'expression'))
      let out: string
      try {
        out = value === undefined ? 'undefined' : JSON.stringify(value, null, 2)
      } catch {
        out = String(value)
      }
      return text(out.length > 20_000 ? `${out.slice(0, 20_000)}\n… (cortado)` : out)
    }
    default:
      throw new Error(`Ferramenta desconhecida: ${name}`)
  }
}

function buildServer(): Server {
  const server = new Server({ name: BROWSER_MCP_NAME, version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map((tool) => ({ ...tool })) }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      return await callTool(request.params.name, (request.params.arguments ?? {}) as Record<string, unknown>)
    } catch (err) {
      return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }
    }
  })
  return server
}

let http: HttpServer | null = null
let endpoint: { url: string; token: string } | null = null
let starting: Promise<{ url: string; token: string } | null> | null = null

function authorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization ?? ''
  const given = Buffer.from(header.replace(/^Bearer\s+/i, ''))
  const expected = Buffer.from(token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 4 * 1024 * 1024) {
        reject(new Error('corpo grande demais'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      try {
        resolve(raw ? JSON.parse(raw) : undefined)
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

/** Sobe o servidor (uma vez) e devolve o endereço e o token; null se não conseguir. */
export function ensureBrowserMcp(): Promise<{ url: string; token: string } | null> {
  if (endpoint) return Promise.resolve(endpoint)
  if (starting) return starting
  starting = new Promise((resolve) => {
    const token = randomBytes(24).toString('hex')
    const server = createServer((req, res) => {
      if (!req.url?.startsWith('/mcp')) {
        res.writeHead(404).end()
        return
      }
      if (!authorized(req, token)) {
        res.writeHead(401).end()
        return
      }
      void (async () => {
        try {
          const body = req.method === 'POST' ? await readBody(req) : undefined
          // sem estado: cada pedido ganha um servidor e um transporte novos
          const mcp = buildServer()
          const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
          res.on('close', () => {
            void transport.close()
            void mcp.close()
          })
          await mcp.connect(transport)
          await transport.handleRequest(req, res, body)
        } catch (err) {
          if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
        }
      })()
    })
    server.on('error', () => {
      starting = null
      resolve(null)
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        resolve(null)
        return
      }
      http = server
      endpoint = { url: `http://127.0.0.1:${address.port}/mcp`, token }
      // só para depurar em desenvolvimento: deixa testar o servidor de fora do app
      if (process.env.OSVACODE_DEBUG_BROWSER_MCP) console.log('[browser-mcp]', JSON.stringify(endpoint))
      resolve(endpoint)
    })
  })
  return starting
}

export function stopBrowserMcp(): void {
  http?.close()
  http = null
  endpoint = null
  starting = null
}

// ---------- Outros CLIs (protocolo ACP) ----------

/**
 * Ponte stdio → HTTP para CLIs que só aceitam MCP por processo: lê JSON-RPC por linha,
 * repassa ao servidor local e devolve as respostas. Roda com o próprio binário do app
 * (ELECTRON_RUN_AS_NODE), sem depender de Node instalado.
 */
const BRIDGE_SOURCE = `'use strict'
const url = process.env.OSVACODE_MCP_URL
const token = process.env.OSVACODE_MCP_TOKEN
let buffer = ''
let queue = Promise.resolve()
const write = (value) => process.stdout.write(JSON.stringify(value) + '\\n')
async function send(line) {
  let message
  try { message = JSON.parse(line) } catch { return }
  const answer = message.id !== undefined && message.method !== undefined
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token },
      body: line
    })
    const text = await res.text()
    if (!answer || res.status === 202) return
    const type = res.headers.get('content-type') || ''
    const bodies = type.includes('text/event-stream')
      ? text.split(/\\r?\\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim())
      : [text.trim()]
    let sent = false
    for (const body of bodies) if (body) { process.stdout.write(body + '\\n'); sent = true }
    if (!sent) write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'Resposta vazia do OsvaCode (' + res.status + ').' } })
  } catch (err) {
    if (answer) write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'O navegador interno do OsvaCode não respondeu: ' + err.message } })
  }
}
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let at
  while ((at = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, at).trim()
    buffer = buffer.slice(at + 1)
    if (line) queue = queue.then(() => send(line))
  }
})
process.stdin.on('end', () => { queue.then(() => process.exit(0)) })
`

let bridgePath: string | null = null

function ensureBridge(): string {
  if (bridgePath && existsSync(bridgePath)) return bridgePath
  const hash = createHash('sha1').update(BRIDGE_SOURCE).digest('hex').slice(0, 10)
  const file = join(tmpdir(), `osvacode-browser-mcp-${hash}.cjs`)
  writeFileSync(file, BRIDGE_SOURCE, { encoding: 'utf8', mode: 0o600 })
  bridgePath = file
  return file
}

/**
 * O servidor do navegador no formato do `session/new` do ACP: por HTTP quando o CLI
 * declara suporte (mcpCapabilities.http), senão pela ponte stdio.
 */
export function acpBrowserServer(endpoint: { url: string; token: string }, http: boolean): Record<string, unknown> {
  if (http) {
    return {
      type: 'http',
      name: BROWSER_MCP_NAME,
      url: endpoint.url,
      headers: [{ name: 'Authorization', value: `Bearer ${endpoint.token}` }]
    }
  }
  return {
    name: BROWSER_MCP_NAME,
    command: process.execPath,
    args: [ensureBridge()],
    env: [
      { name: 'ELECTRON_RUN_AS_NODE', value: '1' },
      { name: 'OSVACODE_MCP_URL', value: endpoint.url },
      { name: 'OSVACODE_MCP_TOKEN', value: endpoint.token }
    ]
  }
}

const BROWSER_TOOL_IN_TEXT = /osva_browser_[a-z_]+/

/** Nome da ferramenta do navegador citada num título de ferramenta (ACP), se houver. */
export function browserToolIn(text: string): string | null {
  return BROWSER_TOOL_IN_TEXT.exec(text)?.[0] ?? null
}
