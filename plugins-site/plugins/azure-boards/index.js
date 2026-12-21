#!/usr/bin/env node
// Plugin do Azure Boards para o OsvaCode: servidor MCP por stdio, sem dependências.
// Fornece Work Items no formato padrão do OsvaCode (id, title, state, assignee, url) pelas duas
// ferramentas de nome fixo: workitems_ativos e workitem_por_id.
// O token (PAT) fica só na memória e só vai para a organização configurada.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API_VERSION = '7.1'
const TIMEOUT_MS = 20_000
const MAX_ITEMS = 50
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
const FIELDS = ['System.Id', 'System.Title', 'System.State', 'System.AssignedTo', 'System.TeamProject']
/** Estados que contam como concluídos ou removidos nos processos padrão (Agile, Scrum, CMMI, Basic). */
const DONE_STATES = ['Closed', 'Done', 'Removed', 'Resolved', 'Completed', 'Concluído', 'Fechado', 'Removido']

// ---------------------------------------------------------------- configuração

function config() {
  const org = (process.env.AZURE_DEVOPS_ORG_URL || '').trim().replace(/\/+$/, '')
  const pat = (process.env.AZURE_DEVOPS_PAT || '').trim()
  const project = (process.env.AZURE_DEVOPS_PROJECT || '').trim()
  if (!org || !/^https:\/\//i.test(org)) {
    throw new Error('Configure o endereço da organização (ex.: https://dev.azure.com/minha-org) na tela de Plugins do OsvaCode.')
  }
  if (!pat) throw new Error('Configure o token de acesso pessoal (PAT) do Azure DevOps na tela de Plugins do OsvaCode.')
  return { org, pat, project }
}

// ---------------------------------------------------------------- API

async function api(path, { method = 'GET', body, project = false } = {}) {
  const { org, pat, project: name } = config()
  const base = project && name ? `${org}/${encodeURIComponent(name)}` : org
  const url = new URL(`${base}/_apis/${path}`)
  url.searchParams.set('api-version', API_VERSION)
  let res
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`:${pat}`).toString('base64')}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (err) {
    if (err.name === 'TimeoutError') throw new Error('O Azure DevOps demorou demais para responder.')
    throw new Error('Não foi possível falar com o Azure DevOps. Confira a internet e o endereço da organização.')
  }
  // PAT inválido costuma virar redirecionamento para a tela de login
  if (res.status === 401 || res.status === 203 || (res.status >= 300 && res.status < 400)) {
    throw new Error('O Azure DevOps recusou o token (PAT). Gere outro com o escopo "Work Items: Read" e cole na tela de Plugins.')
  }
  if (res.status === 404) return null
  const raw = await res.text()
  let data = null
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    data = null
  }
  if (!res.ok) throw new Error(`O Azure DevOps respondeu com erro ${res.status}: ${data?.message || 'sem detalhes'}`)
  return data
}

// ---------------------------------------------------------------- Work Items

function itemUrl(org, project, id) {
  return project ? `${org}/${encodeURIComponent(project)}/_workitems/edit/${id}` : `${org}/_workitems/edit/${id}`
}

function toWorkItem(raw) {
  const fields = raw?.fields ?? {}
  const assigned = fields['System.AssignedTo']
  const assignee = typeof assigned === 'object' && assigned ? assigned.displayName || assigned.uniqueName || null : assigned || null
  return {
    id: String(raw.id),
    title: String(fields['System.Title'] ?? ''),
    state: String(fields['System.State'] ?? ''),
    assignee,
    url: itemUrl(config().org, fields['System.TeamProject'], raw.id)
  }
}

const quote = (text) => `'${String(text).replace(/'/g, "''")}'`

async function activeItems(args) {
  const person = typeof args.pessoa === 'string' && args.pessoa.trim() ? quote(args.pessoa.trim()) : '@Me'
  const filters = [
    `[System.AssignedTo] = ${person}`,
    `[System.State] NOT IN (${DONE_STATES.map(quote).join(', ')})`,
    ...(config().project ? ['[System.TeamProject] = @project'] : [])
  ]
  const query = `SELECT [System.Id] FROM WorkItems WHERE ${filters.join(' AND ')} ORDER BY [System.ChangedDate] DESC`
  const result = await api(`wit/wiql?$top=${MAX_ITEMS}`, { method: 'POST', body: { query }, project: true })
  const ids = (result?.workItems ?? []).slice(0, MAX_ITEMS).map((entry) => entry.id)
  if (ids.length === 0) return { items: [] }
  const data = await api(`wit/workitems?ids=${ids.join(',')}&fields=${FIELDS.join(',')}&errorPolicy=omit`)
  const byId = new Map((data?.value ?? []).filter(Boolean).map((raw) => [raw.id, toWorkItem(raw)]))
  return { items: ids.map((id) => byId.get(id)).filter(Boolean) }
}

async function itemById(args) {
  // aceita "1234", "#1234" e "AB#1234"; outros formatos são de outra ferramenta
  const match = /^(?:AB)?#?(\d{1,9})$/i.exec(String(args.id ?? '').trim())
  if (!match) return { item: null }
  const raw = await api(`wit/workitems/${match[1]}?fields=${FIELDS.join(',')}`)
  return { item: raw ? toWorkItem(raw) : null }
}

const TOOLS = new Map([
  [
    'workitems_ativos',
    {
      run: activeItems,
      spec: {
        name: 'workitems_ativos',
        description:
          'Lista os Work Items ativos (não concluídos nem removidos) atribuídos a uma pessoa no Azure Boards, mais recentes primeiro. Sem "pessoa", lista os do dono do token. Devolve JSON { items: [{ id, title, state, assignee, url }] }.',
        inputSchema: {
          type: 'object',
          properties: { pessoa: { type: 'string', description: 'E-mail ou nome de exibição no Azure DevOps (opcional).' } },
          additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: true }
      }
    }
  ],
  [
    'workitem_por_id',
    {
      run: itemById,
      spec: {
        name: 'workitem_por_id',
        description: 'Busca um Work Item do Azure Boards pelo número. Devolve JSON { item: { id, title, state, assignee, url } | null }.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Número do Work Item (ex.: 1234 ou AB#1234).' },
            repo: { type: 'string', description: 'Repositório da pasta (ignorado pelo Azure Boards).' }
          },
          required: ['id'],
          additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: true }
      }
    }
  ]
])

async function callTool(params) {
  try {
    const tool = TOOLS.get(params?.name)
    if (!tool) throw new Error(`Ferramenta desconhecida: ${params?.name}`)
    const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
    return { content: [{ type: 'text', text: JSON.stringify(await tool.run(args)) }] }
  } catch (err) {
    return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }
  }
}

// ---------------------------------------------------------------- protocolo MCP (uma mensagem JSON por linha)

const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

async function onMessage(message) {
  const { id, method, params } = message
  if (id === undefined || id === null || typeof method !== 'string') return
  if (method === 'initialize') {
    const asked = params?.protocolVersion
    return write({
      id,
      result: {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'osvacode-plugin-azure-boards', version: VERSION }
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
