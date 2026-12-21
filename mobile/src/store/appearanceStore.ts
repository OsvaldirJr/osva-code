import * as SecureStore from 'expo-secure-store'
import { DEFAULT_APPEARANCE, normalizeAppearance, type AppearanceSettings } from '../../../src/shared/appearance'

export interface StoredAppearancePrefs {
  followDesktop: boolean
  override: AppearanceSettings
  lastDesktop?: AppearanceSettings
}

const KEY = 'osvacode.appearance.v1'

export const DEFAULT_PREFS: StoredAppearancePrefs = {
  followDesktop: true,
  override: DEFAULT_APPEARANCE
}

export async function loadAppearancePrefs(): Promise<StoredAppearancePrefs> {
  try {
    const raw = await SecureStore.getItemAsync(KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<StoredAppearancePrefs> | null
    if (!parsed || typeof parsed !== 'object') return DEFAULT_PREFS
    return {
      followDesktop: parsed.followDesktop !== false,
      override: normalizeAppearance(parsed.override),
      ...(parsed.lastDesktop ? { lastDesktop: normalizeAppearance(parsed.lastDesktop) } : {})
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export async function saveAppearancePrefs(prefs: StoredAppearancePrefs): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(prefs))
  } catch {
    // armazenamento indisponível
  }
}
