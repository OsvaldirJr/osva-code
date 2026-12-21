import { Image } from 'react-native'

const BRAND_ICON = require('../../assets/brand-icon.png')

/** Logo oficial do OsvaCode, a mesma do ícone do app. */
export function BrandLogo({ size }: { size: number }) {
  return <Image source={BRAND_ICON} style={{ width: size, height: size }} accessibilityIgnoresInvertColors />
}
