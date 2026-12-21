import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Loader2, Search, SquareKanban, X } from 'lucide-react'
import { toWorkItemRef, type WorkItem, type WorkItemRef } from '../../../shared/workItems'
import { GIT_CHECKOUT_EVENT } from './GitBranchBadge'

type ProviderList = Awaited<ReturnType<typeof window.api.workItemsList>>

interface WorkItemChipProps {
  folder: string | undefined
  /** Ausente = detectar pela branch; null = a pessoa escolheu "Sem WI". */
  workItem: WorkItemRef | null | undefined
  /** Quando o agente termina, a branch pode ter mudado: detecta de novo. */
  busy: boolean
  onChange: (workItem: WorkItemRef | null | undefined) => void
}

function errorText(err: unknown): string {
  if (!(err instanceof Error)) return 'Não deu para buscar.'
  return err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'Não deu para buscar.'
}

/**
 * Work Item da conversa, embaixo do chat ao lado da branch: escolhido numa lista dos meus itens
 * ativos (de todos os plugins de WI), buscado por id ou detectado pelo nome da branch.
 * Sem plugin de Work Items, não aparece.
 */
export function WorkItemChip({ folder, workItem, busy, onChange }: WorkItemChipProps): JSX.Element | null {
  const [hasProviders, setHasProviders] = useState(false)
  const [open, setOpen] = useState(false)
  const [lists, setLists] = useState<ProviderList | null>(null)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [searchError, setSearchError] = useState('')
  const [checkout, setCheckout] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  // a detecção só troca o que veio dela: escolha manual e "Sem WI" ficam
  const canDetect = workItem === undefined || workItem?.detected === true
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  // os plugins sobem em segundo plano depois que o app abre: confere de novo até aparecer um
  useEffect(() => {
    let alive = true
    const check = (): void => {
      void window.api
        .workItemsProviders()
        .then((list) => alive && setHasProviders(list.length > 0))
        .catch(() => undefined)
    }
    check()
    const timer = hasProviders ? null : window.setInterval(check, 15_000)
    return () => {
      alive = false
      if (timer !== null) window.clearInterval(timer)
    }
  }, [open, folder, hasProviders])

  useEffect(() => {
    const onCheckout = (): void => setCheckout((value) => value + 1)
    window.addEventListener(GIT_CHECKOUT_EVENT, onCheckout)
    return () => window.removeEventListener(GIT_CHECKOUT_EVENT, onCheckout)
  }, [])

  useEffect(() => {
    if (!folder || busy || !canDetect || !hasProviders) return
    let alive = true
    void window.api
      .workItemsDetect(folder)
      .then((found) => {
        if (!alive) return
        const next = found ? toWorkItemRef(found, true) : undefined
        if (JSON.stringify(next) !== JSON.stringify(workItem ?? undefined)) onChangeRef.current(next)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // workItem fica de fora de propósito: a detecção roda por pasta/branch, não a cada mudança dele
  }, [folder, busy, canDetect, hasProviders, checkout])

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent): void => {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  if (!folder || (!hasProviders && !workItem)) return null

  const openPicker = (): void => {
    setOpen(true)
    setSearchError('')
    setLoading(true)
    window.api
      .workItemsList()
      .then(setLists)
      .catch((err: unknown) => setSearchError(errorText(err)))
      .finally(() => setLoading(false))
  }

  const choose = (item: WorkItem): void => {
    onChange(toWorkItemRef(item))
    setOpen(false)
  }

  const search = async (): Promise<void> => {
    const id = query.trim()
    if (!id) return
    setSearchError('')
    setLoading(true)
    try {
      const found = await window.api.workItemsGet(id, folder)
      if (found) choose(found)
      else setSearchError(`Nenhum Work Item com o id "${id}".`)
    } catch (err) {
      setSearchError(errorText(err))
    } finally {
      setLoading(false)
    }
  }

  const label = workItem ? `WI ${workItem.id} · ${workItem.title}` : workItem === null ? 'Sem WI' : '+ WI'
  const title = workItem
    ? `${workItem.title}${workItem.detected ? '\nDetectado pelo nome da branch.' : ''}\nClique para trocar.`
    : 'Ligar esta conversa a um Work Item'

  return (
    <div className="work-item-chip" ref={wrapRef}>
      <button type="button" className="composer-meta-btn work-item-trigger" title={title} onClick={() => (open ? setOpen(false) : openPicker())}>
        <SquareKanban size={13} />
        <span className="work-item-label">{label}</span>
        {workItem?.detected && <span className="work-item-detected">detectado</span>}
      </button>
      {open && (
        <div className="work-item-popover" role="dialog" aria-label="Work Item da conversa">
          <form
            className="work-item-search"
            onSubmit={(event) => {
              event.preventDefault()
              void search()
            }}
          >
            <Search size={13} />
            <input value={query} autoFocus placeholder="Buscar por id (ex.: 1234)" onChange={(e) => setQuery(e.target.value)} />
          </form>
          {loading && (
            <p className="work-item-hint">
              <Loader2 size={12} className="spin" /> Buscando…
            </p>
          )}
          {searchError && <p className="work-item-error">{searchError}</p>}
          <div className="work-item-groups">
            {lists?.map((group) => (
              <div key={group.provider} className="work-item-group">
                <div className="work-item-group-title">{group.name}</div>
                {group.error && <p className="work-item-error">{group.error}</p>}
                {!group.error && group.items.length === 0 && <p className="work-item-hint">Nenhum item ativo com você.</p>}
                {group.items.map((item) => (
                  <button
                    key={`${item.provider}:${item.id}`}
                    type="button"
                    className={`work-item-option${workItem?.provider === item.provider && workItem.id === item.id ? ' active' : ''}`}
                    onClick={() => choose(item)}
                  >
                    <span className="work-item-option-id">{item.id}</span>
                    <span className="work-item-option-title">{item.title}</span>
                    {item.state && <span className="work-item-option-state">{item.state}</span>}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="work-item-actions">
            {workItem && (
              <button type="button" className="ghost small" onClick={() => void window.api.openLink(workItem.url)}>
                <ExternalLink size={12} /> Abrir
              </button>
            )}
            {workItem !== null && (
              <button
                type="button"
                className="ghost small"
                onClick={() => {
                  onChange(null)
                  setOpen(false)
                }}
              >
                <X size={12} /> Sem WI
              </button>
            )}
            {!canDetect && (
              <button
                type="button"
                className="ghost small"
                onClick={() => {
                  onChange(undefined)
                  setOpen(false)
                }}
              >
                Detectar pela branch
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
