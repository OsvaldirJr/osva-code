import { Platform } from 'react-native'
import {
  accentPreset,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  type AccentId,
  type AppearanceSettings,
  type ThemeMode
} from '../../src/shared/appearance'

export type { AccentId, AppearanceSettings, ThemeMode }
export { DEFAULT_APPEARANCE, normalizeAppearance }

export interface ThemePalette {
  isDark: boolean
  bg: string
  panel: string
  panelAlt: string
  panelRaised2: string
  popover: string
  sunken: string
  bgFooter: string
  border: string
  borderStrong: string
  text: string
  textSoft: string
  muted: string
  accent: string
  accentDeep: string
  onAccent: string
  accentSoft: string
  accentBorder: string
  codeBg: string
  codeHeaderBg: string
  codeText: string
  inlineCodeBg: string
  inlineCodeBorder: string
  mint: string
  mintBright: string
  mintSoft: string
  online: string
  connecting: string
  offline: string
  danger: string
  dangerBg: string
  dangerBorder: string
  warning: string
  warningBg: string
  warningBorder: string
  userBubbleBg: string
  userBubbleBorder: string
  scrim: string
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  const n = parseInt(clean, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function resolveIsDark(mode: ThemeMode, systemScheme: 'dark' | 'light' | null | undefined): boolean {
  if (mode === 'system') return systemScheme !== 'light'
  return mode === 'dark'
}

export function buildPalette(
  appearance: AppearanceSettings,
  systemScheme: 'dark' | 'light' | null | undefined
): ThemePalette {
  const isDark = resolveIsDark(appearance.theme, systemScheme)
  const preset = accentPreset(appearance.accent)

  if (isDark) {
    return {
      isDark: true,
      bg: '#090b12',
      panel: '#111626',
      panelAlt: '#171d32',
      panelRaised2: '#1d243b',
      popover: '#151b2e',
      sunken: '#0c1018',
      bgFooter: '#0b0f1c',
      border: 'rgba(174, 188, 255, 0.11)',
      borderStrong: 'rgba(174, 188, 255, 0.22)',
      text: '#eef1f6',
      textSoft: '#c8ccd6',
      muted: '#8e9ab8',
      accent: preset.light,
      accentDeep: preset.deep,
      onAccent: '#ffffff',
      accentSoft: hexToRgba(preset.deep, 0.17),
      accentBorder: hexToRgba(preset.light, 0.34),
      codeBg: '#0c101d',
      codeHeaderBg: 'rgba(255, 255, 255, 0.03)',
      codeText: '#dce4ff',
      inlineCodeBg: hexToRgba(preset.light, 0.12),
      inlineCodeBorder: hexToRgba(preset.light, 0.18),
      mint: '#3dd68c',
      mintBright: '#7cfabd',
      mintSoft: 'rgba(61, 214, 140, 0.14)',
      online: '#3dd68c',
      connecting: '#e8b84a',
      offline: '#f07178',
      danger: '#f07178',
      dangerBg: 'rgba(240, 113, 120, 0.12)',
      dangerBorder: 'rgba(240, 113, 120, 0.36)',
      warning: '#e8b84a',
      warningBg: 'rgba(232, 184, 74, 0.11)',
      warningBorder: 'rgba(232, 184, 74, 0.38)',
      userBubbleBg: hexToRgba(preset.deep, 0.18),
      userBubbleBorder: hexToRgba(preset.light, 0.28),
      scrim: 'rgba(4, 6, 14, 0.72)'
    }
  }

  return {
    isDark: false,
    bg: '#f4f5f9',
    panel: '#ffffff',
    panelAlt: '#eef0f6',
    panelRaised2: '#e2e6f0',
    popover: '#ffffff',
    sunken: '#eef0f5',
    bgFooter: '#eceef4',
    border: 'rgba(40, 52, 110, 0.12)',
    borderStrong: 'rgba(40, 52, 110, 0.24)',
    text: '#171c2b',
    textSoft: '#3a4360',
    muted: '#5f6984',
    accent: preset.deep,
    accentDeep: preset.deep,
    onAccent: '#ffffff',
    accentSoft: hexToRgba(preset.deep, 0.12),
    accentBorder: hexToRgba(preset.deep, 0.28),
    codeBg: '#0c101d',
    codeHeaderBg: 'rgba(255, 255, 255, 0.04)',
    codeText: preset.deep,
    inlineCodeBg: hexToRgba(preset.deep, 0.09),
    inlineCodeBorder: hexToRgba(preset.deep, 0.16),
    mint: '#22b872',
    mintBright: '#0f8a53',
    mintSoft: 'rgba(34, 184, 114, 0.13)',
    online: '#138c55',
    connecting: '#a66f08',
    offline: '#cf3c47',
    danger: '#cf3c47',
    dangerBg: 'rgba(207, 60, 71, 0.1)',
    dangerBorder: 'rgba(207, 60, 71, 0.32)',
    warning: '#a66f08',
    warningBg: 'rgba(166, 111, 8, 0.1)',
    warningBorder: 'rgba(166, 111, 8, 0.3)',
    userBubbleBg: hexToRgba(preset.deep, 0.12),
    userBubbleBorder: hexToRgba(preset.deep, 0.26),
    scrim: 'rgba(18, 24, 46, 0.45)'
  }
}

/** Fallback estático escuro (alinhado ao tema padrão do desktop). */
export const colors = buildPalette(DEFAULT_APPEARANCE, 'dark')

export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' })
