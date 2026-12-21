import { useEffect, useRef, useState } from 'react'
import type { AppSettings, RemoteChatStub } from '../../../shared/types'
import { cliAgentLabel } from '../../../shared/types'
import { folderKey, folderLabel, projectFolder, shortPath, worktreeInfo, type Conversation } from '../App'
import { SquarePen, Folder, GitBranch, Pencil, Trash2, Plug, Settings, Globe, Download, PanelLeftClose, PanelLeftOpen, ChevronDown, ChevronRight, Palette, TerminalSquare, Bot, LayoutGrid, Monitor, Plus } from 'lucide-react'
import { BrandIcon } from './BrandIcon'

/** Seções do menu lateral; 'computers' é o acesso a outro OsvaCode desktop. */
export type SidebarSection = 'chats' | 'design' | 'plugins' | 'bots' | 'miniapps' | 'computers'

const SIDEBAR_COLLAPSED_KEY = 'osvacode.sidebar.collapsed'
const GROUP_COLLAPSED_KEY = 'osvacode.sidebar.groupCollapsed'

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function readCollapsedGroups(): string[] {
  try {
    const raw = localStorage.getItem(GROUP_COLLAPSED_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

function formatWhen(timestamp: number): string {
  const date = new Date(timestamp)
  const today = new Date()
  const sameDay = date.toDateString() === today.toDateString()
  if (sameDay) {
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
}

interface ConversationGroup {
  key: string
  label: string
  title: string
  path: string
  /** Pasta principal do projeto (vazia no grupo "Sem pasta"). */
  folder: string
  items: Conversation[]
}

/**
 * Junta as conversas do mesmo projeto. As worktrees de um projeto entram no grupo dele.
 * Sem nenhuma pasta, a lista continua solta.
 */
function groupConversations(list: Conversation[]): ConversationGroup[] {
  const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt)
  if (!sorted.some((conversation) => conversation.folder)) {
    return [{ key: 'all', label: '', title: '', path: '', folder: '', items: sorted }]
  }

  const groups = new Map<string, ConversationGroup>()
  for (const conversation of sorted) {
    const project = conversation.folder ? projectFolder(conversation.folder) : ''
    const key = project.toLowerCase()
    let group = groups.get(key)
    if (!group) {
      const label = project ? folderLabel(project) : 'Sem pasta'
      const path = project ? shortPath(project) : ''
      group = {
        key: project ? folderKey(project) : 'none',
        label,
        title: project || 'Sem pasta de trabalho',
        path: path !== label ? path : '',
        folder: project,
        items: []
      }
      groups.set(key, group)
    }
    group.items.push(conversation)
  }

  const counts = new Map<string, number>()
  for (const group of groups.values()) counts.set(group.label, (counts.get(group.label) ?? 0) + 1)
  return [...groups.values()]
    .map((group) => {
      if (!group.title || (counts.get(group.label) ?? 0) < 2) return group
      const parts = group.title.split(/[/\\]+/).filter(Boolean)
      const parent = parts.length >= 2 ? parts[parts.length - 2] : ''
      return parent ? { ...group, label: `${parent}/${group.label}` } : group
    })
    .sort((a, b) => {
      if (a.key === 'none') return 1
      if (b.key === 'none') return -1
      return (b.items[0]?.updatedAt ?? 0) - (a.items[0]?.updatedAt ?? 0)
    })
}

/** Campo que troca o título da conversa no próprio menu. Enter ou clicar fora salva; Esc cancela. */
function ConversationTitleEditor({
  initial,
  onSave,
  onCancel
}: {
  initial: string
  onSave: (title: string) => void
  onCancel: () => void
}): JSX.Element {
  const [value, setValue] = useState(initial)
  const done = useRef(false)
  const finish = (save: boolean): void => {
    if (done.current) return
    done.current = true
    const next = value.trim()
    if (save && next && next !== initial) onSave(next)
    else onCancel()
  }
  return (
    <input
      className="conversation-title-input"
      value={value}
      maxLength={120}
      autoFocus
      aria-label="Título da conversa"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true)
        else if (e.key === 'Escape') finish(false)
      }}
      onBlur={() => finish(true)}
    />
  )
}

export function Sidebar({
  settings,
  conversations,
  activeId,
  generatingIds,
  secondaryId = null,
  runningTerminals,
  remoteChats,
  onImportRemote,
  onSelect,
  onNew,
  onNewInFolder,
  onDelete,
  onRename,
  onOpenSettings,
  section,
  onSectionChange,
  documentsOpen = false
}: {
  settings: AppSettings
  conversations: Conversation[]
  activeId: string | null
  /** Conversas gerando agora (podem ser várias). */
  generatingIds: string[]
  /** Conversa aberta no painel direito do modo dividido. */
  secondaryId?: string | null
  runningTerminals?: string[]
  remoteChats: RemoteChatStub[]
  onImportRemote: (remote: RemoteChatStub) => void
  onSelect: (id: string) => void
  onNew: () => void
  /** Nova conversa direto na pasta do projeto (o "+" do grupo). */
  onNewInFolder?: (folder: string) => void
  onDelete: (id: string) => void
  onRename: (id: string, title: string) => void
  onOpenSettings: () => void
  section: SidebarSection
  onSectionChange: (section: SidebarSection) => void
  /** Com os documentos abertos, a lista de conversas fica só nos ícones. */
  documentsOpen?: boolean
}): JSX.Element {
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(readCollapsedGroups)
  const collapsedBeforeDocs = useRef<boolean | null>(null)

  useEffect(() => {
    if (documentsOpen) {
      setCollapsed((current) => {
        if (collapsedBeforeDocs.current === null) collapsedBeforeDocs.current = current
        return true
      })
      return
    }
    if (collapsedBeforeDocs.current === null) return
    const restore = collapsedBeforeDocs.current
    collapsedBeforeDocs.current = null
    setCollapsed(restore)
  }, [documentsOpen])

  const setCollapsedPersisted = (next: boolean): void => {
    if (documentsOpen) collapsedBeforeDocs.current = next
    setCollapsed(next)
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0')
    } catch {
      // a preferência só não persiste se o armazenamento estiver indisponível
    }
  }
  const needle = query.trim().toLowerCase()
  const visible = conversations.filter((c) => {
    if (!needle) return true
    const folder = (c.folder ?? '').toLowerCase()
    return c.title.toLowerCase().includes(needle) || folder.includes(needle)
  })
  const groups = groupConversations(visible)

  const toggleGroup = (key: string): void => {
    setCollapsedGroups((prev) => {
      const next = prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
      try {
        localStorage.setItem(GROUP_COLLAPSED_KEY, JSON.stringify(next))
      } catch {
        // a preferência só não persiste se o armazenamento estiver indisponível
      }
      return next
    })
  }
  // conversas do Open WebUI que ainda não existem localmente
  const importable = remoteChats.filter((r) => {
    if (conversations.some((c) => c.owuiId === r.id)) return false
    if (!needle) return true
    return r.title.toLowerCase().includes(needle)
  })

  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
      <div className="sidebar-brand">
        <span className="brand-mark">
          <BrandIcon size={22} className="brand-icon" />
          <span className="brand-name">OsvaCode</span>
        </span>
        <button
          type="button"
          className="ghost icon sidebar-collapse"
          title={collapsed ? 'Expandir menu' : 'Minimizar menu'}
          aria-label={collapsed ? 'Expandir menu' : 'Minimizar menu'}
          aria-expanded={!collapsed}
          onClick={() => setCollapsedPersisted(!collapsed)}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      <nav className="sidebar-nav">
        <button
          type="button"
          title="Nova conversa"
          onClick={() => {
            onSectionChange('chats')
            onNew()
          }}
        >
          <SquarePen size={16} /> <span>Nova conversa</span>
        </button>
        <button
          type="button"
          title="Design"
          className={section === 'design' ? 'active' : ''}
          onClick={() => onSectionChange(section === 'design' ? 'chats' : 'design')}
        >
          <Palette size={16} /> <span>Design</span>
        </button>
        <button
          type="button"
          title="Mini Apps"
          className={section === 'miniapps' ? 'active' : ''}
          onClick={() => onSectionChange(section === 'miniapps' ? 'chats' : 'miniapps')}
        >
          <LayoutGrid size={16} /> <span>Mini Apps</span>
        </button>
        <button
          type="button"
          title="Plugins"
          className={section === 'plugins' ? 'active' : ''}
          onClick={() => onSectionChange(section === 'plugins' ? 'chats' : 'plugins')}
        >
          <Plug size={16} /> <span>Plugins</span>
        </button>
        <button
          type="button"
          title="Bots e automatização"
          className={section === 'bots' ? 'active' : ''}
          onClick={() => onSectionChange(section === 'bots' ? 'chats' : 'bots')}
        >
          <Bot size={16} /> <span>Bots</span>
        </button>
        <button
          type="button"
          title="Computadores: acessar outro OsvaCode desktop"
          className={section === 'computers' ? 'active' : ''}
          onClick={() => onSectionChange(section === 'computers' ? 'chats' : 'computers')}
        >
          <Monitor size={16} /> <span>Computadores</span>
        </button>
      </nav>

      <input
        className="sidebar-search"
        value={query}
        placeholder="Pesquisar conversas…"
        aria-label="Pesquisar conversas"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setQuery('')
        }}
      />

      <div className="conversation-list">
        {visible.length === 0 && (
          <p className="sidebar-empty">
            {needle
              ? 'Nenhuma conversa com esse texto.'
              : 'Nenhuma conversa ainda. Clique em Nova conversa e escolha a pasta: as da mesma pasta ficam juntas.'}
          </p>
        )}
        {groups.map((group) => {
          const folded = Boolean(group.label) && !needle && collapsedGroups.includes(group.key)
          return (
          <div key={group.key} className={`conversation-group${group.label ? ' grouped' : ''}`}>
            {group.label && (
              <div className="conversation-group-head">
                <button
                  type="button"
                  className="conversation-group-title"
                  title={group.title}
                  aria-expanded={!folded}
                  onClick={() => toggleGroup(group.key)}
                >
                  {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  <Folder size={12} />
                  <span className="conversation-group-text">
                    <span className="conversation-group-label">{group.label}</span>
                    {group.path && <span className="conversation-group-path">{group.path}</span>}
                  </span>
                  <span className="conversation-group-count">{group.items.length}</span>
                </button>
                {group.folder && onNewInFolder && (
                  <button
                    type="button"
                    className="conversation-group-new"
                    title={`Nova conversa em ${group.title}`}
                    aria-label={`Nova conversa em ${group.label}`}
                    onClick={() => {
                      onSectionChange('chats')
                      onNewInFolder(group.folder)
                    }}
                  >
                    <Plus size={14} />
                  </button>
                )}
              </div>
            )}
            {!folded && group.items.map((c) => {
              const cliRunning = c.cliTarget ? runningTerminals?.includes(`${c.id}:${c.cliTarget}`) : false
              const cliLabel =
                c.cliAgent ? cliAgentLabel(c.cliAgent, c.cliModel) : c.cliTarget === 'shell' ? 'Shell' : null
              const worktree = c.folder ? worktreeInfo(c.folder) : null
              const editing = editingId === c.id
              return (
              <div
                key={c.id}
                className={`conversation-item ${c.id === activeId ? 'active' : ''} ${c.id === secondaryId ? 'split-active' : ''} ${editing ? 'editing' : ''}`}
                onClick={() => {
                  if (!editing) onSelect(c.id)
                }}
              >
                <div className="conversation-text">
                  {editing ? (
                    <ConversationTitleEditor
                      initial={c.title}
                      onSave={(title) => {
                        onRename(c.id, title)
                        setEditingId(null)
                      }}
                      onCancel={() => setEditingId(null)}
                    />
                  ) : (
                    <span
                      className="conversation-title"
                      title="Dois cliques para renomear"
                      onDoubleClick={(e) => {
                        e.stopPropagation()
                        setEditingId(c.id)
                      }}
                    >
                      {(generatingIds.includes(c.id) || cliRunning) && <span className="generating-dot" />}
                      <span className="conversation-title-text">{c.title}</span>
                    </span>
                  )}
                  <span className="conversation-meta-row">
                    {cliLabel && (
                      <span className="conversation-cli-badge" title={c.cliAgent ? `Conversa com ${cliLabel}` : 'Sessão do Shell'}>
                        {c.cliTarget === 'shell' && <TerminalSquare size={10} />} {cliLabel}
                      </span>
                    )}
                    {worktree && (
                      <span className="conversation-worktree-badge" title={`Worktree em ${c.folder}`}>
                        <GitBranch size={10} /> {worktree.name}
                      </span>
                    )}
                    <span className="conversation-when">{formatWhen(c.updatedAt)}</span>
                  </span>
                </div>
                {!editing && (
                  <button
                    type="button"
                    className="conversation-delete conversation-rename"
                    title="Renomear conversa"
                    aria-label="Renomear conversa"
                    onClick={(e) => {
                      e.stopPropagation()
                      setEditingId(c.id)
                    }}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Pencil size={14} />
                  </button>
                )}
                <button
                  className="conversation-delete"
                  title="Apagar conversa"
                  onClick={(e) => {
                    e.stopPropagation()
                    onDelete(c.id)
                  }}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
              )
            })}
          </div>
          )
        })}

        {settings.openWebUi?.enabled && importable.length > 0 && (
          <>
            <div className="remote-section-title">
              <Globe size={12} /> No Open WebUI
            </div>
            {importable.map((r) => (
              <div
                key={r.id}
                className="conversation-item remote"
                title="Clique para importar esta conversa do Open WebUI"
                onClick={() => onImportRemote(r)}
              >
                <div className="conversation-text">
                  <span className="conversation-title">{r.title}</span>
                  <span className="conversation-when">{formatWhen(r.updatedAt * 1000)}</span>
                </div>
                <span className="remote-import">
                  <Download size={14} />
                </span>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="sidebar-footer">
        <nav className="sidebar-nav">
          <button type="button" title="Configurações" onClick={onOpenSettings}>
            <Settings size={16} /> <span>Configurações</span>
          </button>
        </nav>
      </div>
    </aside>
  )
}
