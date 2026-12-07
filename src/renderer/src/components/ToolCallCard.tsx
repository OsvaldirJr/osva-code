import { memo, useEffect, useState } from 'react'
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

export type ChatRenderItem =
  | UiMessage
  | { kind: 'tool-group'; id: string; tools: ToolMessage[] }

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

const FILE_CREATE_TOOLS = new Set(['criar arquivo', 'write', 'write_file', 'create_directory'])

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

const WEB_SEARCH_TOOLS = new Set(['pesquisar na web', 'websearch'])

const WEB_FETCH_TOOLS = new Set(['abrir página', 'webfetch'])

const LIST_TOOLS = new Set([
  'list_directory',
  'list_directory_with_sizes',
  'directory_tree',
  'list_files',
  'get_file_info'
])

const SEARCH_TOOLS = new Set([
  'procurar arquivos',
  'buscar no código',
  'pesquisar na web',
  'abrir página',
  'glob',
  'grep',
  'search_files',
  'search_in_files',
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

export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1000) return ''
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}m ${seconds}s`
}

export function useElapsedMs(active: boolean, startedAt?: number, endedAt?: number): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active || startedAt == null) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [active, startedAt])

  if (startedAt == null) return 0
  if (!active) return endedAt != null ? Math.max(0, endedAt - startedAt) : 0
  return Math.max(0, now - startedAt)
}

export function groupChatItems(messages: UiMessage[]): ChatRenderItem[] {
  const out: ChatRenderItem[] = []
  for (const msg of messages) {
    if (msg.kind === 'assistant' && !msg.content.trim() && !msg.simplified && !msg.plan) {
      continue
    }
    if (msg.kind === 'tool' && isCompactTool(msg)) {
      const prev = out[out.length - 1]
      if (prev && prev.kind === 'tool-group') {
        prev.tools.push(msg)
      } else {
        out.push({ kind: 'tool-group', id: msg.id, tools: [msg] })
      }
      continue
    }
    out.push(msg)
  }
  return out
}

export function isWaitingForModel(messages: UiMessage[], busy: boolean): boolean {
  if (!busy) return false
  const last = messages[messages.length - 1]
  if (!last) return true
  if (last.kind === 'assistant') {
    return last.streaming ? !last.content.trim() : true
  }
  if (last.kind === 'tool') {
    return last.status !== 'running' && last.status !== 'awaiting'
  }
  if (last.kind === 'agent') {
    return last.status !== 'running'
  }
  return true
}

export function ThinkingIndicator({
  label,
  startedAt,
  tone = 'default'
}: {
  label: string
  startedAt?: number
  tone?: 'default' | 'reconnecting'
}): JSX.Element {
  const elapsedMs = useElapsedMs(true, startedAt)
  const elapsed = elapsedMs >= 2000 ? formatElapsed(elapsedMs) : ''

  return (
    <div className={`thinking${tone === 'reconnecting' ? ' reconnecting' : ''}`} role="status" aria-live="polite">
      <span className="thinking-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="thinking-label">{label}</span>
      {elapsed && <span className="thinking-elapsed">{elapsed}</span>}
    </div>
  )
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

function clipTarget(value: string): string {
  const clean = value.trim()
  return clean.length <= 48 ? clean : clean.slice(0, 47) + '…'
}

function isBoilerplateLine(line: string): boolean {
  return (
    line.startsWith('Estou usando a ferramenta') ||
    line.startsWith('Vou rodar este comando') ||
    line.startsWith('Vou buscar')
  )
}

export function extractToolTarget(explanation: string, toolName?: string): string {
  const raw = explanation.trim()
  if (!raw) return ''

  const searchQuote = /Vou buscar\s+[“"']([^”"']+)[”"']/i.exec(raw)
  if (searchQuote?.[1]) {
    const candidate = clipTarget(searchQuote[1])
    if (candidate && candidate !== toolName) return candidate
  }

  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  for (const line of lines) {
    const match = /\b(?:file_path|path|command|pattern|query|url)\s*:\s*([^·\n]+)/i.exec(line)
    if (match?.[1]) {
      const key = line.slice(0, match.index + match[0].indexOf(':')).toLowerCase()
      const value = /\b(?:file_path|path)\b/.test(key) ? formatShortPath(match[1]) : clipTarget(match[1])
      if (value && value !== toolName) return value
    }
  }

  for (const line of lines) {
    if (isBoilerplateLine(line)) continue
    if (line.startsWith('/') || /^~\/|^\.\.?\//.test(line) || /\/[^\s/]+\.[a-z0-9]+$/i.test(line)) {
      const shortPath = formatShortPath(line)
      if (shortPath && shortPath !== toolName) return shortPath
    }
  }

  const meaningful = lines.filter((line) => !isBoilerplateLine(line))
  const candidate = (meaningful[0] ?? '').replace(/^Detalhes:\s*/i, '').trim()
  if (!candidate || candidate === toolName) return ''
  return clipTarget(candidate)
}

function describeToolAction(tool: ToolMessage, target: string): string {
  const norm = normalizeToolName(tool.toolName)
  const running = tool.status === 'running'
  const failed = tool.status === 'error' || tool.status === 'denied'

  if (isFileReadTool(tool.toolName)) {
    if (running) return target ? 'Lendo' : 'Lendo arquivo…'
    if (failed) return target ? 'Falha ao ler' : 'Falha ao ler arquivo'
    return target ? 'Leu' : 'Leu arquivo'
  }
  if (isCommandTool(tool.toolName)) {
    if (running) return 'Executando comando no terminal…'
    if (failed) return 'Falha no comando'
    return 'Executou comando no terminal'
  }
  if (norm === 'create_directory') {
    if (running) return target ? 'Criando pasta' : 'Criando pasta…'
    if (failed) return target ? 'Falha ao criar pasta' : 'Falha ao criar pasta'
    return target ? 'Criou pasta' : 'Criou pasta'
  }
  if (isFileCreateTool(tool.toolName)) {
    if (running) return target ? 'Criando' : 'Criando arquivo…'
    if (failed) return target ? 'Falha ao criar' : 'Falha ao criar arquivo'
    return target ? 'Criou' : 'Criou arquivo'
  }
  if (isFileEditTool(tool.toolName)) {
    if (norm === 'apagar arquivo' || norm === 'delete') {
      if (running) return target ? 'Apagando' : 'Apagando arquivo…'
      if (failed) return target ? 'Falha ao apagar' : 'Falha ao apagar arquivo'
      return target ? 'Apagou' : 'Apagou arquivo'
    }
    if (norm === 'mover arquivo' || norm === 'move' || norm === 'move_file') {
      if (running) return target ? 'Movendo' : 'Movendo arquivo…'
      if (failed) return target ? 'Falha ao mover' : 'Falha ao mover arquivo'
      return target ? 'Moveu' : 'Moveu arquivo'
    }
    if (running) return target ? 'Editando' : 'Editando arquivo…'
    if (failed) return target ? 'Falha ao editar' : 'Falha ao editar arquivo'
    return target ? 'Editou' : 'Editou arquivo'
  }
  if (WEB_SEARCH_TOOLS.has(norm)) {
    if (running) return 'Pesquisando na web…'
    if (failed) return 'Falha na busca web'
    return 'Pesquisou na web'
  }
  if (WEB_FETCH_TOOLS.has(norm)) {
    if (running) return 'Abrindo página…'
    if (failed) return 'Falha ao abrir página'
    return 'Abriu página'
  }
  if (LIST_TOOLS.has(norm)) {
    if (running) return 'Listando arquivos…'
    if (failed) return 'Falha ao listar arquivos'
    return 'Listou arquivos'
  }
  if (norm === 'buscar no código' || norm === 'grep' || norm === 'search_in_files') {
    if (running) return 'Buscando no código…'
    if (failed) return 'Falha na busca'
    return 'Buscou no código'
  }
  if (isSearchTool(tool.toolName)) {
    if (running) return 'Procurando arquivos…'
    if (failed) return 'Falha ao procurar arquivos'
    return 'Procurou arquivos'
  }
  if (norm === 'design_canvas') {
    if (running) return 'Atualizando canvas…'
    if (failed) return 'Falha no canvas'
    return 'Atualizou canvas'
  }
  if (running) return `Executando ${tool.toolName}…`
  if (failed) return `Falha em ${tool.toolName}`
  return tool.toolName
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

export const ToolCallCard = memo(ToolCallCardBase)

function ToolCallCardBase({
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
  const elapsedMs = useElapsedMs(message.status === 'running', message.startedAt, message.endedAt)
  const elapsed = formatElapsed(elapsedMs)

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
        <span className="tool-card-meta">
          {elapsed && <span className="tool-elapsed">{elapsed}</span>}
          <span className={`tool-status ${message.status}`}>{STATUS_LABEL[message.status]}</span>
        </span>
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

function ToolGroupItemRow({
  tool,
  expanded,
  onToggle
}: {
  tool: ToolMessage
  expanded: boolean
  onToggle: () => void
}): JSX.Element {
  const target = extractToolTarget(tool.explanation, tool.toolName)
  const label = describeToolAction(tool, target)
  const hasDetails = Boolean(tool.explanation || tool.summary)
  const isError = tool.status === 'error' || tool.status === 'denied'
  const elapsedMs = useElapsedMs(tool.status === 'running', tool.startedAt, tool.endedAt)
  const elapsed = formatElapsed(elapsedMs)

  return (
    <div className={`tool-group-item ${tool.status}`}>
      <button
        type="button"
        className={`tool-group-item-btn ${tool.status}`}
        onClick={() => {
          if (hasDetails) onToggle()
        }}
        aria-expanded={hasDetails ? expanded : undefined}
        title={hasDetails ? (expanded ? 'Recolher detalhes' : 'Ver detalhes') : undefined}
      >
        <span className={`tool-icon ${tool.status}`}>
          <StatusIcon status={tool.status} />
        </span>
        <span className="tool-group-item-name">{label}</span>
        {target && (
          <span className="tool-group-target" title={target}>
            {target}
          </span>
        )}
        <span className="tool-group-item-meta">
          {elapsed && <span className="tool-elapsed">{elapsed}</span>}
          {isError && <span className={`tool-status ${tool.status}`}>{STATUS_LABEL[tool.status]}</span>}
          {hasDetails && <ChevronRight size={12} className={`caret ${expanded ? 'open' : ''}`} />}
        </span>
      </button>
      {expanded && hasDetails && (
        <div className={`tool-group-item-detail${isError ? ' error' : ''}`}>
          {tool.explanation && <p>{tool.explanation}</p>}
          {tool.summary && <p className="tool-summary">{tool.summary}</p>}
        </div>
      )}
    </div>
  )
}

/** groupChatItems monta um array novo a cada render: compara as ferramentas uma a uma. */
function sameTools(a: { tools: ToolMessage[] }, b: { tools: ToolMessage[] }): boolean {
  return a.tools.length === b.tools.length && a.tools.every((tool, index) => tool === b.tools[index])
}

export const ToolActivityGroup = memo(ToolActivityGroupBase, sameTools)

function ToolActivityGroupBase({ tools }: { tools: ToolMessage[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const running = tools.filter((t) => t.status === 'running')
  const failed = tools.filter((t) => t.status === 'error' || t.status === 'denied')
  const isRunning = running.length > 0
  const hasError = failed.length > 0
  const groupStatus: 'running' | 'error' | 'ok' = isRunning ? 'running' : hasError ? 'error' : 'ok'
  const doneCount = tools.length - running.length

  const startedCandidates = tools.map((t) => t.startedAt).filter((v): v is number => typeof v === 'number')
  const endedCandidates = tools.map((t) => t.endedAt).filter((v): v is number => typeof v === 'number')
  const groupStartedAt = startedCandidates.length ? Math.min(...startedCandidates) : undefined
  const groupEndedAt = !isRunning && endedCandidates.length ? Math.max(...endedCandidates) : undefined
  const groupElapsedMs = useElapsedMs(isRunning, groupStartedAt, groupEndedAt)
  const groupElapsed = formatElapsed(groupElapsedMs)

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
    summaryLabel = describeToolAction(only, target)
    inlineTarget = target
  } else {
    const n = tools.length
    if (allReads) {
      summaryLabel = isRunning ? `Lendo ${n} arquivos…` : `Leu ${n} arquivos`
    } else if (allCommands) {
      summaryLabel = isRunning ? `Executando ${n} comandos…` : `Executou ${n} comandos`
    } else if (allCreates) {
      summaryLabel = isRunning ? `Criando ${n} arquivos…` : `Criou ${n} arquivos`
    } else if (allWrites) {
      summaryLabel = isRunning ? `Editando ${n} arquivos…` : `Editou ${n} arquivos`
    } else if (allSearches) {
      summaryLabel = isRunning ? `Fazendo ${n} buscas…` : `Fez ${n} buscas`
    } else {
      summaryLabel = isRunning ? `Executando ${n} tarefas…` : `${n} tarefas concluídas`
    }
    if (isRunning) {
      const active = running[running.length - 1]
      inlineTarget = extractToolTarget(active.explanation, active.toolName) || active.toolName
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
    <div className={`tool-group ${groupStatus}${open ? ' open' : ''}`}>
      <button
        type="button"
        className="tool-group-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={open ? 'Recolher detalhes' : 'Ver detalhes das tarefas'}
      >
        <ChevronRight size={13} className={`caret ${open ? 'open' : ''}`} />
        <span className={`tool-group-icon ${groupStatus}`}>{groupIcon}</span>
        <span className="tool-group-label">{summaryLabel}</span>
        {inlineTarget && (
          <span className="tool-group-target" title={inlineTarget}>
            {inlineTarget}
          </span>
        )}
        <span className="tool-group-meta">
          {isRunning && tools.length > 1 && (
            <span className="tool-group-progress">
              {doneCount}/{tools.length}
            </span>
          )}
          {failed.length > 0 && (
            <span className="tool-group-fail">
              · {failed.length === 1 ? '1 falhou' : `${failed.length} falharam`}
            </span>
          )}
          {groupElapsed && <span className="tool-elapsed">{groupElapsed}</span>}
        </span>
      </button>

      {open && tools.length === 1 && (
        <div
          className={`tool-group-single-detail${
            tools[0].status === 'error' || tools[0].status === 'denied' ? ' error' : ''
          }`}
        >
          {tools[0].explanation && <p>{tools[0].explanation}</p>}
          {tools[0].summary && <p className="tool-summary">{tools[0].summary}</p>}
          {!tools[0].explanation && !tools[0].summary && (
            <p className="tool-summary">Sem detalhes adicionais.</p>
          )}
        </div>
      )}

      {open && tools.length > 1 && (
        <div className="tool-group-list">
          {tools.map((tool) => (
            <ToolGroupItemRow
              key={tool.id}
              tool={tool}
              expanded={expandedId === tool.id}
              onToggle={() => setExpandedId((cur) => (cur === tool.id ? null : tool.id))}
            />
          ))}
        </div>
      )}
    </div>
  )
}
