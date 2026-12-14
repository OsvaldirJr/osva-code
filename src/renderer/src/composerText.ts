// Texto do campo de mensagem guardado fora do estado do App: digitar só re-renderiza o próprio
// campo. Quem precisa de algo derivado do texto (está vazio? é um comando "/"?) lê com
// useTextSelector e só re-renderiza quando esse valor muda, não a cada tecla.

import { useSyncExternalStore } from 'react'

export type TextUpdate = string | ((previous: string) => string)

export interface TextStore {
  get: () => string
  set: (next: TextUpdate) => void
  subscribe: (listener: () => void) => () => void
}

export function createTextStore(initial = ''): TextStore {
  let text = initial
  const listeners = new Set<() => void>()
  return {
    get: () => text,
    set: (next) => {
      const value = typeof next === 'function' ? next(text) : next
      if (value === text) return
      text = value
      for (const listener of listeners) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

/** Valor derivado do texto. Devolva um primitivo: o componente só re-renderiza quando ele muda. */
export function useTextSelector<T extends string | number | boolean | null>(
  store: TextStore,
  select: (text: string) => T
): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()))
}
