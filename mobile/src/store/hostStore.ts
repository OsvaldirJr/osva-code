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

export interface StoredHosts {
  hosts: StoredHost[]
  /** deviceId do computador que estava na tela. */
  activeId: string | null
}

/** Até a 1.2.0 o app guardava um computador só, nesta chave. */
const LEGACY_KEY = 'osvacode.host.v1'
/** Ordem dos computadores e qual está na tela. Cada um fica na própria chave (o valor tem limite de tamanho). */
const INDEX_KEY = 'osvacode.hosts.v2'
const hostKey = (deviceId: string): string => `osvacode.host.v2.${deviceId.replace(/[^\w.-]/g, '_')}`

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

async function readHost(key: string): Promise<StoredHost | null> {
  try {
    const raw = await SecureStore.getItemAsync(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isStoredHost(parsed) ? parsed : null
  } catch {
    return null
  }
}

async function readIndex(): Promise<{ ids: string[]; activeId: string | null } | null> {
  try {
    const raw = await SecureStore.getItemAsync(INDEX_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { ids?: unknown; activeId?: unknown }
    if (!Array.isArray(parsed.ids)) return null
    return {
      ids: parsed.ids.filter((id): id is string => typeof id === 'string'),
      activeId: typeof parsed.activeId === 'string' ? parsed.activeId : null
    }
  } catch {
    return null
  }
}

// uma gravação por vez: a última mudança é sempre a que fica
let writes: Promise<void> = Promise.resolve()
function enqueue(task: () => Promise<void>): Promise<void> {
  writes = writes.then(task).catch((error) => console.warn('[hosts] não deu para gravar', error))
  return writes
}

export async function loadHosts(): Promise<StoredHosts> {
  const index = await readIndex()
  if (index) {
    const found = await Promise.all(index.ids.map((id) => readHost(hostKey(id))))
    return { hosts: found.filter((host): host is StoredHost => host !== null), activeId: index.activeId }
  }
  const legacy = await readHost(LEGACY_KEY)
  if (!legacy) return { hosts: [], activeId: null }
  // só apaga a chave antiga depois de gravar no formato novo
  await enqueue(async () => {
    await SecureStore.setItemAsync(hostKey(legacy.deviceId), JSON.stringify(legacy))
    await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify({ ids: [legacy.deviceId], activeId: legacy.deviceId }))
    await SecureStore.deleteItemAsync(LEGACY_KEY)
  })
  return { hosts: [legacy], activeId: legacy.deviceId }
}

export function saveHost(host: StoredHost): Promise<void> {
  return enqueue(() => SecureStore.setItemAsync(hostKey(host.deviceId), JSON.stringify(host)))
}

export function deleteHost(deviceId: string): Promise<void> {
  return enqueue(() => SecureStore.deleteItemAsync(hostKey(deviceId)))
}

export function saveIndex(ids: string[], activeId: string | null): Promise<void> {
  return enqueue(() => SecureStore.setItemAsync(INDEX_KEY, JSON.stringify({ ids, activeId })))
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
