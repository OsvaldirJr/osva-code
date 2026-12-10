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
const FREE_ID = '900000001'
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
      PUBLIC_URL: 'https://relay.teste',
      FREE_HOSTS: FREE_ID,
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
/** Cada computador num IP, para o limite por minuto não atrapalhar os testes. */
function computer(id) {
  return { id, secret: `pc-${id}-`.padEnd(44, 'x'), headers: { 'X-Forwarded-For': `10.0.0.${nextIp++}` } }
}

async function call(pc, action, extra = {}) {
  const response = await fetch(`${base}/subscription/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...pc.headers },
    body: JSON.stringify({ id: pc.id, secret: pc.secret, ...extra })
  })
  return { code: response.status, ...(await response.json()) }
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

/** Abre /host e devolve o socket com o primeiro quadro. */
async function host(pc, billing = true) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/host`, { headers: pc.headers })
  await once(ws, 'open')
  ws.send(JSON.stringify({ t: 'register', v: 1, id: pc.id, secret: pc.secret, ...(billing ? { billing } : {}) }))
  const [data] = await once(ws, 'message')
  return { ws, frame: JSON.parse(data.toString()) }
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

async function subscribe(pc, email, paidAt) {
  assert.equal((await call(pc, 'checkout', { email })).code, 200)
  const sub = subscriptionOf(email)
  sub.status = 'authorized'
  const payment = charge(sub, 'approved', paidAt)
  assert.equal(await webhook('subscription_authorized_payment', payment), 200)
  return { sub, payment }
}

test('um mês de calendário, sem pular fevereiro', () => {
  assert.equal(new Date(addMonth(Date.parse('2027-01-31T12:00:00Z'))).toISOString(), '2027-02-28T12:00:00.000Z')
  assert.equal(new Date(addMonth(Date.parse('2026-12-09T12:00:00Z'))).toISOString(), '2027-01-09T12:00:00.000Z')
  const invoices = { 1: { status: 'approved', dueAt: 1 }, 2: { status: 'rejected', dueAt: DAY } }
  assert.equal(paidUntil({ invoices, revoked: [] }), addMonth(1))
  assert.equal(paidUntil({ invoices, revoked: ['1'] }), 0)
})

test('sem assinatura não entra; app antigo recebe um erro que sabe mostrar', async () => {
  const pc = computer('100000001')
  assert.equal((await host(pc)).frame.code, 'payment')
  const old = await host(pc, false)
  assert.equal(old.frame.code, 'version')
  assert.match(old.frame.message, /R\$ 20/)
  assert.equal((await call(pc, 'status')).active, false)
  assert.equal((await call(pc, 'checkout', { email: '' })).code, 400)
})

test('computador liberado em FREE_HOSTS entra sem pagar', async () => {
  const { ws, frame } = await host(computer(FREE_ID))
  assert.equal(frame.t, 'registered')
  ws.close()
})

test('só o pagamento aprovado libera', async () => {
  const pc = computer('100000002')
  const created = await call(pc, 'checkout', { email: 'Ana@teste.com' })
  assert.equal(created.status, 'pending')
  assert.match(created.checkoutUrl, /^https:\/\/www\.mercadopago\.com\.br\//)
  const sub = subscriptionOf('ana@teste.com')
  assert.equal(sub.auto_recurring.transaction_amount, 20)
  assert.equal(sub.auto_recurring.currency_id, 'BRL')

  // clicar de novo reaproveita a mesma cobrança
  assert.equal((await call(pc, 'checkout', { email: '' })).status, 'pending')
  await call(pc, 'checkout', { email: 'ana@teste.com' })
  assert.equal([...mp.preapprovals.values()].filter((item) => item.payer_email === 'ana@teste.com').length, 1)

  sub.status = 'authorized'
  assert.equal(await webhook('subscription_preapproval', sub.id), 200)
  assert.equal((await host(pc)).frame.code, 'payment', 'autorizada sem cobrança não libera')

  // recusada e aprovada na nova tentativa, com o mesmo vencimento
  const dueAt = Date.now()
  await webhook('subscription_authorized_payment', charge(sub, 'rejected', dueAt))
  const failed = await call(pc, 'status')
  assert.equal(failed.active, false)
  assert.equal(failed.paymentFailed, true)
  assert.equal(failed.key, null)

  await webhook('subscription_authorized_payment', charge(sub, 'approved', dueAt))
  const paid = await call(pc, 'status')
  assert.equal(paid.active, true)
  assert.equal(paid.paymentFailed, false)
  assert.match(paid.key, /^OSVA-/)
  const { ws, frame } = await host(pc)
  assert.equal(frame.t, 'registered')
  ws.close()
  assert.equal((await call(pc, 'checkout', { email: 'ana@teste.com' })).code, 409)
})

test('webhook com assinatura errada é recusado; recurso desconhecido é ignorado', async () => {
  assert.equal(await webhook('payment', '1', randomUUID()), 401)
  assert.equal(await webhook('payment', '123456'), 200)
})

test('outro computador não usa nem cancela a assinatura com o ID alheio', async () => {
  const pc = computer('100000003')
  await subscribe(pc, 'bia@teste.com')
  const thief = { ...computer('100000003'), secret: 'z'.repeat(44) }
  assert.equal((await call(thief, 'status')).code, 403)
  assert.equal((await call(thief, 'cancel')).code, 403)
})

test('trocar de e-mail cancela o link antigo antes de criar outro', async () => {
  const pc = computer('100000004')
  await call(pc, 'checkout', { email: 'errado@teste.com' })
  await call(pc, 'checkout', { email: 'certo@teste.com' })
  assert.match(subscriptionOf('errado@teste.com').status, /^cancell?ed$/)
  assert.equal(subscriptionOf('certo@teste.com').status, 'pending')
})

test('vencida além da folga perde o acesso; dentro da folga, não', async () => {
  const late = computer('100000005')
  await subscribe(late, 'caio@teste.com', Date.now() - 40 * DAY)
  assert.equal((await call(late, 'status')).active, false)
  const grace = computer('100000006')
  await subscribe(grace, 'davi@teste.com', Date.now() - 32 * DAY)
  assert.equal((await call(grace, 'status')).active, true)
})

test('estorno derruba o computador conectado e quem está acessando', async () => {
  const pc = computer('100000007')
  const { payment } = await subscribe(pc, 'eva@teste.com')
  const { ws } = await host(pc)

  const client = new WebSocket(`ws://127.0.0.1:${port}/connect?id=${pc.id}`, { headers: pc.headers })
  const [incoming] = await once(ws, 'message')
  const data = new WebSocket(`ws://127.0.0.1:${port}/accept`, { headers: pc.headers })
  await once(data, 'open')
  data.send(JSON.stringify({ t: 'accept', v: 1, id: pc.id, secret: pc.secret, conn: JSON.parse(incoming).conn }))
  await once(data, 'message')

  const closed = [once(ws, 'close'), once(client, 'close')]
  mp.payments.get(payment).status = 'refunded'
  assert.equal(await webhook('payment', payment), 200)
  assert.deepEqual((await Promise.all(closed)).map(([code]) => code), [4402, 4402])

  const visitor = new WebSocket(`ws://127.0.0.1:${port}/connect?id=${pc.id}`, { headers: pc.headers })
  const [denied] = await once(visitor, 'message')
  assert.match(JSON.parse(denied).message, /assinatura/)
})

test('a chave libera outros computadores até o limite', async () => {
  const owner = computer('100000010')
  await subscribe(owner, 'gil@teste.com')
  const { key } = await call(owner, 'status')
  const [second, third, fourth] = ['100000011', '100000012', '100000013'].map((id) => computer(id))
  assert.equal((await call(second, 'link', { key: 'OSVA-ERRADA' })).code, 404)
  assert.equal((await call(second, 'link', { key: key.toLowerCase() })).active, true)
  assert.equal((await call(third, 'link', { key })).computers, 3)
  assert.equal((await call(fourth, 'link', { key })).code, 409)
  assert.equal((await call(second, 'unlink')).active, false)
  assert.equal((await call(fourth, 'link', { key })).active, true)
})

test('cancelar para as cobranças e mantém o mês pago', async () => {
  const pc = computer('100000014')
  const { sub } = await subscribe(pc, 'hugo@teste.com')
  const result = await call(pc, 'cancel')
  assert.match(sub.status, /^cancell?ed$/)
  assert.equal(result.status, 'cancelled')
  assert.equal(result.active, true)
})

test('Mercado Pago fora do ar: webhook volta erro para ser reenviado e quem pagou continua', async () => {
  const pc = computer('100000015')
  const { payment } = await subscribe(pc, 'iris@teste.com')
  mp.down = true
  assert.equal(await webhook('subscription_authorized_payment', payment), 502)
  assert.equal((await call(pc, 'status')).active, true)
  mp.down = false
})

test('as assinaturas sobrevivem a reiniciar o relay', async () => {
  await stopRelay()
  await startRelay()
  assert.equal((await call(computer('100000015'), 'status')).active, true)
})

test('BILLING=1 sem credencial não sobe; sem BILLING o relay continua livre', async () => {
  const broken = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, BILLING: '1', MP_ACCESS_TOKEN: '' },
    stdio: 'ignore'
  })
  assert.notEqual((await once(broken, 'exit'))[0], 0)

  await stopRelay()
  await startRelay({ BILLING: '' })
  const pc = computer('100000016')
  assert.equal((await call(pc, 'status')).billing, false)
  const { ws, frame } = await host(pc)
  assert.equal(frame.t, 'registered')
  ws.close()
})
