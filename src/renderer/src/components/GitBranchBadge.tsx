import { useEffect, useState } from 'react'
import { ChevronDown, GitBranch } from 'lucide-react'
import type { GitBranchInfo } from '../../../shared/types'
import { folderLabel } from '../App'

/** Avisado depois de trocar de branch, para quem mostra arquivos da pasta reler a lista. */
export const GIT_CHECKOUT_EVENT = 'osva:git-checkout'

interface GitBranchBadgeProps {
  folder: string | undefined
  /** Quando o agente termina de responder, a branch é relida (ele pode ter feito checkout). */
  busy: boolean
}

interface BranchState {
  folder: string
  current: string | null
  branches: GitBranchInfo[]
}

/**
 * Mostra a branch git da pasta da conversa, embaixo do campo do chat, e troca para
 * outra branch local escolhida na lista. Durante a resposta do agente fica travado.
 */
export function GitBranchBadge({ folder, busy }: GitBranchBadgeProps): JSX.Element | null {
  const [state, setState] = useState<BranchState | null>(null)
  const [switching, setSwitching] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!folder || busy || typeof window.api.gitBranch !== 'function') return
    let alive = true
    const load = (): void => {
      const listing =
        typeof window.api.gitBranches === 'function'
          ? window.api.gitBranches(folder).catch(() => null)
          : Promise.resolve(null)
      void Promise.all([window.api.gitBranch(folder).catch(() => null), listing]).then(([current, branches]) => {
        if (alive) setState({ folder, current, branches: branches ?? [] })
      })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      alive = false
      window.removeEventListener('focus', load)
    }
  }, [folder, busy, reload])

  // Ignora o resultado de uma pasta anterior enquanto a nova ainda está sendo lida.
  const current = state && state.folder === folder ? state.current : null
  if (!folder || !current) return null
  const branches = state?.branches ?? []
  const canSwitch = branches.length > 1 && typeof window.api.gitCheckout === 'function'

  if (!canSwitch) {
    return (
      <span className="composer-meta-btn composer-branch" title={`Branch atual: ${current}`}>
        <GitBranch size={13} />
        <span>{current}</span>
      </span>
    )
  }

  const switchTo = async (name: string): Promise<void> => {
    if (name === current) return
    setSwitching(true)
    try {
      const result = await window.api.gitCheckout(folder, name)
      if (result.ok) {
        window.dispatchEvent(new CustomEvent(GIT_CHECKOUT_EVENT, { detail: { folder, branch: name } }))
      } else {
        window.alert(`Não consegui trocar para "${name}".\n\n${result.error ?? ''}`.trim())
      }
    } catch (err: unknown) {
      window.alert(err instanceof Error ? err.message : 'Não consegui trocar de branch.')
    } finally {
      setSwitching(false)
      setReload((value) => value + 1)
    }
  }

  const locked = busy || switching
  const title = busy
    ? `Branch atual: ${current}\nEspere o agente terminar para trocar de branch.`
    : `Branch atual: ${current}\nClique para trocar para outra branch local.`
  // HEAD solto não está na lista de branches; entra como opção só para o seletor mostrar o valor.
  const detached = !branches.some((branch) => branch.name === current)

  return (
    <label className={`composer-meta-btn composer-branch can-switch${locked ? ' locked' : ''}`} title={title}>
      <GitBranch size={13} />
      <span>{switching ? 'Trocando…' : current}</span>
      <ChevronDown size={13} />
      <select
        value={current}
        disabled={locked}
        aria-label="Trocar de branch"
        onChange={(e) => void switchTo(e.target.value)}
      >
        {detached && (
          <option value={current} disabled>
            {current}
          </option>
        )}
        {branches.map((branch) => (
          <option key={branch.name} value={branch.name} disabled={branch.worktree !== null}>
            {branch.worktree ? `${branch.name} (aberta na worktree ${folderLabel(branch.worktree)})` : branch.name}
          </option>
        ))}
      </select>
    </label>
  )
}
