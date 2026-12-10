// @ts-check
// Assinatura do relay pelo Mercado Pago (assinatura sem plano, meio de pagamento pendente).
//
// - Quem assina é a pessoa, no site (SITE_URL/relay/). Ela recebe um código e usa no fim do
//   endereço do relay: relay.osvacode.tech/OSVA-XXXXX-XXXXX-XXXXX-XXXXX.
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
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
const REVOKED_STATUSES = new Set(['refunded', 'charged_back', 'cancelled', 'canceled'])

/**
 * @typedef {'pending' | 'authorized' | 'paused' | 'cancelled'} SubscriptionStatus
 * @typedef {{ status: string, dueAt: number }} Invoice
 * @typedef {{
 *   id: string, mpId: string, code: string, email: string, amount: number, checkoutUrl: string,
 *   status: SubscriptionStatus, createdAt: number, syncedAt: number,
 *   invoices: Record<string, Invoice>, revoked: string[]
 * }} Subscription
 */

/** Erro com mensagem para mostrar à pessoa no site. */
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

function newCode() {
  const chars = [...randomBytes(20)].map((byte) => CODE_ALPHABET[byte % 32]).join('')
  return `OSVA-${chars.match(/.{5}/g)?.join('-')}`
}

/** Código como a pessoa digitou → só letras e números, para comparar. @param {unknown} code */
function plainCode(code) {
  return String(code ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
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
  const missing = ['MP_ACCESS_TOKEN', 'MP_WEBHOOK_SECRET', 'SITE_URL'].filter((name) => !env[name])
  if (missing.length) throw new Error(`BILLING=1 precisa de: ${missing.join(', ')}`)
  const config = {
    accessToken: String(env.MP_ACCESS_TOKEN),
    webhookSecret: String(env.MP_WEBHOOK_SECRET),
    siteUrl: String(env.SITE_URL).replace(/\/+$/, ''),
    apiUrl: (env.MP_API_URL || 'https://api.mercadopago.com').replace(/\/+$/, ''),
    price: Number(env.SUBSCRIPTION_PRICE || 20),
    graceMs: Number(env.GRACE_DAYS || 3) * DAY_MS,
    maxComputers: Number(env.MAX_COMPUTERS || 3),
    freeCodes: new Set((env.FREE_CODES || '').split(',').map(plainCode).filter(Boolean))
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
 *   computersOnline: (code: string) => number,
 *   onChange: () => void
 * }} deps computersOnline: computadores conectados com o código. onChange: alguém pode ter perdido o acesso.
 */
export function createBilling(deps) {
  const config = readConfig(deps.env)
  const file = join(deps.dataDir, 'subscriptions.json')
  /** @type {Map<string, Subscription>} */
  const subs = new Map()
  /** @type {Map<string, Promise<void>>} */
  const syncing = new Map()
  /** Códigos com um pedido em andamento: dois cliques não criam duas assinaturas. @type {Set<string>} */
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

  /** @param {unknown} code */
  function find(code) {
    const plain = plainCode(code)
    return plain ? [...subs.values()].find((sub) => plainCode(sub.code) === plain) : undefined
  }

  /** O código vale agora? Sem cobrança ligada, qualquer um (ou nenhum) vale. @param {string} code */
  function allowed(code) {
    if (!config || config.freeCodes.has(plainCode(code))) return true
    const sub = find(code)
    return Boolean(sub && isActive(sub))
  }

  /** Por que este código não entra; null = pode entrar. @param {string} code */
  function refusal(code) {
    if (allowed(code)) {
      if (!config || deps.computersOnline(plainCode(code)) < config.maxComputers) return null
      return `Este código já está em uso em ${config.maxComputers} computadores. Desligue o relay em um deles.`
    }
    const page = `${config?.siteUrl.replace(/^https?:\/\//, '')}/relay`
    if (!code) return `Este relay é só para assinantes. Assine em ${page} e ponha o seu código no fim do endereço do relay.`
    if (!find(code)) return `Código do relay não encontrado. Confira o endereço que aparece em ${page}.`
    return `A assinatura deste código não está em dia. Veja em ${page}.`
  }

  /** @param {Subscription} sub */
  function view(sub) {
    const lastDue = (/** @type {string} */ status) =>
      Math.max(0, ...Object.values(sub.invoices).filter((item) => item.status === status).map((item) => item.dueAt))
    return {
      billing: true,
      code: sub.code,
      price: sub.amount,
      active: isActive(sub),
      status: sub.status,
      paidUntil: paidUntil(sub) || null,
      // recusada e depois aprovada na nova tentativa tem o mesmo vencimento: não conta
      paymentFailed: lastDue('rejected') > lastDue('approved'),
      computersOnline: deps.computersOnline(plainCode(sub.code)),
      maxComputers: config?.maxComputers ?? 0,
      checkoutUrl: sub.status === 'pending' ? sub.checkoutUrl : null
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
  // Pedidos do site
  // -------------------------------------------------------------------------

  /**
   * Cria a cobrança. Com código, é a mesma pessoa voltando: reabre o pagamento que está
   * esperando ou assina de novo sem trocar o código que já está nos computadores dela.
   * @param {Subscription | undefined} sub @param {string} email
   */
  async function checkout(sub, email) {
    if (!config) throw new Error('cobrança desligada')
    if (!EMAIL_RE.test(email)) throw new UserError(400, 'Informe um e-mail válido.')
    if (sub) {
      // o link pode ter sido pago agora mesmo: relê antes de criar outra cobrança
      if (sub.status !== 'cancelled') await sync(sub)
      if (isActive(sub)) throw new UserError(409, 'Esta assinatura já está paga.')
      if (sub.status === 'authorized' || sub.status === 'paused') {
        throw new UserError(409, 'Já existe uma assinatura em andamento. Espere a cobrança ou cancele antes de assinar de novo.')
      }
      if (sub.status === 'pending') {
        const fresh = Date.now() - sub.createdAt < PENDING_REUSE_MS
        if (fresh && sub.email === email && sub.amount === config.price) return sub
        // o link antigo é cancelado, senão daria para pagar os dois
        await cancelAtMercadoPago(sub)
      }
    }
    const id = sub?.id ?? randomUUID()
    const code = sub?.code ?? newCode()
    const created = await mp('/preapproval', {
      method: 'POST',
      body: {
        // o código vai na descrição: quem perder acha na própria conta do Mercado Pago
        reason: `OsvaCode Relay - ${code}`,
        external_reference: id,
        payer_email: email,
        auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: config.price, currency_id: 'BRL' },
        back_url: `${config.siteUrl}/relay/`,
        status: 'pending'
      }
    })
    if (!created?.id || typeof created.init_point !== 'string') throw new Error('resposta do Mercado Pago sem init_point')
    /** @type {Subscription} */
    const next = {
      id,
      mpId: String(created.id),
      code,
      email,
      amount: config.price,
      checkoutUrl: created.init_point,
      status: normalizeStatus(created.status),
      createdAt: Date.now(),
      syncedAt: Date.now(),
      invoices: sub?.invoices ?? {},
      revoked: sub?.revoked ?? []
    }
    // mantém o mesmo objeto: uma leitura em andamento ainda aponta para ele
    const saved = sub ? Object.assign(sub, next) : next
    subs.set(id, saved)
    save()
    deps.log('assinatura criada', id)
    return saved
  }

  /** @param {Record<string, unknown>} body @param {string} action @param {string} address */
  async function api(body, action, address) {
    if (deps.rateLimited(`billing:${address}`, 60) || (action !== 'status' && deps.rateLimited(`billing-write:${address}`, 10))) {
      throw new UserError(429, 'Tentativas demais. Espere um minuto.')
    }
    const email = String(body.email ?? '').trim().toLowerCase()
    const sub = find(body.code)
    if (!sub && (body.code || action !== 'checkout')) throw new UserError(404, 'Código não encontrado.')
    if (sub && action === 'status') {
      if (sub.status !== 'cancelled' && !isActive(sub) && Date.now() - sub.syncedAt > STATUS_SYNC_MS) {
        // sem o Mercado Pago agora, responde com o que já sabe
        await sync(sub).catch((err) => deps.log('consulta falhou', sub.id, err.message))
      }
      return view(sub)
    }
    const lock = sub?.id ?? `email:${email}`
    if (busy.has(lock)) throw new UserError(409, 'Espere o pedido anterior terminar.')
    busy.add(lock)
    try {
      if (action === 'checkout') return view(await checkout(sub, email))
      if (sub && action === 'cancel') {
        // o código fica nos computadores; para cancelar, precisa também saber o e-mail
        if (sub.email !== email) throw new UserError(403, 'O e-mail não é o desta assinatura.')
        if (sub.status === 'cancelled') throw new UserError(409, 'Esta assinatura já foi cancelada.')
        await cancelAtMercadoPago(sub)
        deps.log('assinatura cancelada', sub.id)
        return view(sub)
      }
      throw new UserError(404, 'Pedido desconhecido.')
    } finally {
      busy.delete(lock)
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
    if (!url.pathname.startsWith('/subscription/') && !(config && url.pathname === '/mp/webhook')) return false
    // só a página de assinatura do site pode chamar pelo navegador
    const cors = {
      'Access-Control-Allow-Origin': config?.siteUrl ?? '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin'
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, cors)
      response.end()
      return true
    }
    respond(request, url, address)
      .catch((err) => {
        if (err instanceof UserError) return { status: err.status, body: { error: err.message } }
        deps.log('erro na assinatura', url.pathname, err instanceof Error ? err.message : err)
        return { status: 502, body: { error: 'Não consegui falar com o Mercado Pago agora. Tente de novo em instantes.' } }
      })
      .then(({ status, body }) => {
        response.writeHead(status, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        response.end(JSON.stringify(body))
      })
    return true
  }

  /** Rede de segurança para webhooks perdidos: relê o que está perto de vencer ou parado. */
  async function sweep() {
    for (const sub of subs.values()) {
      if (sub.status === 'cancelled' && !isActive(sub)) continue
      if (sub.status === 'pending' && Date.now() - sub.createdAt > PENDING_REUSE_MS) {
        // ninguém pagou: cancela o link antes de esquecer, para não chegar pagamento sem dono
        try {
          await sync(sub)
          if (sub.status !== 'pending') continue
          await cancelAtMercadoPago(sub)
          if (Object.keys(sub.invoices).length === 0) subs.delete(sub.id)
          save()
        } catch (err) {
          deps.log('limpeza falhou', sub.id, err instanceof Error ? err.message : err)
        }
        continue
      }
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

  return { enabled: Boolean(config), price: config?.price ?? 0, allowed, refusal, plainCode, handleHttp }
}
