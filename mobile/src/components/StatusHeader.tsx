import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import type { ConnectionState } from '../connection/RemoteConnection'
import { shortPath } from '../format'
import { colors, mono, radius } from '../theme'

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

function statusPillBg(state: ConnectionState): string {
  if (state === 'online') return colors.onlineSoft
  if (state === 'connecting' || state === 'paused') return colors.warningSoft
  return colors.dangerSoft
}

/** Barra superior com o computador, status da conexão em pill e pasta ativa. */
export function StatusHeader() {
  const store = useRemoteStore()
  const { host, status, connection, connectionDetail, latencyMs } = useRemote()
  const name = status?.hostName || host?.hostName || 'Computador'
  const canRetry = connection === 'offline'
  const dot = dotColor(connection)

  return (
    <Pressable
      onPress={canRetry ? () => store.connection.retryNow() : undefined}
      style={styles.wrap}
      accessibilityHint={canRetry ? 'Toque para tentar de novo' : undefined}
    >
      <View style={styles.row}>
        <View style={styles.brandBadge}>
          <View style={styles.brandInner} />
        </View>
        <View style={styles.titleCol}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {connection !== 'online' && connectionDetail ? (
            <Text style={styles.detail} numberOfLines={1}>
              {connectionDetail}
              {canRetry ? ' · Tentar' : ''}
            </Text>
          ) : status?.cwd ? (
            <Text style={styles.cwd} numberOfLines={1} ellipsizeMode="head">
              {shortPath(status.cwd)}
            </Text>
          ) : null}
        </View>
        <View style={[styles.statusPill, { backgroundColor: statusPillBg(connection) }]}>
          <View style={[styles.dot, { backgroundColor: dot }]} />
          <Text style={[styles.state, { color: dot }]}>
            {connection === 'online' && latencyMs !== null ? `${latencyMs} ms` : LABELS[connection]}
          </Text>
        </View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    backgroundColor: colors.bg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  brandBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  brandInner: {
    width: 12,
    height: 12,
    borderRadius: 4,
    backgroundColor: colors.accentDeep,
    transform: [{ rotate: '45deg' }]
  },
  titleCol: { flex: 1, gap: 1 },
  name: { color: colors.text, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  cwd: { color: colors.muted, fontSize: 11.5, fontFamily: mono },
  detail: { color: colors.offline, fontSize: 11.5, fontWeight: '500' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  state: { fontSize: 11.5, fontWeight: '600', fontVariant: ['tabular-nums'] }
})
