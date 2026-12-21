import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import '../monacoEnvironment'
import * as monaco from 'monaco-editor'
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FolderDown,
  History,
  LayoutGrid,
  MessageSquare,
  MousePointerClick,
  Save
} from 'lucide-react'
import { currentVersion, fileNameFor, type Artifact, type ArtifactSource } from '../artifacts'
import { isFullPage, viewDocument } from '../../../shared/artifactView'
import { standaloneView, useViewTheme } from '../artifactView'
import { CANVA_EXPORT_FORMATS, type CanvaDesign, type CanvaExportFormat } from '../../../shared/canva'

type ViewMode = 'preview' | 'code' | 'split'

const SOURCE_LABEL: Record<ArtifactSource, string> = {
  model: 'modelo',
  manual: 'edição no código',
  visual: 'edição visual',
  file: 'arquivo',
  restore: 'restaurada',
  canva: 'Canva'
}

export function ArtifactPanel({
  artifacts,
  activeId,
  folder,
  chatLinked,
  onSelect,
  onSelectVersion,
  onCommit,
  onToggleChatLink,
  onDraftPrompt,
  onSaveMiniApp
}: {
  artifacts: Artifact[]
  activeId: string | null
  folder: string | null
  /** O artefato aberto vai junto com a próxima mensagem do chat. */
  chatLinked: boolean
  onSelect: (id: string) => void
  onSelectVersion: (id: string, index: number) => void
  onCommit: (id: string, content: string, source: ArtifactSource) => void
  onToggleChatLink: () => void
  /** Escreve um pedido no campo de mensagem, para o usuário revisar e enviar. */
  onDraftPrompt: (text: string) => void
  /** Leva o HTML para a galeria de Mini Apps. */
  onSaveMiniApp?: (title: string, html: string) => void
}): JSX.Element {
  const artifact = artifacts.find((item) => item.id === activeId) ?? artifacts[artifacts.length - 1] ?? null

  if (!artifact) {
    return (
      <div className="workbench-body">
        <div className="workbench-empty">
          Peça uma página, um protótipo ou um design e ele abre aqui. Também dá para abrir um bloco de
          HTML, SVG ou Markdown de uma resposta, ou pré-visualizar um arquivo alterado.
        </div>
      </div>
    )
  }

  return (
    <div className="workbench-body artifact-panel">
      {artifacts.length > 1 && (
        <div className="artifact-list">
          {artifacts.map((item) => (
            <button key={item.id} className={item.id === artifact.id ? 'active' : ''} onClick={() => onSelect(item.id)}>
              <span className="change-name">{item.title}</span>
              <span className="change-kind">
                {item.kind === 'canva' ? 'Canva' : item.language} · v{item.versions.length}
              </span>
            </button>
          ))}
        </div>
      )}
      <ArtifactWorkspace
        key={artifact.id}
        artifact={artifact}
        folder={folder}
        chatLinked={chatLinked}
        onSelectVersion={(index) => onSelectVersion(artifact.id, index)}
        onCommit={(content, source) => onCommit(artifact.id, content, source)}
        onToggleChatLink={onToggleChatLink}
        onDraftPrompt={onDraftPrompt}
        onSaveMiniApp={onSaveMiniApp}
      />
    </div>
  )
}

function ArtifactWorkspace({
  artifact,
  folder,
  chatLinked,
  onSelectVersion,
  onCommit,
  onToggleChatLink,
  onDraftPrompt,
  onSaveMiniApp
}: {
  artifact: Artifact
  folder: string | null
  chatLinked: boolean
  onSelectVersion: (index: number) => void
  onCommit: (content: string, source: ArtifactSource) => void
  onToggleChatLink: () => void
  onDraftPrompt: (text: string) => void
  onSaveMiniApp?: (title: string, html: string) => void
}): JSX.Element {
  const version = currentVersion(artifact)
  const isLatest = artifact.current === artifact.versions.length - 1
  const previewable = artifact.kind === 'html' || artifact.kind === 'svg' || artifact.kind === 'markdown'
  const [mode, setMode] = useState<ViewMode>(previewable ? 'preview' : 'code')
  const [draft, setDraft] = useState<{ text: string; source: ArtifactSource } | null>(null)
  const [previewText, setPreviewText] = useState(version.content)
  const [visualEdit, setVisualEdit] = useState(false)
  const [status, setStatus] = useState('')

  // trocar de versão descarta o rascunho e mostra a versão escolhida
  useEffect(() => {
    setDraft(null)
    setPreviewText(version.content)
    setStatus('')
  }, [artifact.current, version.content])

  // o código editado chega ao preview depois de uma pausa curta na digitação
  useEffect(() => {
    if (!draft || draft.source !== 'manual') return
    const timer = window.setTimeout(() => setPreviewText(draft.text), 350)
    return () => window.clearTimeout(timer)
  }, [draft])

  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => setStatus(''), 4000)
    return () => window.clearTimeout(timer)
  }, [status])

  const text = draft?.text ?? version.content
  const dirty = draft !== null && draft.text !== version.content

  /** Fora do painel a visualização precisa levar os estilos junto. */
  const exportText = (): string =>
    artifact.kind === 'html' && artifact.view && !isFullPage(text) ? standaloneView(text, artifact.title) : text

  const commit = (): void => {
    if (!draft || !dirty) return
    onCommit(draft.text, draft.source)
    setDraft(null)
    setStatus(`Versão v${artifact.versions.length + 1} salva.`)
  }

  const toggleVisual = (): void => {
    // ao sair da edição visual o preview passa a mostrar o que foi editado
    if (visualEdit && draft?.source === 'visual') setPreviewText(draft.text)
    setVisualEdit(!visualEdit)
  }

  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(text)
    setStatus('Código copiado.')
  }

  const download = (): void => {
    const type = artifact.kind === 'svg' ? 'image/svg+xml' : artifact.kind === 'html' ? 'text/html' : 'text/plain'
    const url = URL.createObjectURL(new Blob([exportText()], { type: `${type};charset=utf-8` }))
    const link = document.createElement('a')
    link.href = url
    link.download = fileNameFor(artifact)
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const saveToProject = async (): Promise<void> => {
    try {
      const saved = await window.api.saveArtifact(folder, fileNameFor(artifact), exportText())
      if (saved) setStatus(`Salvo em ${saved}`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    }
  }

  if (artifact.kind === 'canva') {
    return (
      <CanvaView
        artifact={artifact}
        design={version.canva}
        folder={folder}
        chatLinked={chatLinked}
        onSelectVersion={onSelectVersion}
        onToggleChatLink={onToggleChatLink}
        onDraftPrompt={onDraftPrompt}
      />
    )
  }

  return (
    <div className="artifact-frame">
      <div className="artifact-toolbar">
        <div className="artifact-title" title={artifact.title}>
          <strong>{artifact.title}</strong>
          <span>{artifact.language}</span>
        </div>
        <VersionPicker artifact={artifact} onSelectVersion={onSelectVersion} />
      </div>
      <div className="artifact-toolbar">
        <div className="artifact-segment" role="tablist">
          {previewable && (
            <button className={mode === 'preview' ? 'active' : ''} onClick={() => setMode('preview')} title="Pré-visualização">
              <Eye size={13} /> Preview
            </button>
          )}
          <button className={mode === 'code' ? 'active' : ''} onClick={() => { if (visualEdit) toggleVisual(); setMode('code') }} title="Código-fonte">
            <Code2 size={13} /> Código
          </button>
          {previewable && (
            <button className={mode === 'split' ? 'active' : ''} onClick={() => { if (visualEdit) toggleVisual(); setMode('split') }} title="Código e preview lado a lado">
              <Columns2 size={13} /> Dividido
            </button>
          )}
        </div>
        <div className="artifact-actions">
          {artifact.kind === 'html' && mode === 'preview' && (
            <button
              className={visualEdit ? 'active' : ''}
              onClick={toggleVisual}
              title="Clique num elemento para editar o texto, a cor e o tamanho. Os scripts da página ficam parados enquanto edita."
            >
              <MousePointerClick size={13} /> Visual
            </button>
          )}
          <button
            className={chatLinked ? 'active' : ''}
            onClick={onToggleChatLink}
            title="Quando ativo, a próxima mensagem do chat altera este artefato"
          >
            <MessageSquare size={13} /> Pelo chat
          </button>
          <button onClick={() => void copy()} title="Copiar o código">
            <Copy size={13} />
          </button>
          <button onClick={download} title={`Baixar ${fileNameFor(artifact)}`}>
            <Download size={13} />
          </button>
          <button onClick={() => void saveToProject()} title={folder ? 'Salvar numa pasta do projeto' : 'Salvar em arquivo'}>
            <FolderDown size={13} />
          </button>
          {artifact.kind === 'html' && onSaveMiniApp && (
            <button onClick={() => onSaveMiniApp(artifact.title, exportText())} title="Salvar na galeria de Mini Apps">
              <LayoutGrid size={13} /> Mini App
            </button>
          )}
        </div>
      </div>

      {(!isLatest || dirty) && (
        <div className="artifact-banner">
          {dirty ? (
            <>
              <span>Alterações não salvas{draft?.source === 'visual' ? ' (edição visual)' : ''}.</span>
              <button onClick={() => setDraft(null)}>Descartar</button>
              <button className="primary" onClick={commit}>
                <Save size={12} /> Salvar como v{artifact.versions.length + 1}
              </button>
            </>
          ) : (
            <>
              <span>
                Você está vendo a v{artifact.current + 1} de {artifact.versions.length}.
              </span>
              <button onClick={() => onSelectVersion(artifact.versions.length - 1)}>Ir para a atual</button>
              <button className="primary" onClick={() => onCommit(version.content, 'restore')}>
                <History size={12} /> Restaurar esta versão
              </button>
            </>
          )}
        </div>
      )}

      <div className={`artifact-stage ${mode}`}>
        {mode !== 'preview' && (
          <ArtifactCodeEditor
            key={`${artifact.id}:${artifact.current}`}
            language={artifact.language}
            value={version.content}
            onChange={(value) => setDraft(value === version.content ? null : { text: value, source: 'manual' })}
            onSave={commit}
          />
        )}
        {mode !== 'code' && (
          <ArtifactPreview
            artifact={artifact}
            content={previewText}
            visualEdit={visualEdit && artifact.kind === 'html' && mode === 'preview'}
            onVisualChange={(html) => setDraft({ text: html, source: 'visual' })}
          />
        )}
      </div>
      {status && <div className="artifact-status">{status}</div>}
    </div>
  )
}

function VersionPicker({
  artifact,
  onSelectVersion
}: {
  artifact: Artifact
  onSelectVersion: (index: number) => void
}): JSX.Element {
  const version = currentVersion(artifact)
  return (
    <div className="artifact-versions">
      <button
        disabled={artifact.current === 0}
        onClick={() => onSelectVersion(artifact.current - 1)}
        title="Versão anterior"
      >
        <ChevronLeft size={13} />
      </button>
      <select
        value={artifact.current}
        onChange={(event) => onSelectVersion(Number(event.target.value))}
        title={`Origem: ${SOURCE_LABEL[version.source]}`}
      >
        {artifact.versions.map((item, index) => (
          <option key={index} value={index}>
            v{index + 1} · {SOURCE_LABEL[item.source]} · {new Date(item.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
          </option>
        ))}
      </select>
      <button
        disabled={artifact.current >= artifact.versions.length - 1}
        onClick={() => onSelectVersion(artifact.current + 1)}
        title="Próxima versão"
      >
        <ChevronRight size={13} />
      </button>
    </div>
  )
}

function monacoLanguage(language: string): string {
  if (language === 'htm' || language === 'xml' || language === 'svg') return 'html'
  if (language === 'md') return 'markdown'
  if (language === 'js' || language === 'jsx') return 'javascript'
  if (language === 'ts' || language === 'tsx') return 'typescript'
  return language
}

function ArtifactCodeEditor({
  language,
  value,
  onChange,
  onSave
}: {
  language: string
  value: string
  onChange: (value: string) => void
  onSave: () => void
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  onChangeRef.current = onChange
  onSaveRef.current = onSave

  useEffect(() => {
    const node = hostRef.current
    if (!node) return
    const model = monaco.editor.createModel(value, monacoLanguage(language))
    const editor = monaco.editor.create(node, {
      model,
      theme: 'vs-dark',
      automaticLayout: true,
      fontSize: 13,
      minimap: { enabled: false },
      wordWrap: 'on',
      tabSize: 2,
      scrollBeyondLastLine: false,
      padding: { top: 8 }
    })
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => onSaveRef.current())
    const subscription = editor.onDidChangeModelContent(() => onChangeRef.current(editor.getValue()))
    return () => {
      subscription.dispose()
      editor.dispose()
      model.dispose()
    }
    // o editor nasce com a versão aberta; o key do componente troca a versão
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div className="artifact-editor" ref={hostRef} />
}

/** Script injetado no iframe só no modo de edição visual. */
const VISUAL_EDIT_SCRIPT = `
(function () {
  var selected = null;
  var timer = 0;
  function hex(color) {
    var m = String(color).match(/\\d+(\\.\\d+)?/g);
    if (!m || (m.length === 4 && Number(m[3]) === 0)) return '';
    return '#' + m.slice(0, 3).map(function (n) { return ('0' + Math.round(Number(n)).toString(16)).slice(-2); }).join('');
  }
  function serialize() {
    var clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('[data-osva-injected]').forEach(function (node) { node.remove(); });
    clone.querySelectorAll('[data-osva-selected]').forEach(function (node) { node.removeAttribute('data-osva-selected'); });
    var body = clone.querySelector('body');
    if (body) { body.removeAttribute('contenteditable'); body.removeAttribute('spellcheck'); }
    // visualização do chat: grava só o trecho, para continuar com o visual do app
    if (clone.hasAttribute('data-osva-view')) {
      var head = clone.querySelector('head');
      return ((head ? head.innerHTML : '') + (body ? body.innerHTML : '')).trim();
    }
    return '<!doctype html>\\n' + clone.outerHTML;
  }
  function send() {
    window.clearTimeout(timer);
    timer = window.setTimeout(function () {
      parent.postMessage({ __osvaArtifact: 'html', html: serialize() }, '*');
    }, 250);
  }
  function select(node) {
    if (!node || node.nodeType !== 1) return;
    if (selected) selected.removeAttribute('data-osva-selected');
    selected = node;
    node.setAttribute('data-osva-selected', '');
    var cs = getComputedStyle(node);
    parent.postMessage({
      __osvaArtifact: 'select',
      tag: node.tagName.toLowerCase(),
      color: hex(cs.color),
      background: hex(cs.backgroundColor),
      fontSize: Math.round(parseFloat(cs.fontSize) || 16)
    }, '*');
  }
  function start() {
    var style = document.createElement('style');
    style.setAttribute('data-osva-injected', '');
    style.textContent = '[data-osva-selected]{outline:2px solid #5d6ef2 !important;outline-offset:2px}' +
      'body[contenteditable] *:hover{outline:1px dashed rgba(93,110,242,.6)}';
    document.head.appendChild(style);
    document.body.setAttribute('contenteditable', 'true');
    document.body.setAttribute('spellcheck', 'false');
    // em captura no window: o onclick dos elementos da página não roda enquanto edita
    window.addEventListener('click', function (event) { event.preventDefault(); event.stopPropagation(); select(event.target); }, true);
    document.addEventListener('submit', function (event) { event.preventDefault(); }, true);
    document.addEventListener('input', send);
    window.addEventListener('message', function (event) {
      var data = event.data;
      if (!data || data.__osvaArtifact !== 'style' || !selected) return;
      selected.style[data.prop] = data.value;
      send();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
`

function frameDocument(kind: Artifact['kind'], content: string, visualEdit: boolean, viewTheme: string | null): string {
  if (kind === 'svg') {
    return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100%}</style></head><body>${content}</body></html>`
  }
  const full = /<html[\s>]/i.test(content)
    ? content
    : viewTheme !== null
      ? viewDocument(content, viewTheme)
      : `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:16px;font-family:sans-serif;color:#1c1c1c}</style></head><body>${content}</body></html>`
  if (!visualEdit) return full
  // os scripts da página ficam parados: na edição visual o HTML gravado é o do DOM
  const quiet = full.replace(/<script\b(?![^>]*data-osva-injected)([^>]*)>/gi, '<script type="text/plain" data-osva-paused$1>')
  const injected = `<script data-osva-injected>${VISUAL_EDIT_SCRIPT}</script>`
  return /<\/body>/i.test(quiet) ? quiet.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${injected}</body>`) : quiet + injected
}

function ArtifactPreview({
  artifact,
  content,
  visualEdit,
  onVisualChange
}: {
  artifact: Artifact
  content: string
  visualEdit: boolean
  onVisualChange: (html: string) => void
}): JSX.Element {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const onChangeRef = useRef(onVisualChange)
  onChangeRef.current = onVisualChange
  const [selection, setSelection] = useState<{ tag: string; color: string; background: string; fontSize: number } | null>(null)

  // a edição visual não muda content (vai para o rascunho), então o iframe não recarrega a cada tecla
  const theme = useViewTheme()
  const viewTheme = artifact.view && !isFullPage(content) ? theme : null
  const doc = useMemo(
    () => frameDocument(artifact.kind, content, visualEdit, viewTheme),
    [artifact.kind, content, visualEdit, viewTheme]
  )

  useEffect(() => {
    setSelection(null)
    if (!visualEdit) return
    const listener = (event: MessageEvent): void => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data as { __osvaArtifact?: string; html?: string; tag?: string; color?: string; background?: string; fontSize?: number }
      if (data?.__osvaArtifact === 'html' && typeof data.html === 'string') {
        onChangeRef.current(restoreScripts(data.html))
      }
      if (data?.__osvaArtifact === 'select') {
        setSelection({
          tag: data.tag ?? '',
          color: data.color || '#000000',
          background: data.background || '#ffffff',
          fontSize: data.fontSize ?? 16
        })
      }
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [visualEdit])

  const applyStyle = (prop: string, value: string): void => {
    frameRef.current?.contentWindow?.postMessage({ __osvaArtifact: 'style', prop, value }, '*')
  }

  if (artifact.kind === 'markdown') {
    return (
      <div className="artifact-markdown markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
      </div>
    )
  }

  return (
    <div className="artifact-preview">
      {visualEdit && (
        <div className="artifact-inspector">
          {selection ? (
            <>
              <span className="artifact-tag">&lt;{selection.tag}&gt;</span>
              <label>
                Texto
                <input type="color" defaultValue={selection.color} key={`c-${selection.tag}-${selection.color}`} onChange={(e) => applyStyle('color', e.target.value)} />
              </label>
              <label>
                Fundo
                <input type="color" defaultValue={selection.background} key={`b-${selection.tag}-${selection.background}`} onChange={(e) => applyStyle('backgroundColor', e.target.value)} />
              </label>
              <label>
                Tamanho
                <input
                  type="number"
                  min={6}
                  max={160}
                  defaultValue={selection.fontSize}
                  key={`f-${selection.tag}-${selection.fontSize}`}
                  onChange={(e) => applyStyle('fontSize', `${e.target.value}px`)}
                />
              </label>
            </>
          ) : (
            <span>Clique num elemento para editar. O texto pode ser digitado direto na página.</span>
          )}
        </div>
      )}
      {/* sem allow-same-origin: o artefato roda isolado do app, sem acesso ao preload nem ao armazenamento */}
      <iframe
        ref={frameRef}
        className="artifact-iframe"
        title={artifact.title}
        sandbox="allow-scripts allow-forms allow-modals"
        srcDoc={doc}
      />
    </div>
  )
}

/** Devolve os scripts parados na edição visual ao estado normal. */
function restoreScripts(html: string): string {
  return html.replace(/<script type="text\/plain" data-osva-paused(?:="")?([^>]*)>/gi, '<script$1>')
}

function CanvaView({
  artifact,
  design,
  folder,
  chatLinked,
  onSelectVersion,
  onToggleChatLink,
  onDraftPrompt
}: {
  artifact: Artifact
  design: CanvaDesign | undefined
  folder: string | null
  chatLinked: boolean
  onSelectVersion: (index: number) => void
  onToggleChatLink: () => void
  onDraftPrompt: (text: string) => void
}): JSX.Element {
  const [format, setFormat] = useState<CanvaExportFormat>('pdf')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<string[]>([])
  const [status, setStatus] = useState('')
  const [thumbFailed, setThumbFailed] = useState(false)

  if (!design) return <div className="workbench-empty">Este design não tem dados.</div>
  const openUrl = design.editUrl ?? design.viewUrl

  const exportDesign = async (): Promise<void> => {
    setBusy(true)
    setLinks([])
    setStatus(`Exportando em ${format.toUpperCase()}…`)
    try {
      const result = await window.api.canvaExport(design.designId, format)
      setLinks(result.urls)
      setStatus(result.urls.length > 1 ? `${result.urls.length} arquivos prontos.` : 'Arquivo pronto.')
    } catch (err) {
      setStatus(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      setBusy(false)
    }
  }

  const save = async (url: string, index: number): Promise<void> => {
    const base = fileNameFor(artifact).replace(/\.[^.]+$/, '')
    const name = links.length > 1 ? `${base}-${index + 1}.${format}` : `${base}.${format}`
    try {
      const saved = await window.api.downloadUrl(url, name, folder)
      if (saved) setStatus(`Salvo em ${saved}`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="artifact-frame">
      <div className="artifact-toolbar">
        <div className="artifact-title" title={design.title}>
          <strong>{design.title || artifact.title}</strong>
          <span>Canva{design.designType ? ` · ${design.designType}` : ''}</span>
        </div>
        <VersionPicker artifact={artifact} onSelectVersion={onSelectVersion} />
      </div>
      <div className="canva-card">
        {design.thumbnailUrl && !thumbFailed ? (
          <img className="canva-thumb" src={design.thumbnailUrl} alt={design.title} onError={() => setThumbFailed(true)} />
        ) : (
          <div className="canva-thumb canva-thumb-empty">
            {thumbFailed ? 'A miniatura expirou. Abra no Canva para ver o design.' : 'Sem miniatura para este design.'}
          </div>
        )}
        <div className="canva-actions">
          {openUrl && (
            <button className="primary" onClick={() => window.open(openUrl, '_blank')}>
              <ExternalLink size={13} /> Abrir no Canva
            </button>
          )}
          <button className={chatLinked ? 'active' : ''} onClick={onToggleChatLink} title="A próxima mensagem do chat edita este design">
            <MessageSquare size={13} /> Editar pelo chat
          </button>
        </div>
        <div className="canva-export">
          <select value={format} onChange={(event) => setFormat(event.target.value as CanvaExportFormat)} disabled={busy}>
            {CANVA_EXPORT_FORMATS.map((item) => (
              <option key={item} value={item}>
                {item.toUpperCase()}
              </option>
            ))}
          </select>
          <button onClick={() => void exportDesign()} disabled={busy}>
            <Download size={13} /> {busy ? 'Exportando…' : 'Exportar'}
          </button>
          <button
            onClick={() =>
              onDraftPrompt(`Exporte o design “${design.title || artifact.title}” (design_id ${design.designId}) do Canva em ${format.toUpperCase()} e me passe o link.`)
            }
            title="Pede a exportação ao modelo, pelo chat"
          >
            Pedir pelo chat
          </button>
        </div>
        {links.length > 0 && (
          <ul className="canva-links">
            {links.map((url, index) => (
              <li key={url}>
                <span>
                  {format.toUpperCase()} {links.length > 1 ? index + 1 : ''}
                </span>
                <button onClick={() => void save(url, index)}>
                  <FolderDown size={12} /> Salvar
                </button>
                <button onClick={() => window.open(url, '_blank')}>
                  <ExternalLink size={12} /> Abrir
                </button>
              </li>
            ))}
          </ul>
        )}
        {status && <div className="artifact-status">{status}</div>}
        <p className="canva-hint">
          Para editar, ative “Editar pelo chat” e peça, por exemplo: “troque o título do slide 2 para Resultados”.
        </p>
      </div>
    </div>
  )
}
