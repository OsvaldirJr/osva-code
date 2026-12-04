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

let refCounter = 0
export function newRef(prefix: string): string {
  refCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${refCounter}`
}
