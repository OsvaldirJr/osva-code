import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import type { ConnectionState } from '../connection/RemoteConnection'
import { shortPath } from '../format'
import { colors, mono } from '../theme'

const LABELS: Record<ConnectionState, string> = {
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

/** Barra com o computador, o estado da conexão, a latência e a pasta atual. */
export function StatusHeader() {
  const store = useRemoteStore()
  const { host, status, connection, connectionDetail, latencyMs } = useRemote()
  const name = status?.hostName || host?.hostName || 'Computador'
  const canRetry = connection === 'offline'

  return (
    <Pressable
      onPress={canRetry ? () => store.connection.retryNow() : undefined}
      style={styles.wrap}
      accessibilityHint={canRetry ? 'Toque para tentar de novo' : undefined}
    >
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: dotColor(connection) }]} />
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.state}>
          {connection === 'online' && latencyMs !== null ? `${latencyMs} ms` : LABELS[connection]}
        </Text>
      </View>
      {connection !== 'online' && connectionDetail ? (
        <Text style={styles.detail} numberOfLines={2}>
          {connectionDetail}
          {canRetry ? ' Toque para tentar agora.' : ''}
        </Text>
      ) : status?.cwd ? (
        <Text style={styles.cwd} numberOfLines={1} ellipsizeMode="head">
          {shortPath(status.cwd)}
        </Text>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.panel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  name: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' },
  state: { color: colors.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  cwd: { marginTop: 3, color: colors.muted, fontSize: 12, fontFamily: mono },
  detail: { marginTop: 3, color: colors.offline, fontSize: 12 }
})
