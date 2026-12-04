import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'
import type { RemoteState, RemoteStore } from './RemoteStore'

const StoreContext = createContext<RemoteStore | null>(null)

export function RemoteProvider({ store, children }: { store: RemoteStore; children: ReactNode }) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

export function useRemoteStore(): RemoteStore {
  const store = useContext(StoreContext)
  if (!store) throw new Error('RemoteProvider ausente')
  return store
}

/** Estado inteiro (ou um pedaço dele) da conexão remota. */
export function useRemote<T = RemoteState>(select?: (state: RemoteState) => T): T {
  const store = useRemoteStore()
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return select ? select(snapshot) : (snapshot as unknown as T)
}
