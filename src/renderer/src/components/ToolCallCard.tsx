import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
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

const STATUS_ICON: Record<ToolMessage['status'], string> = {
  awaiting: '🔐',
  running: '⏳',
  ok: '✅',
  error: '❌',
  denied: '🚫'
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

  return (
    <div className={`tool-card ${message.status}`}>
      <button
        className="tool-card-header"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={open ? 'Recolher detalhes' : 'Ver o que foi feito'}
      >
        <ChevronRight size={14} className={`caret ${open ? 'open' : ''}`} />
        <span className="tool-icon">{STATUS_ICON[message.status]}</span>
        <span className="tool-name">{message.toolName}</span>
        <span className="tool-server">{message.serverName}</span>
        <span className={`tool-status ${message.status}`}>{STATUS_LABEL[message.status]}</span>
      </button>

      {open && (
        <>
          <p className="tool-explanation">{message.explanation}</p>
          {message.status === 'awaiting' && message.preview && !editing && (
            <PermissionPreviewView preview={message.preview} />
          )}
          {message.summary && <p className="tool-summary">{message.summary}</p>}
        </>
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
            <button className="perm-allow" disabled={!draft.trim()} onClick={() => respond('allow', draft)}>
              ✔ Aprovar editado
            </button>
            <button className="perm-deny" onClick={() => setEditing(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {message.status === 'awaiting' && !editing && (
        <div className="permission-actions">
          <button className="perm-allow" onClick={() => respond('allow')}>
            ✔ Aprovar
          </button>
          <button className="perm-always" onClick={() => respond('allow-always')}>
            ✔✔ Sempre permitir
          </button>
          {message.editable && (
            <button
              className="perm-edit-btn"
              onClick={() => {
                setDraft(command)
                setEditing(true)
              }}
            >
              ✎ Editar
            </button>
          )}
          <button className="perm-deny" onClick={() => respond('deny')}>
            ✕ Recusar
          </button>
        </div>
      )}
    </div>
  )
}
