import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { colors } from '../theme'

/** Avisos curtos no topo (erros do host, falhas locais). Toque para fechar. */
export function Toasts() {
  const store = useRemoteStore()
  const toasts = useRemote((s) => s.toasts)
  const insets = useSafeAreaInsets()
  if (toasts.length === 0) return null
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8 }]}>
      {toasts.map((toast) => (
        <Pressable key={toast.id} onPress={() => store.dismissToast(toast.id)} style={styles.toast}>
          <Text style={styles.text}>{toast.message}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12, gap: 8, zIndex: 100 },
  toast: {
    backgroundColor: '#2a1418',
    borderColor: 'rgba(248,113,113,0.5)',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6
  },
  text: { color: colors.text, fontSize: 14 }
})
