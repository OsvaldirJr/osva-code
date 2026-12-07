import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { ArrowLeftRight, ArrowUp, ChevronDown, Folder, Square, X } from 'lucide-react'
import type { CliAgentId, PermissionDecision, PermissionMode } from '../../../shared/types'
import type { ArtifactDraft } from '../artifacts'
import type { Conversation } from '../App'
import { AgentCard } from './AgentCard'
import { ErrorBubble } from './ErrorBubble'
import { IntegratedTerminal } from './IntegratedTerminal'
import { MessageView } from './MessageView'
import { ToolActivityGroup, ToolCallCard, ThinkingIndicator, groupChatItems, isWaitingForModel } from './ToolCallCard'
import { AutoModeBadge, PermissionModeSelect } from './PermissionModeSelect'
import { PlanApproval } from './PlanApproval'

export type PaneStatus = 'idle' | 'running' | 'awaiting' | 'done' | 'error'

const STATUS_LABEL: Record<PaneStatus, string> = {
  idle: 'Pronto',
  running: 'Rodando',
  awaiting: 'Aguardando aprovação',
  done: 'Concluído',
  error: 'Erro'
}

/** Situação de uma conversa para o selo do painel. */
export function paneStatus(conversation: Conversation | null, running: boolean): PaneStatus {
  if (!conversation) return 'idle'
  const messages = conversation.messages
  if (running) {
    return messages.some((m) => m.kind === 'tool' && m.status === 'awaiting') ? 'awaiting' : 'running'
  }
  const last = messages[messages.length - 1]
  if (!last) return 'idle'
  if (last.kind === 'error') return 'error'
  return 'done'
}

export function PaneStatusBadge({ status }: { status: PaneStatus }): JSX.Element {
  return (
    <span className={`pane-status pane-status-${status}`} role="status" aria-label={`Situação: ${STATUS_LABEL[status]}`}>
      <span className="pane-status-dot" />
      {STATUS_LABEL[status]}
    </span>
  )
}

function folderName(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path
}

export interface SplitPaneProps {
  conversation: Conversation | null
  /** Conversas que podem abrir neste painel. */
  choices: Conversation[]
  status: PaneStatus
  running: boolean
  runningSince?: number
  compacting: boolean
  resuming: boolean
  focused: boolean
  /** Tem pasta (ou é uma conversa antiga de chat): pode conversar. */
  ready: boolean
  /** Conversa com pasta: código recolhido e escolha entre editar e propor. */
  isDev: boolean
  renderCompact: (message: Extract<Conversation['messages'][number], { kind: 'compact' }>) => ReactNode
  input: string
  onInput: (value: string) => void
  mode: PermissionMode
  onMode: (mode: PermissionMode) => void
  modelValue: string
  modelLabel: string
  modelOptions: ReactNode
  onModel: (value: string) => void
  effortOptions: { id: string; label: string }[]
  effort: string | null
  onEffort: (value: string) => void
  composerRef: RefObject<HTMLTextAreaElement>
  style?: CSSProperties
  onFocus: () => void
  onPick: (id: string) => void
  onSwap: () => void
  onClose: () => void
  onSend: () => void
  onStop: () => void
  onRetry: () => void
  onRespondPermission: (permissionId: string, decision: PermissionDecision, edited?: string) => void
  onSimplify: (messageId: string, content: string) => void
  onOpenArtifact: (draft: ArtifactDraft) => void
  onLogin: (agent: CliAgentId) => void
  /** Modo sugerido para executar um plano aprovado. */
  planMode: PermissionMode
  onApprovePlan: (mode: PermissionMode) => void
}

/** Painel direito do modo dividido: outra conversa, com o próprio histórico, modelo e geração. */
export function SplitPane(props: SplitPaneProps): JSX.Element {
  const { conversation, status, running, runningSince, focused, input } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const messages = conversation?.messages ?? []
  const last = messages[messages.length - 1]
  const lastSig = last
    ? last.kind === 'assistant'
      ? `${last.id}:${last.content.length}:${last.streaming}:${last.simplified?.length ?? 0}`
      : last.kind === 'tool' || last.kind === 'agent'
        ? `${last.id}:${last.status}`
        : last.id
    : ''

  const ready = !!conversation && props.ready
  const isShell = conversation?.cliTarget === 'shell'
  const waitingModel = isWaitingForModel(messages, running)

  useEffect(() => {
    stickToBottomRef.current = true
  }, [conversation?.id])

  useEffect(() => {
    if (!stickToBottomRef.current) return
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [conversation?.id, messages.length, lastSig, waitingModel, props.compacting, props.resuming])

  return (
    <section
      className={`split-pane${focused ? ' pane-focused' : ''}`}
      style={props.style}
      aria-label="Painel direito"
      onMouseDownCapture={props.onFocus}
      onFocusCapture={props.onFocus}
    >
      <header className="split-pane-header">
        <label className="split-pane-picker" title="Escolher a sessão deste painel">
          <span className="split-pane-title">{conversation?.title ?? 'Escolha uma sessão'}</span>
          <ChevronDown size={14} />
          <select value={conversation?.id ?? ''} onChange={(e) => e.target.value && props.onPick(e.target.value)}>
            <option value="" disabled>
              Escolha uma sessão
            </option>
            {props.choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.folder ? `${item.title} — ${folderName(item.folder)}` : item.title}
              </option>
            ))}
          </select>
        </label>
        {conversation?.folder && (
          <span className="split-pane-folder" title={conversation.folder}>
            <Folder size={12} /> {folderName(conversation.folder)}
          </span>
        )}
        {conversation && <PaneStatusBadge status={status} />}
        <div className="split-pane-actions">
          <button type="button" className="split-icon-btn" title="Trocar os painéis de lado (⌘⇧\)" onClick={props.onSwap} disabled={!conversation}>
            <ArrowLeftRight size={14} />
          </button>
          <button type="button" className="split-icon-btn" title="Fechar este painel" onClick={props.onClose}>
            <X size={14} />
          </button>
        </div>
      </header>

      {!conversation ? (
        <div className="split-pane-empty">
          <p>Escolha a sessão que fica deste lado.</p>
          <div className="split-pane-list">
            {props.choices.slice(0, 8).map((item) => (
              <button key={item.id} type="button" onClick={() => props.onPick(item.id)}>
                <span className="split-pane-list-title">{item.title}</span>
                {item.folder && <span className="split-pane-list-folder">{folderName(item.folder)}</span>}
              </button>
            ))}
            {props.choices.length === 0 && <p className="hint">Crie outra conversa no menu lateral para abrir aqui.</p>}
          </div>
        </div>
      ) : isShell ? (
        <div className="chat-terminal-stage split-terminal">
          <IntegratedTerminal
            conversationKey={conversation.id}
            folder={conversation.folder ?? null}
            target="shell"
            onTargetChange={() => {}}
          />
        </div>
      ) : (
        <>
          <div
            className="chat split-chat"
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget
              stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 72
            }}
          >
            {messages.length === 0 && !waitingModel && !props.compacting && !props.resuming && (
              <div className="empty-state">
                <p>
                  {ready
                    ? 'Sessão pronta. Escreva abaixo — ela roda junto com o outro painel.'
                    : 'Esta conversa precisa de uma pasta. Defina no painel esquerdo.'}
                </p>
              </div>
            )}
            {(messages.length > 0 || waitingModel || props.compacting || props.resuming) && (
              <div className="chat-thread">
                {groupChatItems(messages).map((m) => {
                  switch (m.kind) {
                    case 'tool-group':
                      return <ToolActivityGroup key={m.id} tools={m.tools} />
                    case 'tool':
                      return <ToolCallCard key={m.id} message={m} onRespond={props.onRespondPermission} />
                    case 'agent':
                      return <AgentCard key={m.id} message={m} />
                    case 'compact':
                      return <div key={m.id}>{props.renderCompact(m)}</div>
                    case 'error':
                      return (
                        <ErrorBubble
                          key={m.id}
                          message={m.content}
                          resumable={m.resumable}
                          onLogin={m.loginAgent ? () => props.onLogin(m.loginAgent!) : undefined}
                          canRetry={!running}
                          onRetry={props.onRetry}
                        />
                      )
                    default:
                      return (
                        <Fragment key={m.id}>
                          <MessageView
                            message={m}
                            collapseCode={props.isDev}
                            onSimplify={props.onSimplify}
                            onOpenArtifact={props.onOpenArtifact}
                          />
                          {m.kind === 'assistant' && m.plan && !m.streaming && m === messages[messages.length - 1] && (
                            <PlanApproval defaultMode={props.planMode} disabled={running} onApprove={props.onApprovePlan} />
                          )}
                        </Fragment>
                      )
                  }
                })}
                {waitingModel && <ThinkingIndicator label="Pensando…" startedAt={runningSince} />}
                {props.compacting && <ThinkingIndicator label="Compactando o contexto…" startedAt={runningSince} />}
                {props.resuming && (
                  <ThinkingIndicator label="Conexão caiu — retomando automaticamente…" tone="reconnecting" />
                )}
              </div>
            )}
          </div>

          <footer className="composer-area split-composer">
            <div className="composer">
              <textarea
                ref={props.composerRef}
                value={input}
                disabled={!ready}
                rows={1}
                placeholder={ready ? 'Mensagem para este painel' : 'Defina a pasta desta conversa'}
                onChange={(e) => props.onInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    props.onSend()
                  }
                }}
              />
              <div className="composer-right">
                <label className="composer-model" title={props.modelLabel}>
                  <span>{props.modelLabel}</span>
                  <ChevronDown size={14} />
                  <select value={props.modelValue} onChange={(e) => props.onModel(e.target.value)} disabled={running}>
                    {props.modelOptions}
                  </select>
                </label>
                {props.effortOptions.length > 0 && (
                  <label className="composer-model" title="Esforço do raciocínio">
                    <span>{props.effortOptions.find((item) => item.id === props.effort)?.label ?? 'Esforço padrão'}</span>
                    <ChevronDown size={14} />
                    <select value={props.effort ?? ''} onChange={(e) => props.onEffort(e.target.value)} disabled={running}>
                      <option value="">Padrão do CLI</option>
                      {props.effortOptions.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {running ? (
                  <button type="button" className="composer-icon-btn stop-ready" title="Parar" onClick={props.onStop}>
                    <Square size={12} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`composer-icon-btn ${input.trim() ? 'send-ready' : ''}`}
                    title="Enviar"
                    onClick={props.onSend}
                    disabled={!ready || !input.trim()}
                  >
                    <ArrowUp size={16} />
                  </button>
                )}
              </div>
            </div>
            {props.isDev && (
              <div className="composer-meta">
                <div className="composer-meta-left">
                  <PermissionModeSelect mode={props.mode} onChange={props.onMode} />
                  {props.mode === 'auto' && <AutoModeBadge onClick={() => props.onMode('ask')} />}
                </div>
              </div>
            )}
          </footer>
        </>
      )}
    </section>
  )
}
