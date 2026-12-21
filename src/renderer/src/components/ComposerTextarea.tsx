import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject, type TextareaHTMLAttributes } from 'react'
import type { TextStore } from '../composerText'

interface ComposerTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  store: TextStore
  textareaRef: RefObject<HTMLTextAreaElement>
  /** Altura máxima em px antes de aparecer a barra de rolagem. */
  maxHeight: number
  onTextChange?: (text: string) => void
}

/**
 * Campo de mensagem com o texto num store próprio: cada tecla re-renderiza só este campo,
 * nunca o App inteiro (lista de mensagens, menu lateral e painel).
 */
export function ComposerTextarea({
  store,
  textareaRef,
  maxHeight,
  onTextChange,
  ...rest
}: ComposerTextareaProps): JSX.Element {
  const text = useSyncExternalStore(store.subscribe, store.get)

  // Cresce com o texto até o limite. Enquanto o texto só aumenta, basta comparar a altura do
  // conteúdo com a do campo; o "height: auto" (que relayouta o rodapé inteiro) fica só para
  // quando o texto diminui e o campo pode encolher.
  const lengthRef = useRef(text.length)
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    const shrank = text.length < lengthRef.current
    lengthRef.current = text.length
    if (!shrank && el.scrollHeight <= el.clientHeight) return
    if (shrank) el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  }, [text, maxHeight, textareaRef])

  return (
    <textarea
      {...rest}
      ref={textareaRef}
      value={text}
      onChange={(event) => {
        store.set(event.target.value)
        onTextChange?.(event.target.value)
      }}
    />
  )
}
