import { Platform } from 'react-native'

/** Cores próximas do tema escuro do desktop. */
export const colors = {
  bg: '#090b10',
  panel: '#11141b',
  panelAlt: '#171b24',
  border: '#232836',
  text: '#e6e8ee',
  muted: '#8a90a2',
  accent: '#7c9cff',
  accentText: '#0b0e16',
  online: '#4ade80',
  connecting: '#facc15',
  offline: '#f87171',
  danger: '#f87171',
  warning: '#fbbf24',
  userBubble: '#1f2a4d'
} as const

export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' })
