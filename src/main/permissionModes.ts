import { isAbsolute, relative, resolve } from 'path'
import type { PermissionKind, PermissionMode } from '../shared/types'

/**
 * Decisão do app pelo modo de permissão, antes de perguntar na tela.
 * Vale para todos os agentes (modelos comuns e CLIs): o CLI pode ter a flag equivalente,
 * mas é aqui que o modo é garantido.
 */
export type ModeDecision = 'allow' | 'deny' | 'ask'

/** true quando o caminho está dentro da pasta de trabalho. */
export function insideFolder(folder: string | null, path: string | undefined): boolean {
  if (!folder || !path) return false
  const full = isAbsolute(path) ? resolve(path) : resolve(folder, path)
  const rel = relative(resolve(folder), full)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function decideByMode(
  mode: PermissionMode,
  kind: PermissionKind | undefined,
  folder: string | null,
  path?: string
): ModeDecision {
  const what = kind ?? 'other'
  switch (mode) {
    case 'auto':
      return 'allow'
    case 'plan':
      // Planejar só lê: nada de escrita nem comando antes de o plano ser aprovado.
      if (what === 'edit' || what === 'execute') return 'deny'
      return what === 'read' ? 'allow' : 'ask'
    case 'acceptEdits':
      if (what === 'read') return 'allow'
      if (what === 'edit') return insideFolder(folder, path) ? 'allow' : 'ask'
      return 'ask'
    case 'ask':
    default:
      return what === 'read' ? 'allow' : 'ask'
  }
}

/** Texto que o agente recebe quando o modo barra a ação. */
export function modeDenialMessage(mode: PermissionMode): string {
  return mode === 'plan'
    ? 'Bloqueado pelo modo Planejamento: não altere arquivos nem rode comandos. Termine o plano e espere o usuário aprová-lo.'
    : 'O usuário negou a permissão. Não tente de novo; pergunte como ele prefere prosseguir.'
}

/** Canal do modo de uma geração: o app troca o modo e o processo em andamento é avisado. */
export interface ModeChannel {
  get(): PermissionMode
  /** Devolve a função que cancela a inscrição. */
  subscribe(listener: (mode: PermissionMode) => void): () => void
}

export function createModeChannel(initial: PermissionMode): ModeChannel & { set(mode: PermissionMode): void } {
  let current = initial
  const listeners = new Set<(mode: PermissionMode) => void>()
  return {
    get: () => current,
    set(mode) {
      if (mode === current) return
      current = mode
      for (const listener of listeners) listener(mode)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

/** Valor de `--permission-mode` do Claude Code. Versões novas trocaram 'default' por 'manual'. */
export function claudePermissionMode(mode: PermissionMode, help: string): string {
  if (mode === 'plan') return 'plan'
  if (mode === 'auto') return 'bypassPermissions'
  // O acceptEdits do Claude também aprova sozinho mkdir/mv/rm: aqui ele roda no modo padrão
  // e o app libera só as edições dentro da pasta (decideByMode).
  return /"default"/.test(help) || !/"manual"/.test(help) ? 'default' : 'manual'
}

/**
 * Modo de sessão do ACP equivalente ao do app. Cada CLI dá nomes próprios aos modos
 * (Gemini: default/autoEdit/yolo/plan; Cursor: agent/ask/plan; OpenCode: build/plan…).
 */
export function pickAcpMode(mode: PermissionMode, available: { id: string; name?: string }[]): string | null {
  const patterns: Record<PermissionMode, RegExp[]> = {
    plan: [/(^|[#/_-])plan$/i, /(^|[#/_-])(ask|read.?only)$/i],
    ask: [/(^|[#/_-])(default|manual|normal)$/i, /(^|[#/_-])(agent|build|code)$/i],
    acceptEdits: [/auto.?edit|accept.?edits?/i, /(^|[#/_-])(default|agent|build|code)$/i],
    // sem modo autônomo no CLI, o modo normal basta: o app aprova tudo sozinho
    auto: [
      /yolo|bypass|full.?auto|dangerous|(^|[#/_-])auto$/i,
      /auto.?edit|accept.?edits?/i,
      /(^|[#/_-])(default|manual|normal|agent|build|code)$/i
    ]
  }
  for (const pattern of patterns[mode]) {
    const found = available.find((item) => pattern.test(item.id) || (item.name ? pattern.test(item.name) : false))
    if (found) return found.id
  }
  return null
}
