// Sessão compartilhada só leitura na janela: estado vindo do main (useSyncExternalStore) e o
// envio da conversa compartilhada, no máximo a cada 250 ms.

import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { TeamWatchState } from '../../shared/teamWatch'
import type { Conversation } from './App'
import { toRemoteMessage } from './remoteMirror'

const PUBLISH_INTERVAL_MS = 250

let snapshot: TeamWatchState = { host: null, viewer: null }
const listeners = new Set<() => void>()
let started = false

function set(next: TeamWatchState): void {
  snapshot = next
  for (const listener of listeners) listener()
}

function start(): void {
  if (started) return
  started = true
  window.api.onTeamWatchState(set)
  void window.api.teamWatchGetState().then(set)
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): TeamWatchState {
  start()
  return snapshot
}

export function useTeamWatch(): TeamWatchState {
  return useSyncExternalStore(subscribe, getSnapshot)
}

/** Abre a aba de quem assiste e fecha o que estiver por cima (ex.: Configurações). */
export const TEAM_WATCH_OPEN_EVENT = 'osva:team-watch-open'

export async function watchPeer(code: string): Promise<void> {
  await window.api.teamWatchWatch(code)
  window.dispatchEvent(new CustomEvent(TEAM_WATCH_OPEN_EVENT))
}

/** Enquanto uma conversa está compartilhada, manda as mudanças dela ao main (efeito externo). */
export function useTeamWatchPublisher(conversations: Conversation[], running: Record<string, string>): void {
  const { host } = useTeamWatch()
  const conversationId = host?.conversationId ?? null
  const conversation = conversationId ? conversations.find((item) => item.id === conversationId) : undefined
  const isRunning = conversationId ? Boolean(running[conversationId]) : false
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const last = useRef(0)
  const latest = useRef<{ conversation: Conversation | undefined; running: boolean }>({ conversation: undefined, running: false })
  latest.current = { conversation, running: isRunning }

  useEffect(() => {
    if (!conversationId || !conversation) return
    if (timer.current) return
    const send = (): void => {
      timer.current = null
      last.current = Date.now()
      const { conversation: current, running: nowRunning } = latest.current
      if (!current) return
      void window.api.teamWatchPublish({
        conversationId: current.id,
        title: current.title,
        workItem: current.workItem ?? null,
        running: nowRunning,
        messages: current.messages.map(toRemoteMessage)
      })
    }
    timer.current = setTimeout(send, Math.max(0, last.current + PUBLISH_INTERVAL_MS - Date.now()))
  }, [conversationId, conversation, isRunning])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    },
    []
  )
}
