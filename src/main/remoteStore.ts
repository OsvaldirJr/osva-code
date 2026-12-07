// Dispositivos pareados do acesso remoto e o interruptor ligado/pausado.
// Fica em <userData>/remote.json. A chave de cada dispositivo é cifrada com o
// safeStorage do sistema (Keychain, DPAPI, libsecret) quando ele está disponível.

import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'

export interface StoredDevice {
  id: string
  name: string
  platform: string
  pairedAt: number
  lastSeenAt: number | null
  /** Chave de 32 bytes, base64 (já decifrada na memória). */
  key: string
}

interface RemoteFile {
  enabled: boolean
  devices: Array<Omit<StoredDevice, 'key'> & { key: string }>
}

const SAFE_PREFIX = 'safe:'
const PLAIN_PREFIX = 'plain:'

function filePath(): string {
  return join(app.getPath('userData'), 'remote.json')
}

function protect(key: string): string {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return SAFE_PREFIX + safeStorage.encryptString(key).toString('base64')
    }
  } catch {
    // sem cofre do sistema: guarda como está (o arquivo fica na pasta do usuário)
  }
  return PLAIN_PREFIX + key
}

function unprotect(stored: string): string | null {
  try {
    if (stored.startsWith(SAFE_PREFIX)) {
      return safeStorage.decryptString(Buffer.from(stored.slice(SAFE_PREFIX.length), 'base64'))
    }
    if (stored.startsWith(PLAIN_PREFIX)) return stored.slice(PLAIN_PREFIX.length)
  } catch {
    // cofre trocado ou arquivo adulterado: o dispositivo precisa parear de novo
  }
  return null
}

export function loadRemoteStore(): { enabled: boolean; devices: StoredDevice[] } {
  try {
    if (!existsSync(filePath())) return { enabled: false, devices: [] }
    const raw = JSON.parse(readFileSync(filePath(), 'utf-8')) as Partial<RemoteFile>
    const devices: StoredDevice[] = []
    for (const item of Array.isArray(raw.devices) ? raw.devices : []) {
      if (!item || typeof item.id !== 'string' || typeof item.key !== 'string') continue
      const key = unprotect(item.key)
      if (!key) continue
      devices.push({
        id: item.id,
        name: typeof item.name === 'string' ? item.name : 'Celular',
        platform: typeof item.platform === 'string' ? item.platform : '',
        pairedAt: typeof item.pairedAt === 'number' ? item.pairedAt : Date.now(),
        lastSeenAt: typeof item.lastSeenAt === 'number' ? item.lastSeenAt : null,
        key
      })
    }
    return { enabled: raw.enabled === true, devices }
  } catch {
    return { enabled: false, devices: [] }
  }
}

export function saveRemoteStore(enabled: boolean, devices: StoredDevice[]): void {
  const data: RemoteFile = {
    enabled,
    devices: devices.map((device) => ({ ...device, key: protect(device.key) }))
  }
  const target = filePath()
  const temp = `${target}.tmp`
  writeFileSync(temp, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 })
  renameSync(temp, target)
}
