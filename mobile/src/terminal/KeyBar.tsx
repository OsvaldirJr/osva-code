import { Pressable, ScrollView, StyleSheet, Text } from 'react-native'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'
import type { ArrowKey } from './TerminalView'

export type KeyBarAction = { kind: 'data'; data: string } | { kind: 'arrow'; key: ArrowKey }

const KEYS: { label: string; action: KeyBarAction; hint: string }[] = [
  { label: 'Ctrl+C', action: { kind: 'data', data: '\x03' }, hint: 'Interromper' },
  { label: 'Tab', action: { kind: 'data', data: '\t' }, hint: 'Tab' },
  { label: 'Esc', action: { kind: 'data', data: '\x1b' }, hint: 'Esc' },
  { label: '↑', action: { kind: 'arrow', key: 'up' }, hint: 'Seta para cima' },
  { label: '↓', action: { kind: 'arrow', key: 'down' }, hint: 'Seta para baixo' },
  { label: '←', action: { kind: 'arrow', key: 'left' }, hint: 'Seta para a esquerda' },
  { label: '→', action: { kind: 'arrow', key: 'right' }, hint: 'Seta para a direita' },
  { label: 'Ctrl+D', action: { kind: 'data', data: '\x04' }, hint: 'Fim de entrada' },
  { label: 'Limpar', action: { kind: 'data', data: '\x0c' }, hint: 'Limpar a tela (Ctrl+L)' }
]

/** Teclas que faltam no teclado do celular. */
export function KeyBar({ onKey, disabled }: { onKey: (action: KeyBarAction) => void; disabled?: boolean }) {
  const { palette } = useTheme()
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      style={[styles.bar, { backgroundColor: palette.panel, borderTopColor: palette.border }]}
      contentContainerStyle={styles.content}
    >
      {KEYS.map((key) => (
        <Pressable
          key={key.label}
          onPress={() => onKey(key.action)}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={key.hint}
          style={({ pressed }) => [
            styles.key,
            {
              backgroundColor: pressed ? palette.panelRaised2 : palette.panelAlt,
              borderColor: palette.border
            },
            disabled && styles.disabled
          ]}
        >
          <Text style={[styles.label, { color: palette.text }]}>{key.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  bar: { flexGrow: 0, borderTopWidth: StyleSheet.hairlineWidth },
  content: { paddingHorizontal: 8, paddingVertical: 6, gap: 6 },
  key: {
    minWidth: 44,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center'
  },
  disabled: { opacity: 0.4 },
  label: { fontFamily: mono, fontSize: 13 }
})
