// Estado da sessão ao vivo na janela: uma inscrição só no main, lida por useSyncExternalStore.

import { useSyncExternalStore } from 'react'
import type { TeamSyncState } from '../../shared/teamSync'

let snapshot: TeamSyncState = { host: null, client: null, peers: [], team: [], events: [] }
const listeners = new Set<() => void>()
let started = false

function set(next: TeamSyncState): void {
  snapshot = next
  for (const listener of listeners) listener()
}

function start(): void {
  if (started) return
  started = true
  window.api.onTeamSyncState(set)
  void window.api.teamSyncGetState().then(set)
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getTeamSyncSnapshot(): TeamSyncState {
  start()
  return snapshot
}

export function useTeamSync(): TeamSyncState {
  return useSyncExternalStore(subscribe, getTeamSyncSnapshot)
}

/** Mesma pasta? (Windows não diferencia maiúsculas e aceita as duas barras.) */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const norm = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

export function errorText(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback
  return err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || fallback
}
