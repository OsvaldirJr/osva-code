import { Children, isValidElement, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AppWindow, Check, ChevronRight, Copy, FileCode2, Lightbulb } from 'lucide-react'
import type { UiMessage } from '../App'
import { artifactFromMessage, type ArtifactDraft } from '../artifacts'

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

/**
 * Só redesenha quando a mensagem (ou as opções) muda. Sem isso cada tecla no
 * campo do chat refazia o markdown de todas as mensagens da conversa.
 */
export const MessageView = memo(MessageViewBase)

function MessageViewBase({
  message,
  collapseCode,
  onSimplify,
  onOpenArtifact
}: {
  message: ChatBubble
  /** No DevMode o código da resposta fica recolhido, como uma alteração. */
  collapseCode?: boolean
  onSimplify: (messageId: string, content: string) => void
  onOpenArtifact: (artifact: ArtifactDraft) => void
}): JSX.Element {
  const [userCopied, copyUser] = useCopyFeedback()
  const [assistantCopied, copyAssistant] = useCopyFeedback()

  if (message.kind === 'user') {
    const attachmentAt = message.content.search(/(?:^|\n)--- (Arquivo anexado|Pasta anexada|Artefato ativo)/)
    const spoken = (attachmentAt >= 0 ? message.content.slice(0, attachmentAt) : message.content)
      .replace(/^\[Imagem anexada:.*\]$/gm, '')
      .trim()
    const attached = attachmentAt >= 0 ? message.content.slice(attachmentAt).trim() : ''
    return (
      <div className="row user">
        <button
          type="button"
          className={`copy-user-btn ${userCopied ? 'copied' : ''}`}
          title={userCopied ? 'Copiado' : 'Copiar texto'}
          aria-label={userCopied ? 'Copiado' : 'Copiar texto'}
          onClick={() => copyUser(message.content)}
        >
          {userCopied ? <Check size={13} /> : <Copy size={13} />}
        </button>
        <div className="bubble user-bubble">
          {message.images && message.images.length > 0 && (
            <div className="user-images">
              {message.images.map((image, index) => (
                <img key={index} src={image.dataUrl} alt="" />
              ))}
            </div>
          )}
          {spoken}
          {attached && (
            <details className="user-attachment">
              <summary>Conteúdo anexado</summary>
              <pre>{attached}</pre>
            </details>
          )}
        </div>
      </div>
    )
  }

  const showSimplified = message.simplified !== undefined
  const artifact = artifactFromMessage(message.id, message.content)

  return (
    <div className="row assistant">
      <div className="bubble assistant-bubble">
        <MarkdownText text={message.content} collapseCode={collapseCode} />
        {message.streaming && <span className="cursor" aria-hidden="true" />}

        {showSimplified && (
          <div className="simplified">
            <div className="simplified-title">
              <Lightbulb size={14} /> Em palavras simples
            </div>
            <MarkdownText text={message.simplified ?? ''} collapseCode={collapseCode} />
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

function MarkdownText({ text, collapseCode }: { text: string; collapseCode?: boolean }): JSX.Element {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: collapseCode ? CollapsedCode : CodeBlock,
          table: ({ children }) => (
            <div className="md-table-wrap">
              <table>{children}</table>
            </div>
          ),
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          )
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

function CodeBlock({ children }: { children?: ReactNode }): JSX.Element {
  const [copied, copy] = useCopyFeedback()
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
          title="Copiar código"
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
          title="Copiar código"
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
