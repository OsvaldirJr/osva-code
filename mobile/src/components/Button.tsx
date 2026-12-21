import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native'
import { colors, radius } from '../theme'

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
  const off = disabled || loading
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.base,
        small && styles.small,
        styles[variant],
        pressed && !off && styles.pressed,
        off && styles.disabled,
        style
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={variant === 'primary' ? colors.accentText : colors.text} />
      ) : (
        <Text
          style={[
            styles.label,
            small && styles.labelSmall,
            variant === 'primary' ? styles.labelPrimary : null,
            variant === 'danger' ? styles.labelDanger : null
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent'
  },
  small: { minHeight: 36, paddingHorizontal: 12, borderRadius: radius.sm + 2 },
  primary: { backgroundColor: colors.accentDeep },
  secondary: { backgroundColor: colors.surfaceAlt, borderColor: colors.borderStrong },
  danger: { backgroundColor: colors.dangerSoft, borderColor: colors.dangerBorder },
  ghost: { backgroundColor: 'transparent' },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.42 },
  label: { color: colors.text, fontSize: 14.5, fontWeight: '600' },
  labelSmall: { fontSize: 13 },
  labelPrimary: { color: colors.accentText },
  labelDanger: { color: colors.danger }
})
