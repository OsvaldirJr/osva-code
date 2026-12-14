// O navegador interno é uma view nativa do Electron desenhada por cima da página:
// nenhum z-index do CSS passa à frente dela. Cartões e menus flutuantes que podem
// cair sobre o painel do navegador usam useCoverBrowser(aberto) para escondê-lo
// enquanto estiverem abertos.

import { useEffect, useSyncExternalStore } from 'react'

let openCount = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Esconde o navegador interno enquanto `open` for true. */
export function useCoverBrowser(open: boolean): void {
  useEffect(() => {
    if (!open) return
    openCount += 1
    emit()
    return () => {
      openCount -= 1
      emit()
    }
  }, [open])
}

/** true quando algum cartão flutuante pediu para esconder o navegador. */
export function useBrowserCovered(): boolean {
  return useSyncExternalStore(subscribe, () => openCount > 0)
}
