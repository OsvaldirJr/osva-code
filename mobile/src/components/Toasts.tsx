import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { colors, radius } from '../theme'

/** Avisos curtos no topo (erros do host, falhas locais). Toque para fechar. */
export function Toasts() {
  const store = useRemoteStore()
  const toasts = useRemote((s) => s.toasts)
  const insets = useSafeAreaInsets()
  if (toasts.length === 0) return null
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 10 }]}>
      {toasts.map((toast) => (
        <Pressable key={toast.id} onPress={() => store.dismissToast(toast.id)} style={styles.toast}>
          <View style={styles.dot} />
          <Text style={styles.text}>{toast.message}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 14, right: 14, gap: 8, zIndex: 100 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#25141a',
    borderColor: colors.dangerBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 6
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger },
  text: { flex: 1, color: colors.text, fontSize: 13.5, lineHeight: 19 }
})
