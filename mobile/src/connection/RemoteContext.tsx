import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'
import type { HostsState, HostsStore } from './HostsStore'
import type { RemoteState, RemoteStore } from './RemoteStore'

const HostsContext = createContext<HostsStore | null>(null)
const StoreContext = createContext<RemoteStore | null>(null)

/** Todos os computadores pareados. */
export function HostsProvider({ store, children }: { store: HostsStore; children: ReactNode }) {
  return <HostsContext.Provider value={store}>{children}</HostsContext.Provider>
}

/** O computador das telas de dentro: elas falam sempre com ele, mesmo se o da tela mudar. */
export function RemoteProvider({ store, children }: { store: RemoteStore; children: ReactNode }) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

export function useHostsStore(): HostsStore {
  const store = useContext(HostsContext)
  if (!store) throw new Error('HostsProvider ausente')
  return store
}

export function useHosts(): HostsState {
  const store = useHostsStore()
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

export function useRemoteStore(): RemoteStore {
  const store = useContext(StoreContext)
  if (!store) throw new Error('RemoteProvider ausente')
  return store
}

/** Estado de um computador específico (ex.: cada linha do seletor). */
export function useRemoteState(store: RemoteStore): RemoteState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

/** Estado inteiro (ou um pedaço dele) do computador destas telas. */
export function useRemote<T = RemoteState>(select?: (state: RemoteState) => T): T {
  const snapshot = useRemoteState(useRemoteStore())
  return select ? select(snapshot) : (snapshot as unknown as T)
}
