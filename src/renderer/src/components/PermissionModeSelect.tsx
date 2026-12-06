import { ChevronDown, ClipboardList, Hand, PencilLine, Zap } from 'lucide-react'
import {
  PERMISSION_MODES,
  PERMISSION_MODE_HINT,
  PERMISSION_MODE_LABEL,
  type PermissionMode
} from '../../../shared/types'

const MODE_ICON: Record<PermissionMode, typeof Zap> = {
  plan: ClipboardList,
  ask: Hand,
  acceptEdits: PencilLine,
  auto: Zap
}

/** Próximo modo do atalho Shift+Tab. */
export function nextPermissionMode(mode: PermissionMode): PermissionMode {
  const index = PERMISSION_MODES.indexOf(mode)
  return PERMISSION_MODES[(index + 1) % PERMISSION_MODES.length]
}

/**
 * Seletor do modo de permissão da conversa. Fica ativo durante a resposta:
 * a troca vale na hora para a sessão em andamento.
 */
export function PermissionModeSelect({
  mode,
  onChange
}: {
  mode: PermissionMode
  onChange: (mode: PermissionMode) => void
}): JSX.Element {
  const Icon = MODE_ICON[mode]
  return (
    <label
      className={`composer-meta-btn permission-mode mode-${mode}`}
      title={`${PERMISSION_MODE_HINT[mode]}\nShift+Tab alterna o modo.`}
    >
      <Icon size={13} />
      <span>{PERMISSION_MODE_LABEL[mode]}</span>
      <ChevronDown size={13} />
      <select
        value={mode}
        aria-label="Modo de permissão"
        onChange={(e) => onChange(e.target.value as PermissionMode)}
      >
        {PERMISSION_MODES.map((item) => (
          <option key={item} value={item} title={PERMISSION_MODE_HINT[item]}>
            {PERMISSION_MODE_LABEL[item]}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Aviso fixo na barra da sessão quando o modo totalmente autônomo está ligado. */
export function AutoModeBadge({ onClick }: { onClick?: () => void }): JSX.Element {
  return (
    <button
      type="button"
      className="auto-mode-badge"
      title={`${PERMISSION_MODE_HINT.auto}\nClique para voltar ao modo Manual.`}
      onClick={onClick}
    >
      <Zap size={12} /> Modo automático
    </button>
  )
}
