import { useEffect, useMemo, useRef, useState } from 'react'
import { AppWindow, ChartNoAxesColumn, Check, Code2, Copy, Eye, Loader2 } from 'lucide-react'
import type { ArtifactDraft } from '../artifacts'
import { chatDocument, isFullPage } from '../../../shared/artifactView'
import { effectiveTheme } from '../appearance'
import { useViewTheme } from '../artifactView'

const MIN_HEIGHT = 48
const START_HEIGHT = 220
/** A visualização cresce com o conteúdo; a página completa tem altura fixa e rola dentro do cartão. */
const MAX_VIEW_HEIGHT = 2400
const PAGE_HEIGHT = 440
/** Distância da área visível em que a prévia é carregada (e descarregada). */
const NEAR = '1200px'

/** HTML ou SVG da resposta, desenhado dentro da mensagem. */
export function ArtifactInline({
  draft,
  onOpen
}: {
  draft: ArtifactDraft
  onOpen: (draft: ArtifactDraft) => void
}): JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [near, setNear] = useState(false)
  const [height, setHeight] = useState(START_HEIGHT)
  const [showCode, setShowCode] = useState(false)
  const [copied, setCopied] = useState(false)
  const theme = useViewTheme()

  const kind = draft.kind === 'svg' ? 'svg' : 'html'
  const fullPage = kind === 'html' && isFullPage(draft.content)
  const doc = useMemo(
    () => (near ? chatDocument(kind, draft.content, theme, effectiveTheme()) : ''),
    [near, kind, draft.content, theme]
  )

  // conversa longa: só ficam carregadas as prévias perto da tela
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    // scrollMargin vale para a rolagem do chat; rootMargin só valeria para a janela
    const options = { scrollMargin: NEAR } as IntersectionObserverInit
    const observer = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), options)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [showCode])

  useEffect(() => {
    if (fullPage) return
    const listener = (event: MessageEvent): void => {
      const wrapper = frameRef.current?.contentWindow
      // o conteúdo roda no quadro de dentro (ver chatDocument)
      if (!wrapper || event.source !== wrapper[0]) return
      const data = event.data as { __osvaView?: string; height?: unknown } | null
      if (data?.__osvaView !== 'height' || typeof data.height !== 'number' || !Number.isFinite(data.height)) return
      setHeight(Math.min(MAX_VIEW_HEIGHT, Math.max(MIN_HEIGHT, data.height)))
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [fullPage])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])

  return (
    <div className="artifact-inline">
      <div className="artifact-inline-bar">
        <ChartNoAxesColumn size={14} className="artifact-inline-icon" />
        <span className="artifact-inline-title" title={draft.title}>
          {draft.title}
        </span>
        <button type="button" className="code-copy-btn" onClick={() => setShowCode((value) => !value)} aria-pressed={showCode}>
          {showCode ? <Eye size={13} /> : <Code2 size={13} />}
          {showCode ? 'Ver prévia' : 'Ver código'}
        </button>
        <button
          type="button"
          className={`code-copy-btn ${copied ? 'copied' : ''}`}
          onClick={() => {
            void navigator.clipboard.writeText(draft.content)
            setCopied(true)
          }}
          title="Copiar código"
          aria-label="Copiar código"
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
        <button
          type="button"
          className="code-copy-btn"
          onClick={() => onOpen(draft)}
          title="Abrir no painel de artefatos: editar, baixar e ver versões"
        >
          <AppWindow size={13} /> Abrir no painel
        </button>
      </div>
      {showCode ? (
        <pre>
          <code>{draft.content}</code>
        </pre>
      ) : (
        <div className="artifact-inline-stage" ref={stageRef} style={{ height: fullPage ? PAGE_HEIGHT : height }}>
          {/* isolada do app (sem allow-same-origin) e sem rede: ver chatDocument */}
          {near && (
            <iframe ref={frameRef} title={draft.title} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={doc} />
          )}
        </div>
      )}
    </div>
  )
}

/** Lugar da prévia enquanto o modelo ainda escreve o HTML. */
export function ArtifactPending({ title }: { title?: string }): JSX.Element {
  return (
    <div className="artifact-inline">
      <div className="artifact-inline-bar pending" role="status">
        <Loader2 size={14} className="spin" />
        <span className="artifact-inline-title">Montando a visualização{title ? `: ${title}` : ''}…</span>
      </div>
    </div>
  )
}
