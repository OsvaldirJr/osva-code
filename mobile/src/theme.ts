import { Platform } from 'react-native'

/** Paleta escura alinhada ao OsvaCode desktop (styles.css). */
export const colors = {
  bg: '#090b12',
  surface: '#111626',
  surfaceAlt: '#171d32',
  surfaceElevated: '#1d243b',
  // aliases mantidos para compatibilidade interna
  panel: '#111626',
  panelAlt: '#171d32',
  border: 'rgba(174, 188, 255, 0.10)',
  borderStrong: 'rgba(174, 188, 255, 0.18)',
  text: '#eef1f6',
  textSoft: '#c8ccd6',
  muted: '#8e9ab8',
  accent: '#a4b3ff',
  accentDeep: '#5d6ef2',
  accentSoft: 'rgba(93, 110, 242, 0.16)',
  accentBorder: 'rgba(164, 179, 255, 0.28)',
  accentText: '#ffffff',
  online: '#3dd68c',
  onlineSoft: 'rgba(61, 214, 140, 0.14)',
  connecting: '#e8b84a',
  offline: '#f07178',
  danger: '#f07178',
  dangerSoft: 'rgba(240, 113, 120, 0.14)',
  dangerBorder: 'rgba(240, 113, 120, 0.36)',
  warning: '#e8b84a',
  warningSoft: 'rgba(232, 184, 74, 0.14)',
  warningBorder: 'rgba(232, 184, 74, 0.36)',
  userBubble: '#222e5c',
  userBubbleBorder: 'rgba(164, 179, 255, 0.22)',
  codeBg: '#0b0e18',
  codeText: '#dce4ff'
} as const

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999
} as const

export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' })
