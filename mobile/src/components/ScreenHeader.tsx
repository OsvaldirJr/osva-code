import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, radius } from '../theme'
import { ChevronIcon } from './Icons'

/** Cabeçalho de tela empilhada: voltar, título, subtítulo e ações à direita. */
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
  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={onBack}
        hitSlop={10}
        style={({ pressed }) => [styles.back, pressed && styles.backPressed]}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
      >
        <ChevronIcon size={16} color={colors.text} direction="left" />
      </Pressable>
      <View style={styles.titles}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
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
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.bg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  back: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  backPressed: {
    backgroundColor: colors.surfaceElevated
  },
  titles: { flex: 1, gap: 1 },
  title: { color: colors.text, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  subtitle: { color: colors.muted, fontSize: 12 }
})
