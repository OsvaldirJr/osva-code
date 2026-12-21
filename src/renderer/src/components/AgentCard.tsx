import { memo, useState } from 'react'
import { Bot, ChevronRight, Loader2, XCircle } from 'lucide-react'
import type { UiMessage } from '../App'
import { formatElapsed, useElapsedMs } from './ToolCallCard'

type AgentMessage = Extract<UiMessage, { kind: 'agent' }>

export const AgentCard = memo(AgentCardBase)

function AgentCardBase({ message }: { message: AgentMessage }): JSX.Element {
  const [open, setOpen] = useState(false)
  const statusLabel =
    message.status === 'running' ? 'trabalhando…' : message.status === 'ok' ? 'concluída' : 'parou'
  const showBody = message.status === 'running' || !!message.summary
  const elapsedMs = useElapsedMs(message.status === 'running', message.startedAt, message.endedAt)
  const elapsed = formatElapsed(elapsedMs)

  return (
    <div className={`agent-card ${message.status}`}>
      <button
        type="button"
        className="agent-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={open ? 'Recolher a etapa' : 'Ver o que esta etapa entregou'}
      >
        <ChevronRight size={13} className={`caret ${open ? 'open' : ''}`} />
        <span className={`tool-group-icon ${message.status}`}>
          {message.status === 'running' ? (
            <Loader2 size={13} className="spin" />
          ) : message.status === 'error' ? (
            <XCircle size={13} />
          ) : (
            <Bot size={13} />
          )}
        </span>
        <span className="agent-index">
          {message.index}/{message.total}
        </span>
        <span className="tool-group-label">{message.name}</span>
        {message.modelLabel && (
          <span className="tool-group-target" title={message.modelLabel}>
            {message.modelLabel}
          </span>
        )}
        <span className="tool-group-meta">
          {message.status !== 'ok' && (
            <span className={`tool-status ${message.status === 'error' ? 'error' : ''}`}>{statusLabel}</span>
          )}
          {elapsed && <span className="tool-elapsed">{elapsed}</span>}
        </span>
      </button>
      {open && showBody && (
        <div className="agent-body">
          {message.role && <p className="agent-role">{message.role}</p>}
          {message.summary && <p className="agent-summary">{message.summary}</p>}
          {message.status === 'running' && !message.summary && (
            <p className="agent-summary">Esta etapa está em andamento.</p>
          )}
        </div>
      )}
    </div>
  )
}
