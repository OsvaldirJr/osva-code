import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from '../theme/ThemeContext'
import { BackIcon } from './Icons'

/** Cabeçalho de tela empilhada: voltar, título e ações à direita. */
export function ScreenHeader({
  title,
  subtitle,
  onBack,
  right
}: {
  title: string
  subtitle?: string
  onBack: () => void
  right?: ReactNode
}) {
  const { palette } = useTheme()
  return (
    <View style={[styles.wrap, { backgroundColor: palette.panel, borderBottomColor: palette.border }]}>
      <Pressable
        onPress={onBack}
        hitSlop={10}
        style={({ pressed }) => [
          styles.back,
          { backgroundColor: palette.panelAlt, borderColor: palette.border },
          pressed && styles.pressed
        ]}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
      >
        <BackIcon color={palette.text} size={18} />
      </Pressable>
      <View style={styles.titles}>
        <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: palette.muted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  back: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center'
  },
  pressed: { opacity: 0.72 },
  titles: { flex: 1 },
  title: { fontSize: 16.5, fontWeight: '700', letterSpacing: -0.25 },
  subtitle: { fontSize: 12.5, marginTop: 1 }
})
