import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { useTheme } from '../theme/ThemeContext'

/** Avisos curtos no topo (erros do host, falhas locais). Toque para fechar. */
export function Toasts() {
  const store = useRemoteStore()
  const { palette } = useTheme()
  const toasts = useRemote((s) => s.toasts)
  const insets = useSafeAreaInsets()
  if (toasts.length === 0) return null

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8 }]}>
      {toasts.map((toast) => (
        <Pressable
          key={toast.id}
          onPress={() => store.dismissToast(toast.id)}
          style={[
            styles.toast,
            {
              backgroundColor: palette.popover,
              borderColor: palette.dangerBorder,
              borderLeftColor: palette.danger
            }
          ]}
        >
          <Text style={[styles.text, { color: palette.text }]}>{toast.message}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 14, right: 14, gap: 8, zIndex: 100 },
  toast: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8
  },
  text: { fontSize: 14, lineHeight: 19, fontWeight: '500' }
})
