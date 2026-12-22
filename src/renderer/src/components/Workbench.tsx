import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Code2,
  FileDiff,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Gamepad2,
  Globe,
  Plus,
  RotateCw,
  Search,
  Square,
  TerminalSquare,
  X
} from 'lucide-react'
import type {
  BrowserBounds,
  BrowserState,
  BrowserTabInfo,
  DiffLine,
  FileChange,
  TerminalCliConfig,
  TerminalTarget,
  WorkspaceDocument,
  WorkspaceFileContent,
  WorkspaceFileStatus
} from '../../../shared/types'
import { artifactFromChange, type Artifact, type ArtifactDraft, type ArtifactSource } from '../artifacts'
import { useBrowserCovered } from '../browserCover'
import { ArtifactPanel } from './ArtifactPanel'
import { FileEditor } from './FileEditor'
import { GamePreview } from './GamePreview'
import { GIT_CHECKOUT_EVENT } from './GitBranchBadge'
import { IntegratedTerminal } from './IntegratedTerminal'
import { REVEAL_LABEL, openItemMenu } from '../revealPath'

import { folderLabel as folderName } from '../App'

/** Propriedades de CSS cuja transição pode mudar o tamanho ou a posição do painel do navegador. */
const LAYOUT_PROPERTY = /^(width|height|min-|max-|flex|margin|padding|inset|left|right|top|bottom|transform|translate|grid|all$)/

export type WorkbenchTab = 'files' | 'changes' | 'artifacts' | 'browser' | 'game' | 'terminal'

type StatusMap = Record<string, WorkspaceFileStatus>

const STATUS_LETTER: Record<WorkspaceFileStatus, string> = { added: 'N', modified: 'M' }
const STATUS_HINT: Record<WorkspaceFileStatus, string> = {
  added: 'Arquivo novo (ainda não está em nenhum commit)',
  modified: 'Arquivo modificado desde o último commit'
}

/**
 * Situação de cada arquivo e de cada pasta com algo alterado dentro. Com git vale o que o git
 * diz; sem git, as alterações que o agente fez nesta conversa.
 */
function workspaceStatus(git: StatusMap | null, changes: FileChange[]): { files: StatusMap; folders: StatusMap } {
  const files: StatusMap = git
    ? git
    : Object.fromEntries(
        changes
          .filter((change) => change.kind !== 'deleted')
          .map((change) => [change.path, change.kind === 'added' ? 'added' : 'modified'] as const)
      )
  const folders: StatusMap = {}
  for (const [path, status] of Object.entries(files)) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/')
      // pasta só fica "nova" se tudo o que mudou dentro dela for novo
      folders[dir] = folders[dir] === 'modified' || status === 'modified' ? 'modified' : 'added'
    }
  }
  return { files, folders }
}

export interface CommandRun {
  command: string
  output: string
  ok: boolean
  at: number
}

export interface ReviewHunk {
  removed: string[]
  added: string[]
  after: string | null
  lines: DiffLine[]
}

export function reviewHunks(lines: DiffLine[]): ReviewHunk[] {
  const hunks: ReviewHunk[] = []
  let current: ReviewHunk | null = null
  const flush = (after: string | null): void => {
    if (!current) return
    current.after = after
    if (current.removed.length > 0 || current.added.length > 0) hunks.push(current)
    current = null
  }
  for (const line of lines) {
    if (line.type === 'ctx' || line.type === 'gap') {
      flush(line.type === 'ctx' ? line.text : null)
      continue
    }
    current ??= { removed: [], added: [], after: null, lines: [] }
    current.lines.push(line)
    if (line.type === 'del') current.removed.push(line.text)
    if (line.type === 'add') current.added.push(line.text)
  }
  flush(null)
  return hunks
}

const EMPTY_BROWSER: BrowserState = {
  url: '',
  title: '',
  canGoBack: false,
  canGoForward: false,
  loading: false,
  tabs: [],
  activeTabId: ''
}

function tabLabel(tab: BrowserTabInfo): string {
  if (tab.title) return tab.title
  if (!tab.url) return 'Nova aba'
  try {
    return new URL(tab.url).host || tab.url
  } catch {
    return tab.url
  }
}

interface BrowserTabsProps {
  state: BrowserState
  onChange: (state: BrowserState) => void
}

/** Barra de abas do navegador interno: clicar troca, X (ou botão do meio) fecha, + abre aba nova. */
function BrowserTabs({ state, onChange }: BrowserTabsProps): JSX.Element {
  const close = (id: string): void => void window.api.closeBrowserTab(id).then(onChange)
  return (
    <div className="browser-tabs" role="tablist">
      {state.tabs.map((tab) => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.id === state.activeTabId}
          className={`browser-tab ${tab.id === state.activeTabId ? 'active' : ''}`}
          title={tab.url || 'Nova aba'}
          onClick={() => void window.api.activateBrowserTab(tab.id).then(onChange)}
          onAuxClick={(event) => {
            if (event.button === 1) close(tab.id)
          }}
        >
          <span className="browser-tab-title">{tab.loading ? 'Carregando…' : tabLabel(tab)}</span>
          <button
            type="button"
            className="browser-tab-close"
            title="Fechar aba"
            onClick={(event) => {
              event.stopPropagation()
              close(tab.id)
            }}
          >
            <X size={12} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="browser-tab-new"
        title="Nova aba"
        onClick={() => void window.api.newBrowserTab().then(onChange)}
      >
        <Plus size={14} />
      </button>
    </div>
  )
}

export function Workbench({
  conversationKey,
  folder,
  onPickFolder,
  showFolderButton,
  onOpenInVscode,
  mainTerminalActive,
  onToggleMainTerminal,
  terminalTarget,
  onTerminalTarget,
  terminalConfig,
  onTerminalConfigChange,
  onOpenTerminalSettings,
  terminalInMainView,
  onBringTerminalToPanel,
  changes,
  artifacts,
  activeArtifactId,
  tab,
  covered,
  onTab,
  onClose,
  onSelectArtifact,
  onOpenArtifact,
  onSelectArtifactVersion,
  onCommitArtifact,
  artifactChatLinked,
  onToggleArtifactChatLink,
  onDraftPrompt,
  onSaveMiniApp,
  onClearChanges,
  commands,
  onAcceptChange,
  onRevertChange,
  onRevertHunk
}: {
  conversationKey: string
  folder?: string | null
  onPickFolder?: () => void
  showFolderButton?: boolean
  onOpenInVscode?: () => void
  mainTerminalActive?: boolean
  onToggleMainTerminal?: () => void
  terminalTarget: TerminalTarget
  onTerminalTarget: (target: TerminalTarget) => void
  terminalConfig?: TerminalCliConfig
  onTerminalConfigChange?: (next: TerminalCliConfig) => void
  onOpenTerminalSettings?: () => void
  terminalInMainView?: boolean
  onBringTerminalToPanel?: () => void
  changes: FileChange[]
  artifacts: Artifact[]
  activeArtifactId: string | null
  tab: WorkbenchTab
  covered: boolean
  onTab: (tab: WorkbenchTab) => void
  onClose: () => void
  onSelectArtifact: (id: string) => void
  onOpenArtifact: (artifact: ArtifactDraft) => void
  onSelectArtifactVersion: (id: string, index: number) => void
  onCommitArtifact: (id: string, content: string, source: ArtifactSource) => void
  artifactChatLinked: boolean
  onToggleArtifactChatLink: () => void
  onDraftPrompt: (text: string) => void
  /** Leva o HTML de um artefato para a galeria de Mini Apps. */
  onSaveMiniApp?: (title: string, html: string) => void
  onClearChanges: () => void
  commands: CommandRun[]
  onAcceptChange: (path: string) => void
  onRevertChange: (change: FileChange) => void
  onRevertHunk: (change: FileChange, hunk: ReviewHunk) => void
}): JSX.Element {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [browser, setBrowser] = useState<BrowserState>(EMPTY_BROWSER)
  const [draftUrl, setDraftUrl] = useState('')
  const [urlFocused, setUrlFocused] = useState(false)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [documents, setDocuments] = useState<WorkspaceDocument[]>([])
  const [gitStatus, setGitStatus] = useState<{ folder: string; files: StatusMap | null } | null>(null)
  const [docsLoading, setDocsLoading] = useState(false)
  const [docFilter, setDocFilter] = useState('')
  const [expandedDirs, setExpandedDirs] = useState<string[]>([])
  const [openDoc, setOpenDoc] = useState<WorkspaceFileContent | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [docError, setDocError] = useState<string | null>(null)
  const [docDirty, setDocDirty] = useState(false)
  const [docSaving, setDocSaving] = useState(false)
  const saveDocRef = useRef<(() => Promise<void>) | null>(null)
  const [terminalSubView, setTerminalSubView] = useState<'interactive' | 'model-logs'>('interactive')
  const embedded = typeof window.api?.setBrowserBounds === 'function'
  // modais de tela cheia chegam por `covered`; cartões flutuantes (rodapé etc.) pelo browserCover
  const floatingCover = useBrowserCovered()
  const hidden = covered || floatingCover

  const refreshGitStatus = (): void => {
    if (!folder || typeof window.api?.gitStatus !== 'function') return
    const target = folder
    void window.api
      .gitStatus(target)
      .then((files) => setGitStatus({ folder: target, files }))
      .catch(() => setGitStatus({ folder: target, files: null }))
  }

  const refreshDocuments = (): void => {
    if (!folder || typeof window.api?.listWorkspaceFiles !== 'function') {
      setDocuments([])
      return
    }
    setDocsLoading(true)
    refreshGitStatus()
    void window.api
      .listWorkspaceFiles(folder)
      .then(setDocuments)
      .finally(() => setDocsLoading(false))
  }

  useEffect(() => {
    if (tab === 'files') {
      refreshDocuments()
    }
  }, [folder, tab, changes.length])

  // Ao voltar para a janela (commit ou edição feitos por fora), só as cores são relidas.
  useEffect(() => {
    if (tab !== 'files') return
    window.addEventListener('focus', refreshGitStatus)
    return () => window.removeEventListener('focus', refreshGitStatus)
  }, [folder, tab])

  // Trocar de branch pelo seletor do chat muda os arquivos da pasta: relê a lista inteira.
  useEffect(() => {
    if (tab !== 'files') return
    window.addEventListener(GIT_CHECKOUT_EVENT, refreshDocuments)
    return () => window.removeEventListener(GIT_CHECKOUT_EVENT, refreshDocuments)
  }, [folder, tab])

  const status = workspaceStatus(gitStatus && gitStatus.folder === folder ? gitStatus.files : null, changes)

  useEffect(() => {
    setOpenDoc(null)
    setDocDirty(false)
    setExpandedDirs([])
    setDocError(null)
    setDocFilter('')
  }, [folder])

  const toggleDir = (path: string): void => {
    setExpandedDirs((current) =>
      current.includes(path) ? current.filter((item) => item !== path) : [...current, path]
    )
  }

  const confirmDiscard = (): boolean => {
    if (!docDirty) return true
    return window.confirm('Este arquivo tem alterações que ainda não foram salvas. Fechar mesmo assim?')
  }

  const closeDocument = (): void => {
    if (!confirmDiscard()) return
    setDocDirty(false)
    setOpenDoc(null)
  }

  const leaveEditor = (next: () => void): void => {
    if (!confirmDiscard()) return
    setDocDirty(false)
    next()
  }

  const saveDocument = async (text: string): Promise<void> => {
    if (!folder || !openDoc) return
    setDocSaving(true)
    try {
      await window.api.writeWorkspaceFile(folder, openDoc.path, text)
      setDocError(null)
      refreshDocuments()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Não consegui salvar este arquivo.'
      setDocError(message)
      throw err instanceof Error ? err : new Error(message)
    } finally {
      setDocSaving(false)
    }
  }

  const openDocument = (relativePath: string): void => {
    if (!folder || typeof window.api?.readWorkspaceFile !== 'function') return
    if (!confirmDiscard()) return
    setDocDirty(false)
    setDocError(null)
    setDocLoading(true)
    const name = relativePath.split('/').pop() || relativePath
    setOpenDoc({ path: relativePath, name, kind: 'text' })
    void window.api
      .readWorkspaceFile(folder, relativePath)
      .then((doc) => setOpenDoc(doc))
      .catch((err: unknown) => {
        setOpenDoc(null)
        setDocError(err instanceof Error ? err.message : 'Não consegui abrir este documento.')
      })
      .finally(() => setDocLoading(false))
  }

  useEffect(() => {
    if (changes.length === 0) {
      setSelectedPath(null)
      return
    }
    if (!selectedPath || !changes.some((change) => change.path === selectedPath)) {
      setSelectedPath(changes[changes.length - 1].path)
    }
  }, [changes, selectedPath])

  useEffect(() => {
    if (!embedded) return
    void window.api.getBrowserState().then(setBrowser)
    return window.api.onBrowserState(setBrowser)
  }, [embedded])

  useEffect(() => {
    if (!urlFocused) setDraftUrl(browser.url)
  }, [browser.url, urlFocused])

  useEffect(() => {
    const node = viewportRef.current
    if (!embedded || !node || tab !== 'browser' || hidden) {
      if (embedded) void window.api.setBrowserBounds(null)
      return
    }
    // No Windows, mover a view nativa roda na thread que também entrega teclado e mouse à
    // janela. Mandar uma posição a cada quadro enfileirava esses movimentos e a janela
    // inteira deixava de responder. Agora vai no máximo um pedido por vez; enquanto ele
    // não volta, só a posição mais recente fica guardada para o próximo.
    let disposed = false
    let sending = false
    let queued: BrowserBounds | null = null
    const sendBounds = (bounds: BrowserBounds): void => {
      if (sending) {
        queued = bounds
        return
      }
      sending = true
      void window.api.setBrowserBounds(bounds).finally(() => {
        sending = false
        const next = queued
        queued = null
        if (next && !disposed) sendBounds(next)
      })
    }
    let last = ''
    const report = (): void => {
      const rect = node.getBoundingClientRect()
      const key = [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',')
      if (key === last) return
      last = key
      sendBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
    }
    // O ResizeObserver só vê mudança de tamanho. Quando o menu lateral abre ou fecha
    // (largura animada), o painel muda de lugar com o mesmo tamanho e a página ficava
    // presa na posição antiga, por cima do chat. Por isso, depois de qualquer mudança
    // de layout, a posição é acompanhada quadro a quadro até a animação acabar.
    let frame = 0
    let framesLeft = 0
    const tick = (): void => {
      report()
      framesLeft -= 1
      frame = framesLeft > 0 ? requestAnimationFrame(tick) : 0
    }
    const follow = (): void => {
      framesLeft = 30 // ~0,5 s: cobre as transições do layout (até 0,25 s)
      if (!frame) frame = requestAnimationFrame(tick)
    }
    // Transições de cor, opacidade ou sombra (hover, botões, indicadores do chat) acontecem o
    // tempo todo e não movem o painel: só as de tamanho e posição disparam o acompanhamento.
    const onLayoutEvent = (event: Event): void => {
      if (event instanceof TransitionEvent && !LAYOUT_PROPERTY.test(event.propertyName)) return
      follow()
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(node)
    observer.observe(document.body)
    const layoutEvents = ['resize', 'transitionrun', 'transitionend', 'animationend'] as const
    for (const name of layoutEvents) window.addEventListener(name, onLayoutEvent, true)
    return () => {
      disposed = true
      if (frame) cancelAnimationFrame(frame)
      observer.disconnect()
      for (const name of layoutEvents) window.removeEventListener(name, onLayoutEvent, true)
      void window.api.setBrowserBounds(null)
    }
  }, [embedded, tab, hidden])

  const selected = changes.find((change) => change.path === selectedPath) ?? null

  const go = (url: string): void => {
    if (!embedded) return
    void window.api.navigateBrowser(url).then(setBrowser)
  }

  return (
    <aside className="workbench">
      <div className="workbench-top">
        <div className="workbench-tabs" role="tablist">
          <button
            className={tab === 'files' ? 'active' : ''}
            onClick={() => leaveEditor(() => onTab('files'))}
            title="Listar e abrir documentos da pasta"
          >
            <FileText size={14} /> Documentos
          </button>
          <button
            className={tab === 'changes' ? 'active' : ''}
            onClick={() => leaveEditor(() => onTab('changes'))}
          >
            <FileDiff size={14} /> Alterações
            {changes.length > 0 && <span className="panel-count">{changes.length}</span>}
          </button>
          <button
            className={tab === 'artifacts' ? 'active' : ''}
            onClick={() => leaveEditor(() => onTab('artifacts'))}
          >
            Artefatos
            {artifacts.length > 0 && <span className="panel-count">{artifacts.length}</span>}
          </button>
          <button className={tab === 'browser' ? 'active' : ''} onClick={() => leaveEditor(() => onTab('browser'))}>
            <Globe size={14} /> Navegador
          </button>
          <button
            className={tab === 'game' ? 'active' : ''}
            title="Rodar e testar o jogo do projeto aqui no painel"
            onClick={() => leaveEditor(() => onTab('game'))}
          >
            <Gamepad2 size={14} /> Jogo
          </button>
          <button className={tab === 'terminal' ? 'active' : ''} onClick={() => leaveEditor(() => onTab('terminal'))}>
            <TerminalSquare size={14} /> Terminal
            {commands.length > 0 && <span className="panel-count">{commands.length}</span>}
          </button>
        </div>
        <button className="workbench-close" title="Fechar painel" onClick={() => leaveEditor(onClose)}>
          <X size={15} />
        </button>
      </div>
      <div className="workbench-tools">
        {folder && (
          <button
            type="button"
            className={`folder-chip ${tab === 'files' ? 'active' : ''}`}
            title="Listar documentos da pasta"
            onClick={() => leaveEditor(() => onTab('files'))}
          >
            <FileText size={14} /> Documentos
          </button>
        )}
        {folder && onOpenInVscode && (
          <button
            type="button"
            className="folder-chip"
            title="Abrir pasta no VS Code"
            onClick={onOpenInVscode}
          >
            <Code2 size={14} /> VS Code
          </button>
        )}
        {showFolderButton && onPickFolder && (
          <button
            type="button"
            className="folder-chip workbench-folder"
            title={folder ?? 'Definir a pasta em que esta conversa trabalha'}
            onClick={onPickFolder}
          >
            <FolderOpen size={14} /> {folder ? folderName(folder) : 'Definir pasta'}
          </button>
        )}
        {onToggleMainTerminal && (
          <button
            type="button"
            className={`folder-chip ${mainTerminalActive ? 'active' : ''}`}
            title="Alternar terminal integrado no lugar do chat (Shell, Claude ou Copilot)"
            onClick={onToggleMainTerminal}
          >
            <TerminalSquare size={14} /> Terminal
          </button>
        )}
      </div>

      {tab === 'files' && (
        <div className="workbench-body">
          {!folder ? (
            <div className="workbench-empty">
              <p>Escolha uma pasta de trabalho para listar os documentos e abri-los aqui.</p>
              {onPickFolder && (
                <button
                  type="button"
                  className="folder-chip"
                  style={{ marginTop: '12px' }}
                  onClick={onPickFolder}
                >
                  <FolderOpen size={14} /> Escolher pasta
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="docs-toolbar">
                <div className="project-search docs-search">
                  <Search size={13} />
                  <input
                    value={docFilter}
                    placeholder="Filtrar documentos da pasta…"
                    onChange={(e) => setDocFilter(e.target.value)}
                  />
                  {docFilter && (
                    <button
                      type="button"
                      className="project-search-clear"
                      onClick={() => setDocFilter('')}
                    >
                      ✕
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="docs-action-btn"
                  title="Atualizar lista de documentos"
                  onClick={refreshDocuments}
                >
                  <RotateCw size={13} />
                </button>
              </div>
              {docError && <div className="docs-notice">{docError}</div>}
              {openDoc ? (
                <div className="doc-view">
                  <div className="doc-view-bar">
                    <button type="button" onClick={closeDocument}>
                      <ArrowLeft size={14} /> Documentos
                    </button>
                    <span
                      className={docDirty ? 'doc-title dirty' : 'doc-title'}
                      title={openDoc.path}
                      onContextMenu={(event) => openItemMenu(event, folder, openDoc.path)}
                    >
                      {openDoc.name}
                      {docDirty ? ' ●' : ''}
                    </span>
                    <button
                      type="button"
                      className="docs-action-btn"
                      title={REVEAL_LABEL}
                      aria-label={REVEAL_LABEL}
                      onClick={() => void window.api.revealWorkspaceItem(folder, openDoc.path, 'reveal')}
                    >
                      <FolderSearch size={13} />
                    </button>
                    {(openDoc.kind === 'text' || openDoc.kind === 'markdown') && !openDoc.truncated && (
                      <button
                        type="button"
                        className="docs-action-btn primary"
                        title="Salvar (Ctrl+S)"
                        disabled={!docDirty || docSaving}
                        onClick={() => void saveDocRef.current?.()}
                      >
                        {docSaving ? 'Salvando…' : 'Salvar'}
                      </button>
                    )}
                  </div>
                  <div
                    className={`doc-view-body${
                      (openDoc.kind === 'text' || openDoc.kind === 'markdown') && openDoc.text !== undefined
                        ? ' editor'
                        : ''
                    }`}
                  >
                    {docLoading ? (
                      <div className="workbench-empty">Abrindo documento…</div>
                    ) : openDoc.kind === 'image' && openDoc.dataUrl ? (
                      <img src={openDoc.dataUrl} alt={openDoc.name} />
                    ) : (openDoc.kind === 'text' || openDoc.kind === 'markdown') && openDoc.text !== undefined ? (
                      <FileEditor
                        path={openDoc.path}
                        value={openDoc.text}
                        readOnly={Boolean(openDoc.truncated)}
                        saveRef={saveDocRef}
                        onDirty={setDocDirty}
                        onSave={saveDocument}
                      />
                    ) : (
                      <div className="workbench-empty">
                        {openDoc.message || 'Não dá para mostrar este arquivo aqui.'}
                        <div className="doc-reveal-actions">
                          <button
                            type="button"
                            className="folder-chip"
                            onClick={() => void window.api.revealWorkspaceItem(folder, openDoc.path, 'reveal')}
                          >
                            <FolderSearch size={14} /> {REVEAL_LABEL}
                          </button>
                          <button
                            type="button"
                            className="folder-chip"
                            onClick={() => void window.api.revealWorkspaceItem(folder, openDoc.path, 'folder')}
                          >
                            <FolderOpen size={14} /> Abrir pasta
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {openDoc.truncated && (
                    <p className="doc-truncated">
                      Arquivo grande demais para editar. Só o começo aparece, e somente para leitura.
                    </p>
                  )}
                </div>
              ) : docsLoading ? (
                <div className="workbench-empty">Carregando documentos da pasta…</div>
              ) : (
                (() => {
                  const needle = docFilter.trim().toLowerCase()
                  const matches = needle
                    ? documents.filter(
                        (doc) =>
                          doc.path.toLowerCase().includes(needle) ||
                          doc.name.toLowerCase().includes(needle)
                      )
                    : null
                  if ((matches ?? childrenOf(documents, '')).length === 0) {
                    return (
                      <div className="workbench-empty">
                        {needle
                          ? 'Nenhum documento encontrado com esse filtro.'
                          : 'Nenhum documento encontrado nesta pasta.'}
                      </div>
                    )
                  }
                  const row = (doc: WorkspaceDocument, depth: number): JSX.Element => {
                    const expanded = !needle && doc.kind === 'folder' && expandedDirs.includes(doc.path)
                    const docStatus = doc.kind === 'folder' ? status.folders[doc.path] : status.files[doc.path]
                    const baseTitle =
                      doc.kind === 'folder'
                        ? expanded
                          ? `Recolher ${doc.path}`
                          : `Expandir ${doc.path}`
                        : `Abrir ${doc.path}`
                    return (
                      <div key={doc.path}>
                        <div
                          className={`docs-item ${doc.kind}${expanded ? ' expanded' : ''}${docStatus ? ` status-${docStatus}` : ''}`}
                          style={{ paddingLeft: 9 + depth * 16 }}
                          title={
                            docStatus
                              ? `${baseTitle}\n${doc.kind === 'folder' ? 'Tem arquivos alterados dentro' : STATUS_HINT[docStatus]}`
                              : baseTitle
                          }
                          aria-expanded={doc.kind === 'folder' ? expanded : undefined}
                          onContextMenu={(event) => openItemMenu(event, folder, doc.path)}
                          onClick={() => {
                            if (doc.kind === 'folder') {
                              toggleDir(doc.path)
                              if (needle) setDocFilter('')
                              return
                            }
                            openDocument(doc.path)
                          }}
                        >
                          {doc.kind === 'folder' ? (
                            expanded ? (
                              <ChevronDown size={14} className="docs-chevron" />
                            ) : (
                              <ChevronRight size={14} className="docs-chevron" />
                            )
                          ) : (
                            <span className="docs-chevron" />
                          )}
                          {doc.kind === 'folder' ? (
                            expanded ? (
                              <FolderOpen size={14} className="docs-icon folder" />
                            ) : (
                              <Folder size={14} className="docs-icon folder" />
                            )
                          ) : (
                            <FileText size={14} className="docs-icon file" />
                          )}
                          <div className="docs-item-text">
                            <span className="docs-item-name">{doc.name}</span>
                            {needle && doc.path !== doc.name && (
                              <span className="docs-item-path">{doc.path}</span>
                            )}
                          </div>
                          {doc.kind === 'file' && (
                            <span className="docs-item-size">{formatBytes(doc.size)}</span>
                          )}
                          {docStatus && doc.kind === 'file' && (
                            <span className="docs-item-status" aria-label={STATUS_HINT[docStatus]}>
                              {STATUS_LETTER[docStatus]}
                            </span>
                          )}
                          {docStatus && doc.kind === 'folder' && (
                            <span className="docs-item-dot" aria-label="Tem arquivos alterados dentro" />
                          )}
                        </div>
                        {expanded &&
                          (childrenOf(documents, doc.path).length === 0 ? (
                            <p className="docs-empty-hint" style={{ paddingLeft: 9 + (depth + 1) * 16 }}>
                              Pasta vazia
                            </p>
                          ) : (
                            childrenOf(documents, doc.path).map((child) => row(child, depth + 1))
                          ))}
                      </div>
                    )
                  }
                  const visible = matches ?? childrenOf(documents, '')
                  return <div className="docs-list">{visible.map((doc) => row(doc, 0))}</div>
                })()
              )}
            </>
          )}
        </div>
      )}

      {tab === 'changes' && (
        <div className="workbench-body">
          {changes.length === 0 ? (
            <div className="workbench-empty">
              Quando o modelo criar ou editar arquivos da pasta, as diferenças aparecem aqui.
            </div>
          ) : (
            <>
              <div className="change-toolbar">
                <span>{changes.length === 1 ? '1 arquivo' : `${changes.length} arquivos`}</span>
                <button onClick={onClearChanges}>Limpar</button>
              </div>
              <div className="change-list">
                {changes.map((change) => (
                  <button
                    key={change.path}
                    className={change.path === selected?.path ? 'active' : ''}
                    title={change.path}
                    onClick={() => setSelectedPath(change.path)}
                    onContextMenu={
                      change.kind === 'deleted' ? undefined : (event) => openItemMenu(event, folder, change.path)
                    }
                  >
                    <span className="change-name">{change.path.split('/').pop()}</span>
                    <span className={`change-kind ${change.kind}`}>{kindLabel(change.kind)}</span>
                    <span className="change-stat">
                      <span className="add">+{change.additions}</span>
                      <span className="del">−{change.deletions}</span>
                    </span>
                  </button>
                ))}
              </div>
              {selected && (
                <div className="change-detail">
                  <div className="change-path">
                    <span title={selected.path}>{selected.path}</span>
                    <span className="change-actions">
                      <button onClick={() => onAcceptChange(selected.path)}>Aceitar</button>
                      {selected.previous !== undefined && (
                        <button onClick={() => onRevertChange(selected)}>Desfazer</button>
                      )}
                      {artifactFromChange(selected) && (
                        <button onClick={() => onOpenArtifact(artifactFromChange(selected)!)}>
                          Pré-visualizar
                        </button>
                      )}
                      {folder && selected.kind !== 'deleted' && (
                        <button
                          title="Abrir neste aplicativo"
                          onClick={() => {
                            onTab('files')
                            openDocument(selected.path)
                          }}
                        >
                          Abrir
                        </button>
                      )}
                      {selected.kind !== 'deleted' && (
                        <button
                          title={`${REVEAL_LABEL} (botão direito para mais opções)`}
                          onClick={() => void window.api.revealWorkspaceItem(folder ?? null, selected.path, 'reveal')}
                          onContextMenu={(event) => openItemMenu(event, folder, selected.path)}
                        >
                          {REVEAL_LABEL}
                        </button>
                      )}
                      {embedded && selected.kind !== 'deleted' && (
                        <button
                          onClick={() => {
                            onTab('browser')
                            void window.api.openBrowserFile(selected.path).then(setBrowser)
                          }}
                        >
                          Navegador
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="diff">
                    {selected.lines.length === 0 ? (
                      <div className="diff-line gap">Arquivo vazio</div>
                    ) : (
                      renderDiff(selected, onRevertHunk)
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'terminal' && (
        <div className="workbench-body terminal-body">
          {commands.length > 0 && (
            <div className="terminal-view-switch">
              <button
                type="button"
                className={terminalSubView === 'interactive' ? 'active' : ''}
                onClick={() => setTerminalSubView('interactive')}
              >
                Terminal integrado
              </button>
              <button
                type="button"
                className={terminalSubView === 'model-logs' ? 'active' : ''}
                onClick={() => setTerminalSubView('model-logs')}
              >
                Comandos do modelo <span className="panel-count">{commands.length}</span>
              </button>
            </div>
          )}
          {terminalSubView === 'model-logs' && commands.length > 0 ? (
            <div className="terminal-log">
              {commands.map((run) => (
                <article key={run.at} className={run.ok ? 'ok' : 'fail'}>
                  <header>$ {run.command}</header>
                  <pre>{run.output}</pre>
                </article>
              ))}
            </div>
          ) : terminalInMainView ? (
            <div className="workbench-empty">
              <p>O terminal integrado está aberto no lugar da janela do chat.</p>
              {onBringTerminalToPanel && (
                <button
                  type="button"
                  className="folder-chip"
                  style={{ marginTop: '12px' }}
                  onClick={onBringTerminalToPanel}
                >
                  <TerminalSquare size={14} /> Trazer para o painel lateral
                </button>
              )}
            </div>
          ) : (
            <IntegratedTerminal
              conversationKey={conversationKey}
              folder={folder}
              target={terminalTarget}
              onTargetChange={onTerminalTarget}
              terminalConfig={terminalConfig}
              onTerminalConfigChange={onTerminalConfigChange}
              onOpenTerminalSettings={onOpenTerminalSettings}
            />
          )}
        </div>
      )}

      {tab === 'artifacts' && (
        <ArtifactPanel
          artifacts={artifacts}
          activeId={activeArtifactId}
          folder={folder ?? null}
          chatLinked={artifactChatLinked}
          onSelect={onSelectArtifact}
          onSelectVersion={onSelectArtifactVersion}
          onCommit={onCommitArtifact}
          onToggleChatLink={onToggleArtifactChatLink}
          onDraftPrompt={onDraftPrompt}
          onSaveMiniApp={onSaveMiniApp}
        />
      )}

      {tab === 'game' && (
        <GamePreview folder={folder ?? null} active={!covered} onDraftPrompt={onDraftPrompt} />
      )}

      {tab === 'browser' && (
        <div className="workbench-body browser-body">
          {embedded && <BrowserTabs state={browser} onChange={setBrowser} />}
          <form
            className="browser-bar"
            onSubmit={(event) => {
              event.preventDefault()
              go(draftUrl)
            }}
          >
            <button
              type="button"
              title="Voltar"
              disabled={!browser.canGoBack}
              onClick={() => void window.api.browserCommand('back').then(setBrowser)}
            >
              <ArrowLeft size={14} />
            </button>
            <button
              type="button"
              title="Avançar"
              disabled={!browser.canGoForward}
              onClick={() => void window.api.browserCommand('forward').then(setBrowser)}
            >
              <ArrowRight size={14} />
            </button>
            <button
              type="button"
              title={browser.loading ? 'Parar' : 'Recarregar'}
              onClick={() =>
                void window.api
                  .browserCommand(browser.loading ? 'stop' : 'reload')
                  .then(setBrowser)
              }
            >
              {browser.loading ? <Square size={12} /> : <RotateCw size={14} />}
            </button>
            <input
              value={draftUrl}
              placeholder="https:// ou um endereço"
              spellCheck={false}
              onFocus={() => setUrlFocused(true)}
              onBlur={() => setUrlFocused(false)}
              onChange={(event) => setDraftUrl(event.target.value)}
            />
            <button type="submit">Ir</button>
            <button
              type="button"
              title="Abrir no navegador do sistema"
              disabled={!browser.url}
              onClick={() => void window.api.openBrowserExternal()}
            >
              <ExternalLink size={14} />
            </button>
          </form>
          <div className="browser-viewport" ref={viewportRef}>
            {!browser.url && (
              <div className="workbench-empty">
                {embedded
                  ? 'Digite um endereço para navegar aqui, sem sair do OsvaCode.'
                  : 'O navegador embutido abre na janela do aplicativo OsvaCode.'}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  )
}

function renderDiff(change: FileChange, onRevertHunk: (change: FileChange, hunk: ReviewHunk) => void): JSX.Element {
  const hunks = reviewHunks(change.lines)
  let hunkIndex = 0
  const nodes: JSX.Element[] = []
  for (let index = 0; index < change.lines.length; index++) {
    const line = change.lines[index]
    if ((line.type === 'add' || line.type === 'del') && hunks[hunkIndex] && hunks[hunkIndex].lines[0] === line) {
      const hunk = hunks[hunkIndex]
      hunkIndex++
      nodes.push(
        <div key={`hunk-${index}`} className="diff-hunk">
          {change.previous !== undefined && (
            <button type="button" onClick={() => onRevertHunk(change, hunk)}>
              Recusar trecho
            </button>
          )}
          {hunk.lines.map((item, lineIndex) => (
            <div key={lineIndex} className={`diff-line ${item.type}`}>
              <span className="diff-mark">{item.type === 'add' ? '+' : item.type === 'del' ? '−' : ''}</span>
              <span className="diff-text">{item.text}</span>
            </div>
          ))}
        </div>
      )
      index += hunk.lines.length - 1
      continue
    }
    nodes.push(
      <div key={index} className={`diff-line ${line.type}`}>
        <span className="diff-mark">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ''}</span>
        <span className="diff-text">{line.text}</span>
      </div>
    )
  }
  return <>{nodes}</>
}

function kindLabel(kind: FileChange['kind']): string {
  if (kind === 'added') return 'novo'
  if (kind === 'deleted') return 'removido'
  return 'editado'
}

function parentPath(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

function childrenOf(documents: WorkspaceDocument[], parent: string): WorkspaceDocument[] {
  return documents
    .filter((doc) => parentPath(doc.path) === parent)
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
      return a.name.localeCompare(b.name, 'pt')
    })
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
