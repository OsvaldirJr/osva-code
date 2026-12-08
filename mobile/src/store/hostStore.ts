import * as SecureStore from 'expo-secure-store'

/** Computador pareado, guardado no armazenamento seguro do aparelho. */
export interface StoredHost {
  hostName: string
  deviceId: string
  /** Chave do dispositivo (32 bytes em base64). */
  deviceKey: string
  /** Endereços para reconectar, na ordem de tentativa. */
  urls: string[]
}

const KEY = 'osvacode.host.v1'

function isStoredHost(value: unknown): value is StoredHost {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    typeof v.hostName === 'string' &&
    typeof v.deviceId === 'string' &&
    typeof v.deviceKey === 'string' &&
    Array.isArray(v.urls) &&
    v.urls.every((url) => typeof url === 'string')
  )
}

export async function loadHost(): Promise<StoredHost | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isStoredHost(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function saveHost(host: StoredHost): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(host))
}

export async function clearHost(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY)
}

const RELAY_KEY = 'osvacode.relay.v1'

/** Endereço do relay para parear por código ('' = nenhum). Sobrevive a esquecer o computador. */
export async function loadRelayUrl(): Promise<string> {
  try {
    return (await SecureStore.getItemAsync(RELAY_KEY)) ?? ''
  } catch {
    return ''
  }
}

export async function saveRelayUrl(url: string): Promise<void> {
  if (url) await SecureStore.setItemAsync(RELAY_KEY, url)
  else await SecureStore.deleteItemAsync(RELAY_KEY)
}
