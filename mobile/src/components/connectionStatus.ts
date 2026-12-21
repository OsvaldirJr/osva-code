import type { ConnectionState } from '../connection/RemoteConnection'
import { colors } from '../theme'

export const CONNECTION_LABEL: Record<ConnectionState, string> = {
  idle: 'Desconectado',
  connecting: 'Conectando…',
  online: 'Online',
  offline: 'Offline',
  paused: 'Pausado'
}

export function dotColor(state: ConnectionState): string {
  if (state === 'online') return colors.online
  if (state === 'connecting') return colors.connecting
  if (state === 'paused') return colors.warning
  return colors.offline
}
