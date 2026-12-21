import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import type { ConnectionState } from '../connection/RemoteConnection'
import { shortPath } from '../format'
import { colors, mono, radius } from '../theme'
import { BrandLogo } from './BrandLogo'
import { CONNECTION_LABEL, dotColor } from './connectionStatus'
import { HostSwitcher, useOtherHostWaiting } from './HostSwitcher'
import { ChevronIcon } from './Icons'

function statusPillBg(state: ConnectionState): string {
  if (state === 'online') return colors.onlineSoft
  if (state === 'connecting' || state === 'paused') return colors.warningSoft
  return colors.dangerSoft
}

/** Barra superior com o computador (toque para trocar), status da conexão em pill e pasta ativa. */
export function StatusHeader() {
  const store = useRemoteStore()
  const { host, status, connection, connectionDetail, latencyMs } = useRemote()
  const name = status?.hostName || host?.hostName || 'Computador'
  const [switching, setSwitching] = useState(false)
  const otherWaiting = useOtherHostWaiting()
  const canRetry = connection === 'offline'
  const dot = dotColor(connection)

  return (
    <Pressable
      onPress={() => setSwitching(true)}
      style={styles.wrap}
      accessibilityRole="button"
      accessibilityLabel={`${name}. Trocar de computador`}
    >
      <View style={styles.row}>
        <BrandLogo size={38} />
        <View style={styles.titleCol}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>
              {name}
            </Text>
            <ChevronIcon size={13} direction="down" />
            {otherWaiting ? <View style={styles.badge} accessibilityLabel="Outro computador aguarda aprovação" /> : null}
          </View>
          {connection !== 'online' && connectionDetail ? (
            <Text style={styles.detail} numberOfLines={1}>
              {connectionDetail}
            </Text>
          ) : status?.cwd ? (
            <Text style={styles.cwd} numberOfLines={1} ellipsizeMode="head">
              {shortPath(status.cwd)}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPress={canRetry ? () => store.connection.retryNow() : () => setSwitching(true)}
          hitSlop={8}
          accessibilityHint={canRetry ? 'Toque para tentar de novo' : undefined}
          style={[styles.statusPill, { backgroundColor: statusPillBg(connection) }]}
        >
          <View style={[styles.dot, { backgroundColor: dot }]} />
          <Text style={[styles.state, { color: dot }]}>
            {connection === 'online' && latencyMs !== null ? `${latencyMs} ms` : canRetry ? 'Reconectar' : CONNECTION_LABEL[connection]}
          </Text>
        </Pressable>
      </View>
      <HostSwitcher visible={switching} onClose={() => setSwitching(false)} />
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
  titleCol: { flex: 1, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, color: colors.text, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  badge: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.warning },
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
