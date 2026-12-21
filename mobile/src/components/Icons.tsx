import { StyleSheet, View } from 'react-native'

interface IconProps {
  color: string
  size?: number
}

/** Ícone minimalista de conversa/chat. */
export function ChatIcon({ color, size = 20 }: IconProps) {
  const s = size / 20
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: 16 * s,
          height: 13 * s,
          borderRadius: 4 * s,
          borderWidth: 1.7 * s,
          borderColor: color,
          justifyContent: 'center',
          paddingHorizontal: 3 * s,
          gap: 2.2 * s
        }}
      >
        <View style={{ height: 1.6 * s, width: '85%', borderRadius: 1, backgroundColor: color }} />
        <View style={{ height: 1.6 * s, width: '58%', borderRadius: 1, backgroundColor: color }} />
      </View>
      <View
        style={{
          position: 'absolute',
          bottom: 1.4 * s,
          left: 4.5 * s,
          width: 4 * s,
          height: 4 * s,
          borderLeftWidth: 1.7 * s,
          borderBottomWidth: 1.7 * s,
          borderColor: color,
          transform: [{ rotate: '-25deg' }]
        }}
      />
    </View>
  )
}

/** Ícone de terminal (>_) geométrico. */
export function TerminalIcon({ color, size = 20 }: IconProps) {
  const s = size / 20
  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <View
        style={{
          width: 17 * s,
          height: 14 * s,
          borderRadius: 3.5 * s,
          borderWidth: 1.7 * s,
          borderColor: color,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 3 * s
        }}
      >
        <View
          style={{
            width: 4.8 * s,
            height: 4.8 * s,
            borderTopWidth: 1.8 * s,
            borderRightWidth: 1.8 * s,
            borderColor: color,
            transform: [{ rotate: '45deg' }],
            marginLeft: 0.5 * s
          }}
        />
        <View
          style={{
            width: 4.5 * s,
            height: 1.7 * s,
            borderRadius: 1,
            backgroundColor: color,
            marginLeft: 2.5 * s,
            marginTop: 3.5 * s
          }}
        />
      </View>
    </View>
  )
}

/** Ícone de ajustes (sliders horizontais limpos). */
export function SettingsIcon({ color, size = 20 }: IconProps) {
  const s = size / 20
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', gap: 3.8 * s, paddingHorizontal: 2 * s }}>
      {[0.25, 0.72, 0.38].map((pos, idx) => (
        <View key={idx} style={{ height: 3 * s, justifyContent: 'center' }}>
          <View style={{ height: 1.7 * s, width: '100%', borderRadius: 1, backgroundColor: color, opacity: 0.7 }} />
          <View
            style={{
              position: 'absolute',
              left: `${pos * 72}%`,
              width: 4.4 * s,
              height: 4.4 * s,
              borderRadius: 2.2 * s,
              backgroundColor: color
            }}
          />
        </View>
      ))}
    </View>
  )
}

/** Ícone de pasta geométrico. */
export function FolderIcon({ color, size = 16 }: IconProps) {
  const s = size / 16
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: 14 * s, height: 11.5 * s }}>
        <View
          style={{
            width: 6 * s,
            height: 2.6 * s,
            borderTopLeftRadius: 2 * s,
            borderTopRightRadius: 2 * s,
            backgroundColor: color,
            opacity: 0.9
          }}
        />
        <View
          style={{
            width: 14 * s,
            height: 9 * s,
            borderRadius: 2.4 * s,
            borderTopLeftRadius: 0,
            borderWidth: 1.5 * s,
            borderColor: color,
            marginTop: -0.5 * s
          }}
        />
      </View>
    </View>
  )
}

/** Ícone de "+" (nova conversa / novo shell). */
export function PlusIcon({ color, size = 16 }: IconProps) {
  const t = Math.max(1.8, size * 0.12)
  const arm = size * 0.68
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ position: 'absolute', width: arm, height: t, borderRadius: t / 2, backgroundColor: color }} />
      <View style={{ position: 'absolute', width: t, height: arm, borderRadius: t / 2, backgroundColor: color }} />
    </View>
  )
}

/** Ícone de "X" (fechar/limpar). */
export function CloseIcon({ color, size = 14 }: IconProps) {
  const t = Math.max(1.7, size * 0.13)
  const arm = size * 0.72
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          position: 'absolute',
          width: arm,
          height: t,
          borderRadius: t / 2,
          backgroundColor: color,
          transform: [{ rotate: '45deg' }]
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: arm,
          height: t,
          borderRadius: t / 2,
          backgroundColor: color,
          transform: [{ rotate: '-45deg' }]
        }}
      />
    </View>
  )
}

/** Seta voltar. */
export function BackIcon({ color, size = 18 }: IconProps) {
  const arm = size * 0.44
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: arm,
          height: arm,
          borderLeftWidth: 2,
          borderBottomWidth: 2,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
          marginLeft: size * 0.12
        }}
      />
    </View>
  )
}

/** Chevron para grupos retráteis. */
export function ChevronIcon({ color, size = 14, direction = 'down' }: IconProps & { direction?: 'down' | 'right' | 'up' }) {
  const arm = size * 0.42
  const rotation = direction === 'right' ? '-45deg' : direction === 'up' ? '-135deg' : '45deg'
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: arm,
          height: arm,
          borderRightWidth: 1.8,
          borderBottomWidth: 1.8,
          borderColor: color,
          transform: [{ rotate: rotation }],
          marginTop: direction === 'down' ? -size * 0.1 : direction === 'up' ? size * 0.1 : 0
        }}
      />
    </View>
  )
}

/** Seta para cima (enviar mensagem). */
export function SendIcon({ color, size = 16 }: IconProps) {
  const arm = size * 0.42
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 2, height: size * 0.68, borderRadius: 1, backgroundColor: color, marginTop: 1 }} />
      <View
        style={{
          position: 'absolute',
          top: size * 0.17,
          width: arm,
          height: arm,
          borderTopWidth: 2,
          borderLeftWidth: 2,
          borderColor: color,
          transform: [{ rotate: '45deg' }]
        }}
      />
    </View>
  )
}

/** Quadrado de parada (parar geração). */
export function StopIcon({ color, size = 14 }: IconProps) {
  const box = size * 0.64
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: box, height: box, borderRadius: 2.5, backgroundColor: color }} />
    </View>
  )
}

/** Lupa de busca. */
export function SearchIcon({ color, size = 15 }: IconProps) {
  const ring = size * 0.62
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: ring,
          height: ring,
          borderRadius: ring / 2,
          borderWidth: 1.7,
          borderColor: color,
          marginLeft: -size * 0.12,
          marginTop: -size * 0.12
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: size * 0.12,
          bottom: size * 0.15,
          width: size * 0.34,
          height: 1.7,
          borderRadius: 1,
          backgroundColor: color,
          transform: [{ rotate: '45deg' }]
        }}
      />
    </View>
  )
}

/** Ícone de monitor/computador para pareamento. */
export function MonitorIcon({ color, size = 18 }: IconProps) {
  const s = size / 18
  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <View
        style={{
          width: 15 * s,
          height: 10.5 * s,
          borderRadius: 2.5 * s,
          borderWidth: 1.6 * s,
          borderColor: color
        }}
      />
      <View style={{ width: 6 * s, height: 1.6 * s, borderRadius: 1, backgroundColor: color, marginTop: 2 * s }} />
    </View>
  )
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' }
})
