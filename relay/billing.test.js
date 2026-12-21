// Sobe o relay de verdade contra um Mercado Pago simulado. Rode com: npm test
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { addMonth, paidUntil } from './billing.js'

const ROOT = dirname(fileURLToPath(import.meta.url))
const DAY = 86_400_000
const FREE_CODE = 'OSVA-DO-DONO'
const SITE = 'https://site.teste'
// Só valem dentro deste teste: o Mercado Pago simulado aceita o que for sorteado aqui.
const fakeToken = randomUUID()
const fakeWebhookKey = randomUUID()
const dataDir = mkdtempSync(join(tmpdir(), 'relay-billing-'))

/** Mercado Pago simulado */
const mp = { preapprovals: new Map(), invoices: new Map(), payments: new Map(), down: false }
const mpServer = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://mp')
  const reply = (status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(body))
  }
  if (mp.down) return reply(500, { message: 'fora do ar' })
  if (!request.headers.authorization?.endsWith(` ${fakeToken}`)) return reply(401, {})
  let text = ''
  for await (const chunk of request) text += chunk
  const body = text ? JSON.parse(text) : {}
  const [, kind, id] = url.pathname.split('/')
  if (request.method === 'POST' && url.pathname === '/preapproval') {
    const item = { ...body, id: randomUUID(), init_point: 'https://www.mercadopago.com.br/subscriptions/checkout?x=1' }
    mp.preapprovals.set(item.id, item)
    return reply(201, item)
  }
  if (kind === 'preapproval') {
    const item = mp.preapprovals.get(id)
    if (item && request.method === 'PUT') item.status = body.status
    return item ? reply(200, item) : reply(404, {})
  }
  if (url.pathname === '/authorized_payments/search') {
    const all = [...mp.invoices.values()].filter((item) => item.preapproval_id === url.searchParams.get('preapproval_id'))
    const offset = Number(url.searchParams.get('offset'))
    return reply(200, { paging: { total: all.length }, results: all.slice(offset, offset + 2) })
  }
  if (kind === 'authorized_payments') return mp.invoices.has(id) ? reply(200, mp.invoices.get(id)) : reply(404, {})
  if (url.pathname.startsWith('/v1/payments/')) {
    const item = mp.payments.get(url.pathname.split('/')[3])
    return item ? reply(200, item) : reply(404, {})
  }
  reply(404, {})
})

let relay
let port
let base

async function startRelay(extra = {}) {
  relay = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      BILLING: '1',
      MP_ACCESS_TOKEN: fakeToken,
      MP_WEBHOOK_SECRET: fakeWebhookKey,
      SITE_URL: SITE,
      FREE_CODES: FREE_CODE,
      MP_API_URL: `http://127.0.0.1:${mpServer.address().port}`,
      ...extra
    },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  await once(relay.stdout, 'data')
}

async function stopRelay() {
  relay.kill('SIGTERM')
  await once(relay, 'exit')
}

before(async () => {
  mpServer.listen(0, '127.0.0.1')
  await once(mpServer, 'listening')
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  port = probe.address().port
  probe.close()
  base = `http://127.0.0.1:${port}`
  await startRelay()
})

after(async () => {
  await stopRelay()
  mpServer.close()
  rmSync(dataDir, { recursive: true, force: true })
})

let nextIp = 1
/** Cada pessoa ou computador num IP, para o limite por minuto não atrapalhar os testes. */
const newIp = () => ({ 'X-Forwarded-For': `10.0.0.${nextIp++}` })

function computer(id) {
  return { id, secret: `pc-${id}-`.padEnd(44, 'x'), headers: newIp() }
}

async function call(action, body) {
  const response = await fetch(`${base}/subscription/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...newIp() },
    body: JSON.stringify(body)
  })
  return { http: response.status, ...(await response.json()) }
}

async function webhook(type, dataId, signingKey = fakeWebhookKey) {
  const requestId = randomUUID()
  const ts = '1704908010'
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${requestId};ts:${ts};`
  const v1 = createHmac('sha256', signingKey).update(manifest).digest('hex')
  const response = await fetch(`${base}/mp/webhook?data.id=${dataId}&type=${type}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
    body: JSON.stringify({ type, data: { id: dataId } })
  })
  return response.status
}

/** Abre /<código>/host e devolve o socket com o primeiro quadro. */
async function host(pc, code = '', billing = true) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${code && `/${code}`}/host`, { headers: pc.headers })
  await once(ws, 'open')
  ws.send(JSON.stringify({ t: 'register', v: 1, id: pc.id, secret: pc.secret, ...(billing ? { billing } : {}) }))
  const [data] = await once(ws, 'message')
  return { ws, frame: JSON.parse(data.toString()) }
}

async function close(ws) {
  const closed = once(ws, 'close')
  ws.close()
  await closed
}

function subscriptionOf(email) {
  return [...mp.preapprovals.values()].findLast((item) => item.payer_email === email)
}

let nextPayment = 1000
function charge(sub, status, at = Date.now()) {
  const id = String(nextPayment++)
  mp.invoices.set(id, { id, preapproval_id: sub.id, debit_date: new Date(at).toISOString(), payment: { id, status } })
  mp.payments.set(id, { id, status, external_reference: sub.external_reference })
  return id
}

async function subscribe(email, paidAt) {
  const created = await call('checkout', { email })
  assert.equal(created.http, 200)
  const sub = subscriptionOf(email)
  sub.status = 'authorized'
  const payment = charge(sub, 'approved', paidAt)
  assert.equal(await webhook('subscription_authorized_payment', payment), 200)
  return { sub, payment, code: created.code }
}

test('um mês de calendário, sem pular fevereiro', () => {
  assert.equal(new Date(addMonth(Date.parse('2027-01-31T12:00:00Z'))).toISOString(), '2027-02-28T12:00:00.000Z')
  assert.equal(new Date(addMonth(Date.parse('2026-12-09T12:00:00Z'))).toISOString(), '2027-01-09T12:00:00.000Z')
  const invoices = { 1: { status: 'approved', dueAt: 1 }, 2: { status: 'rejected', dueAt: DAY } }
  assert.equal(paidUntil({ invoices, revoked: [] }), addMonth(1))
  assert.equal(paidUntil({ invoices, revoked: ['1'] }), 0)
})

test('sem código ou com código errado não entra; app antigo recebe um erro que sabe mostrar', async () => {
  const pc = computer('100000001')
  const none = await host(pc)
  assert.equal(none.frame.code, 'payment')
  assert.match(none.frame.message, /site\.teste\/relay/)
  assert.match((await host(pc, 'OSVA-ERRADO')).frame.message, /não encontrado/)
  assert.equal((await host(pc, '', false)).frame.code, 'version')
  assert.equal((await call('status', { code: 'OSVA-ERRADO' })).http, 404)
  assert.equal((await call('checkout', { email: 'sem-arroba' })).http, 400)
})

test('código de FREE_CODES entra sem pagar', async () => {
  const { ws, frame } = await host(computer('900000001'), FREE_CODE)
  assert.equal(frame.t, 'registered')
  await close(ws)
})

test('só o pagamento aprovado libera', async () => {
  const created = await call('checkout', { email: 'Ana@teste.com' })
  const { code } = created
  assert.match(code, /^OSVA(-[0-9A-Z]{5}){4}$/)
  assert.equal(created.status, 'pending')
  assert.equal(created.active, false)
  assert.match(created.checkoutUrl, /^https:\/\/www\.mercadopago\.com\.br\//)
  const sub = subscriptionOf('ana@teste.com')
  assert.equal(sub.auto_recurring.transaction_amount, 20)
  assert.equal(sub.auto_recurring.currency_id, 'BRL')
  assert.equal(sub.back_url, `${SITE}/relay/`)

  // voltar com o código reaproveita a mesma cobrança
  assert.equal((await call('checkout', { email: 'ana@teste.com', code })).code, code)
  assert.equal([...mp.preapprovals.values()].filter((item) => item.payer_email === 'ana@teste.com').length, 1)

  const pc = computer('100000002')
  sub.status = 'authorized'
  assert.equal(await webhook('subscription_preapproval', sub.id), 200)
  assert.equal((await host(pc, code)).frame.code, 'payment', 'autorizada sem cobrança não libera')

  // recusada e aprovada na nova tentativa, com o mesmo vencimento
  const dueAt = Date.now()
  await webhook('subscription_authorized_payment', charge(sub, 'rejected', dueAt))
  const failed = await call('status', { code })
  assert.equal(failed.active, false)
  assert.equal(failed.paymentFailed, true)

  await webhook('subscription_authorized_payment', charge(sub, 'approved', dueAt))
  const paid = await call('status', { code: code.toLowerCase() })
  assert.equal(paid.active, true)
  assert.equal(paid.paymentFailed, false)
  const { ws, frame } = await host(pc, code)
  assert.equal(frame.t, 'registered')
  await close(ws)
  assert.equal((await call('checkout', { email: 'ana@teste.com', code })).http, 409)
})

test('webhook com assinatura errada é recusado; recurso desconhecido é ignorado', async () => {
  assert.equal(await webhook('payment', '1', randomUUID()), 401)
  assert.equal(await webhook('payment', '123456'), 200)
})

test('só a página do site pode chamar pelo navegador', async () => {
  const response = await fetch(`${base}/subscription/checkout`, { method: 'OPTIONS' })
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('access-control-allow-origin'), SITE)
})

test('trocar de e-mail cancela o link antigo e mantém o código', async () => {
  const { code } = await call('checkout', { email: 'errado@teste.com' })
  const next = await call('checkout', { email: 'certo@teste.com', code })
  assert.equal(next.code, code)
  assert.match(subscriptionOf('errado@teste.com').status, /^cancell?ed$/)
  assert.equal(subscriptionOf('certo@teste.com').status, 'pending')
})

test('vencida além da folga perde o acesso; dentro da folga, não', async () => {
  const late = await subscribe('caio@teste.com', Date.now() - 40 * DAY)
  assert.equal((await call('status', { code: late.code })).active, false)
  const grace = await subscribe('davi@teste.com', Date.now() - 32 * DAY)
  assert.equal((await call('status', { code: grace.code })).active, true)
})

test('estorno derruba o computador conectado e quem está acessando', async () => {
  const { code, payment } = await subscribe('eva@teste.com')
  const pc = computer('100000007')
  const { ws } = await host(pc, code)

  // quem acessa não precisa do código; o computador atende pelo endereço com o código
  const client = new WebSocket(`ws://127.0.0.1:${port}/connect?id=${pc.id}`, { headers: pc.headers })
  const [incoming] = await once(ws, 'message')
  const data = new WebSocket(`ws://127.0.0.1:${port}/${code}/accept`, { headers: pc.headers })
  await once(data, 'open')
  data.send(JSON.stringify({ t: 'accept', v: 1, id: pc.id, secret: pc.secret, conn: JSON.parse(incoming).conn }))
  await once(data, 'message')

  const closed = [once(ws, 'close'), once(client, 'close')]
  mp.payments.get(payment).status = 'refunded'
  assert.equal(await webhook('payment', payment), 200)
  assert.deepEqual((await Promise.all(closed)).map(([status]) => status), [4402, 4402])

  const visitor = new WebSocket(`ws://127.0.0.1:${port}/connect?id=${pc.id}`, { headers: pc.headers })
  const [denied] = await once(visitor, 'message')
  assert.match(JSON.parse(denied).message, /assinatura/)
})

test('o código vale para 3 computadores ao mesmo tempo; reconectar não conta de novo', async () => {
  const { code } = await subscribe('gil@teste.com')
  const pcs = ['100000010', '100000011', '100000012'].map((id) => computer(id))
  const sockets = []
  for (const pc of pcs) {
    const { ws, frame } = await host(pc, code)
    assert.equal(frame.t, 'registered')
    sockets.push(ws)
  }
  assert.equal((await call('status', { code })).computersOnline, 3)
  const fourth = computer('100000013')
  assert.match((await host(fourth, code)).frame.message, /3 computadores/)
  const again = await host(pcs[0], code)
  assert.equal(again.frame.t, 'registered')
  await close(sockets[1])
  assert.equal((await host(fourth, code)).frame.t, 'registered')
})

test('cancelar exige o e-mail, para as cobranças e mantém o mês pago', async () => {
  const { sub, code } = await subscribe('hugo@teste.com')
  assert.equal((await call('cancel', { code, email: 'outro@teste.com' })).http, 403)
  assert.equal(sub.status, 'authorized')
  const result = await call('cancel', { code, email: 'HUGO@teste.com' })
  assert.match(sub.status, /^cancell?ed$/)
  assert.equal(result.status, 'cancelled')
  assert.equal(result.active, true)
})

test('quem cancelou e venceu assina de novo com o mesmo código', async () => {
  const { code } = await subscribe('lia@teste.com', Date.now() - 40 * DAY)
  await call('cancel', { code, email: 'lia@teste.com' })
  assert.equal((await call('checkout', { email: 'lia@teste.com', code })).code, code)
  const renewed = subscriptionOf('lia@teste.com')
  renewed.status = 'authorized'
  await webhook('subscription_authorized_payment', charge(renewed, 'approved'))
  assert.equal((await call('status', { code })).active, true)
})

test('Mercado Pago fora do ar: webhook volta erro para ser reenviado e quem pagou continua', async () => {
  const { code, payment } = await subscribe('iris@teste.com')
  mp.down = true
  assert.equal(await webhook('subscription_authorized_payment', payment), 502)
  assert.equal((await call('status', { code })).active, true)
  assert.equal((await call('checkout', { email: 'novo@teste.com' })).http, 502)
  mp.down = false
})

test('as assinaturas sobrevivem a reiniciar o relay', async () => {
  const { code } = await subscribe('nina@teste.com')
  await stopRelay()
  await startRelay()
  assert.equal((await call('status', { code })).active, true)
})

test('BILLING=1 sem credencial não sobe; sem BILLING o relay é livre, com ou sem código', async () => {
  const broken = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, BILLING: '1', MP_ACCESS_TOKEN: '' },
    stdio: 'ignore'
  })
  assert.notEqual((await once(broken, 'exit'))[0], 0)

  await stopRelay()
  await startRelay({ BILLING: '' })
  assert.equal((await call('status', { code: 'x' })).billing, false)
  for (const code of ['', 'OSVA-QUALQUER']) {
    const { ws, frame } = await host(computer('100000016'), code)
    assert.equal(frame.t, 'registered')
    await close(ws)
  }
})

test('equipe e sessão compartilhada aceitam o endereço com ou sem o código da assinatura', async () => {
  for (const path of ['/team', '/watch', `/${FREE_CODE}/team`, `/${FREE_CODE}/watch`]) {
    const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers: newIp() })
    await once(ws, 'open')
    ws.close()
    await once(ws, 'close')
  }
})
