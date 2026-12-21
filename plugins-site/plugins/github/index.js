#!/usr/bin/env node
// Plugin do GitHub para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: GITHUB_TOKEN / GH_TOKEN ou, na falta deles, o token do GitHub CLI (gh auth token).
// O token fica só na memória e só vai para api.github.com. Nada além do protocolo sai no stdout.

import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.github.com'
const TIMEOUT_MS = 30_000
const MAX_TEXT = 60_000
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Não há login do GitHub neste computador. Instale o GitHub CLI (https://cli.github.com) e rode "gh auth login" no terminal, ' +
  'ou defina a variável de ambiente GITHUB_TOKEN. Depois tente de novo. Não peça o token ao usuário no chat.'

// ---------------------------------------------------------------- login

// O app pode abrir sem o PATH do terminal; por isso os locais comuns do gh também são testados.
const GH_PATHS =
  process.platform === 'win32'
    ? ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe']
    : ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh', '/home/linuxbrew/.linuxbrew/bin/gh']

function ghToken(command) {
  return new Promise((resolve) => {
    execFile(
      command,
      ['auth', 'token', '--hostname', 'github.com'],
      { timeout: 10_000, windowsHide: true },
      (err, stdout) => resolve(err ? '' : stdout.trim())
    )
  })
}

let cachedToken = ''
async function getToken() {
  if (cachedToken) return cachedToken
  cachedToken = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim()
  for (const command of GH_PATHS) {
    if (cachedToken) break
    cachedToken = await ghToken(command)
  }
  if (!cachedToken) throw new Error(LOGIN_HELP)
  return cachedToken
}

// ---------------------------------------------------------------- API

function apiError(status, headers, data) {
  const details = Array.isArray(data?.errors)
    ? data.errors.map((e) => (typeof e === 'string' ? e : e.message || [e.field, e.code].filter(Boolean).join(': '))).join('; ')
    : ''
  const message = [data?.message, details].filter(Boolean).join(' — ') || 'sem detalhes'
  if (status === 401) return 'O GitHub recusou o login (401). Rode "gh auth login" de novo ou troque o GITHUB_TOKEN.'
  if ((status === 403 || status === 429) && (headers.get('x-ratelimit-remaining') === '0' || headers.get('retry-after'))) {
    return `Limite de uso da API do GitHub atingido: ${message}`
  }
  if (status === 403) return `Sem permissão no GitHub (403): ${message}`
  if (status === 404) return 'Não encontrado no GitHub (404). Confira o nome e se a sua conta tem acesso.'
  return `O GitHub respondeu com erro ${status}: ${message}`
}

async function api(path, { method = 'GET', query, body, accept = 'application/vnd.github+json' } = {}) {
  const url = new URL(API + path)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }
  const request = async () =>
    fetch(url, {
      method,
      headers: {
        Accept: accept,
        Authorization: `Bearer ${await getToken()}`,
        'User-Agent': 'osvacode-plugin-github',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  let res
  try {
    res = await request()
    if (res.status === 401) {
      // O login pode ter sido refeito com o plugin aberto: busca o token de novo, uma vez.
      cachedToken = ''
      res = await request()
      if (res.status === 401) cachedToken = ''
    }
  } catch (err) {
    if (err.name === 'TimeoutError') throw new Error('O GitHub demorou demais para responder.')
    if (err instanceof TypeError) throw new Error('Não foi possível falar com o GitHub. Confira a internet.')
    throw err
  }
  const raw = await res.text()
  let data = raw
  if (!res.ok || (res.headers.get('content-type') || '').includes('json')) {
    try {
      data = raw ? JSON.parse(raw) : null
    } catch {
      data = raw
    }
  }
  if (!res.ok) throw new Error(apiError(res.status, res.headers, data))
  return data
}

// ---------------------------------------------------------------- argumentos

const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/

function repoPath(args) {
  const value = String(args.repo).trim()
  const name = value.split('/')[1]
  if (!REPO_RE.test(value) || name === '.' || name === '..') throw new Error('Informe "repo" no formato dono/nome.')
  return `/repos/${value}`
}

function filePath(value) {
  const parts = String(value ?? '').split('/').filter(Boolean)
  if (parts.some((part) => part === '.' || part === '..')) throw new Error('Caminho de arquivo inválido.')
  return parts.map(encodeURIComponent).join('/')
}

const perPage = (args) => Math.min(Math.max(args.limit ?? 20, 1), 100)

function changes(args, keys) {
  const body = {}
  for (const key of keys) if (args[key] !== undefined) body[key] = args[key]
  if (!Object.keys(body).length) throw new Error('Informe pelo menos um campo para alterar.')
  return body
}

// ---------------------------------------------------------------- resumo das respostas

const names = (list) => (list ?? []).map((item) => item.login ?? item.name ?? item)

const repoView = (r) => ({
  repo: r.full_name,
  description: r.description,
  private: r.private,
  archived: r.archived,
  fork: r.fork,
  language: r.language,
  default_branch: r.default_branch,
  stars: r.stargazers_count,
  open_issues_and_prs: r.open_issues_count,
  pushed_at: r.pushed_at,
  url: r.html_url
})

const issueView = (i) => ({
  number: i.number,
  type: i.pull_request ? 'pull_request' : 'issue',
  ...(i.repository_url ? { repo: i.repository_url.replace(`${API}/repos/`, '') } : {}),
  title: i.title,
  state: i.state,
  author: i.user?.login,
  labels: names(i.labels),
  assignees: names(i.assignees),
  comments: i.comments,
  created_at: i.created_at,
  updated_at: i.updated_at,
  url: i.html_url
})

const pullView = (p) => ({
  number: p.number,
  title: p.title,
  state: p.merged_at ? 'merged' : p.state,
  draft: p.draft,
  author: p.user?.login,
  head: p.head?.label,
  base: p.base?.ref,
  labels: names(p.labels),
  reviewers: names(p.requested_reviewers),
  created_at: p.created_at,
  updated_at: p.updated_at,
  url: p.html_url
})

const commentView = (c) => ({ author: c.user?.login, created_at: c.created_at, body: c.body, url: c.html_url })

const commitView = (c) => ({
  sha: c.sha,
  message: c.commit.message,
  author: c.author?.login ?? c.commit.author?.name,
  date: c.commit.author?.date,
  url: c.html_url
})

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description) => ({ type: 'integer', minimum: 1, description })
const list = (description) => ({ type: 'array', items: { type: 'string' }, description })
const REPO = str('Repositório no formato dono/nome.')
const LIMIT = { type: 'integer', minimum: 1, maximum: 100, description: 'Quantos itens trazer (padrão 20).' }
const PAGE = int('Página de resultados (padrão 1).')
const STATE = str('Padrão: open.', { enum: ['open', 'closed', 'all'] })

// ---------------------------------------------------------------- Work Items (contrato do OsvaCode)

/** Issue no formato padrão de Work Item do OsvaCode; id = dono/repo#número. */
function workItemView(issue) {
  const repo = String(issue.repository_url ?? '').replace(/^https:\/\/api\.github\.com\/repos\//, '')
  return {
    id: `${repo}#${issue.number}`,
    title: issue.title,
    state: issue.state,
    assignee: issue.assignee?.login ?? null,
    url: issue.html_url
  }
}

const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

async function activeWorkItems(a) {
  const person = a.pessoa ? String(a.pessoa).trim().replace(/^@/, '') : ''
  if (person && !LOGIN_RE.test(person)) throw new Error('Informe "pessoa" como o login do GitHub (ex.: ana-silva).')
  const q = `is:open is:issue assignee:${person || '@me'}`
  const data = await api('/search/issues', { query: { q, per_page: 50, sort: 'updated', order: 'desc' } })
  return { items: data.items.map(workItemView) }
}

/** "dono/repo#45", ou "45"/"#45" com repo = "github.com/dono/repo" (origin da pasta). */
function parseWorkItemId(id, repo) {
  const full = /^([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100})#(\d{1,9})$/.exec(id)
  if (full) return { repo: full[1], number: full[2] }
  const short = /^#?(\d{1,9})$/.exec(id)
  const origin = /^github\.com\/([^/]+\/[^/]+)$/i.exec(String(repo ?? '').trim())
  if (short && origin && REPO_RE.test(origin[1])) return { repo: origin[1], number: short[1] }
  return null
}

async function workItemById(a) {
  const parsed = parseWorkItemId(String(a.id).trim(), a.repo)
  if (!parsed) return { item: null }
  try {
    return { item: workItemView(await api(`/repos/${parsed.repo}/issues/${parsed.number}`)) }
  } catch (err) {
    if (err instanceof Error && err.message.includes('(404)')) return { item: null }
    throw err
  }
}

/** [nome, descrição, propriedades, obrigatórios, execução, escreve?] */
const DEFINITIONS = [
  ['workitems_ativos', 'Work Items do OsvaCode: issues abertas atribuídas a uma pessoa (sem "pessoa", à conta conectada), mais recentes primeiro. Devolve JSON { items: [{ id, title, state, assignee, url }] } com id no formato dono/repo#número.',
    { pessoa: str('Login do GitHub (opcional).') }, [], activeWorkItems],
  ['workitem_por_id', 'Work Items do OsvaCode: busca uma issue pelo id (dono/repo#45, ou 45 com "repo"). Devolve JSON { item: { id, title, state, assignee, url } | null }.',
    { id: str('dono/repo#número, #número ou número.'), repo: str('Origin da pasta, ex.: github.com/dono/repo (opcional).') }, ['id'], workItemById],
  ['get_me', 'Mostra qual conta do GitHub está conectada.', {}, [], async () => {
    const u = await api('/user')
    return { login: u.login, name: u.name, url: u.html_url, public_repos: u.public_repos }
  }],
  ['list_repos', 'Lista os repositórios da conta conectada ou, com "owner", os de um usuário ou organização.',
    { owner: str('Usuário ou organização (opcional).'), limit: LIMIT, page: PAGE }, [], async (a) => {
      const path = a.owner ? `/users/${encodeURIComponent(a.owner)}/repos` : '/user/repos'
      const query = { sort: 'pushed', per_page: perPage(a), page: a.page }
      if (!a.owner) return (await api(path, { query })).map(repoView)
      // /users não traz os privados da organização; /orgs só existe para organizações.
      const owner = await api(`/users/${encodeURIComponent(a.owner)}`)
      const from = owner.type === 'Organization' ? `/orgs/${encodeURIComponent(a.owner)}/repos` : path
      return (await api(from, { query })).map(repoView)
    }],
  ['get_repo', 'Mostra os dados de um repositório.', { repo: REPO }, ['repo'], async (a) => repoView(await api(repoPath(a)))],
  ['get_file', 'Lê um arquivo de um repositório ou lista uma pasta (sem "path", a raiz).',
    { repo: REPO, path: str('Caminho do arquivo ou da pasta.'), ref: str('Branch, tag ou commit (padrão: branch principal).') },
    ['repo'], async (a) => {
      const data = await api(`${repoPath(a)}/contents/${filePath(a.path)}`, { query: { ref: a.ref } })
      if (Array.isArray(data)) return data.map((f) => ({ type: f.type, path: f.path, size: f.size }))
      if (data.type !== 'file') return { type: data.type, path: data.path, url: data.html_url }
      if (data.encoding !== 'base64') throw new Error(`Arquivo grande demais para ler por aqui (${data.size} bytes): ${data.html_url}`)
      const bytes = Buffer.from(data.content, 'base64')
      if (bytes.includes(0)) return { path: data.path, size: data.size, note: 'Arquivo binário.', url: data.html_url }
      return bytes.toString('utf8')
    }],
  ['search_code', 'Busca código no GitHub. Aceita filtros como repo:dono/nome, language:ts e path:src.',
    { query: str('Texto e filtros da busca.'), limit: LIMIT, page: PAGE }, ['query'], async (a) => {
      const data = await api('/search/code', {
        query: { q: a.query, per_page: perPage(a), page: a.page },
        accept: 'application/vnd.github.text-match+json'
      })
      return {
        total: data.total_count,
        items: data.items.map((i) => ({
          repo: i.repository.full_name, path: i.path, url: i.html_url, matches: (i.text_matches ?? []).map((m) => m.fragment)
        }))
      }
    }],
  ['search_issues', 'Busca issues e pull requests. Inclua is:issue ou is:pr; aceita filtros como repo:dono/nome, is:open e author:@me.',
    { query: str('Texto e filtros da busca.'), limit: LIMIT, page: PAGE }, ['query'], async (a) => {
      const data = await api('/search/issues', { query: { q: a.query, per_page: perPage(a), page: a.page } })
      return { total: data.total_count, items: data.items.map(issueView) }
    }],
  ['list_issues', 'Lista as issues de um repositório (sem os pull requests).',
    { repo: REPO, state: STATE, labels: list('Só as que têm todas estas etiquetas.'), assignee: str('Login do responsável.'), limit: LIMIT, page: PAGE },
    ['repo'], async (a) => {
      // /repos/…/issues mistura PRs e pode devolver uma página sem nenhuma issue; a busca filtra no GitHub.
      const filters = [
        `repo:${repoPath(a).slice('/repos/'.length)}`,
        'is:issue',
        a.state === 'all' ? '' : `state:${a.state ?? 'open'}`,
        ...(a.labels ?? []).map((label) => `label:"${label.replaceAll('"', '')}"`),
        a.assignee ? `assignee:${a.assignee.replace(/[^\w@-]/g, '')}` : ''
      ]
      const data = await api('/search/issues', {
        query: { q: filters.filter(Boolean).join(' '), sort: 'created', per_page: perPage(a), page: a.page }
      })
      return { total: data.total_count, items: data.items.map(issueView) }
    }],
  ['get_issue', 'Mostra uma issue com o texto e os comentários.',
    { repo: REPO, number: int('Número da issue.'), page: int('Página dos comentários, de 100 em 100 (padrão 1).') }, ['repo', 'number'], async (a) => {
      const base = `${repoPath(a)}/issues/${a.number}`
      const [issue, comments] = await Promise.all([api(base), api(`${base}/comments`, { query: { per_page: 100, page: a.page } })])
      return { ...issueView(issue), body: issue.body, comment_list: comments.map(commentView) }
    }],
  ['create_issue', 'Cria uma issue em um repositório.',
    { repo: REPO, title: str('Título.'), body: str('Texto em Markdown.'), labels: list('Etiquetas.'), assignees: list('Logins dos responsáveis.') },
    ['repo', 'title'], async (a) =>
      issueView(await api(`${repoPath(a)}/issues`, { method: 'POST', body: changes(a, ['title', 'body', 'labels', 'assignees']) })), true],
  ['update_issue', 'Altera, fecha ou reabre uma issue. "labels" e "assignees" substituem a lista atual.',
    {
      repo: REPO, number: int('Número da issue.'), title: str('Novo título.'), body: str('Novo texto.'),
      state: str('Fechar ou reabrir.', { enum: ['open', 'closed'] }),
      state_reason: str('Motivo do fechamento.', { enum: ['completed', 'not_planned', 'reopened'] }),
      labels: list('Lista completa de etiquetas.'), assignees: list('Lista completa de responsáveis.')
    }, ['repo', 'number'], async (a) =>
      issueView(await api(`${repoPath(a)}/issues/${a.number}`, {
        method: 'PATCH', body: changes(a, ['title', 'body', 'state', 'state_reason', 'labels', 'assignees'])
      })), true],
  ['add_comment', 'Comenta em uma issue ou em um pull request.',
    { repo: REPO, number: int('Número da issue ou do PR.'), body: str('Comentário em Markdown.') }, ['repo', 'number', 'body'],
    async (a) => commentView(await api(`${repoPath(a)}/issues/${a.number}/comments`, { method: 'POST', body: { body: a.body } })), true],
  ['list_pull_requests', 'Lista os pull requests de um repositório.',
    { repo: REPO, state: STATE, base: str('Só os que vão para esta branch.'), limit: LIMIT, page: PAGE }, ['repo'], async (a) =>
      (await api(`${repoPath(a)}/pulls`, {
        query: { state: a.state, base: a.base, per_page: perPage(a), page: a.page }
      })).map(pullView)],
  ['get_pull_request', 'Mostra um pull request com texto, arquivos alterados, revisões, comentários e checks.',
    { repo: REPO, number: int('Número do PR.') }, ['repo', 'number'], async (a) => {
      const repo = repoPath(a)
      const base = `${repo}/pulls/${a.number}`
      const query = { per_page: 100 }
      const pull = await api(base)
      const [files, reviews, inline, comments, checks] = await Promise.all([
        api(`${base}/files`, { query }),
        api(`${base}/reviews`, { query }),
        api(`${base}/comments`, { query }),
        api(`${repo}/issues/${a.number}/comments`, { query }),
        // Tokens sem acesso a checks ainda conseguem ver o resto do PR.
        api(`${repo}/commits/${pull.head.sha}/check-runs`, { query }).catch((err) => ({ error: err.message }))
      ])
      return {
        ...pullView(pull),
        mergeable: pull.mergeable,
        mergeable_state: pull.mergeable_state,
        totals: { commits: pull.commits, files: pull.changed_files, additions: pull.additions, deletions: pull.deletions },
        body: pull.body,
        checks: checks.error ?? checks.check_runs.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion })),
        files: files.map((f) => ({ path: f.filename, status: f.status, additions: f.additions, deletions: f.deletions })),
        reviews: reviews.map((r) => ({ author: r.user?.login, state: r.state, body: r.body })),
        review_comments: inline.map((c) => ({ ...commentView(c), path: c.path, line: c.line })),
        comment_list: comments.map(commentView)
      }
    }],
  ['get_pull_request_diff', 'Mostra o diff completo de um pull request.',
    { repo: REPO, number: int('Número do PR.') }, ['repo', 'number'],
    (a) => api(`${repoPath(a)}/pulls/${a.number}`, { accept: 'application/vnd.github.diff' })],
  ['create_pull_request', 'Abre um pull request. A branch de origem já precisa estar no GitHub.',
    {
      repo: REPO, title: str('Título.'), head: str('Branch de origem (ou dono:branch, de um fork).'),
      base: str('Branch de destino (padrão: a principal).'), body: str('Texto em Markdown.'),
      draft: { type: 'boolean', description: 'Abrir como rascunho.' }
    }, ['repo', 'title', 'head'], async (a) => {
      const repo = repoPath(a)
      const base = a.base || (await api(repo)).default_branch
      return pullView(await api(`${repo}/pulls`, {
        method: 'POST', body: { title: a.title, head: a.head, base, body: a.body, draft: a.draft }
      }))
    }, true],
  ['list_branches', 'Lista as branches de um repositório.', { repo: REPO, limit: LIMIT, page: PAGE }, ['repo'], async (a) =>
    (await api(`${repoPath(a)}/branches`, { query: { per_page: perPage(a), page: a.page } }))
      .map((b) => ({ name: b.name, sha: b.commit.sha, protected: b.protected }))],
  ['list_commits', 'Lista os commits de uma branch ou de um arquivo.',
    { repo: REPO, ref: str('Branch, tag ou commit (padrão: branch principal).'), path: str('Só os que mexeram neste caminho.'), limit: LIMIT, page: PAGE },
    ['repo'], async (a) =>
      (await api(`${repoPath(a)}/commits`, { query: { sha: a.ref, path: a.path, per_page: perPage(a), page: a.page } })).map(commitView)],
  ['list_workflow_runs', 'Lista as execuções recentes do GitHub Actions de um repositório.',
    { repo: REPO, branch: str('Só desta branch.'), limit: LIMIT, page: PAGE }, ['repo'], async (a) =>
      (await api(`${repoPath(a)}/actions/runs`, { query: { branch: a.branch, per_page: perPage(a), page: a.page } }))
        .workflow_runs.map((r) => ({
          id: r.id, workflow: r.name, title: r.display_title, branch: r.head_branch, event: r.event,
          status: r.status, conclusion: r.conclusion, created_at: r.created_at, url: r.html_url
        }))]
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
        annotations: { readOnlyHint: !writes, destructiveHint: name === 'update_issue', openWorldHint: true }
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
      rule.type === 'integer' ? Number.isInteger(clean) && clean >= rule.minimum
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
        serverInfo: { name: 'osvacode-plugin-github', version: VERSION }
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
