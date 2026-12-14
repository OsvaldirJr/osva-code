// Mantém uma lista de mensagens grudada no fim enquanto o usuário não rolar para cima.
// Acompanhar só "chegou mensagem nova" não basta: imagens, blocos de código, cartões de
// ferramenta e o rodapé mudam de altura depois de renderizar, e a tela parava no meio.
// Aqui um ResizeObserver acompanha o conteúdo e rola de novo a cada mudança de altura.

import { useCallback, useEffect, useMemo, useRef, type MutableRefObject, type UIEvent } from 'react'

/** Distância do fim (px) que ainda conta como "no fim". */
const NEAR_BOTTOM = 72

export interface StickToBottom {
  /** Ref de callback para o contêiner que rola. */
  ref: (element: HTMLDivElement | null) => void
  onScroll: (event: UIEvent<HTMLDivElement>) => void
  /** true = acompanhar o fim. Pôr true antes de enviar uma mensagem faz a tela seguir a resposta. */
  stickRef: MutableRefObject<boolean>
  /** Rola até o fim agora, se estiver acompanhando. */
  follow: () => void
}

/** `resetKey` (ex.: id da conversa): ao mudar, volta a acompanhar o fim. */
export function useStickToBottom(resetKey: unknown): StickToBottom {
  const elementRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  const lastTopRef = useRef(0)
  const cleanupRef = useRef<(() => void) | null>(null)

  const follow = useCallback((): void => {
    const element = elementRef.current
    if (!element || !stickRef.current) return
    element.scrollTop = element.scrollHeight
    lastTopRef.current = element.scrollTop
  }, [])

  const ref = useCallback(
    (element: HTMLDivElement | null): void => {
      cleanupRef.current?.()
      cleanupRef.current = null
      elementRef.current = element
      if (!element) return

      const resize = new ResizeObserver(() => follow())
      resize.observe(element)
      for (const child of Array.from(element.children)) resize.observe(child)
      // filhos novos (estado vazio → lista de mensagens) também entram na observação
      const mutation = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of Array.from(record.addedNodes)) {
            if (node instanceof Element) resize.observe(node)
          }
        }
        follow()
      })
      mutation.observe(element, { childList: true })
      cleanupRef.current = () => {
        resize.disconnect()
        mutation.disconnect()
      }
      follow()
    },
    [follow]
  )

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>): void => {
    const element = event.currentTarget
    const top = element.scrollTop
    const distance = element.scrollHeight - top - element.clientHeight
    // Só larga o fim quando o usuário sobe de fato. Conteúdo crescendo não gera evento de
    // rolagem, e um evento sem subida (ajuste de layout) não pode desligar o acompanhamento.
    if (distance <= NEAR_BOTTOM) stickRef.current = true
    else if (top < lastTopRef.current - 1) stickRef.current = false
    lastTopRef.current = top
  }, [])

  useEffect(() => {
    stickRef.current = true
    follow()
  }, [resetKey, follow])

  useEffect(() => () => cleanupRef.current?.(), [])

  return useMemo(() => ({ ref, onScroll, stickRef, follow }), [ref, onScroll, follow])
}
