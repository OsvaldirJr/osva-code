import { useEffect, useState } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useHosts, useHostsStore, useRemoteState } from '../connection/RemoteContext'
import type { RemoteStore } from '../connection/RemoteStore'
import { colors, radius } from '../theme'
import { Button } from './Button'
import { CONNECTION_LABEL, dotColor } from './connectionStatus'

/** Folha com os computadores pareados: toque para trocar. */
export function HostSwitcher({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const hosts = useHostsStore()
  const { hosts: list, active } = useHosts()
  const insets = useSafeAreaInsets()
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
    >
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Fechar" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 12 }]}>
        <Text style={styles.title}>Computadores</Text>
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          {list.map((store) => (
            <HostRow
              key={store.id}
              store={store}
              selected={store === active}
              onPress={() => {
                onClose()
                hosts.select(store)
              }}
            />
          ))}
        </ScrollView>
        <Button
          label="Parear outro computador"
          variant="secondary"
          onPress={() => {
            onClose()
            hosts.setAdding(true)
          }}
        />
      </View>
    </Modal>
  )
}

function HostRow({ store, selected, onPress }: { store: RemoteStore; selected: boolean; onPress: () => void }) {
  const { connection, latencyMs, sessions } = useRemoteState(store)
  const online = connection === 'online'
  const running = sessions.filter((session) => session.running).length
  const waiting = online && sessions.some((session) => session.awaitingPermission)
  const parts = [online && latencyMs !== null ? `Online · ${latencyMs} ms` : CONNECTION_LABEL[connection]]
  if (online && running > 0) parts.push(running === 1 ? '1 respondendo' : `${running} respondendo`)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.row, selected && styles.rowSelected, pressed && styles.rowPressed]}
    >
      <View style={[styles.dot, { backgroundColor: dotColor(connection) }]} />
      <View style={styles.rowText}>
        <Text style={styles.name} numberOfLines={1}>
          {store.name}
        </Text>
        <Text style={styles.detail} numberOfLines={1}>
          {parts.join(' · ')}
        </Text>
        {waiting ? <Text style={styles.waiting}>Aguardando aprovação</Text> : null}
      </View>
      {selected ? <Text style={styles.current}>Na tela</Text> : null}
    </Pressable>
  )
}

/** Algum computador fora da tela tem ferramenta esperando aprovação. */
export function useOtherHostWaiting(): boolean {
  const { hosts, active } = useHosts()
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    const others = hosts.filter((store) => store !== active)
    const update = (): void =>
      setWaiting(
        others.some((store) => {
          const { connection, sessions } = store.getSnapshot()
          return connection === 'online' && sessions.some((session) => session.awaitingPermission)
        })
      )
    update()
    const offs = others.map((store) => store.subscribe(update))
    return () => offs.forEach((off) => off())
  }, [hosts, active])
  return waiting
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: 16,
    paddingTop: 18,
    gap: 12
  },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', marginLeft: 4 },
  list: { flexGrow: 0, maxHeight: 380 },
  listContent: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt
  },
  rowSelected: { borderColor: colors.accentBorder, backgroundColor: colors.accentSoft },
  rowPressed: { backgroundColor: colors.surfaceElevated },
  dot: { width: 9, height: 9, borderRadius: 5 },
  rowText: { flex: 1, gap: 2 },
  name: { color: colors.text, fontSize: 15.5, fontWeight: '600' },
  detail: { color: colors.muted, fontSize: 12.5 },
  waiting: { color: colors.warning, fontSize: 12.5, fontWeight: '600' },
  current: { color: colors.accent, fontSize: 12, fontWeight: '600' }
})
