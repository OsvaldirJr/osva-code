import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native'
import { colors } from '../theme'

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
        <Text style={[styles.label, small && styles.labelSmall, variant === 'primary' ? styles.labelPrimary : null, variant === 'danger' ? styles.labelDanger : null]}>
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
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent'
  },
  small: { minHeight: 34, paddingHorizontal: 12, borderRadius: 8 },
  primary: { backgroundColor: colors.accent },
  secondary: { backgroundColor: colors.panelAlt, borderColor: colors.border },
  danger: { backgroundColor: 'rgba(248,113,113,0.12)', borderColor: 'rgba(248,113,113,0.4)' },
  ghost: { backgroundColor: 'transparent' },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.45 },
  label: { color: colors.text, fontSize: 15, fontWeight: '600' },
  labelSmall: { fontSize: 13 },
  labelPrimary: { color: colors.accentText },
  labelDanger: { color: colors.danger }
})
