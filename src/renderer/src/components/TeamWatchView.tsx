import { useEffect, useRef } from 'react'
import { Bot, Eye, User, Wrench, X } from 'lucide-react'
import type { RemoteMessage } from '../../../shared/remote'
import { useTeamWatch } from '../teamWatchStore'

const TOOL_STATUS: Record<string, string> = {
  awaiting: 'aguardando aprovação',
  running: 'rodando',
  ok: 'ok',
  error: 'erro',
  denied: 'negada'
}

function WatchMessage({ message }: { message: RemoteMessage }): JSX.Element {
  switch (message.kind) {
    case 'user':
      return (
        <div className="team-watch-msg user">
          <User size={13} />
          <div className="team-watch-msg-text">{message.content}</div>
        </div>
      )
    case 'assistant':
      return (
        <div className="team-watch-msg assistant">
          <Bot size={13} />
          <div className="team-watch-msg-text">
            {message.content}
            {message.streaming && <span className="team-watch-cursor">▍</span>}
          </div>
        </div>
      )
    case 'tool':
      return (
        <div className="team-watch-msg tool">
          <Wrench size={12} />
          <div className="team-watch-msg-text">
            <strong>{message.toolName}</strong> · {TOOL_STATUS[message.status] ?? message.status}
            {message.explanation && <div className="team-watch-dim">{message.explanation}</div>}
            {message.summary && <div className="team-watch-dim">{message.summary}</div>}
          </div>
        </div>
      )
    case 'error':
      return <div className="team-watch-msg error">{message.content}</div>
    case 'compact':
      return <div className="team-watch-msg compact">Resumo da conversa: {message.summary}</div>
    case 'agent':
      return (
        <div className="team-watch-msg tool">
          <Bot size={12} />
          <div className="team-watch-msg-text">
            <strong>{message.name}</strong> ({message.role}) · {message.status}
            {message.summary && <div className="team-watch-dim">{message.summary}</div>}
          </div>
        </div>
      )
  }
}

/**
 * Aba de quem assiste: a conversa do colega, só leitura, sem campo de mensagem. Textos sempre
 * como texto puro (nada vindo do colega vira HTML).
 */
export function TeamWatchView(): JSX.Element | null {
  const { viewer } = useTeamWatch()
  const listRef = useRef<HTMLDivElement>(null)
  const count = viewer?.messages.length ?? 0
  const last = viewer?.messages.at(-1)
  const lastLength = last && 'content' in last ? last.content.length : 0

  // acompanha o fim da conversa enquanto o texto chega
  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [count, lastLength])

  if (!viewer) return null
  const expires = new Date(viewer.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return (
    <div className="team-watch-view" role="dialog" aria-label={`Assistindo ${viewer.name}`}>
      <header className="team-watch-header">
        <Eye size={15} />
        <div className="team-watch-heading">
          <strong>Assistindo {viewer.name}</strong>
          <span className="team-watch-dim">
            {viewer.title}
            {viewer.workItem ? ` · WI ${viewer.workItem.id} · ${viewer.workItem.title}` : ''} · só leitura · vence {expires}
          </span>
        </div>
        <button type="button" className="ghost small" title="Sair da sessão" onClick={() => void window.api.teamWatchLeave()}>
          <X size={14} /> Sair
        </button>
      </header>
      <div className="team-watch-list" ref={listRef}>
        {viewer.status === 'connecting' && <p className="team-watch-dim">Conectando…</p>}
        {viewer.messages.map((message) => (
          <WatchMessage key={message.id} message={message} />
        ))}
        {viewer.running && viewer.status === 'live' && <p className="team-watch-dim">{viewer.name} está com o agente respondendo…</p>}
      </div>
      {viewer.status === 'ended' && <div className="team-watch-ended">{viewer.endedText ?? 'A sessão terminou.'}</div>}
    </div>
  )
}
