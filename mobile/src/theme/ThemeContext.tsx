import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useColorScheme } from 'react-native'
import { useRemote } from '../connection/RemoteContext'
import {
  DEFAULT_PREFS,
  loadAppearancePrefs,
  saveAppearancePrefs,
  type StoredAppearancePrefs
} from '../store/appearanceStore'
import {
  buildPalette,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  type AccentId,
  type AppearanceSettings,
  type ThemeMode,
  type ThemePalette
} from '../theme'

interface ThemeContextValue {
  palette: ThemePalette
  appearance: AppearanceSettings
  followDesktop: boolean
  desktopAppearance: AppearanceSettings | null
  setFollowDesktop: (follow: boolean) => void
  setThemeMode: (theme: ThemeMode) => void
  setAccent: (accent: AccentId) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  palette: buildPalette(DEFAULT_APPEARANCE, 'dark'),
  appearance: DEFAULT_APPEARANCE,
  followDesktop: true,
  desktopAppearance: null,
  setFollowDesktop: () => {},
  setThemeMode: () => {},
  setAccent: () => {}
})

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme()
  const desktopRaw = useRemote((s) => s.status?.appearance)
  const [prefs, setPrefs] = useState<StoredAppearancePrefs>(DEFAULT_PREFS)

  useEffect(() => {
    let alive = true
    void loadAppearancePrefs().then((loaded) => {
      if (alive) setPrefs(loaded)
    })
    return () => {
      alive = false
    }
  }, [])

  const desktopAppearance = useMemo(
    () => (desktopRaw ? normalizeAppearance(desktopRaw) : null),
    [desktopRaw]
  )

  useEffect(() => {
    if (!desktopAppearance) return
    setPrefs((prev) => {
      const prevDesktop = prev.lastDesktop
      if (
        prevDesktop &&
        prevDesktop.theme === desktopAppearance.theme &&
        prevDesktop.accent === desktopAppearance.accent
      ) {
        return prev
      }
      const next: StoredAppearancePrefs = { ...prev, lastDesktop: desktopAppearance }
      void saveAppearancePrefs(next)
      return next
    })
  }, [desktopAppearance])

  const updatePrefs = useCallback((updater: (prev: StoredAppearancePrefs) => StoredAppearancePrefs) => {
    setPrefs((prev) => {
      const next = updater(prev)
      void saveAppearancePrefs(next)
      return next
    })
  }, [])

  const setFollowDesktop = useCallback(
    (follow: boolean) => {
      updatePrefs((prev) => ({ ...prev, followDesktop: follow }))
    },
    [updatePrefs]
  )

  const setThemeMode = useCallback(
    (theme: ThemeMode) => {
      updatePrefs((prev) => ({
        ...prev,
        followDesktop: false,
        override: { ...(prev.followDesktop ? (desktopAppearance ?? prev.lastDesktop ?? prev.override) : prev.override), theme }
      }))
    },
    [desktopAppearance, updatePrefs]
  )

  const setAccent = useCallback(
    (accent: AccentId) => {
      updatePrefs((prev) => ({
        ...prev,
        followDesktop: false,
        override: { ...(prev.followDesktop ? (desktopAppearance ?? prev.lastDesktop ?? prev.override) : prev.override), accent }
      }))
    },
    [desktopAppearance, updatePrefs]
  )

  const appearance = useMemo(() => {
    if (prefs.followDesktop) return desktopAppearance ?? prefs.lastDesktop ?? DEFAULT_APPEARANCE
    return prefs.override
  }, [prefs, desktopAppearance])

  const palette = useMemo(() => buildPalette(appearance, systemScheme), [appearance, systemScheme])

  const value = useMemo<ThemeContextValue>(
    () => ({
      palette,
      appearance,
      followDesktop: prefs.followDesktop,
      desktopAppearance,
      setFollowDesktop,
      setThemeMode,
      setAccent
    }),
    [palette, appearance, prefs.followDesktop, desktopAppearance, setFollowDesktop, setThemeMode, setAccent]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext)
}
