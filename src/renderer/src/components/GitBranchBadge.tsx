import { useEffect, useState } from 'react'
import { GitBranch } from 'lucide-react'

interface GitBranchBadgeProps {
  folder: string | undefined
  /** Quando o agente termina de responder, a branch é relida (ele pode ter feito checkout). */
  busy: boolean
}

/** Mostra a branch git da pasta da conversa, embaixo do campo do chat. */
export function GitBranchBadge({ folder, busy }: GitBranchBadgeProps): JSX.Element | null {
  const [branch, setBranch] = useState<{ folder: string; name: string | null } | null>(null)

  useEffect(() => {
    if (!folder || busy || typeof window.api.gitBranch !== 'function') return
    let alive = true
    const load = (): void => {
      window.api
        .gitBranch(folder)
        .then((name) => {
          if (alive) setBranch({ folder, name })
        })
        .catch(() => {
          if (alive) setBranch({ folder, name: null })
        })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      alive = false
      window.removeEventListener('focus', load)
    }
  }, [folder, busy])

  // Ignora o resultado de uma pasta anterior enquanto a nova ainda está sendo lida.
  const name = branch && branch.folder === folder ? branch.name : null
  if (!name) return null

  return (
    <span className="composer-meta-btn composer-branch" title={`Branch atual: ${name}`}>
      <GitBranch size={13} />
      <span>{name}</span>
    </span>
  )
}
