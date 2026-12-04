import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, RefreshCw, X } from 'lucide-react'
import { MINI_APP_SCHEME, type MiniAppCallMethod, type MiniAppSummary } from '../../../shared/miniApps'

interface AppError {
  message: string
  source: string
  line: number
  at: number
}

/** Sem resposta ao ping por este tempo, o app é considerado travado. */
const FREEZE_AFTER_MS = 7000
const PING_EVERY_MS = 2000
const MAX_ERRORS = 20

/** Pedidos de cada app ainda a caminho do processo principal (escritas do localStorage). */
const inFlight = new Map<string, Set<Promise<unknown>>>()

/** Espera as escritas pendentes do app, para que um app recarregado já leia os dados novos. */
export async function waitForMiniAppCalls(id: string): Promise<void> {
  await Promise.allSettled([...(inFlight.get(id) ?? [])])
}

/** Tira o prefixo que o Electron põe nos erros de ipcRenderer.invoke. */
function cleanError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

/** O arquivo que deu erro, sem o osva-app://<id>/ na frente. */
function shortSource(source: string, id: string): string {
  return source.replace(`${MINI_APP_SCHEME}://${id}/`, '')
}

/**
 * Roda um Mini App num iframe com sandbox (sem allow-same-origin): o app não
 * alcança o DOM, os estilos nem a window.api do OsvaCode. Tudo que ele pede
 * passa pela ponte postMessage e a permissão é conferida no processo principal.
 */
export function MiniAppHost({ app, folder }: { app: MiniAppSummary; folder: string | null }): JSX.Element {
  const id = app.manifest.id
  const frameRef = useRef<HTMLIFrameElement>(null)
  /** Quando saiu o ping mais antigo ainda sem resposta (null = nenhum pendente). */
  const awaitingSinceRef = useRef<number | null>(null)
  const folderRef = useRef(folder)
  folderRef.current = folder
  const [run, setRun] = useState(0)
  const [errors, setErrors] = useState<AppError[]>([])
  const [showErrors, setShowErrors] = useState(false)
  const [frozen, setFrozen] = useState(false)

  const reload = (): void => {
    setErrors([])
    setShowErrors(false)
    setFrozen(false)
    awaitingSinceRef.current = null
    void waitForMiniAppCalls(id).then(() => setRun((value) => value + 1))
  }

  useEffect(() => {
    const reply = (message: Record<string, unknown>): void => {
      frameRef.current?.contentWindow?.postMessage({ __osva: 1, ...message }, '*')
    }
    const onMessage = (event: MessageEvent): void => {
      const frame = frameRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const data = event.data as Record<string, unknown> | null
      if (!data || data.__osva !== 1) return
      awaitingSinceRef.current = null
      switch (data.type) {
        case 'call': {
          const callId = data.id
          const pending = inFlight.get(id) ?? new Set<Promise<unknown>>()
          inFlight.set(id, pending)
          const call = window.api
            .miniAppsCall(id, data.method as MiniAppCallMethod, Array.isArray(data.args) ? data.args : [], folderRef.current)
            .then((value) => reply({ type: 'result', id: callId, ok: true, value }))
            .catch((err) => reply({ type: 'result', id: callId, ok: false, error: cleanError(err) }))
            .finally(() => pending.delete(call))
          pending.add(call)
          break
        }
        case 'error':
          setErrors((list) =>
            [
              ...list,
              {
                message: String(data.message ?? 'Erro desconhecido').slice(0, 500),
                source: String(data.source ?? ''),
                line: Number(data.line) || 0,
                at: Date.now()
              }
            ].slice(-MAX_ERRORS)
          )
          break
        case 'ready':
        case 'pong':
          setFrozen(false)
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [id])

  useEffect(() => {
    awaitingSinceRef.current = null
    let n = 0
    // conta a partir do ping sem resposta, não do último pong: com a janela em segundo plano
    // o intervalo fica mais lento e isso não pode parecer travamento
    const timer = window.setInterval(() => {
      const since = awaitingSinceRef.current
      if (since !== null && Date.now() - since > FREEZE_AFTER_MS) setFrozen(true)
      if (since === null) awaitingSinceRef.current = Date.now()
      frameRef.current?.contentWindow?.postMessage({ __osva: 1, type: 'ping', n: ++n }, '*')
    }, PING_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [id, run])

  const last = errors[errors.length - 1]

  return (
    <div className="miniapp-host">
      {frozen && (
        <div className="miniapp-alert danger">
          <AlertTriangle size={14} />
          <span>O app parou de responder. O resto do OsvaCode continua funcionando.</span>
          <button type="button" className="ghost" onClick={reload}>
            <RefreshCw size={13} /> Recarregar o app
          </button>
        </div>
      )}
      {last && (
        <div className="miniapp-alert">
          <AlertTriangle size={14} />
          <span className="miniapp-alert-text" title={last.message}>
            {errors.length > 1 ? `${errors.length} erros no app. Último: ` : 'Erro no app: '}
            {last.message}
            {last.source && ` (${shortSource(last.source, id)}${last.line ? `:${last.line}` : ''})`}
          </span>
          {errors.length > 1 && (
            <button type="button" className="ghost" onClick={() => setShowErrors((value) => !value)}>
              {showErrors ? 'Esconder' : 'Ver todos'}
            </button>
          )}
          <button type="button" className="ghost icon" title="Dispensar" onClick={() => setErrors([])}>
            <X size={13} />
          </button>
        </div>
      )}
      {showErrors && errors.length > 1 && (
        <ul className="miniapp-error-list">
          {errors.map((error) => (
            <li key={error.at + error.message}>
              {error.message}
              {error.source && <span> — {shortSource(error.source, id)}{error.line ? `:${error.line}` : ''}</span>}
            </li>
          ))}
        </ul>
      )}
      <iframe
        key={`${id}:${run}`}
        ref={frameRef}
        className="miniapp-frame"
        title={app.manifest.name}
        src={`${MINI_APP_SCHEME}://${id}/${app.manifest.entry}`}
        sandbox="allow-scripts allow-forms allow-modals allow-downloads"
        allow=""
        referrerPolicy="no-referrer"
      />
    </div>
  )
}

export { cleanError }
