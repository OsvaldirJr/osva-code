import type { RemoteFolderInfo, RemoteHostStatus, RemoteSessionSummary } from '../../src/shared/remote'

/** "agora", "há 5 min", "há 2 h", "há 3 d". */
export function relativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000))
  if (seconds < 45) return 'agora'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.round(hours / 24)
  return `há ${days} d`
}

/** Último trecho de um caminho (aceita / e \). */
export function basename(path: string | null | undefined): string {
  if (!path) return ''
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/** Encurta a home para ~ quando dá para reconhecer. */
export function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~').replace(/^[A-Z]:\\Users\\[^\\]+/i, '~')
}

export function normalizeFolderPath(path: string): string {
  return path.length > 1 ? path.replace(/[\\/]+$/, '') : path
}

/** Remove marcações simples de markdown para exibir prévia limpa na lista de sessões. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' [código] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|~~|\*|_)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function platformLabel(platform: string): string {
  if (platform === 'darwin') return 'macOS'
  if (platform === 'win32') return 'Windows'
  if (platform === 'linux') return 'Linux'
  return platform
}

/**
 * Pastas abertas no computador: usa `status.folders` quando disponível e
 * faz fallback para as pastas das sessões + cwd caso o host ainda seja anterior.
 */
export function deriveFolders(status: RemoteHostStatus | null, sessions: RemoteSessionSummary[]): RemoteFolderInfo[] {
  if (status?.folders && status.folders.length > 0) {
    return [...status.folders].sort((a, b) => b.updatedAt - a.updatedAt)
  }
  const map = new Map<string, RemoteFolderInfo>()
  for (const s of sessions) {
    if (!s.folder) continue
    const key = normalizeFolderPath(s.folder)
    const cur = map.get(key)
    if (cur) {
      cur.conversationCount += 1
      if (s.updatedAt > cur.updatedAt) cur.updatedAt = s.updatedAt
    } else {
      map.set(key, {
        path: key,
        label: basename(key),
        conversationCount: 1,
        updatedAt: s.updatedAt
      })
    }
  }
  if (status?.cwd && map.size === 0) {
    const key = normalizeFolderPath(status.cwd)
    map.set(key, {
      path: key,
      label: basename(key),
      conversationCount: 0,
      updatedAt: Date.now()
    })
  }
  return [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

let refCounter = 0
export function newRef(prefix: string): string {
  refCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${refCounter}`
}
