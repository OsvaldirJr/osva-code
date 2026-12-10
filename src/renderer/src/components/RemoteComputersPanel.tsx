// Seção "Computadores": este OsvaCode acessa outro OsvaCode desktop, como o app do celular faz.
// A conexão e a criptografia ficam no processo principal (src/main/remoteClient.ts);
// aqui só aparecem o estado e os pedidos.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import {
  ArrowLeft,
  Globe,
  Link2,
  Monitor,
  Plus,
  RotateCw,
  Send,
  Square,
  TerminalSquare,
  Trash2,
  Unplug,
  X
} from 'lucide-react'
import type {
  RemoteClientConnection,
  RemoteClientEvent,
  RemoteClientState,
  RemoteConversation,
  RemoteMessage,
  RemotePermissionDecision,
  RemoteSessionSummary,
  RemoteTerminalInfo
} from '../../../shared/remote'

const CONNECTION_LABEL: Record<RemoteClientConnection, string> = {
  idle: 'Desconectado',
  connecting: 'Conectando…',
  online: 'Conectado',
  offline: 'Sem conexão, tentando de novo',
  paused: 'Acesso pausado no outro computador'
}

const NOTICE_MS = 5_000

function shortPath(path: string | null): string {
  if (!path) return 'sem pasta'
  const parts = path.split(/[/\\]+/).filter(Boolean)
  return parts.length <= 2 ? path : `…/${parts.slice(-2).join('/')}`
}

function formatWhen(timestamp: number | null): string {
  if (!timestamp) return 'nunca'
  return new Date(timestamp).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Estado do acesso remoto vindo do processo principal. */
function useRemoteClientState(): RemoteClientState | null {
  const [state, setState] = useState<RemoteClientState | null>(null)
  useEffect(() => {
    let alive = true
    void window.api.remoteClientState().then((initial) => {
      if (alive) setState(initial)
    })
    const off = window.api.onRemoteClientState(setState)
    return () => {
      alive = false
      off()
    }
  }, [])
  return state
}

/** Assina os eventos pontuais (terminais e avisos) do outro computador. */
function useRemoteClientEvents(handler: (event: RemoteClientEvent) => void): void {
  const handlerRef = useRef(handler)
  handlerRef.current = handler
  useEffect(() => window.api.onRemoteClientEvent((event) => handlerRef.current(event)), [])
}

export function RemoteComputersPanel(): JSX.Element {
  const state = useRemoteClientState()
  const [notice, setNotice] = useState<string | null>(null)

  useRemoteClientEvents((event) => {
    if (event.type === 'notice' || (event.type === 'error' && !event.ref)) setNotice(event.message)
  })

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [notice])

  if (!state) return <div className="rc-panel rc-loading">Carregando…</div>

  const activeHost = state.hosts.find((host) => host.id === state.activeHostId) ?? null
  const connected = Boolean(activeHost) && state.connection !== 'idle'

  return (
    <div className="rc-panel">
      <HostsColumn state={state} />
      <section className="rc-main">
        {notice && (
          <div className="rc-notice" role="status">
            <span>{notice}</span>
            <button type="button" className="ghost icon" aria-label="Fechar aviso" onClick={() => setNotice(null)}>
              <X size={14} />
            </button>
          </div>
        )}
        {activeHost && connected ? (
          <ConnectedHost key={activeHost.id} hostName={activeHost.hostName} state={state} />
        ) : (
          <EmptyHelp hasHosts={state.hosts.length > 0} />
        )}
      </section>
    </div>
  )
}

function EmptyHelp({ hasHosts }: { hasHosts: boolean }): JSX.Element {
  return (
    <div className="rc-empty">
      <Monitor size={28} />
      <h2>{hasHosts ? 'Escolha um computador' : 'Acesse outro OsvaCode desktop'}</h2>
      <p>Pelo código de acesso (com relay):</p>
      <ol>
        <li>No outro computador, abra Acesso remoto e ligue “Acesso por código”.</li>
        <li>Configure aqui ao lado o mesmo endereço de relay.</li>
        <li>Digite o código (ID + token) em “Adicionar computador”.</li>
      </ol>
      <p>Ou pelo link de pareamento:</p>
      <ol>
        <li>No outro computador, ligue o acesso remoto (e o túnel, se estiver em outra rede).</li>
        <li>Clique em parear e copie o link (osvacode://pair?p=…). Ele vale 2 minutos.</li>
        <li>Cole o link em “Adicionar computador”.</li>
      </ol>
      {hasHosts && <p>Depois de pareado, é só clicar no computador para conectar.</p>}
    </div>
  )
}

function HostsColumn({ state }: { state: RemoteClientState }): JSX.Element {
  const [link, setLink] = useState('')

  const pair = (event: FormEvent): void => {
    event.preventDefault()
    const clean = link.trim()
    if (!clean) return
    void window.api.remoteClientPair(clean).then((next) => {
      if (!next.pairError) setLink('')
    })
  }

  const forget = (hostId: string, hostName: string): void => {
    if (!window.confirm(`Esquecer ${hostName}? Para acessar de novo será preciso parear outra vez.`)) return
    void window.api.remoteClientForget(hostId)
  }

  return (
    <aside className="rc-hosts">
      <h2 className="rc-title">Computadores</h2>
      {state.hosts.length === 0 && <p className="rc-dim">Nenhum computador pareado ainda.</p>}
      <ul className="rc-host-list">
        {state.hosts.map((host) => {
          const active = host.id === state.activeHostId && state.connection !== 'idle'
          return (
            <li key={host.id} className={`rc-host${active ? ' active' : ''}`}>
              <button
                type="button"
                className="rc-host-main"
                title={host.urls.join('\n')}
                onClick={() => void window.api.remoteClientConnect(host.id)}
              >
                <span className={`rc-dot rc-dot-${active ? state.connection : 'idle'}`} />
                <span className="rc-host-text">
                  <span className="rc-host-name">{host.hostName}</span>
                  <span className="rc-dim">
                    {active ? CONNECTION_LABEL[state.connection] : `Última conexão: ${formatWhen(host.lastConnectedAt)}`}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="ghost icon rc-host-forget"
                title="Esquecer este computador"
                aria-label={`Esquecer ${host.hostName}`}
                onClick={() => forget(host.id, host.hostName)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          )
        })}
      </ul>

      <form className="rc-pair" onSubmit={pair}>
        <label htmlFor="rc-pair-link" className="rc-pair-label">
          <Link2 size={13} /> Adicionar computador
        </label>
        <textarea
          id="rc-pair-link"
          value={link}
          rows={3}
          placeholder="Código de acesso (482 915 337 · K7MQ-3XZP-9TRA-B2WD) ou link osvacode://pair?p=…"
          onChange={(event) => setLink(event.target.value)}
          disabled={Boolean(state.pairingHost)}
        />
        {state.pairingHost ? (
          <div className="rc-pairing">
            <span>Pareando com {state.pairingHost}…</span>
            <button type="button" className="ghost" onClick={() => void window.api.remoteClientCancelPairing()}>
              Cancelar
            </button>
          </div>
        ) : (
          <button type="submit" className="primary" disabled={!link.trim()}>
            Parear
          </button>
        )}
        {state.pairError && <p className="rc-error">{state.pairError}</p>}
      </form>

      <RelayField key={state.relayUrl} saved={state.relayUrl} />
    </aside>
  )
}

/** Endereço do relay usado para parear e conectar por código. */
function RelayField({ saved }: { saved: string }): JSX.Element {
  const [url, setUrl] = useState(saved)
  const dirty = url.trim() !== saved

  const save = (event: FormEvent): void => {
    event.preventDefault()
    void window.api.remoteClientSetRelay(url.trim())
  }

  return (
    <form className="rc-pair" onSubmit={save}>
      <label htmlFor="rc-relay-url" className="rc-pair-label">
        <Globe size={13} /> Servidor relay
      </label>
      <input
        id="rc-relay-url"
        className="rc-relay-input"
        value={url}
        placeholder="relay.osvacode.tech (padrão)"
        onChange={(event) => setUrl(event.target.value)}
      />
      {dirty && (
        <button type="submit" className="primary">
          Salvar relay
        </button>
      )}
      <p className="rc-dim">Usado só pelo código de acesso; vazio usa o relay padrão (relay.osvacode.tech). Aqui não precisa do código da assinatura. O link de pareamento funciona sem este campo.</p>
    </form>
  )
}

function ConnectedHost({ hostName, state }: { hostName: string; state: RemoteClientState }): JSX.Element {
  const [tab, setTab] = useState<'conversas' | 'terminais'>('conversas')
  const online = state.connection === 'online'

  return (
    <div className="rc-host-view">
      <header className="rc-header">
        <div className="rc-header-text">
          <h2>{hostName}</h2>
          <span className="rc-dim">
            <span className={`rc-dot rc-dot-${state.connection}`} /> {CONNECTION_LABEL[state.connection]}
            {state.detail ? ` · ${state.detail}` : ''}
            {online && state.latencyMs !== null ? ` · ${state.latencyMs} ms` : ''}
            {state.status ? ` · OsvaCode ${state.status.appVersion}` : ''}
          </span>
        </div>
        <div className="rc-header-actions">
          {(state.connection === 'offline' || state.connection === 'paused') && (
            <button type="button" className="ghost" onClick={() => void window.api.remoteClientRetry()}>
              <RotateCw size={14} /> Tentar agora
            </button>
          )}
          <button type="button" className="ghost" onClick={() => void window.api.remoteClientDisconnect()}>
            <Unplug size={14} /> Desconectar
          </button>
        </div>
      </header>
      <nav className="rc-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'conversas'}
          className={tab === 'conversas' ? 'active' : ''}
          onClick={() => setTab('conversas')}
        >
          Conversas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'terminais'}
          className={tab === 'terminais' ? 'active' : ''}
          onClick={() => setTab('terminais')}
        >
          Terminais
        </button>
      </nav>
      {tab === 'conversas' ? (
        <ConversationsTab state={state} />
      ) : (
        <TerminalsTab terminals={state.terminals} online={online} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Conversas
// ---------------------------------------------------------------------------

function ConversationsTab({ state }: { state: RemoteClientState }): JSX.Element {
  const [openId, setOpenId] = useState<string | null>(null)

  const open = (id: string | null): void => {
    setOpenId(id)
    void window.api.remoteClientSend({ type: 'subscribe', conversationId: id })
  }

  useEffect(() => {
    // sair da tela para de receber as mensagens da conversa
    return () => {
      void window.api.remoteClientSend({ type: 'subscribe', conversationId: null })
    }
  }, [])

  const summary = openId ? state.sessions.find((item) => item.id === openId) ?? null : null
  if (openId) {
    const conversation = state.conversation?.id === openId ? state.conversation : null
    return (
      <ConversationView
        summary={summary}
        conversation={conversation}
        online={state.connection === 'online'}
        onBack={() => open(null)}
      />
    )
  }
  return <SessionList sessions={state.sessions} onOpen={open} />
}

function SessionList({
  sessions,
  onOpen
}: {
  sessions: RemoteSessionSummary[]
  onOpen: (id: string) => void
}): JSX.Element {
  if (sessions.length === 0) return <p className="rc-dim rc-pad">Nenhuma conversa aberta no outro computador.</p>
  return (
    <ul className="rc-sessions">
      {sessions.map((session) => (
        <li key={session.id}>
          <button type="button" className="rc-session" onClick={() => onOpen(session.id)}>
            <span className="rc-session-top">
              {session.running && <span className="generating-dot" />}
              <span className="rc-session-title">{session.title}</span>
              {session.awaitingPermission && <span className="rc-badge rc-badge-warn">Aguardando aprovação</span>}
            </span>
            <span className="rc-dim">
              {session.agentLabel} · {shortPath(session.folder)} · {formatWhen(session.updatedAt)}
            </span>
            {session.preview && <span className="rc-session-preview">{session.preview}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

function ConversationView({
  summary,
  conversation,
  online,
  onBack
}: {
  summary: RemoteSessionSummary | null
  conversation: RemoteConversation | null
  online: boolean
  onBack: () => void
}): JSX.Element {
  const [draft, setDraft] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const running = Boolean(conversation?.running ?? summary?.running)
  const messages = conversation?.messages ?? []

  useEffect(() => {
    const element = scrollRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [messages])

  const send = (): void => {
    const text = draft.trim()
    if (!text || !conversation || running || !online) return
    void window.api.remoteClientSend({ type: 'prompt', conversationId: conversation.id, text }).then((sent) => {
      if (sent) setDraft('')
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    }
  }

  return (
    <div className="rc-conversation">
      <div className="rc-conversation-head">
        <button type="button" className="ghost" onClick={onBack}>
          <ArrowLeft size={14} /> Conversas
        </button>
        <span className="rc-conversation-title">{conversation?.title ?? summary?.title ?? 'Conversa'}</span>
        <span className="rc-dim">{conversation?.agentLabel ?? summary?.agentLabel}</span>
      </div>
      <div className="rc-messages" ref={scrollRef}>
        {!conversation && <p className="rc-dim rc-pad">Carregando a conversa…</p>}
        {conversation && conversation.truncated > 0 && (
          <p className="rc-dim rc-pad">{conversation.truncated} mensagens antigas não aparecem aqui.</p>
        )}
        {messages.map((message) => (
          <RemoteMessageItem key={message.id} message={message} />
        ))}
      </div>
      <div className="rc-composer">
        <textarea
          value={draft}
          rows={2}
          placeholder={
            !online ? 'Sem conexão com o outro computador' : running ? 'Respondendo… pare para mandar outra mensagem' : 'Mensagem para o outro computador'
          }
          disabled={!online || !conversation}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {running ? (
          <button
            type="button"
            className="ghost"
            disabled={!online || !conversation}
            onClick={() => conversation && void window.api.remoteClientSend({ type: 'abort', conversationId: conversation.id })}
          >
            <Square size={14} /> Parar
          </button>
        ) : (
          <button type="button" className="primary" disabled={!online || !conversation || !draft.trim()} onClick={send}>
            <Send size={14} /> Enviar
          </button>
        )}
      </div>
    </div>
  )
}

const TOOL_STATUS_LABEL: Record<Extract<RemoteMessage, { kind: 'tool' }>['status'], string> = {
  awaiting: 'aguardando aprovação',
  running: 'rodando',
  ok: 'concluída',
  error: 'erro',
  denied: 'negada'
}

function RemoteMessageItem({ message }: { message: RemoteMessage }): JSX.Element {
  switch (message.kind) {
    case 'user':
      return (
        <div className="row user">
          <div className="bubble user-bubble">
            {message.content}
            {message.images > 0 && <span className="rc-dim"> · {message.images} imagem(ns)</span>}
          </div>
        </div>
      )
    case 'assistant':
      return (
        <div className="row assistant">
          <div className="bubble assistant-bubble">
            <div className="markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content || (message.streaming ? '…' : '')}</ReactMarkdown>
            </div>
          </div>
        </div>
      )
    case 'tool':
      return <RemoteToolItem message={message} />
    case 'error':
      return <p className="rc-error rc-pad">{message.content}</p>
    case 'compact':
      return <p className="rc-dim rc-pad">Contexto compactado.</p>
    case 'agent':
      return (
        <p className="rc-dim rc-pad">
          {message.name} ({message.role}): {message.status === 'running' ? 'trabalhando…' : message.summary || message.status}
        </p>
      )
  }
}

function RemoteToolItem({ message }: { message: Extract<RemoteMessage, { kind: 'tool' }> }): JSX.Element {
  const decide = (decision: RemotePermissionDecision): void => {
    if (!message.permissionId) return
    void window.api.remoteClientSend({ type: 'permission', permissionId: message.permissionId, decision })
  }
  return (
    <div className={`rc-tool rc-tool-${message.status}`}>
      <div className="rc-tool-line">
        <TerminalSquare size={13} />
        <strong>{message.toolName}</strong>
        <span className="rc-dim">{TOOL_STATUS_LABEL[message.status]}</span>
      </div>
      {message.explanation && <div className="rc-tool-text">{message.explanation}</div>}
      {message.summary && <div className="rc-dim rc-tool-text">{message.summary}</div>}
      {message.status === 'awaiting' && message.permissionId && (
        <div className="rc-tool-actions">
          <button type="button" className="primary" onClick={() => decide('allow')}>
            Permitir
          </button>
          <button type="button" className="ghost" onClick={() => decide('allow-always')}>
            Sempre permitir
          </button>
          <button type="button" className="ghost" onClick={() => decide('deny')}>
            Negar
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Terminais
// ---------------------------------------------------------------------------

function TerminalsTab({ terminals, online }: { terminals: RemoteTerminalInfo[]; online: boolean }): JSX.Element {
  const [openId, setOpenId] = useState<string | null>(null)
  const pendingRef = useRef<string | null>(null)

  useRemoteClientEvents((event) => {
    if (event.type === 'term-opened' && event.ref === pendingRef.current) {
      pendingRef.current = null
      setOpenId(event.session.sessionId)
    }
  })

  const openShell = (): void => {
    const ref = crypto.randomUUID()
    pendingRef.current = ref
    void window.api.remoteClientSend({ type: 'term-open', ref, cols: 100, rows: 30, cwd: null })
  }

  const current = openId ? terminals.find((item) => item.sessionId === openId) ?? null : null
  if (openId) {
    return <RemoteTerminalView key={openId} sessionId={openId} info={current} onBack={() => setOpenId(null)} />
  }

  return (
    <div className="rc-terminals">
      <div className="rc-terminals-head">
        <button type="button" className="primary" disabled={!online} onClick={openShell}>
          <Plus size={14} /> Novo shell
        </button>
      </div>
      {terminals.length === 0 ? (
        <p className="rc-dim rc-pad">Nenhum terminal aberto no outro computador.</p>
      ) : (
        <ul className="rc-sessions">
          {terminals.map((terminal) => (
            <li key={terminal.sessionId}>
              <button type="button" className="rc-session" onClick={() => setOpenId(terminal.sessionId)}>
                <span className="rc-session-top">
                  <span className={`rc-dot rc-dot-${terminal.running ? 'online' : 'idle'}`} />
                  <span className="rc-session-title">{terminal.target === 'shell' ? 'Shell' : terminal.target}</span>
                  <span className="rc-dim">aberto por {terminal.owner}</span>
                </span>
                <span className="rc-dim">
                  {shortPath(terminal.cwd)} · {terminal.command}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RemoteTerminalView({
  sessionId,
  info,
  onBack
}: {
  sessionId: string
  info: RemoteTerminalInfo | null
  onBack: () => void
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = hostRef.current
    if (!element) return
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      lineHeight: 1.35,
      fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
      scrollback: 5000,
      theme: { background: '#090b12', foreground: '#eef1f6', cursor: '#3dd68c', selectionBackground: 'rgba(93, 110, 242, 0.36)' }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(element)

    const resize = (): void => {
      try {
        fit.fit()
      } catch {
        return
      }
      void window.api.remoteClientSend({ type: 'term-resize', sessionId, cols: term.cols, rows: term.rows })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    const input = term.onData((data) => {
      void window.api.remoteClientSend({ type: 'term-input', sessionId, data })
    })
    const offEvents = window.api.onRemoteClientEvent((event) => {
      if (event.type === 'term-history' && event.sessionId === sessionId) {
        term.reset()
        term.write(event.buffer)
      } else if (event.type === 'term-data' && event.sessionId === sessionId) {
        term.write(event.data)
      } else if (event.type === 'term-exit' && event.sessionId === sessionId) {
        term.write(`\r\n\x1b[2m[processo encerrado${event.code !== null ? `, código ${event.code}` : ''}]\x1b[0m\r\n`)
      }
    })
    void window.api.remoteClientSend({ type: 'term-attach', sessionId })
    resize()
    term.focus()

    return () => {
      offEvents()
      input.dispose()
      observer.disconnect()
      void window.api.remoteClientSend({ type: 'term-detach', sessionId })
      term.dispose()
    }
  }, [sessionId])

  const close = (): void => {
    if (!window.confirm('Encerrar este terminal no outro computador?')) return
    void window.api.remoteClientSend({ type: 'term-close', sessionId })
    onBack()
  }

  return (
    <div className="rc-terminal">
      <div className="rc-conversation-head">
        <button type="button" className="ghost" onClick={onBack}>
          <ArrowLeft size={14} /> Terminais
        </button>
        <span className="rc-conversation-title">{info?.target === 'shell' || !info ? 'Shell' : info.target}</span>
        <span className="rc-dim">{info ? shortPath(info.cwd) : ''}</span>
        <button type="button" className="ghost rc-terminal-close" onClick={close}>
          <X size={14} /> Encerrar
        </button>
      </div>
      <div className="rc-terminal-host" ref={hostRef} />
    </div>
  )
}
