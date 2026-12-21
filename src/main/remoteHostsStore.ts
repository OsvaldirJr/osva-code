// Computadores que este desktop pareou para acessar (o lado "celular" do acesso remoto).
// Fica em <userData>/remote-hosts.json. A chave de cada pareamento é cifrada com o
// safeStorage do sistema, como as chaves dos dispositivos em remote.json.

import { app } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { RemoteHostEntry } from '../shared/remote'
import { protect, unprotect } from './remoteStore'

export interface StoredRemoteHost extends RemoteHostEntry {
  /** Id deste desktop no computador remoto. */
  deviceId: string
  /** Chave de 32 bytes, base64 (já decifrada na memória). */
  deviceKey: string
}

interface HostsFile {
  activeHostId: string | null
  hosts: StoredRemoteHost[]
  /** Relay usado para conectar por código (ID + token). */
  relayUrl: string
}

function filePath(): string {
  return join(app.getPath('userData'), 'remote-hosts.json')
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

export function loadRemoteHosts(): HostsFile {
  try {
    if (!existsSync(filePath())) return { activeHostId: null, hosts: [], relayUrl: '' }
    const raw = JSON.parse(readFileSync(filePath(), 'utf-8')) as Partial<HostsFile>
    const hosts: StoredRemoteHost[] = []
    for (const item of Array.isArray(raw.hosts) ? raw.hosts : []) {
      if (!item || typeof item.id !== 'string' || typeof item.deviceId !== 'string') continue
      if (typeof item.deviceKey !== 'string' || !isStringList(item.urls)) continue
      const deviceKey = unprotect(item.deviceKey)
      if (!deviceKey) continue
      hosts.push({
        id: item.id,
        hostName: typeof item.hostName === 'string' ? item.hostName : 'Computador',
        urls: item.urls,
        pairedAt: typeof item.pairedAt === 'number' ? item.pairedAt : Date.now(),
        lastConnectedAt: typeof item.lastConnectedAt === 'number' ? item.lastConnectedAt : null,
        deviceId: item.deviceId,
        deviceKey
      })
    }
    const activeHostId =
      typeof raw.activeHostId === 'string' && hosts.some((host) => host.id === raw.activeHostId)
        ? raw.activeHostId
        : null
    const relayUrl = typeof raw.relayUrl === 'string' ? raw.relayUrl : ''
    return { activeHostId, hosts, relayUrl }
  } catch {
    return { activeHostId: null, hosts: [], relayUrl: '' }
  }
}

export function saveRemoteHosts(activeHostId: string | null, hosts: StoredRemoteHost[], relayUrl: string): void {
  const data: HostsFile = {
    activeHostId,
    hosts: hosts.map((host) => ({ ...host, deviceKey: protect(host.deviceKey) })),
    relayUrl
  }
  const target = filePath()
  const temp = `${target}.tmp`
  writeFileSync(temp, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 })
  renameSync(temp, target)
}
