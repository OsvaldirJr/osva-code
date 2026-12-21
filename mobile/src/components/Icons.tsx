import { StyleSheet, Text, View } from 'react-native'
import { colors, mono } from '../theme'

interface IconProps {
  size?: number
  color?: string
}

/** Seta chevron minimalista feita com bordas nativas (sem depender de fonte de ícones). */
export function ChevronIcon({
  size = 14,
  color = colors.muted,
  direction = 'right'
}: IconProps & { direction?: 'right' | 'down' | 'left' | 'up' }) {
  const box = Math.round(size * 0.56)
  const stroke = Math.max(1.6, size * 0.13)
  const rotate =
    direction === 'right' ? '-45deg' : direction === 'down' ? '45deg' : direction === 'left' ? '135deg' : '-135deg'
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: box,
          height: box,
          borderRightWidth: stroke,
          borderBottomWidth: stroke,
          borderColor: color,
          transform: [{ rotate }]
        }}
      />
    </View>
  )
}

/** Ícone de pasta minimalista. */
export function FolderIcon({ size = 16, color = colors.accent }: IconProps) {
  const w = size
  const h = Math.round(size * 0.78)
  const tabW = Math.round(w * 0.44)
  const tabH = Math.max(3, Math.round(h * 0.24))
  return (
    <View style={{ width: w, height: size, justifyContent: 'center' }}>
      <View
        style={{
          width: tabW,
          height: tabH,
          backgroundColor: color,
          borderTopLeftRadius: 2.5,
          borderTopRightRadius: 2.5,
          opacity: 0.85,
          marginBottom: -1
        }}
      />
      <View
        style={{
          width: w,
          height: h - tabH + 2,
          borderRadius: 3,
          borderTopLeftRadius: 0,
          borderWidth: 1.5,
          borderColor: color,
          backgroundColor: 'rgba(164, 179, 255, 0.10)'
        }}
      />
    </View>
  )
}

/** Ícone de balão de conversa. */
export function ChatIcon({ size = 20, color = colors.muted, filled = false }: IconProps & { filled?: boolean }) {
  const h = Math.round(size * 0.78)
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: size - 2,
          height: h,
          borderRadius: 6,
          borderBottomLeftRadius: 2,
          borderWidth: 1.7,
          borderColor: color,
          backgroundColor: filled ? 'rgba(164, 179, 255, 0.16)' : 'transparent',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 2.5
        }}
      >
        <View style={{ width: size * 0.46, height: 1.5, borderRadius: 1, backgroundColor: color }} />
        <View style={{ width: size * 0.3, height: 1.5, borderRadius: 1, backgroundColor: color, alignSelf: 'flex-start', marginLeft: size * 0.18 }} />
      </View>
    </View>
  )
}

/** Ícone de terminal (>_) */
export function TerminalIcon({ size = 20, color = colors.muted, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <View
      style={[
        styles.center,
        {
          width: size,
          height: Math.round(size * 0.84),
          borderRadius: 5,
          borderWidth: 1.7,
          borderColor: color,
          backgroundColor: filled ? 'rgba(164, 179, 255, 0.16)' : 'transparent'
        }
      ]}
    >
      <Text style={{ color, fontFamily: mono, fontSize: Math.round(size * 0.5), fontWeight: '700', lineHeight: Math.round(size * 0.58) }}>
        {'>_'}
      </Text>
    </View>
  )
}

/** Ícone de ajustes (sliders horizontais). */
export function SlidersIcon({ size = 20, color = colors.muted }: IconProps) {
  const trackW = size - 2
  const knob = 5
  return (
    <View style={{ width: size, height: size, justifyContent: 'space-evenly', alignItems: 'center', paddingVertical: 2 }}>
      <View style={{ width: trackW, height: 1.7, backgroundColor: color, justifyContent: 'center' }}>
        <View style={{ width: knob, height: knob, borderRadius: knob / 2, backgroundColor: color, marginLeft: trackW * 0.2 }} />
      </View>
      <View style={{ width: trackW, height: 1.7, backgroundColor: color, justifyContent: 'center' }}>
        <View style={{ width: knob, height: knob, borderRadius: knob / 2, backgroundColor: color, marginLeft: trackW * 0.6 }} />
      </View>
      <View style={{ width: trackW, height: 1.7, backgroundColor: color, justifyContent: 'center' }}>
        <View style={{ width: knob, height: knob, borderRadius: knob / 2, backgroundColor: color, marginLeft: trackW * 0.32 }} />
      </View>
    </View>
  )
}

/** Ícone de lupa para busca. */
export function SearchIcon({ size = 15, color = colors.muted }: IconProps) {
  const circle = Math.round(size * 0.68)
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={{
          width: circle,
          height: circle,
          borderRadius: circle / 2,
          borderWidth: 1.7,
          borderColor: color
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: 1,
          bottom: 1,
          width: Math.round(size * 0.36),
          height: 1.7,
          borderRadius: 1,
          backgroundColor: color,
          transform: [{ rotate: '45deg' }]
        }}
      />
    </View>
  )
}

/** Ícone de soma (+) */
export function PlusIcon({ size = 16, color = colors.accentText }: IconProps) {
  const stroke = 2
  const bar = Math.round(size * 0.68)
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{ position: 'absolute', width: bar, height: stroke, borderRadius: 1, backgroundColor: color }} />
      <View style={{ position: 'absolute', width: stroke, height: bar, borderRadius: 1, backgroundColor: color }} />
    </View>
  )
}

/** Seta para cima (botão Enviar). */
export function SendArrowIcon({ size = 18, color = colors.accentText }: IconProps) {
  const head = Math.round(size * 0.42)
  const stroke = 2
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{ width: stroke, height: Math.round(size * 0.58), borderRadius: 1, backgroundColor: color, marginTop: 2 }} />
      <View
        style={{
          position: 'absolute',
          top: Math.round(size * 0.2),
          width: head,
          height: head,
          borderTopWidth: stroke,
          borderLeftWidth: stroke,
          borderColor: color,
          transform: [{ rotate: '45deg' }]
        }}
      />
    </View>
  )
}

/** Quadrado arredondado (botão Parar). */
export function StopSquareIcon({ size = 14, color = colors.danger }: IconProps) {
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{ width: Math.round(size * 0.72), height: Math.round(size * 0.72), borderRadius: 2.5, backgroundColor: color }} />
    </View>
  )
}

/** Microfone (gravar áudio). */
export function MicIcon({ size = 18, color = colors.muted }: IconProps) {
  const capsuleW = Math.round(size * 0.38)
  const capsuleH = Math.round(size * 0.56)
  const cupW = Math.round(size * 0.62)
  const stroke = 1.7
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{ width: capsuleW, height: capsuleH, borderRadius: capsuleW / 2, borderWidth: stroke, borderColor: color }} />
      <View
        style={{
          position: 'absolute',
          top: Math.round(size * 0.3),
          width: cupW,
          height: Math.round(size * 0.42),
          borderBottomLeftRadius: cupW / 2,
          borderBottomRightRadius: cupW / 2,
          borderLeftWidth: stroke,
          borderRightWidth: stroke,
          borderBottomWidth: stroke,
          borderColor: color
        }}
      />
      <View style={{ width: stroke, height: Math.round(size * 0.14), backgroundColor: color }} />
    </View>
  )
}

/** Ícone de limpar (×). */
export function CloseIcon({ size = 14, color = colors.muted }: IconProps) {
  const bar = Math.round(size * 0.72)
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View style={{ position: 'absolute', width: bar, height: 1.7, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />
      <View style={{ position: 'absolute', width: bar, height: 1.7, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '-45deg' }] }} />
    </View>
  )
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' }
})
