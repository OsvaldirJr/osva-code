import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../theme/ThemeContext'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'

interface Props {
  label: string
  onPress: () => void
  variant?: Variant
  disabled?: boolean
  loading?: boolean
  small?: boolean
  style?: StyleProp<ViewStyle>
}

export function Button({ label, onPress, variant = 'primary', disabled, loading, small, style }: Props) {
  const { palette } = useTheme()
  const off = disabled || loading

  const containerStyle =
    variant === 'primary'
      ? { backgroundColor: palette.accentDeep, borderColor: 'transparent' }
      : variant === 'secondary'
        ? { backgroundColor: palette.panelAlt, borderColor: palette.borderStrong }
        : variant === 'danger'
          ? { backgroundColor: palette.dangerBg, borderColor: palette.dangerBorder }
          : { backgroundColor: 'transparent', borderColor: 'transparent' }

  const textColor =
    variant === 'primary' ? palette.onAccent : variant === 'danger' ? palette.danger : palette.text

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.base,
        small && styles.small,
        containerStyle,
        pressed && !off && styles.pressed,
        off && styles.disabled,
        style
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <Text style={[styles.label, small && styles.labelSmall, { color: textColor }]}>{label}</Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1
  },
  small: { minHeight: 36, paddingHorizontal: 12, borderRadius: 10 },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.45 },
  label: { fontSize: 15, fontWeight: '600', letterSpacing: -0.1 },
  labelSmall: { fontSize: 13 }
})
