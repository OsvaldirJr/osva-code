#!/usr/bin/env node
// Plugin do Mercado Pago para o OsvaCode: servidor MCP por stdio, sem dependências.
// Login: MERCADOPAGO_ACCESS_TOKEN, preenchido na tela de Plugins do app.
// O token fica só na memória e só vai para api.mercadopago.com. Nada além do protocolo sai no stdout.
// De propósito, nada aqui estorna, cancela, cobra ou transfere: o token de produção move dinheiro de verdade.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const API = 'https://api.mercadopago.com'
const TIMEOUT_MS = 30_000
const MAX_TEXT = 60_000
/** Teto do resumo de vendas: 20 páginas de 100. */
const SUMMARY_PAGES = 20
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

const LOGIN_HELP =
  'Falta o Access Token do Mercado Pago. O usuário deve copiar o dele em https://www.mercadopago.com.br/developers/panel/app ' +
  '(aplicação → Credenciais) e colar em Plugins → Instalados → Mercado Pago, no OsvaCode. Não peça o token ao usuário no chat.'

// ---------------------------------------------------------------- API

function apiError(status, data) {
  const causes = (Array.isArray(data?.cause) ? data.cause : []).map((c) => c?.description)
  const message = [...new Set([data?.message ?? data?.error, ...causes])].filter((v) => typeof v === 'string' && v).join(' — ') || 'sem detalhes'
  if (status === 401 || data?.code === 'PA_UNAUTHORIZED_RESULT_FROM_POLICIES') {
    return `O Mercado Pago recusou o token (${status}): ${message}. Confira o Access Token na tela de Plugins.`
  }
  if (status === 403) return `Sem permissão no Mercado Pago (403): ${message}`
  if (status === 404) return `Não encontrado no Mercado Pago (404): ${message}. Itens de teste só aparecem com o token de teste, e os reais com o de produção.`
  if (status === 429) return 'Limite de uso da API do Mercado Pago atingido. Espere um pouco antes de tentar de novo.'
  return `O Mercado Pago respondeu com erro ${status}: ${message}`
}

async function api(path, { method = 'GET', query, body } = {}) {
  const token = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim()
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
        Authorization: `Bearer ${token}`,
        'User-Agent': 'osvacode-plugin-mercadopago',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    raw = await res.text()
  } catch (err) {
    const unsure = method === 'GET' ? '' : ' O link pode ter sido criado: confira em list_payment_links antes de repetir.'
    if (err.name === 'TimeoutError') throw new Error(`O Mercado Pago demorou demais para responder.${unsure}`)
    if (err instanceof TypeError) throw new Error(`Não foi possível falar com o Mercado Pago. Confira a internet.${unsure}`)
    throw err
  }
  let data = raw
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    // resposta sem JSON: segue como texto
  }
  if (!res.ok) throw new Error(apiError(res.status, data))
  return data
}

// ---------------------------------------------------------------- argumentos

function idOf(value, what) {
  const id = String(value).trim()
  if (!/^[A-Za-z0-9-]{1,80}$/.test(id)) throw new Error(`"${what}" inválido.`)
  return id
}

const pad = (n, size = 2) => String(n).padStart(size, '0')

/** Data com o fuso do computador (2026-12-15T23:59:59.999-03:00), formato que a API pede. */
function localIso(date) {
  const offset = -date.getTimezoneOffset()
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  return `${localDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}${zone}`
}

const localDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/** "AAAA-MM-DD": o dia inteiro conta, no fuso deste computador. */
function dayOf(value, end = false) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim())
  if (!match) throw new Error(`Data inválida: "${value}". Use AAAA-MM-DD.`)
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  const date = end ? new Date(year, month, day, 23, 59, 59, 999) : new Date(year, month, day)
  if (date.getMonth() !== month || date.getDate() !== day) throw new Error(`Data inexistente: "${value}".`)
  return date
}

/** A busca de pagamentos só filtra por data com as duas pontas. */
function period(a) {
  if (!a.from && !a.to) return {}
  const begin = dayOf(a.from ?? a.to)
  const end = a.to ? dayOf(a.to, true) : new Date()
  if (begin > end) throw new Error('"from" deve vir antes de "to".')
  return { begin_date: localIso(begin), end_date: localIso(end) }
}

const paging = (a) => ({ limit: a.limit ?? 20, offset: ((a.page ?? 1) - 1) * (a.limit ?? 20) })

// ---------------------------------------------------------------- resumo das respostas
// Documento (CPF/CNPJ), telefone e dados do cartão do comprador ficam de fora.

const money = (value) => Math.round(value * 100) / 100

const paymentView = (p) => ({
  id: p.id,
  status: p.status,
  status_detail: p.status_detail,
  amount: p.transaction_amount,
  refunded: p.transaction_amount_refunded || undefined,
  net_received: p.transaction_details?.net_received_amount || undefined,
  currency: p.currency_id,
  method: p.payment_method_id,
  type: p.payment_type_id,
  installments: p.installments,
  description: p.description ?? undefined,
  external_reference: p.external_reference ?? undefined,
  payer_email: p.payer?.email ?? undefined,
  created_at: p.date_created,
  approved_at: p.date_approved ?? undefined,
  money_release_at: p.money_release_date ?? undefined
})

const linkView = (p) => ({
  id: p.id,
  link: p.init_point,
  items: (p.items ?? []).map((i) => (typeof i === 'string' ? i : { title: i.title, quantity: i.quantity, unit_price: i.unit_price, currency: i.currency_id })),
  total: p.total_amount,
  external_reference: p.external_reference || undefined,
  expires_at: p.expires ? p.expiration_date_to : undefined,
  created_at: p.date_created
})

const subscriptionView = (s) => ({
  id: s.id,
  status: s.status,
  reason: s.reason,
  payer_email: s.payer_email || undefined,
  amount: s.auto_recurring?.transaction_amount,
  currency: s.auto_recurring?.currency_id,
  every: s.auto_recurring && `${s.auto_recurring.frequency} ${s.auto_recurring.frequency_type}`,
  next_payment_at: s.next_payment_date ?? undefined,
  plan_id: s.preapproval_plan_id ?? undefined,
  external_reference: s.external_reference || undefined,
  created_at: s.date_created,
  charged: s.summarized && { count: s.summarized.charged_quantity, amount: s.summarized.charged_amount }
})

const orderView = (o) => ({
  id: o.id, status: o.status, status_detail: o.status_detail, total: o.total_amount, paid: o.total_paid_amount,
  external_reference: o.external_reference, description: o.description, created_at: o.created_date,
  payments: (o.transactions?.payments ?? []).map((p) => ({
    id: p.id, status: p.status, status_detail: p.status_detail, amount: p.amount, method: p.payment_method?.id, type: p.payment_method?.type
  }))
})

const claimView = (c) => ({
  id: c.id, status: c.status, stage: c.stage, type: c.type, resource: c.resource, resource_id: c.resource_id, reason_id: c.reason_id,
  created_at: c.date_created, updated_at: c.last_updated,
  available_actions: (c.players ?? []).flatMap((p) => (p.available_actions ?? []).map((x) => ({ role: p.role, action: x.action ?? x, due_date: x.due_date })))
})

const found = (data, view, items = data.results) => ({ total: data.paging?.total, items: (items ?? []).map(view) })

// ---------------------------------------------------------------- ferramentas

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const int = (description, extra = {}) => ({ type: 'integer', minimum: 1, description, ...extra })
const FROM = str('De: AAAA-MM-DD, no fuso do computador.')
const TO = str('Até: AAAA-MM-DD, com o dia inteiro (padrão: agora).')
const LIMIT = int('Quantos itens trazer (padrão 20).', { maximum: 100 })
const PAGE = int('Página de resultados (padrão 1).')
const REFERENCE = str('Referência externa: o código do pedido no seu sistema.')
const PAYMENT_STATUS = ['approved', 'pending', 'authorized', 'in_process', 'in_mediation', 'rejected', 'cancelled', 'refunded', 'charged_back']

/** [nome, descrição, propriedades, obrigatórios, execução, escreve?] */
const DEFINITIONS = [
  ['get_me', 'Mostra qual conta do Mercado Pago está conectada e se o token é de um usuário de teste.', {}, [], async () => {
    const u = await api('/users/me')
    return { id: u.id, nickname: u.nickname, email: u.email, country: u.country_id, test_user: (u.tags ?? []).includes('test_user') }
  }],
  ['search_payments', 'Busca pagamentos, dos mais novos para os mais antigos. Com "from"/"to", filtra pela data de criação.',
    { from: FROM, to: TO, status: str('Só neste estado.', { enum: PAYMENT_STATUS }), external_reference: REFERENCE, limit: LIMIT, page: PAGE }, [],
    async (a) => {
      const range = period(a)
      return found(await api('/v1/payments/search', {
        query: {
          sort: 'date_created', criteria: 'desc', status: a.status, external_reference: a.external_reference,
          ...(range.begin_date ? { range: 'date_created', ...range } : {}), ...paging(a)
        }
      }), paymentView)
    }],
  ['get_payment', 'Mostra um pagamento, com as devoluções. "status_detail" diz por que foi recusado ou está pendente.',
    { payment_id: str('ID do pagamento.') }, ['payment_id'], async (a) => {
      const path = `/v1/payments/${idOf(a.payment_id, 'payment_id')}`
      const [payment, refunds] = await Promise.all([api(path), api(`${path}/refunds`)])
      return {
        ...paymentView(payment),
        total_paid: payment.transaction_details?.total_paid_amount,
        expires_at: payment.date_of_expiration ?? undefined,
        ticket_url: payment.transaction_details?.external_resource_url ?? undefined,
        refunds: [refunds ?? []].flat().map((r) => ({ id: r.id, amount: r.amount, status: r.status, reason: r.reason ?? undefined, created_at: r.date_created }))
      }
    }],
  ['sales_summary', 'Soma as vendas de um período: aprovado, líquido, devolvido, por dia, por meio de pagamento e por estado. Considera a data de criação do pagamento.',
    { from: FROM, to: TO }, ['from'], async (a) => {
      const me = await api('/users/me')
      const payments = new Map()
      let total = 0
      for (let page = 0; page < SUMMARY_PAGES; page++) {
        const data = await api('/v1/payments/search', {
          // collector.id deixa só o que a conta recebeu; sem ele viriam também as compras dela.
          query: { sort: 'date_created', criteria: 'asc', range: 'date_created', ...period(a), 'collector.id': me.id, limit: 100, offset: page * 100 }
        })
        total = data.paging?.total ?? 0
        for (const p of data.results ?? []) payments.set(p.id, p)
        if (!data.results?.length || (page + 1) * 100 >= total) break
      }
      const currencies = {}
      const status = {}
      for (const p of payments.values()) {
        status[p.status] = (status[p.status] ?? 0) + 1
        if (p.status !== 'approved') continue
        const sum = (currencies[p.currency_id] ??= { count: 0, gross: 0, net: 0, partially_refunded: 0, by_day: {}, by_type: {} })
        const day = localDay(new Date(p.date_created))
        sum.count += 1
        sum.gross = money(sum.gross + p.transaction_amount)
        sum.net = money(sum.net + (p.transaction_details?.net_received_amount ?? 0))
        sum.partially_refunded = money(sum.partially_refunded + (p.transaction_amount_refunded ?? 0))
        sum.by_day[day] = money((sum.by_day[day] ?? 0) + p.transaction_amount)
        sum.by_type[p.payment_type_id] = money((sum.by_type[p.payment_type_id] ?? 0) + p.transaction_amount)
      }
      return {
        from: a.from, to: a.to ?? 'agora', approved: currencies, payments_by_status: status,
        ...(payments.size < total ? { warning: `Soma parcial: ${payments.size} de ${total} pagamentos. Use um período menor.` } : {})
      }
    }],
  ['list_payment_links', 'Lista os links de pagamento (Checkout Pro) criados.',
    { external_reference: REFERENCE, limit: LIMIT, page: PAGE }, [], async (a) => {
      const data = await api('/checkout/preferences/search', { query: { external_reference: a.external_reference, ...paging(a) } })
      return { total: data.paging?.total ?? data.total, items: (data.elements ?? []).map(linkView) }
    }],
  ['get_payment_link', 'Mostra um link de pagamento (Checkout Pro).', { link_id: str('ID do link (preferência).') }, ['link_id'],
    async (a) => linkView(await api(`/checkout/preferences/${idOf(a.link_id, 'link_id')}`))],
  ['create_payment_link', 'Cria um link de pagamento (Checkout Pro) para receber de um cliente. Com token de produção, o link cobra de verdade: confirme título e valor com o usuário antes.',
    {
      title: str('O que está sendo vendido.'), unit_price: { type: 'number', minimum: 0.01, description: 'Preço de cada unidade, na moeda da conta, ex.: 49.9.' },
      quantity: int('Quantidade (padrão 1).', { maximum: 10000 }), description: str('Descrição.'), external_reference: REFERENCE,
      max_installments: int('Máximo de parcelas.', { maximum: 36 }), expires_on: str('Último dia de validade: AAAA-MM-DD.'),
      success_url: str('Página https:// para onde o cliente volta depois de pagar.')
    }, ['title', 'unit_price'], async (a) => {
      if (money(a.unit_price) !== a.unit_price) throw new Error('"unit_price" deve ter no máximo duas casas decimais.')
      const until = a.expires_on && dayOf(a.expires_on, true)
      if (until && until < new Date()) throw new Error('"expires_on" já passou.')
      if (a.success_url && !/^https:\/\/\S+$/.test(a.success_url)) throw new Error('"success_url" deve começar com https://.')
      return linkView(await api('/checkout/preferences', {
        method: 'POST',
        body: {
          items: [{ title: a.title, description: a.description, quantity: a.quantity ?? 1, unit_price: a.unit_price }],
          external_reference: a.external_reference,
          ...(a.max_installments ? { payment_methods: { installments: a.max_installments } } : {}),
          ...(until ? { expires: true, expiration_date_to: localIso(until) } : {}),
          ...(a.success_url ? { back_urls: { success: a.success_url }, auto_return: 'approved' } : {})
        }
      }))
    }, true],
  ['search_orders', 'Busca pedidos da API de Orders em um período.',
    { from: FROM, to: TO, status: str('Só neste estado.', { enum: ['created', 'processed', 'action_required', 'processing', 'canceled'] }), external_reference: REFERENCE, limit: LIMIT, page: PAGE },
    ['from'], async (a) => {
      const data = await api('/v1/orders', { query: { ...period(a), status: a.status, external_reference: a.external_reference, ...paging(a) } })
      return found(data, orderView, data.data)
    }],
  ['get_order', 'Mostra um pedido da API de Orders.', { order_id: str('ID do pedido.') }, ['order_id'],
    async (a) => orderView(await api(`/v1/orders/${idOf(a.order_id, 'order_id')}`))],
  ['search_subscriptions', 'Busca assinaturas de clientes.',
    {
      status: str('Só neste estado.', { enum: ['pending', 'authorized', 'paused', 'cancelled'] }), payer_email: str('E-mail do cliente.'),
      plan_id: str('Só deste plano.'), limit: LIMIT, page: PAGE
    }, [], async (a) => found(await api('/preapproval/search', {
      query: { status: a.status, payer_email: a.payer_email, preapproval_plan_id: a.plan_id, ...paging(a) }
    }), subscriptionView)],
  ['get_subscription', 'Mostra uma assinatura.', { subscription_id: str('ID da assinatura.') }, ['subscription_id'],
    async (a) => subscriptionView(await api(`/preapproval/${idOf(a.subscription_id, 'subscription_id')}`))],
  ['list_subscription_plans', 'Lista os planos de assinatura.', { status: str('Só neste estado.', { enum: ['active', 'inactive'] }), limit: LIMIT, page: PAGE }, [],
    async (a) => found(await api('/preapproval_plan/search', { query: { status: a.status, ...paging(a) } }), (p) => ({ ...subscriptionView(p), link: p.init_point }))],
  ['search_claims', 'Busca reclamações de clientes.',
    { status: str('Padrão: opened.', { enum: ['opened', 'closed', 'cancelled'] }), limit: LIMIT, page: PAGE }, [],
    async (a) => found(await api('/post-purchase/v1/claims/search', { query: { status: a.status ?? 'opened', ...paging(a) } }), claimView)],
  ['get_claim', 'Mostra uma reclamação com as mensagens.', { claim_id: str('ID da reclamação.') }, ['claim_id'], async (a) => {
    const path = `/post-purchase/v1/claims/${idOf(a.claim_id, 'claim_id')}`
    const [claim, messages] = await Promise.all([api(path), api(`${path}/messages`)])
    return { ...claimView(claim), messages: (messages ?? []).map((m) => ({ from: m.from?.role ?? m.sender_role, date: m.date_created, text: m.message })) }
  }],
  ['list_payment_methods', 'Lista os meios de pagamento aceitos na conta, com valor mínimo e máximo.', {}, [], async () =>
    (await api('/v1/payment_methods')).map((m) => ({
      id: m.id, name: m.name, type: m.payment_type_id, status: m.status, min: m.min_allowed_amount, max: m.max_allowed_amount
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
    if (rule.type === 'number' && typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)) clean = Number(value)
    const valid =
      rule.type === 'integer' ? Number.isInteger(clean) && clean >= rule.minimum && clean <= (rule.maximum ?? Infinity)
      : rule.type === 'number' ? Number.isFinite(clean) && clean >= rule.minimum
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
        serverInfo: { name: 'osvacode-plugin-mercadopago', version: VERSION }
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
