import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { ConnectionState } from '../connection/RemoteConnection'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { shortPath } from '../format'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'
import { BrandLogo } from './BrandLogo'

const LABELS: Record<ConnectionState, string> = {
  idle: 'Desconectado',
  connecting: 'Conectando…',
  online: 'Online',
  offline: 'Offline',
  paused: 'Pausado'
}

/** Barra superior com marca OsvaCode, computador conectado, pasta ativa e latência. */
export function StatusHeader() {
  const store = useRemoteStore()
  const { palette } = useTheme()
  const { host, status, connection, connectionDetail, latencyMs } = useRemote()
  const name = status?.hostName || host?.hostName || 'Computador'
  const canRetry = connection === 'offline'

  const statusColor =
    connection === 'online'
      ? palette.online
      : connection === 'connecting'
        ? palette.connecting
        : connection === 'paused'
          ? palette.warning
          : palette.offline

  const statusBg =
    connection === 'online'
      ? palette.mintSoft
      : connection === 'connecting' || connection === 'paused'
        ? palette.warningBg
        : palette.dangerBg

  const statusText =
    connection === 'online'
      ? latencyMs !== null
        ? `${latencyMs} ms`
        : 'Online'
      : canRetry
        ? 'Reconectar'
        : LABELS[connection]

  return (
    <Pressable
      onPress={canRetry ? () => store.connection.retryNow() : undefined}
      style={[styles.wrap, { backgroundColor: palette.panel, borderBottomColor: palette.border }]}
      accessibilityHint={canRetry ? 'Toque para tentar de novo' : undefined}
    >
      <View style={styles.row}>
        <BrandLogo size={32} />
        <View style={styles.info}>
          <Text style={[styles.name, { color: palette.text }]} numberOfLines={1}>
            {name}
          </Text>
          {connection !== 'online' && connectionDetail ? (
            <Text style={[styles.detail, { color: palette.offline }]} numberOfLines={1}>
              {connectionDetail}
            </Text>
          ) : status?.cwd ? (
            <Text style={[styles.cwd, { color: palette.muted }]} numberOfLines={1} ellipsizeMode="head">
              {shortPath(status.cwd)}
            </Text>
          ) : (
            <Text style={[styles.cwd, { color: palette.muted }]}>OsvaCode</Text>
          )}
        </View>
        <View style={[styles.pill, { backgroundColor: statusBg, borderColor: palette.border }]}>
          <View style={[styles.dot, { backgroundColor: statusColor }]} />
          <Text style={[styles.state, { color: statusColor }]}>{statusText}</Text>
        </View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  info: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '700', letterSpacing: -0.25 },
  cwd: { marginTop: 1, fontSize: 12, fontFamily: mono },
  detail: { marginTop: 1, fontSize: 12 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth
  },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  state: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }
})
