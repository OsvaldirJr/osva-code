// Assinatura do relay pago (Mercado Pago). O servidor é relay/billing.js; aqui só vai a
// identidade que o relay já conhece (ID + segredo). Nenhum dado de cartão passa pelo app.

import { shell } from 'electron'
import type { RelaySubscription, RelaySubscriptionRequest } from '../shared/remote'

const TIMEOUT_MS = 30_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function requestRelaySubscription(
  relayUrl: string,
  hostId: string,
  secret: string,
  request: RelaySubscriptionRequest
): Promise<RelaySubscription> {
  const { action, ...input } = request
  if (!['status', 'checkout', 'link', 'unlink', 'cancel'].includes(action)) throw new Error('Pedido inválido.')
  const base = relayUrl.replace(/^ws/, 'http').replace(/\/+$/, '')
  let response: Response
  try {
    response = await fetch(`${base}/subscription/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, id: hostId, secret }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch {
    throw new Error('Não consegui falar com o relay. Verifique sua internet.')
  }
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(isRecord(data) && typeof data.error === 'string' ? data.error : `O relay respondeu com o erro ${response.status}.`)
  }
  // relay sem cobrança, ou antigo (responde um texto fixo em qualquer caminho)
  if (!isRecord(data) || data.billing !== true) return { billing: false }
  return data as unknown as RelaySubscription
}

/** Abre a página de pagamento. O endereço vem do relay: só vale se for mesmo do Mercado Pago. */
export async function openCheckout(link: string): Promise<void> {
  const url = new URL(link)
  if (url.protocol !== 'https:' || !/(^|\.)mercadopago\.com(\.br)?$/.test(url.hostname)) {
    throw new Error('O relay devolveu um endereço de pagamento que não é do Mercado Pago.')
  }
  await shell.openExternal(url.toString())
}
