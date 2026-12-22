// Login e chamadas ao Google, sem dependências. Este arquivo é igual nos quatro plugins do Google.
// Cada pessoa usa o próprio cliente OAuth (GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET, na tela de Plugins).
// O acesso fica em ~/.osvacode/google/<plugin>.json, só para o usuário, e só vai para servidores do Google.

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const TIMEOUT_MS = 60_000
/** Clientes MCP costumam cortar a chamada em 60 s: "connect" responde antes e pode ser repetida. */
const WAIT_MS = 45_000
const LOGIN_MS = 10 * 60_000

export function createGoogle({ plugin, label, scope, apiName }) {
  const dir = join(homedir(), '.osvacode', 'google')
  const file = join(dir, `${plugin}.json`)
  const setup = 'Passo a passo: https://plugins.osvacode.tech/google. Não peça a chave ao usuário no chat.'

  function client() {
    const id = (process.env.GOOGLE_CLIENT_ID || '').trim()
    const secret = (process.env.GOOGLE_CLIENT_SECRET || '').trim()
    if (!id || !secret) throw new Error(`Faltam o ID e a chave do cliente do Google em Plugins → Instalados → ${label}, no OsvaCode. ${setup}`)
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error(`O ID do cliente do Google deve terminar em .apps.googleusercontent.com. ${setup}`)
    return { id, secret }
  }

  // -------------------------------------------------------------- acesso guardado

  /** Lido a cada uso: outra sessão do agente pode ter conectado ou desconectado. */
  function saved() {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'))
      return data.client_id === client().id && data.scope === scope && data.refresh_token ? data : null
    } catch (err) {
      if (err.code || err instanceof SyntaxError) return null
      throw err
    }
  }

  function save(data) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temp = `${file}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify(data), { mode: 0o600 })
    chmodSync(temp, 0o600)
    renameSync(temp, file)
  }

  async function post(url, fields) {
    let res
    try {
      res = await fetch(url, { method: 'POST', body: new URLSearchParams(fields), signal: AbortSignal.timeout(30_000) })
      return { ok: res.ok, data: await res.json().catch(() => ({})) }
    } catch {
      throw new Error('Não foi possível falar com o Google para fazer o login. Confira a internet.')
    }
  }

  let access = null

  async function token() {
    const { id, secret } = client()
    const login = saved()
    if (!login) throw new Error(`O ${label} ainda não está conectado. Use a ferramenta connect: ela abre o navegador para o usuário autorizar.`)
    if (access?.from === login.refresh_token && access.expires > Date.now() + 60_000) return access.value
    const { ok, data } = await post(TOKEN_URL, { client_id: id, client_secret: secret, refresh_token: login.refresh_token, grant_type: 'refresh_token' })
    if (!ok || !data.access_token) {
      if (data.error === 'invalid_grant') {
        throw new Error('O acesso ao Google venceu ou foi retirado. Use connect para entrar de novo. Se isso acontece toda semana, o app no Google Cloud está em modo de teste: em "Público-alvo", publique-o (em produção).')
      }
      if (data.error === 'invalid_client' || data.error === 'unauthorized_client') throw new Error(`O Google recusou o ID ou a chave do cliente. Confira os dois em Plugins → Instalados → ${label}.`)
      throw new Error(`O Google não renovou o acesso: ${data.error_description ?? data.error ?? 'sem detalhes'}`)
    }
    access = { value: data.access_token, from: login.refresh_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000 }
    return access.value
  }

  // -------------------------------------------------------------- login no navegador

  let pending = null

  function openBrowser(url) {
    const [command, args] =
      process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : ['xdg-open', [url]]
    const child = spawn(command, args, { stdio: 'ignore', detached: true })
    child.on('error', () => {}) // sem navegador: o endereço também vai na resposta
    child.unref()
  }

  async function exchange(code, verifier, redirect) {
    const { id, secret } = client()
    const { ok, data } = await post(TOKEN_URL, { client_id: id, client_secret: secret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect })
    if (!ok) {
      if (data.error === 'invalid_client') throw new Error(`O Google recusou a chave do cliente. Confira em Plugins → Instalados → ${label}.`)
      throw new Error(`O Google não concluiu o login: ${data.error_description ?? data.error ?? 'sem detalhes'}`)
    }
    if (!String(data.scope ?? '').split(' ').includes(scope)) throw new Error(`Faltou marcar a permissão do ${label} na tela do Google. Use connect de novo e deixe a caixa marcada.`)
    if (!data.refresh_token) throw new Error('O Google não devolveu um acesso duradouro. Use connect de novo.')
    let email
    try {
      email = JSON.parse(Buffer.from(data.id_token.split('.')[1], 'base64url').toString('utf8')).email
    } catch {
      // sem e-mail: só deixa de mostrar qual conta está conectada
    }
    save({ client_id: id, scope, email, refresh_token: data.refresh_token })
    access = { value: data.access_token, from: data.refresh_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000 }
    return email
  }

  async function startLogin() {
    const { id } = client()
    const state = randomBytes(24).toString('base64url')
    const verifier = randomBytes(48).toString('base64url')
    const server = createServer()
    // Só neste computador, em porta livre: nenhum outro da rede alcança.
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const redirect = `http://127.0.0.1:${server.address().port}`
    const url = `${AUTH_URL}?${new URLSearchParams({
      client_id: id, redirect_uri: redirect, response_type: 'code', scope: `openid email ${scope}`, state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', access_type: 'offline', prompt: 'select_account consent'
    })}`
    const done = new Promise((resolve) => {
      const finish = (result) => {
        clearTimeout(timer)
        server.close()
        server.closeIdleConnections?.()
        resolve(result)
      }
      const timer = setTimeout(() => finish({ error: 'O prazo de 10 minutos para autorizar acabou. Use connect de novo.' }), LOGIN_MS)
      timer.unref()
      let used = false
      server.on('request', async (req, res) => {
        const page = (status, text) => {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' })
          res.end(`<!doctype html><meta charset="utf-8"><title>OsvaCode</title><body style="font:18px system-ui;display:grid;place-items:center;min-height:90vh;text-align:center"><p>${text}</p>`)
        }
        const query = new URL(req.url, redirect).searchParams
        // Pedido sem o código secreto deste login (outro site ou programa) é ignorado.
        if (req.method !== 'GET' || used || query.get('state') !== state) return page(400, 'Endereço inválido.')
        used = true
        if (query.get('error') || !query.get('code')) {
          page(200, 'A autorização foi cancelada. Pode fechar esta aba.')
          return finish({ error: query.get('error') === 'access_denied' ? 'O usuário não autorizou o acesso no Google.' : `O Google recusou o login: ${String(query.get('error')).slice(0, 80)}` })
        }
        try {
          const email = await exchange(query.get('code'), verifier, redirect)
          page(200, `${label} conectado ao OsvaCode. Pode fechar esta aba.`)
          finish({ email })
        } catch (err) {
          page(200, 'O login não foi concluído. Volte ao OsvaCode para ver o motivo.')
          finish({ error: err.message })
        }
      })
    })
    openBrowser(url)
    return { url, done }
  }

  async function connect({ again }) {
    client() // ID ou chave errados: avisa já, com o motivo
    const current = saved()
    if (current && !again && !pending) return `O ${label} já está conectado${current.email ? ` como ${current.email}` : ''}. Para trocar de conta, use again = true.`
    pending ??= startLogin()
    const mine = pending
    let login
    try {
      login = await mine
    } catch {
      pending = null
      throw new Error('Não foi possível preparar o login neste computador. Tente de novo.')
    }
    let timer
    const result = await Promise.race([login.done, new Promise((resolve) => (timer = setTimeout(resolve, WAIT_MS)))])
    clearTimeout(timer)
    if (!result) {
      return `Ainda esperando o usuário autorizar no navegador. Chame connect de novo agora para continuar esperando; se a conversa parar, o login é cancelado. Se o navegador não abriu, o usuário deve abrir este endereço neste computador:\n${login.url}`
    }
    if (pending === mine) pending = null
    if (result.error) throw new Error(result.error)
    return `${label} conectado${result.email ? ` como ${result.email}` : ''}.`
  }

  /** Não cancela o acesso no Google: lá, isso derrubaria todos os plugins que usam o mesmo cliente. */
  async function disconnect() {
    const login = saved()
    access = null
    rmSync(file, { force: true })
    if (!login) return `O ${label} não estava conectado.`
    return `${label} desconectado deste computador. Para cancelar também no Google (vale para todos os plugins do Google): https://myaccount.google.com/connections`
  }

  // -------------------------------------------------------------- API

  function apiError(status, data) {
    const error = data?.error ?? {}
    const message = typeof error.message === 'string' ? error.message : 'sem detalhes'
    const reasons = [...(error.errors ?? []), ...(error.details ?? [])].map((e) => e.reason)
    if (reasons.some((r) => r === 'SERVICE_DISABLED' || r === 'accessNotConfigured')) {
      return `A API do ${label} está desligada no projeto do usuário no Google Cloud. Ele deve ativar em https://console.cloud.google.com/apis/library/${apiName} e esperar uns minutos.`
    }
    if (status === 429 || reasons.some((r) => /rateLimitExceeded|RATE_LIMIT/i.test(r ?? ''))) return 'Limite de uso do Google atingido. Espere um minuto antes de tentar de novo.'
    if (status === 401) return 'O Google recusou o acesso (401). Use connect para entrar de novo.'
    if (status === 403) return `Sem permissão no Google (403): ${message}`
    if (status === 404) return `Não encontrado no Google (404): ${message} Confira o link e se a conta conectada tem acesso.`
    return `O Google respondeu com erro ${status}: ${message}`
  }

  /** "body" vira JSON; "raw" (com "type") vai como está. "as: 'bytes'" devolve o conteúdo sem interpretar. */
  async function api(url, { method = 'GET', query, body, raw, type, as } = {}) {
    const bearer = await token()
    const target = new URL(url)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === '') continue
      for (const item of [].concat(value)) target.searchParams.append(key, String(item))
    }
    const contentType = type ?? (body ? 'application/json' : undefined)
    let res
    let bytes
    try {
      res = await fetch(target, {
        method,
        headers: { Authorization: `Bearer ${bearer}`, 'User-Agent': `osvacode-plugin-${plugin}`, ...(contentType ? { 'Content-Type': contentType } : {}) },
        body: raw ?? (body ? JSON.stringify(body) : undefined),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      bytes = Buffer.from(await res.arrayBuffer())
    } catch (err) {
      const unsure = method === 'GET' ? '' : ' A alteração pode ter sido feita: confira antes de repetir.'
      if (err.name === 'TimeoutError') throw new Error(`O Google demorou demais para responder.${unsure}`)
      if (err instanceof TypeError) throw new Error(`Não foi possível falar com o Google. Confira a internet.${unsure}`)
      throw err
    }
    if (res.ok && as === 'bytes') return bytes
    let data = null
    try {
      data = bytes.length ? JSON.parse(bytes.toString('utf8')) : null
    } catch {
      // resposta sem JSON
    }
    if (!res.ok) {
      if (res.status === 401) access = null
      throw new Error(apiError(res.status, data))
    }
    return data
  }

  /** Ferramentas de login, iguais nos quatro plugins. */
  const LOGIN_TOOLS = [
    ['connect', `Conecta a conta do Google do usuário: abre o navegador para ele autorizar e espera. Se responder que ainda está esperando, chame de novo em seguida.`,
      { again: { type: 'boolean', description: 'Entrar de novo mesmo já conectado, para trocar de conta.' } }, [], connect, 'write'],
    ['disconnect', 'Desconecta a conta do Google e apaga o acesso guardado neste computador.', {}, [], disconnect, 'destructive']
  ]

  return { api, LOGIN_TOOLS }
}
