import { accentPreset, normalizeAppearance, type AppearanceSettings } from '../../shared/appearance'

/** Cópia local da última aparência: aplicada antes das configurações chegarem, para a tela não piscar. */
const CACHE_KEY = 'osva-code:appearance'

/** Evento disparado quando o tema efetivo muda (o editor de código troca de tema com ele). */
export const THEME_EVENT = 'osva-theme-change'

/** Evento disparado em qualquer mudança de aparência (tema, cor de destaque, animações). */
export const APPEARANCE_EVENT = 'osva-appearance-change'

let current: AppearanceSettings = normalizeAppearance(readCache())
let systemQuery: MediaQueryList | null = null

function readCache(): unknown {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function hexToRgb(hex: string): string {
  const value = hex.replace('#', '')
  const n = parseInt(value, 16)
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}

function prefersLight(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches
}

/** Tema que vale agora: resolve "igual ao sistema". */
export function effectiveTheme(appearance: AppearanceSettings = current): 'dark' | 'light' {
  if (appearance.theme === 'system') return prefersLight() ? 'light' : 'dark'
  return appearance.theme
}

function paint(): void {
  const root = document.documentElement
  const theme = effectiveTheme()
  const previous = root.dataset.theme
  root.dataset.theme = theme
  root.dataset.glow = current.backgroundGlow ? 'on' : 'off'
  root.dataset.motion = current.reduceMotion ? 'reduced' : 'full'
  root.style.colorScheme = theme

  const accent = accentPreset(current.accent)
  root.style.setProperty('--accent-hi', accent.light)
  root.style.setProperty('--accent-deep', accent.deep)
  root.style.setProperty('--accent-hi-rgb', hexToRgb(accent.light))
  root.style.setProperty('--accent-deep-rgb', hexToRgb(accent.deep))

  try {
    window.api?.setZoomFactor?.(current.scale)
  } catch {
    // sem preload (pré-visualização no navegador): segue sem zoom
  }
  if (previous !== theme) window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: theme }))
  window.dispatchEvent(new CustomEvent(APPEARANCE_EVENT))
}

/** Aplica a aparência nas telas. `persist` guarda a cópia local (não vale para a pré-visualização). */
export function applyAppearance(raw: unknown, persist = true): void {
  current = normalizeAppearance(raw)
  if (persist) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(current))
    } catch {
      // sem espaço: aplica mesmo assim
    }
  }
  paint()
}

/** Primeira pintura, com a cópia local, e escuta a troca de tema do sistema. */
export function initAppearance(): void {
  paint()
  if (typeof window.matchMedia !== 'function' || systemQuery) return
  systemQuery = window.matchMedia('(prefers-color-scheme: light)')
  systemQuery.addEventListener('change', () => {
    if (current.theme === 'system') paint()
  })
}
