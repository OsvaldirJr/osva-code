import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../theme/ThemeContext'

const BRAND_ICON = require('../../assets/brand-icon.png')

interface Props {
  size?: number
  showWordmark?: boolean
  wordmarkSize?: number
  subtitle?: string
  style?: StyleProp<ViewStyle>
}

/** Marca oficial do OsvaCode ("Elo Aberto OC") para cabeçalhos e telas de entrada. */
export function BrandLogo({ size = 28, showWordmark = false, wordmarkSize = 18, subtitle, style }: Props) {
  const { palette } = useTheme()
  return (
    <View style={[styles.wrap, style]}>
      <Image source={BRAND_ICON} style={{ width: size, height: size }} resizeMode="contain" accessibilityIgnoresInvertColors />
      {showWordmark ? (
        <View style={styles.textWrap}>
          <Text style={[styles.wordmark, { color: palette.text, fontSize: wordmarkSize }]}>OsvaCode</Text>
          {subtitle ? <Text style={[styles.subtitle, { color: palette.muted }]}>{subtitle}</Text> : null}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  textWrap: { justifyContent: 'center' },
  wordmark: { fontWeight: '700', letterSpacing: -0.4 },
  subtitle: { fontSize: 12, marginTop: 1 }
})
