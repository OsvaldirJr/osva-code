import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

/**
 * Calcula o padding inferior seguro para compositores e barras fixas.
 *
 * No Android (tanto barra de 3 botões quanto gestos), usar `Math.max(insets.bottom, 8)`
 * deixava o input encostado diretamente nos botões do sistema. Aqui somamos uma folga
 * confortável ao `insets.bottom` quando o teclado está fechado, e reduzimos quando o
 * teclado abre para não sobrar um vão gigante acima dele.
 */
export function useBottomPadding(extra = 12, keyboardExtra = 10): number {
  const insets = useSafeAreaInsets()
  const [keyboardOpen, setKeyboardOpen] = useState(false)

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardOpen(true))
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardOpen(false))
    return () => {
      showSub.remove()
      hideSub.remove()
    }
  }, [])

  if (keyboardOpen) return keyboardExtra
  const baseInset = Platform.OS === 'android' ? Math.max(insets.bottom, 12) : insets.bottom
  return baseInset + extra
}
