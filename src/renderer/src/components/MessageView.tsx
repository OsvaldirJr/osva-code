import { Children, createContext, isValidElement, memo, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Element } from 'hast'
import { AppWindow, Check, ChevronRight, Copy, CornerDownRight, FileCode2, Lightbulb, Pencil, Reply, RotateCcw, Split } from 'lucide-react'
import type { UiMessage } from '../App'
import {
  artifactFromMessage,
  draftFromFence,
  type ArtifactDraft
} from '../artifacts'
import { isPreviewFence, parseInfo } from '../../../shared/artifactView'
import { ArtifactInline, ArtifactPending } from './ArtifactInline'
import { splitQuote } from '../replySuggestions'

type ChatBubble = Extract<UiMessage, { kind: 'user' | 'assistant' }>

function useCopyFeedback(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text)
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopied(false), 1500)
  }

  return [copied, copy]
}

const IMAGE_MARKER = /^\[Imagem anexada:.*\]$/gm

/** Separa o que o usuário escreveu dos marcadores de imagem e do conteúdo anexado. */
function splitUserContent(content: string): { spoken: string; markers: string[]; attached: string } {
  const attachmentAt = content.search(/(?:^|\n)--- (Arquivo anexado|Pasta anexada|Artefato ativo)/)
  const head = attachmentAt >= 0 ? content.slice(0, attachmentAt) : content
  return {
    spoken: head.replace(IMAGE_MARKER, '').trim(),
    markers: head.match(IMAGE_MARKER) ?? [],
    attached: attachmentAt >= 0 ? content.slice(attachmentAt).trim() : ''
  }
}

interface UserActions {
  /** A conversa está gerando: reexecutar e editar ficam bloqueados. */
  busy?: boolean
  onFork?: (messageId: string) => void
  onRerun?: (messageId: string) => void
  onEdit?: (messageId: string, content: string) => void
}

/**
 * Só redesenha quando a mensagem (ou as opções) muda. Sem isso cada tecla no
 * campo do chat refazia o markdown de todas as mensagens da conversa.
 */
export const MessageView = memo(MessageViewBase)

function MessageViewBase({
  message,
  collapseCode,
  onSimplify,
  onOpenArtifact,
  onReply,
  ...userActions
}: {
  message: ChatBubble
  /** No DevMode o código da resposta fica recolhido, como uma alteração. */
  collapseCode?: boolean
  onSimplify: (messageId: string, content: string) => void
  onOpenArtifact: (artifact: ArtifactDraft) => void
  /** Responder a esta resposta (ou ao trecho selecionado nela). */
  onReply?: (messageId: string, excerpt: string) => void
} & UserActions): JSX.Element {
  const [assistantCopied, copyAssistant] = useCopyFeedback()
  const bubbleRef = useRef<HTMLDivElement>(null)

  if (message.kind === 'user') return <UserMessage message={message} {...userActions} />

  const showSimplified = message.simplified !== undefined
  const artifact = artifactFromMessage(message.id, message.content)

  /** Usa o trecho selecionado dentro desta resposta; sem seleção, a resposta toda. */
  const reply = (): void => {
    if (!onReply) return
    const selection = window.getSelection()
    const bubble = bubbleRef.current
    let excerpt = ''
    if (selection && !selection.isCollapsed && bubble && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0)
      if (bubble.contains(range.commonAncestorContainer)) excerpt = selection.toString().trim()
    }
    onReply(message.id, excerpt || message.content)
  }

  return (
    <div className="row assistant" data-message-id={message.id}>
      <div className="bubble assistant-bubble" ref={bubbleRef}>
        <MarkdownText
          text={message.content}
          collapseCode={collapseCode}
          writing={message.streaming}
          messageId={message.id}
          onOpenArtifact={onOpenArtifact}
        />
        {message.streaming && <span className="cursor" aria-hidden="true" />}

        {showSimplified && (
          <div className="simplified">
            <div className="simplified-title">
              <Lightbulb size={14} /> Em palavras simples
            </div>
            <MarkdownText text={message.simplified ?? ''} collapseCode={collapseCode} writing={message.simplifying} />
            {message.simplifying && <span className="cursor" aria-hidden="true" />}
          </div>
        )}

        {!message.streaming && message.content.trim() && (
          <div className="message-actions">
            <button
              type="button"
              className={`msg-action-btn ${assistantCopied ? 'copied' : ''}`}
              onClick={() => copyAssistant(message.content)}
              title="Copiar resposta completa"
            >
              {assistantCopied ? <Check size={13} /> : <Copy size={13} />}
              {assistantCopied ? 'Copiado' : 'Copiar'}
            </button>
            {onReply && (
              <button
                type="button"
                className="msg-action-btn"
                // mantém a seleção de texto viva até o clique
                onMouseDown={(event) => event.preventDefault()}
                onClick={reply}
                title="Responder a esta resposta. Selecione um trecho antes para citar só ele."
              >
                <Reply size={13} /> Responder
              </button>
            )}
            {artifact && (
              <button
                type="button"
                className="msg-action-btn accent"
                onClick={() => onOpenArtifact(artifact)}
                title="Abre este bloco no painel de artefatos"
              >
                <AppWindow size={13} /> Artefato
              </button>
            )}
            {!showSimplified && (
              <button
                type="button"
                className="msg-action-btn"
                onClick={() => onSimplify(message.id, message.content)}
                title="Reescreve esta resposta em linguagem simples, para quem não é técnico"
              >
                <Lightbulb size={13} /> Simplificar
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function UserMessage({
  message,
  busy,
  onFork,
  onRerun,
  onEdit
}: { message: Extract<ChatBubble, { kind: 'user' }> } & UserActions): JSX.Element {
  const [copied, copy] = useCopyFeedback()
  const [draft, setDraft] = useState<string | null>(null)
  const { spoken: rawSpoken, markers, attached } = splitUserContent(message.content)
  const { quote, rest: spoken } = splitQuote(rawSpoken)
  const editing = draft !== null

  const saveEdit = (): void => {
    if (draft === null || !onEdit) return
    const text = draft.trim()
    if (!text && markers.length === 0 && !attached) return
    setDraft(null)
    const quoted = quote ? `${quote.split('\n').map((line) => `> ${line}`).join('\n')}\n\n${text}` : text
    const head = [quoted, ...markers].filter(Boolean).join('\n')
    onEdit(message.id, attached ? `${head}\n\n${attached}` : head)
  }

  return (
    <div className={`row user ${editing ? 'editing' : ''}`}>
      <div className={`bubble user-bubble ${editing ? 'is-editing' : ''}`}>
        {message.images && message.images.length > 0 && (
          <div className="user-images">
            {message.images.map((image, index) => (
              <img key={index} src={image.dataUrl} alt="" />
            ))}
          </div>
        )}
        {editing ? (
          <div className="user-edit">
            <textarea
              className="user-edit-input"
              value={draft}
              autoFocus
              rows={Math.min(12, Math.max(2, draft.split('\n').length))}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setDraft(null)
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  saveEdit()
                }
              }}
            />
            <div className="user-edit-actions">
              <button type="button" className="msg-action-btn" onClick={() => setDraft(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="msg-action-btn accent"
                disabled={busy}
                onClick={saveEdit}
                title="Descarta o que veio depois desta mensagem e envia o texto novo"
              >
                Enviar
              </button>
            </div>
          </div>
        ) : (
          <>
            {quote && (
              <div className="user-quote" title={quote}>
                <CornerDownRight size={12} />
                <span>{quote}</span>
              </div>
            )}
            {spoken}
          </>
        )}
        {attached && (
          <details className="user-attachment">
            <summary>Conteúdo anexado</summary>
            <pre>{attached}</pre>
          </details>
        )}
      </div>
      {!editing && (
        <div className="user-actions">
          {onFork && (
            <button
              type="button"
              className="user-action-btn"
              title="Fork: abre uma conversa nova a partir deste ponto"
              aria-label="Fazer fork a partir deste ponto"
              onClick={() => onFork(message.id)}
            >
              <Split size={14} />
            </button>
          )}
          {onRerun && (
            <button
              type="button"
              className="user-action-btn"
              title="Reexecutar: descarta o que veio depois e envia esta mensagem de novo"
              aria-label="Reexecutar a partir desta mensagem"
              disabled={busy}
              onClick={() => onRerun(message.id)}
            >
              <RotateCcw size={14} />
            </button>
          )}
          {onEdit && (
            <button
              type="button"
              className="user-action-btn"
              title="Editar mensagem"
              aria-label="Editar mensagem"
              disabled={busy}
              onClick={() => setDraft(spoken)}
            >
              <Pencil size={14} />
            </button>
          )}
          <button
            type="button"
            className={`user-action-btn ${copied ? 'copied' : ''}`}
            title={copied ? 'Copiado' : 'Copiar texto'}
            aria-label={copied ? 'Copiado' : 'Copiar texto'}
            onClick={() => copy(spoken || message.content)}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * O texto ainda está sendo escrito: os blocos de código ficam sem copiar até
 * terminar. Vai por contexto porque quem desenha os blocos é o ReactMarkdown.
 */
const WritingContext = createContext(false)

/** O que os blocos precisam para virar prévia; ausente onde só se mostra código. */
const PreviewContext = createContext<{
  text: string
  messageId: string
  onOpenArtifact: (artifact: ArtifactDraft) => void
} | null>(null)

function MarkdownText({
  text,
  collapseCode,
  writing = false,
  messageId,
  onOpenArtifact
}: {
  text: string
  collapseCode?: boolean
  writing?: boolean
  messageId?: string
  onOpenArtifact?: (artifact: ArtifactDraft) => void
}): JSX.Element {
  return (
    <WritingContext.Provider value={writing}>
    <PreviewContext.Provider value={messageId && onOpenArtifact ? { text, messageId, onOpenArtifact } : null}>
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: collapseCode ? CollapsedPre : PlainPre,
          table: ({ children }) => (
            <div className="md-table-wrap">
              <table>{children}</table>
            </div>
          ),
          a: ({ href, children }) => {
            const web = !!href && /^https?:\/\//i.test(href)
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                title={web ? `${href}\nClique: abre no navegador interno · Botão direito: mais opções` : undefined}
                onClick={
                  web
                    ? (event) => {
                        event.preventDefault()
                        void window.api.openLink(href)
                      }
                    : undefined
                }
              >
                {children}
              </a>
            )
          }
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
    </PreviewContext.Provider>
    </WritingContext.Provider>
  )
}

interface PreProps {
  children?: ReactNode
  node?: Element
}

function PlainPre(props: PreProps): JSX.Element {
  return <PreviewOr {...props} fallback={<CodeBlock>{props.children}</CodeBlock>} />
}

function CollapsedPre(props: PreProps): JSX.Element {
  return <PreviewOr {...props} fallback={<CollapsedCode>{props.children}</CollapsedCode>} />
}

/** HTML e SVG que o chat desenha no lugar do código. O resto segue como bloco de código. */
function PreviewOr({ children, node, fallback }: PreProps & { fallback: JSX.Element }): JSX.Element {
  const preview = useContext(PreviewContext)
  const writing = useContext(WritingContext)
  const fence = fenceFromPre(children)
  const start = node?.position?.start.offset
  const end = node?.position?.end.offset
  if (!preview || !fence || start === undefined || end === undefined) return fallback

  const code = node?.children[0]
  const info = code?.type === 'element' ? (code.data as { meta?: string | null } | undefined)?.meta : null
  const meta = parseInfo(`${fence.language} ${info ?? ''}`)
  const body = fence.code.replace(/\s+$/, '')
  if (!isPreviewFence(meta, body)) return fallback

  const closed = /\n[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(preview.text.slice(start, end))
  // resposta cortada no meio: mostra o código que chegou
  if (!closed) return writing ? <ArtifactPending title={meta.title} /> : fallback
  return (
    <ArtifactInline
      draft={draftFromFence(preview.messageId, meta, body, `-${start}`)}
      onOpen={preview.onOpenArtifact}
    />
  )
}

function CodeBlock({ children }: { children?: ReactNode }): JSX.Element {
  const [copied, copy] = useCopyFeedback()
  const writing = useContext(WritingContext)
  const fence = fenceFromPre(children)
  if (!fence) return <pre>{children}</pre>
  return (
    <div className="code-block">
      <div className="code-block-header">
        <span className="code-block-lang">{fence.language}</span>
        <button
          type="button"
          className={`code-copy-btn ${copied ? 'copied' : ''}`}
          onClick={() => copy(fence.code)}
          disabled={writing}
          title={writing ? 'Aguarde terminar de escrever para copiar' : 'Copiar código'}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <pre>
        <code>{fence.code}</code>
      </pre>
    </div>
  )
}

/** Bloco de código vira uma alteração no meio do texto. O código só abre no clique. */
function CollapsedCode({ children }: { children?: ReactNode }): JSX.Element {
  const fence = fenceFromPre(children)
  if (!fence) return <pre>{children}</pre>
  return <InlineChange language={fence.language} code={fence.code} />
}

function InlineChange({ language, code }: { language: string; code: string }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [copied, copy] = useCopyFeedback()
  const writing = useContext(WritingContext)
  const cleanCode = code.replace(/\n$/, '')
  const lines = cleanCode.split('\n').length
  return (
    <div className={`inline-change ${open ? 'open' : ''}`}>
      <div className="inline-change-bar">
        <button
          type="button"
          className="inline-change-toggle"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          title={open ? 'Ocultar o código' : 'Mostrar o código'}
        >
          <ChevronRight size={14} className={`caret ${open ? 'open' : ''}`} />
          <FileCode2 size={14} className="inline-change-icon" />
          <span className="inline-change-name">{language}</span>
          <span className="inline-change-stat">+{lines} linhas</span>
        </button>
        <button
          type="button"
          className={`code-copy-btn inline-change-copy ${copied ? 'copied' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            copy(cleanCode)
          }}
          disabled={writing}
          title={writing ? 'Aguarde terminar de escrever para copiar' : 'Copiar código'}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      {open && (
        <pre>
          <code>{cleanCode}</code>
        </pre>
      )}
    </div>
  )
}

function fenceFromPre(children: ReactNode): { language: string; code: string } | null {
  const codeNode = Children.toArray(children).find(
    (node) => isValidElement(node) && node.type === 'code'
  )
  if (!isValidElement(codeNode)) return null
  const props = codeNode.props as { className?: string; children?: ReactNode }
  const code = textOf(props.children).replace(/\n$/, '')
  if (!code.trim()) return null
  const language = props.className?.replace(/^language-/, '').trim() || 'código'
  return { language, code }
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children)
  return ''
}
