// @ts-check
// Assinatura do relay pelo Mercado Pago (assinatura sem plano, meio de pagamento pendente).
//
// - Quem assina é o computador (ID + segredo, a mesma identidade do /host); a chave da
//   assinatura libera outros computadores da mesma pessoa, até MAX_COMPUTERS.
// - O cartão é digitado na página do Mercado Pago (init_point). Nada dele passa por aqui.
// - Só PAGAMENTO APROVADO libera: cada cobrança aprovada vale um mês a partir do vencimento
//   dela. Assinatura autorizada mas ainda não cobrada não libera.
// - O webhook só avisa que algo mudou; o estado é sempre relido na API do Mercado Pago.

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DAY_MS = 86_400_000
/** O Mercado Pago espera a resposta do webhook por 22 s; cada chamada à API precisa caber aí. */
const API_TIMEOUT_MS = 6_000
const MAX_BODY = 8 * 1024
/** Consulta do app não relê o Mercado Pago mais que isto. */
const STATUS_SYNC_MS = 15_000
const PENDING_REUSE_MS = 7 * DAY_MS
const KEY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
const REVOKED_STATUSES = new Set(['refunded', 'charged_back', 'cancelled', 'canceled'])

/**
 * @typedef {'pending' | 'authorized' | 'paused' | 'cancelled'} SubscriptionStatus
 * @typedef {{ status: string, dueAt: number }} Invoice
 * @typedef {{
 *   id: string, mpId: string, key: string, email: string, amount: number, checkoutUrl: string,
 *   status: SubscriptionStatus, createdAt: number, syncedAt: number,
 *   hosts: Array<{ id: string, hash: string }>,
 *   invoices: Record<string, Invoice>, revoked: string[]
 * }} Subscription
 * @typedef {{ id: string, hash: string }} Host
 */

/** Erro com mensagem para mostrar à pessoa no app. */
class UserError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

class MercadoPagoError extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** Um mês de calendário depois (31/01 → 28/02, não 03/03). @param {number} at */
export function addMonth(at) {
  const date = new Date(at)
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() + 1)
  if (date.getUTCDate() !== day) date.setUTCDate(0)
  return date.getTime()
}

/** Até quando a assinatura está paga; 0 = nunca houve pagamento válido. @param {Subscription} sub */
export function paidUntil(sub) {
  let until = 0
  for (const [paymentId, invoice] of Object.entries(sub.invoices)) {
    if (invoice.status !== 'approved' || sub.revoked.includes(paymentId)) continue
    until = Math.max(until, addMonth(invoice.dueAt))
  }
  return until
}

/** @param {string} signature @param {string} requestId @param {string} dataId @param {string} secret */
export function validSignature(signature, requestId, dataId, secret) {
  const parts = Object.fromEntries(signature.split(',').map((part) => part.split('=').map((text) => text.trim())))
  if (!parts.ts || !parts.v1 || !requestId || !dataId) return false
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${parts.ts};`
  const expected = createHmac('sha256', secret).update(manifest).digest()
  const received = Buffer.from(parts.v1, 'hex')
  return received.length === expected.length && timingSafeEqual(received, expected)
}

function newKey() {
  const chars = [...randomBytes(20)].map((byte) => KEY_ALPHABET[byte % 32]).join('')
  return `OSVA-${chars.match(/.{5}/g)?.join('-')}`
}

/** @param {unknown} status @returns {SubscriptionStatus} */
function normalizeStatus(status) {
  if (status === 'canceled' || status === 'cancelled') return 'cancelled'
  if (status === 'authorized' || status === 'paused') return status
  return 'pending'
}

/** Lê a configuração. Com a cobrança ligada e algo faltando, lança: nunca roda de graça por engano. @param {NodeJS.ProcessEnv} env */
function readConfig(env) {
  if (env.BILLING !== '1') return null
  const missing = ['MP_ACCESS_TOKEN', 'MP_WEBHOOK_SECRET', 'PUBLIC_URL'].filter((name) => !env[name])
  if (missing.length) throw new Error(`BILLING=1 precisa de: ${missing.join(', ')}`)
  const config = {
    accessToken: String(env.MP_ACCESS_TOKEN),
    webhookSecret: String(env.MP_WEBHOOK_SECRET),
    publicUrl: String(env.PUBLIC_URL).replace(/\/+$/, ''),
    apiUrl: (env.MP_API_URL || 'https://api.mercadopago.com').replace(/\/+$/, ''),
    price: Number(env.SUBSCRIPTION_PRICE || 20),
    graceMs: Number(env.GRACE_DAYS || 3) * DAY_MS,
    maxComputers: Number(env.MAX_COMPUTERS || 3),
    freeHosts: new Set((env.FREE_HOSTS || '').split(',').map((id) => id.replace(/\D/g, '')).filter(Boolean))
  }
  if (!(config.price > 0) || !(config.graceMs >= 0) || !(config.maxComputers >= 1)) {
    throw new Error('SUBSCRIPTION_PRICE, GRACE_DAYS ou MAX_COMPUTERS inválido')
  }
  return config
}

/**
 * @param {{
 *   env: NodeJS.ProcessEnv,
 *   dataDir: string,
 *   log: (...args: unknown[]) => void,
 *   rateLimited: (key: string, max: number) => boolean,
 *   identify: (id: string, secret: string) => { hash: string } | null,
 *   claim: (id: string, hash: string) => void,
 *   onChange: () => void
 * }} deps identify: null quando o ID é de outro computador. onChange: alguém pode ter perdido o acesso.
 */
export function createBilling(deps) {
  const config = readConfig(deps.env)
  const file = join(deps.dataDir, 'subscriptions.json')
  /** @type {Map<string, Subscription>} */
  const subs = new Map()
  /** @type {Map<string, Promise<void>>} */
  const syncing = new Map()
  /** Computadores com um pedido em andamento: dois cliques não criam duas assinaturas. @type {Set<string>} */
  const busy = new Set()

  if (config) {
    mkdirSync(deps.dataDir, { recursive: true })
    if (existsSync(file)) {
      for (const sub of JSON.parse(readFileSync(file, 'utf8'))) subs.set(sub.id, sub)
    }
  }

  // É registro de pagamento: grava na hora, sem esperar.
  function save() {
    const temp = `${file}.tmp`
    writeFileSync(temp, JSON.stringify([...subs.values()], null, 2), { mode: 0o600 })
    renameSync(temp, file)
  }

  /** @param {string} path @param {{ method?: string, body?: unknown }} [options] @returns {Promise<any>} */
  async function mp(path, options = {}) {
    const response = await fetch(`${config?.apiUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: { Authorization: `Bearer ${config?.accessToken}`, 'Content-Type': 'application/json' },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      const detail = typeof data?.message === 'string' ? data.message.slice(0, 200) : ''
      throw new MercadoPagoError(response.status, `${options.method ?? 'GET'} ${path.split('?')[0]}: ${response.status} ${detail}`)
    }
    return data
  }

  // -------------------------------------------------------------------------
  // Quem pode usar
  // -------------------------------------------------------------------------

  /** @param {Subscription} sub */
  function isActive(sub) {
    const until = paidUntil(sub)
    if (!until) return false
    // a folga cobre a renovação em processamento; quem cancelou fica só até o fim do que pagou
    return Date.now() < until + (sub.status === 'authorized' ? (config?.graceMs ?? 0) : 0)
  }

  /** @param {Host} host */
  function subsOf(host) {
    return [...subs.values()]
      .filter((sub) => sub.hosts.some((item) => item.id === host.id && item.hash === host.hash))
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  /** A assinatura que vale para este computador: ativa, senão em andamento, senão a mais nova. @param {Host} host */
  function currentSub(host) {
    const list = subsOf(host)
    return list.find(isActive) ?? list.find((sub) => sub.status !== 'cancelled') ?? list[0] ?? null
  }

  /** @param {string} id @param {string} hash */
  function allowed(id, hash) {
    if (!config || config.freeHosts.has(id)) return true
    return subsOf({ id, hash }).some(isActive)
  }

  /** @param {Host} host */
  function view(host) {
    const sub = currentSub(host)
    const lastDue = (/** @type {string} */ status) =>
      Math.max(0, ...Object.values(sub?.invoices ?? {}).filter((item) => item.status === status).map((item) => item.dueAt))
    return {
      billing: true,
      price: config?.price ?? 0,
      free: Boolean(config?.freeHosts.has(host.id)),
      active: allowed(host.id, host.hash),
      status: sub?.status ?? 'none',
      paidUntil: (sub && paidUntil(sub)) || null,
      // recusada e depois aprovada na nova tentativa tem o mesmo vencimento: não conta
      paymentFailed: lastDue('rejected') > lastDue('approved'),
      // a chave só aparece quando serve para algo: assinatura que já foi paga
      key: sub && isActive(sub) ? sub.key : null,
      computers: sub?.hosts.length ?? 0,
      maxComputers: config?.maxComputers ?? 0,
      checkoutUrl: sub?.status === 'pending' ? sub.checkoutUrl : null
    }
  }

  // -------------------------------------------------------------------------
  // Estado vindo do Mercado Pago
  // -------------------------------------------------------------------------

  /** @param {Subscription} sub */
  async function readFromMercadoPago(sub) {
    const preapproval = await mp(`/preapproval/${encodeURIComponent(sub.mpId)}`)
    if (preapproval?.external_reference !== sub.id) throw new Error(`assinatura ${sub.mpId} com referência diferente`)
    /** @type {Record<string, Invoice>} */
    const invoices = {}
    for (let offset = 0, page = 0; page < 20; page++) {
      const query = new URLSearchParams({ preapproval_id: sub.mpId, offset: String(offset), limit: '50' })
      const data = await mp(`/authorized_payments/search?${query}`)
      const results = Array.isArray(data?.results) ? data.results : []
      for (const item of results) {
        const dueAt = Date.parse(item?.debit_date ?? item?.date_created ?? '')
        if (!item?.payment?.id || item.preapproval_id !== sub.mpId || Number.isNaN(dueAt)) continue
        invoices[String(item.payment.id)] = { status: String(item.payment.status), dueAt }
      }
      offset += results.length
      if (!results.length || offset >= Number(data?.paging?.total ?? 0)) break
    }
    sub.status = normalizeStatus(preapproval.status)
    sub.invoices = { ...sub.invoices, ...invoices }
    sub.syncedAt = Date.now()
    save()
    deps.onChange()
  }

  /** Uma leitura por vez por assinatura; quem chega no meio espera e lê de novo. @param {Subscription} sub */
  function sync(sub) {
    const run = (syncing.get(sub.id) ?? Promise.resolve()).catch(() => {}).then(() => readFromMercadoPago(sub))
    syncing.set(sub.id, run)
    const clear = () => {
      if (syncing.get(sub.id) === run) syncing.delete(sub.id)
    }
    run.then(clear, clear)
    return run
  }

  /** @param {Subscription} sub */
  async function cancelAtMercadoPago(sub) {
    const path = `/preapproval/${encodeURIComponent(sub.mpId)}`
    try {
      await mp(path, { method: 'PUT', body: { status: 'canceled' } })
    } catch (err) {
      // a documentação atual usa 'canceled'; a API já exigiu 'cancelled'
      if (!(err instanceof MercadoPagoError) || err.status !== 400) throw err
      await mp(path, { method: 'PUT', body: { status: 'cancelled' } })
    }
    await sync(sub)
    if (sub.status !== 'cancelled') throw new Error(`o Mercado Pago não confirmou o cancelamento de ${sub.mpId}`)
  }

  /** @param {string} type @param {string} dataId */
  async function handleEvent(type, dataId) {
    const byMpId = (/** @type {unknown} */ id) => [...subs.values()].find((sub) => sub.mpId === String(id))
    const path = encodeURIComponent(dataId)
    if (type === 'subscription_preapproval') {
      const sub = byMpId(dataId)
      if (sub) await sync(sub)
    } else if (type === 'subscription_authorized_payment') {
      const sub = byMpId((await mp(`/authorized_payments/${path}`))?.preapproval_id)
      if (sub) await sync(sub)
    } else if (type === 'payment') {
      const payment = await mp(`/v1/payments/${path}`)
      const id = String(payment?.id)
      const sub = [...subs.values()].find((item) => id in item.invoices) ?? subs.get(String(payment?.external_reference))
      if (!sub) return
      // estorno e contestação tiram o mês pago; contestação ganha devolve
      const revoked = REVOKED_STATUSES.has(String(payment.status))
      sub.revoked = sub.revoked.filter((item) => item !== id)
      if (revoked) sub.revoked.push(id)
      save()
      await sync(sub)
    }
  }

  // -------------------------------------------------------------------------
  // Pedidos do app
  // -------------------------------------------------------------------------

  /** Sem e-mail, só reabre um pagamento que já está esperando. @param {Host} host @param {string} email */
  async function checkout(host, email) {
    if (!config) throw new Error('cobrança desligada')
    const invalidEmail = () => new UserError(400, 'Informe um e-mail válido.')
    if (email && !EMAIL_RE.test(email)) throw invalidEmail()
    for (const sub of subsOf(host)) {
      if (sub.status === 'cancelled') continue
      // o link pode ter sido pago agora mesmo: relê antes de criar outra cobrança
      await sync(sub)
    }
    if (allowed(host.id, host.hash)) throw new UserError(409, 'Este computador já tem acesso pago.')
    const open = subsOf(host).filter((sub) => sub.status !== 'cancelled')
    if (open.some((sub) => sub.status !== 'pending')) {
      throw new UserError(409, 'Já existe uma assinatura em andamento. Espere a cobrança ou cancele antes de assinar de novo.')
    }
    const reusable = open.find(
      (sub) => (!email || sub.email === email) && sub.amount === config.price && Date.now() - sub.createdAt < PENDING_REUSE_MS
    )
    if (reusable) return
    if (!email) throw invalidEmail()
    // links antigos são cancelados, senão daria para pagar os dois
    for (const sub of open) await cancelAtMercadoPago(sub)

    const id = randomUUID()
    const created = await mp('/preapproval', {
      method: 'POST',
      body: {
        reason: 'OsvaCode Relay (mensal)',
        external_reference: id,
        payer_email: email,
        auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: config.price, currency_id: 'BRL' },
        back_url: `${config.publicUrl}/assinatura`,
        status: 'pending'
      }
    })
    if (!created?.id || typeof created.init_point !== 'string') throw new Error('resposta do Mercado Pago sem init_point')
    deps.claim(host.id, host.hash)
    subs.set(id, {
      id,
      mpId: String(created.id),
      key: newKey(),
      email,
      amount: config.price,
      checkoutUrl: created.init_point,
      status: normalizeStatus(created.status),
      createdAt: Date.now(),
      syncedAt: Date.now(),
      hosts: [host],
      invoices: {},
      revoked: []
    })
    save()
    deps.log('assinatura criada', id, host.id)
  }

  /** @param {Host} host @param {string} key */
  function link(host, key) {
    const clean = key.toUpperCase().replace(/[^0-9A-Z]/g, '')
    const sub = [...subs.values()].find((item) => item.key.replaceAll('-', '') === clean)
    if (!sub || !isActive(sub)) throw new UserError(404, 'Chave não encontrada ou assinatura sem pagamento em dia.')
    if (subsOf(host).includes(sub)) return
    if (subsOf(host).some((item) => item.status === 'authorized')) {
      throw new UserError(409, 'Este computador já tem a própria assinatura.')
    }
    if (sub.hosts.length >= (config?.maxComputers ?? 1)) {
      throw new UserError(409, `Esta assinatura já está em ${sub.hosts.length} computadores. Remova um deles antes.`)
    }
    deps.claim(host.id, host.hash)
    sub.hosts.push(host)
    save()
  }

  /** @param {Host} host */
  function unlink(host) {
    const sub = currentSub(host)
    if (!sub) return
    if (sub.hosts.length === 1) {
      throw new UserError(409, 'Este é o único computador da assinatura. Para parar de pagar, cancele a assinatura.')
    }
    sub.hosts = sub.hosts.filter((item) => item.id !== host.id)
    save()
    deps.onChange()
  }

  /** @param {string} action @param {Host} host @param {Record<string, unknown>} body */
  async function runAction(action, host, body) {
    if (action === 'status') {
      const sub = currentSub(host)
      if (sub && sub.status !== 'cancelled' && !isActive(sub) && Date.now() - sub.syncedAt > STATUS_SYNC_MS) {
        // sem o Mercado Pago agora, responde com o que já sabe
        await sync(sub).catch((err) => deps.log('consulta falhou', sub.id, err.message))
      }
    } else if (action === 'checkout') {
      await checkout(host, String(body.email ?? '').trim().toLowerCase())
    } else if (action === 'link') {
      link(host, String(body.key ?? ''))
    } else if (action === 'unlink') {
      unlink(host)
    } else if (action === 'cancel') {
      const sub = currentSub(host)
      if (!sub || sub.status === 'cancelled') throw new UserError(404, 'Não há assinatura para cancelar.')
      await cancelAtMercadoPago(sub)
      deps.log('assinatura cancelada', sub.id, host.id)
    } else {
      throw new UserError(404, 'Pedido desconhecido.')
    }
    return view(host)
  }

  /** @param {Record<string, unknown>} body @param {string} action @param {string} address */
  async function api(body, action, address) {
    if (deps.rateLimited(`billing:${address}`, 60) || (action !== 'status' && deps.rateLimited(`billing-write:${address}`, 10))) {
      throw new UserError(429, 'Tentativas demais. Espere um minuto.')
    }
    const id = String(body.id ?? '')
    const secret = String(body.secret ?? '')
    if (!/^[1-9]\d{8}$/.test(id) || secret.length < 32 || secret.length > 256) throw new UserError(400, 'Pedido inválido.')
    const identity = deps.identify(id, secret)
    if (!identity) throw new UserError(403, 'Este ID já pertence a outro computador neste relay.')
    const host = { id, hash: identity.hash }
    if (action === 'status') return runAction(action, host, body)
    if (busy.has(id)) throw new UserError(409, 'Espere o pedido anterior terminar.')
    busy.add(id)
    try {
      return await runAction(action, host, body)
    } finally {
      busy.delete(id)
    }
  }

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  /** @param {import('node:http').IncomingMessage} request @returns {Promise<Record<string, any>>} */
  async function readJson(request) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > MAX_BODY) throw new UserError(413, 'Pedido grande demais.')
      chunks.push(chunk)
    }
    try {
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (value && typeof value === 'object') return value
    } catch {
      // cai no erro abaixo
    }
    throw new UserError(400, 'Pedido inválido.')
  }

  /** @param {import('node:http').IncomingMessage} request @param {URL} url @param {string} address @returns {Promise<{ status: number, body: unknown }>} */
  async function respond(request, url, address) {
    if (request.method !== 'POST') return { status: 405, body: { error: 'Use POST.' } }
    if (url.pathname === '/mp/webhook') {
      const body = await readJson(request)
      const dataId = url.searchParams.get('data.id') || String(body.data?.id ?? '')
      const header = (/** @type {string} */ name) => String(request.headers[name] ?? '')
      if (!validSignature(header('x-signature'), header('x-request-id'), dataId, config?.webhookSecret ?? '')) {
        return { status: 401, body: { error: 'assinatura inválida' } }
      }
      try {
        await handleEvent(String(body.type ?? url.searchParams.get('type') ?? ''), dataId)
      } catch (err) {
        // 404: aviso de teste do painel ou recurso de outra integração. O resto volta erro
        // para o Mercado Pago mandar de novo.
        if (!(err instanceof MercadoPagoError) || err.status !== 404) throw err
      }
      return { status: 200, body: { ok: true } }
    }
    if (!config) return { status: 200, body: { billing: false } }
    if (!String(request.headers['content-type']).startsWith('application/json')) throw new UserError(415, 'Pedido inválido.')
    return { status: 200, body: await api(await readJson(request), url.pathname.slice('/subscription/'.length), address) }
  }

  /**
   * Atende as rotas da assinatura. Devolve false se o caminho não é daqui.
   * @param {import('node:http').IncomingMessage} request @param {import('node:http').ServerResponse} response
   * @param {URL} url @param {string} address
   */
  function handleHttp(request, response, url, address) {
    if (config && url.pathname === '/assinatura') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" })
      response.end(RETURN_PAGE)
      return true
    }
    if (!url.pathname.startsWith('/subscription/') && !(config && url.pathname === '/mp/webhook')) return false
    respond(request, url, address)
      .catch((err) => {
        if (err instanceof UserError) return { status: err.status, body: { error: err.message } }
        deps.log('erro na assinatura', url.pathname, err instanceof Error ? err.message : err)
        return { status: 502, body: { error: 'Não consegui falar com o Mercado Pago agora. Tente de novo em instantes.' } }
      })
      .then(({ status, body }) => {
        response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        response.end(JSON.stringify(body))
      })
    return true
  }

  /** Rede de segurança para webhooks perdidos: relê o que está perto de vencer ou parado. */
  async function sweep() {
    for (const sub of subs.values()) {
      if (sub.status === 'cancelled' && !isActive(sub)) continue
      if (sub.status === 'pending' && Date.now() - sub.createdAt > 30 * DAY_MS) continue
      const dueSoon = sub.status === 'authorized' && paidUntil(sub) < Date.now() + DAY_MS
      if (Date.now() - sub.syncedAt < (dueSoon ? 60 * 60_000 : DAY_MS)) continue
      await sync(sub).catch((err) => deps.log('conferência falhou', sub.id, err.message))
    }
  }

  if (config) {
    let sweeping = false
    setInterval(() => {
      deps.onChange() // quem venceu sai mesmo sem webhook
      if (sweeping) return
      sweeping = true
      void sweep().finally(() => (sweeping = false))
    }, 60_000).unref()
  }

  return { enabled: Boolean(config), price: config?.price ?? 0, allowed, handleHttp }
}

const RETURN_PAGE = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Assinatura do OsvaCode Relay</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090b12;color:#e8eaf2;font:16px/1.5 system-ui,sans-serif}
main{max-width:30rem;padding:2rem}h1{font-size:1.4rem}p{color:#a9afc3}</style></head>
<body><main><h1>Pode voltar ao OsvaCode</h1>
<p>O acesso é liberado sozinho assim que o Mercado Pago aprovar a primeira cobrança. Isso costuma levar até uma hora.</p>
</main></body></html>`
