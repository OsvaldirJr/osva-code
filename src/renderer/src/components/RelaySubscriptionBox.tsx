import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, CreditCard, Loader2 } from 'lucide-react'
import type { RelaySubscription, RelaySubscriptionRequest, RemoteRelayState } from '../../../shared/remote'

type PaidRelay = Extract<RelaySubscription, { billing: true }>

/** Enquanto espera o pagamento, confere de tempos em tempos. */
const WAITING_POLL_MS = 15_000

/** Tira o prefixo que o Electron põe nos erros vindos do processo principal. */
function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

function day(at: number): string {
  return new Date(at).toLocaleDateString('pt-BR')
}

function statusText(sub: PaidRelay): { tone: '' | 'ok' | 'err'; text: string } {
  if (sub.free) return { tone: 'ok', text: 'Acesso liberado pelo dono do relay, sem cobrança.' }
  const until = sub.paidUntil ? day(sub.paidUntil) : ''
  if (sub.active) {
    if (sub.status === 'cancelled') return { tone: '', text: `Assinatura cancelada. O acesso vale até ${until}.` }
    if (sub.paymentFailed) return { tone: 'err', text: 'A última cobrança foi recusada. O Mercado Pago vai tentar de novo.' }
    return { tone: 'ok', text: `Assinatura em dia. Próxima cobrança por volta de ${until}.` }
  }
  if (sub.status === 'pending') {
    return { tone: '', text: 'Esperando o pagamento. Conclua na página do Mercado Pago que abriu no navegador.' }
  }
  if (sub.status === 'authorized') {
    return sub.paymentFailed
      ? { tone: 'err', text: 'Cobrança recusada. Para usar outro cartão, cancele e assine de novo.' }
      : { tone: '', text: 'Assinatura feita. A primeira cobrança pode levar até uma hora; o acesso é liberado sozinho.' }
  }
  if (sub.status === 'paused') return { tone: 'err', text: 'Assinatura pausada no Mercado Pago. Reative por lá ou cancele.' }
  if (sub.paidUntil) return { tone: 'err', text: `O acesso terminou em ${until}. Assine de novo para usar o relay.` }
  return { tone: '', text: 'Assine para acessar este computador de qualquer lugar.' }
}

/** Assinatura do relay pago. Não aparece quando o relay não cobra (servidor próprio). */
export function RelaySubscriptionBox({ relay }: { relay: RemoteRelayState }): JSX.Element | null {
  const [sub, setSub] = useState<RelaySubscription | null>(null)
  const [email, setEmail] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setSub(await window.api.remoteRelaySubscription({ action: 'status' }))
      setError(null)
    } catch (err) {
      setError(errorText(err))
    }
  }, [])

  // relê ao trocar de relay e quando a ligação muda (assinatura venceu ou acabou de valer)
  useEffect(() => {
    void refresh()
  }, [refresh, relay.url, relay.status])

  const waiting = Boolean(sub?.billing && !sub.active && (sub.status === 'pending' || sub.status === 'authorized'))
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void refresh(), WAITING_POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, refresh])

  const send = async (request: RelaySubscriptionRequest): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setSub(await window.api.remoteRelaySubscription(request))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (!sub) {
    // só interessa falhar em voz alta se a pessoa está usando o relay
    return error && relay.enabled ? <span className="status err">● {error}</span> : null
  }
  if (!sub.billing) return null

  const price = sub.price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const status = statusText(sub)
  const canSubscribe = !sub.active && (sub.status === 'none' || sub.status === 'pending' || sub.status === 'cancelled')
  const canCancel = !sub.free && (sub.status === 'authorized' || sub.status === 'paused')

  const copyKey = async (): Promise<void> => {
    if (!sub.key) return
    try {
      await navigator.clipboard.writeText(sub.key)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  const cancel = (): void => {
    const until = sub.paidUntil && sub.active ? ` O acesso continua até ${day(sub.paidUntil)}.` : ''
    const others = sub.computers > 1 ? ` Vale para os ${sub.computers} computadores da assinatura.` : ''
    if (confirm(`Cancelar a assinatura do relay? Não haverá novas cobranças.${until}${others}`)) void send({ action: 'cancel' })
  }

  return (
    <div className="remote-code-box">
      <strong className="remote-inline">
        <CreditCard size={14} /> Assinatura do relay{sub.free ? '' : ` · ${price} por mês`}
        {busy && <Loader2 size={14} className="remote-spin" />}
      </strong>
      <span className={`status ${status.tone}`}>● {status.text}</span>

      {canSubscribe && (
        <>
          <form
            className="perm-row"
            onSubmit={(event) => {
              event.preventDefault()
              void send({ action: 'checkout', email })
            }}
          >
            <input
              type="email"
              required={sub.status !== 'pending'}
              className="remote-relay-input"
              value={email}
              placeholder={
                sub.status === 'pending' ? 'Quer usar outro e-mail? (opcional)' : 'E-mail da sua conta no Mercado Pago'
              }
              aria-label="E-mail da sua conta no Mercado Pago"
              onChange={(event) => setEmail(event.target.value)}
            />
            <button type="submit" className="send small" disabled={busy}>
              {sub.status === 'pending' ? 'Abrir pagamento' : 'Assinar'}
            </button>
          </form>
          <form
            className="perm-row"
            onSubmit={(event) => {
              event.preventDefault()
              void send({ action: 'link', key })
            }}
          >
            <input
              required
              className="remote-relay-input"
              value={key}
              placeholder="Já assina em outro computador? Cole a chave"
              aria-label="Chave da assinatura"
              onChange={(event) => setKey(event.target.value)}
            />
            <button type="submit" className="ghost" disabled={busy}>
              Usar chave
            </button>
          </form>
        </>
      )}

      {sub.key && (
        <span className="help">
          Para usar em outro computador ({sub.computers} de {sub.maxComputers} em uso), copie a chave e cole nesta mesma
          tela dele.
        </span>
      )}
      {(sub.key || canCancel) && (
        <div className="card-actions">
          {sub.key && (
            <button type="button" className="ghost remote-inline" onClick={() => void copyKey()}>
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiada' : 'Copiar chave'}
            </button>
          )}
          {sub.computers > 1 && (
            <button type="button" className="ghost" disabled={busy} onClick={() => void send({ action: 'unlink' })}>
              Tirar este computador
            </button>
          )}
          {canCancel && (
            <button type="button" className="danger" disabled={busy} onClick={cancel}>
              Cancelar assinatura
            </button>
          )}
        </div>
      )}
      {error && <span className="status err">● {error}</span>}
    </div>
  )
}
