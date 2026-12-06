/**
 * Estado da atualização automática, compartilhado entre o processo principal
 * (que consulta o GitHub, baixa e instala) e a interface (banner e Configurações → Sobre).
 */

/** Dados da versão nova encontrada no GitHub Releases. */
export interface UpdateInfo {
  version: string
  /** Notas da release (markdown), já cortadas num tamanho razoável. */
  notes: string
  /** Página da release no GitHub. */
  url: string
}

export interface UpdateProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export type UpdateStatus =
  | { state: 'idle'; currentVersion: string }
  | { state: 'checking'; currentVersion: string; manual: boolean }
  | { state: 'up-to-date'; currentVersion: string; checkedAt: number }
  /** Há versão nova, mas este sistema não instala sozinho: o usuário baixa pela página. */
  | { state: 'available'; currentVersion: string; update: UpdateInfo; manualOnly: true; reason: string }
  | { state: 'downloading'; currentVersion: string; update: UpdateInfo; progress: UpdateProgress }
  | { state: 'downloaded'; currentVersion: string; update: UpdateInfo }
  | { state: 'installing'; currentVersion: string; update: UpdateInfo }
  | { state: 'error'; currentVersion: string; message: string; update: UpdateInfo | null }

/** Intervalo entre verificações automáticas em segundo plano. */
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

/**
 * Compara versões semver simples (1.2.3, com ou sem "v"). Um sufixo de
 * pré-release (1.2.3-beta.1) conta como anterior à versão final.
 * Devolve > 0 se a for maior, < 0 se menor e 0 se iguais.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): { nums: number[]; pre: string } => {
    const clean = v.trim().replace(/^v/i, '').split('+')[0]
    const [core, ...preParts] = clean.split('-')
    const nums = core.split('.').map((n) => Number.parseInt(n, 10) || 0)
    while (nums.length < 3) nums.push(0)
    return { nums, pre: preParts.join('-') }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (pa.pre === pb.pre) return 0
  if (!pa.pre) return 1
  if (!pb.pre) return -1
  return pa.pre < pb.pre ? -1 : 1
}
