import { useEffect, useState } from 'react'
import {
  Ban,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  FileText,
  Loader2,
  Pencil,
  Search,
  ShieldAlert,
  Terminal,
  Wrench,
  X,
  XCircle
} from 'lucide-react'
import type { PermissionDecision, PermissionPreview } from '../../../shared/types'
import type { UiMessage } from '../App'

type ToolMessage = Extract<UiMessage, { kind: 'tool' }>

const STATUS_LABEL: Record<ToolMessage['status'], string> = {
  awaiting: 'aguardando sua permissão',
  running: 'executando…',
  ok: 'concluído',
  error: 'falhou',
  denied: 'negado por você'
}

const FILE_READ_TOOLS = new Set([
  'ler arquivo',
  'read',
  'read_file',
  'read_text_file',
  'read_multiple_files'
])

const COMMAND_TOOLS = new Set(['rodar comando', 'bash', 'execute', 'run_command', 'shell'])

const FILE_CREATE_TOOLS = new Set(['criar arquivo', 'write', 'write_file'])

const FILE_EDIT_TOOLS = new Set([
  'editar arquivo',
  'editar notebook',
  'edit',
  'multiedit',
  'notebookedit',
  'edit_file',
  'apagar arquivo',
  'delete',
  'mover arquivo',
  'move',
  'move_file'
])

const SEARCH_TOOLS = new Set([
  'procurar arquivos',
  'buscar no código',
  'pesquisar na web',
  'abrir página',
  'glob',
  'grep',
  'search_files',
  'list_directory',
  'list_directory_with_sizes',
  'directory_tree',
  'list_files',
  'get_file_info',
  'websearch',
  'webfetch'
])

function normalizeToolName(toolName: string): string {
  const lower = toolName.trim().toLowerCase()
  const idx = lower.indexOf('__')
  return idx >= 0 ? lower.slice(idx + 2) : lower
}

export function isCompactTool(tool: ToolMessage): boolean {
  return tool.status !== 'awaiting'
}

function isFileReadTool(toolName: string): boolean {
  return FILE_READ_TOOLS.has(normalizeToolName(toolName))
}

function isCommandTool(toolName: string): boolean {
  return COMMAND_TOOLS.has(normalizeToolName(toolName))
}

function isFileCreateTool(toolName: string): boolean {
  return FILE_CREATE_TOOLS.has(normalizeToolName(toolName))
}

function isFileEditTool(toolName: string): boolean {
  return FILE_EDIT_TOOLS.has(normalizeToolName(toolName))
}

function isSearchTool(toolName: string): boolean {
  return SEARCH_TOOLS.has(normalizeToolName(toolName))
}

function formatShortPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/^["'`]|["'`]$/g, '').replace(/\/+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split('/').filter(Boolean)
  if (parts.length === 0) return cleaned.slice(0, 44)
  const base = parts[parts.length - 1]
  if (parts.length >= 2) {
    const pair = `${parts[parts.length - 2]}/${base}`
    if (pair.length <= 36) return pair
  }
  return base.length <= 44 ? base : base.slice(0, 43) + '…'
}

export function extractToolTarget(explanation: string, toolName?: string): string {
  const raw = explanation.trim()
  if (!raw) return ''

  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  for (const line of lines) {
    const match = /\b(?:file_path|path)\s*:\s*([^·\n]+)/i.exec(line)
    if (match?.[1]) {
      const shortPath = formatShortPath(match[1])
      if (shortPath && shortPath !== toolName) return shortPath
    }
  }

  for (const line of lines) {
    if (line.startsWith('Estou usando a ferramenta')) continue
    if (line.startsWith('/') || /^~\/|^\.\.?\//.test(line) || /\/[^\s/]+\.[a-z0-9]+$/i.test(line)) {
      const shortPath = formatShortPath(line)
      if (shortPath && shortPath !== toolName) return shortPath
    }
  }

  const meaningful = lines.filter((line) => !line.startsWith('Estou usando a ferramenta'))
  const candidate = (meaningful[0] ?? lines[0] ?? '').replace(/^Detalhes:\s*/i, '').trim()
  if (!candidate || candidate === toolName) return ''
  return candidate.length <= 48 ? candidate : candidate.slice(0, 47) + '…'
}

function StatusIcon({ status }: { status: ToolMessage['status'] }): JSX.Element {
  switch (status) {
    case 'awaiting':
      return <ShieldAlert size={14} />
    case 'running':
      return <Loader2 size={14} className="spin" />
    case 'ok':
      return <CheckCircle2 size={14} />
    case 'error':
      return <XCircle size={14} />
    case 'denied':
      return <Ban size={14} />
  }
}

const PREVIEW_LINES = 80

function clip(text: string): string[] {
  const lines = text.split('\n')
  return lines.length > PREVIEW_LINES ? [...lines.slice(0, PREVIEW_LINES), `… (+${lines.length - PREVIEW_LINES} linhas)`] : lines
}

/** O que vai mudar: diff do arquivo ou o comando exato. */
function PermissionPreviewView({ preview }: { preview: PermissionPreview }): JSX.Element {
  if (preview.kind === 'command') {
    return (
      <pre className="perm-preview perm-command">
        <span className="perm-prompt">$ </span>
        {preview.command}
      </pre>
    )
  }
  return (
    <div className="perm-preview perm-diff">
      {preview.path && <div className="perm-diff-path">{preview.path}</div>}
      <pre>
        {preview.before &&
          clip(preview.before).map((line, i) => (
            <div key={`b${i}`} className="diff-del">
              - {line}
            </div>
          ))}
        {clip(preview.after).map((line, i) => (
          <div key={`a${i}`} className="diff-add">
            + {line}
          </div>
        ))}
      </pre>
    </div>
  )
}

export function ToolCallCard({
  message,
  onRespond
}: {
  message: ToolMessage
  onRespond: (permissionId: string, decision: PermissionDecision, edited?: string) => void
}): JSX.Element {
  // colapsado por padrão: mostra só o comando. Abre sozinho ao pedir permissão.
  const [open, setOpen] = useState(message.status === 'awaiting')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  // o cartão pode já estar na tela quando o agente pede a permissão
  useEffect(() => {
    if (message.status === 'awaiting') setOpen(true)
  }, [message.status])

  const respond = (decision: PermissionDecision, edited?: string): void => {
    if (message.permissionId) onRespond(message.permissionId, decision, edited)
    setEditing(false)
  }
  const command = message.preview?.kind === 'command' ? message.preview.command : ''

  const target = extractToolTarget(message.explanation, message.toolName)

  return (
    <div className={`tool-card ${message.status}`}>
      <button
        type="button"
        className="tool-card-header"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={open ? 'Recolher detalhes' : 'Ver o que foi feito'}
      >
        <ChevronRight size={14} className={`caret ${open ? 'open' : ''}`} />
        <span className={`tool-icon ${message.status}`}>
          <StatusIcon status={message.status} />
        </span>
        <span className="tool-name">{message.toolName}</span>
        {target && (
          <span className="tool-target" title={target}>
            {target}
          </span>
        )}
        <span className="tool-server">{message.serverName}</span>
        <span className={`tool-status ${message.status}`}>{STATUS_LABEL[message.status]}</span>
      </button>

      {open && (message.explanation || message.summary || (message.status === 'awaiting' && message.preview)) && (
        <div className="tool-card-body">
          {message.explanation && <p className="tool-explanation">{message.explanation}</p>}
          {message.status === 'awaiting' && message.preview && !editing && (
            <PermissionPreviewView preview={message.preview} />
          )}
          {message.summary && <p className="tool-summary">{message.summary}</p>}
        </div>
      )}

      {message.status === 'awaiting' && editing && (
        <div className="perm-edit">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.min(8, Math.max(2, draft.split('\n').length))}
            spellCheck={false}
            autoFocus
            aria-label="Comando a executar"
          />
          <div className="permission-actions">
            <button type="button" className="perm-allow" disabled={!draft.trim()} onClick={() => respond('allow', draft)}>
              <Check size={13} /> Aprovar editado
            </button>
            <button type="button" className="perm-deny" onClick={() => setEditing(false)}>
              <X size={13} /> Cancelar
            </button>
          </div>
        </div>
      )}

      {message.status === 'awaiting' && !editing && (
        <div className="permission-actions">
          <button type="button" className="perm-allow" onClick={() => respond('allow')}>
            <Check size={13} /> Aprovar
          </button>
          <button type="button" className="perm-always" onClick={() => respond('allow-always')}>
            <CheckCheck size={13} /> Sempre permitir
          </button>
          {message.editable && (
            <button
              type="button"
              className="perm-edit-btn"
              onClick={() => {
                setDraft(command)
                setEditing(true)
              }}
            >
              <Pencil size={13} /> Editar
            </button>
          )}
          <button type="button" className="perm-deny" onClick={() => respond('deny')}>
            <X size={13} /> Recusar
          </button>
        </div>
      )}
    </div>
  )
}

export function ToolActivityGroup({ tools }: { tools: ToolMessage[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const running = tools.filter((t) => t.status === 'running')
  const failed = tools.filter((t) => t.status === 'error' || t.status === 'denied')
  const isRunning = running.length > 0

  const allReads = tools.every((t) => isFileReadTool(t.toolName))
  const allCommands = tools.every((t) => isCommandTool(t.toolName))
  const allCreates = tools.every((t) => isFileCreateTool(t.toolName))
  const allEdits = tools.every((t) => isFileEditTool(t.toolName))
  const allWrites = tools.every((t) => isFileCreateTool(t.toolName) || isFileEditTool(t.toolName))
  const allSearches = tools.every((t) => isSearchTool(t.toolName))

  let summaryLabel = ''
  let inlineTarget = ''

  if (tools.length === 1) {
    const only = tools[0]
    const target = extractToolTarget(only.explanation, only.toolName)
    const norm = normalizeToolName(only.toolName)
    if (allReads) {
      summaryLabel = isRunning ? 'Lendo arquivo…' : target ? 'Leu' : 'Leu 1 arquivo'
    } else if (allCommands) {
      summaryLabel = isRunning ? 'Rodando comando…' : 'Rodou comando'
    } else if (allCreates) {
      summaryLabel = isRunning ? 'Criando arquivo…' : target ? 'Criou' : 'Criou 1 arquivo'
    } else if (allEdits) {
      if (norm === 'apagar arquivo' || norm === 'delete') {
        summaryLabel = isRunning ? 'Apagando arquivo…' : target ? 'Apagou' : 'Apagou 1 arquivo'
      } else if (norm === 'mover arquivo' || norm === 'move' || norm === 'move_file') {
        summaryLabel = isRunning ? 'Movendo arquivo…' : target ? 'Moveu' : 'Moveu 1 arquivo'
      } else {
        summaryLabel = isRunning ? 'Editando arquivo…' : target ? 'Editou' : 'Editou 1 arquivo'
      }
    } else {
      summaryLabel = isRunning ? `${only.toolName}…` : only.toolName
    }
    inlineTarget = target
  } else {
    const n = tools.length
    if (allReads) {
      summaryLabel = isRunning ? `Lendo ${n} arquivos…` : `Leu ${n} arquivos`
    } else if (allCommands) {
      summaryLabel = isRunning ? `Rodando ${n} comandos…` : `Rodou ${n} comandos`
    } else if (allCreates) {
      summaryLabel = isRunning ? `Criando ${n} arquivos…` : `Criou ${n} arquivos`
    } else if (allWrites) {
      summaryLabel = isRunning ? `Editando ${n} arquivos…` : `Editou ${n} arquivos`
    } else if (allSearches) {
      summaryLabel = isRunning ? `Fazendo ${n} buscas…` : `Fez ${n} buscas`
    } else {
      summaryLabel = isRunning ? `Executando ${n} ações…` : `Executou ${n} ações`
    }
    if (isRunning) {
      const active = running[running.length - 1]
      inlineTarget = extractToolTarget(active.explanation, active.toolName)
    }
  }

  const groupIcon = isRunning ? (
    <Loader2 size={13} className="spin" />
  ) : allReads ? (
    <FileText size={13} />
  ) : allCommands ? (
    <Terminal size={13} />
  ) : allCreates || allEdits || allWrites ? (
    <Pencil size={13} />
  ) : allSearches ? (
    <Search size={13} />
  ) : (
    <Wrench size={13} />
  )

  return (
    <div className="tool-group">
      <button
        type="button"
        className="tool-group-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={open ? 'Recolher ações' : 'Ver detalhes das ações'}
      >
        <ChevronRight size={13} className={`caret ${open ? 'open' : ''}`} />
        <span className="tool-group-icon">{groupIcon}</span>
        <span className="tool-group-label">{summaryLabel}</span>
        {inlineTarget && (
          <span className="tool-group-target" title={inlineTarget}>
            {inlineTarget}
          </span>
        )}
        {failed.length > 0 && (
          <span className="tool-group-fail">
            · {failed.length === 1 ? '1 falhou' : `${failed.length} falharam`}
          </span>
        )}
      </button>

      {open && (
        <div className="tool-group-list">
          {tools.map((tool) => {
            const target = extractToolTarget(tool.explanation, tool.toolName)
            const hasDetails = Boolean(tool.explanation || tool.summary)
            const isExpanded = expandedId === tool.id
            return (
              <div key={tool.id} className="tool-group-item">
                <button
                  type="button"
                  className="tool-group-item-btn"
                  onClick={() => {
                    if (hasDetails) setExpandedId((cur) => (cur === tool.id ? null : tool.id))
                  }}
                  aria-expanded={hasDetails ? isExpanded : undefined}
                >
                  <span className={`tool-icon ${tool.status}`}>
                    <StatusIcon status={tool.status} />
                  </span>
                  <span className="tool-group-item-name">{tool.toolName}</span>
                  {target && (
                    <span className="tool-group-target" title={target}>
                      {target}
                    </span>
                  )}
                  {tool.status !== 'ok' && (
                    <span className={`tool-status ${tool.status}`}>{STATUS_LABEL[tool.status]}</span>
                  )}
                </button>
                {isExpanded && hasDetails && (
                  <div className="tool-group-item-detail">
                    {tool.explanation && <p>{tool.explanation}</p>}
                    {tool.summary && <p className="tool-summary">{tool.summary}</p>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
