/**
 * Aparência das telas: tema, cor de destaque, tamanho da interface e efeitos.
 * Fica em AppSettings.appearance e é aplicada no renderer (renderer/src/appearance.ts).
 */

export type ThemeMode = 'dark' | 'light' | 'system'

export type AccentId = 'indigo' | 'azul' | 'menta' | 'violeta' | 'rosa' | 'ambar'

export interface AppearanceSettings {
  /** Escuro, claro ou o mesmo do sistema. */
  theme: ThemeMode
  /** Cor dos botões, links e destaques. */
  accent: AccentId
  /** Tamanho de toda a interface (1 = 100%). */
  scale: number
  /** Brilho colorido no fundo das telas. */
  backgroundGlow: boolean
  /** Desliga transições e animações. */
  reduceMotion: boolean
}

export interface AccentPreset {
  id: AccentId
  label: string
  /** Tom claro: texto e destaques no tema escuro. */
  light: string
  /** Tom forte: botões, e texto no tema claro. */
  deep: string
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: 'indigo', label: 'Índigo', light: '#a4b3ff', deep: '#5d6ef2' },
  { id: 'azul', label: 'Azul', light: '#8ec5ff', deep: '#2f7fe0' },
  { id: 'menta', label: 'Menta', light: '#7ee2b8', deep: '#119a63' },
  { id: 'violeta', label: 'Violeta', light: '#c9adff', deep: '#8452e8' },
  { id: 'rosa', label: 'Rosa', light: '#ffa3c8', deep: '#d6417a' },
  { id: 'ambar', label: 'Âmbar', light: '#f6c871', deep: '#c27a0e' }
]

export const THEME_LABEL: Record<ThemeMode, string> = {
  dark: 'Escuro',
  light: 'Claro',
  system: 'Igual ao sistema'
}

export const SCALE_OPTIONS: { value: number; label: string }[] = [
  { value: 0.9, label: 'Pequeno' },
  { value: 1, label: 'Padrão' },
  { value: 1.1, label: 'Grande' },
  { value: 1.25, label: 'Muito grande' }
]

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'dark',
  accent: 'indigo',
  scale: 1,
  backgroundGlow: true,
  reduceMotion: false
}

export function normalizeAppearance(raw: unknown): AppearanceSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<AppearanceSettings>
  const theme: ThemeMode = value.theme === 'light' || value.theme === 'system' ? value.theme : 'dark'
  const accent = ACCENT_PRESETS.some((item) => item.id === value.accent) ? (value.accent as AccentId) : 'indigo'
  const scale =
    typeof value.scale === 'number' && Number.isFinite(value.scale) ? Math.min(1.5, Math.max(0.75, value.scale)) : 1
  return {
    theme,
    accent,
    scale,
    backgroundGlow: value.backgroundGlow !== false,
    reduceMotion: value.reduceMotion === true
  }
}

export function accentPreset(id: AccentId): AccentPreset {
  return ACCENT_PRESETS.find((item) => item.id === id) ?? ACCENT_PRESETS[0]
}
