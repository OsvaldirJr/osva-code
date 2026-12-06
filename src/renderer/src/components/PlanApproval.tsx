import { useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { PERMISSION_MODE_LABEL, type PermissionMode } from '../../../shared/types'

const EXECUTION_MODES: PermissionMode[] = ['acceptEdits', 'ask', 'auto']

export const PLAN_APPROVED_MESSAGE =
  'Plano aprovado. Execute o plano acima, passo a passo, e no fim resuma o que foi feito.'

/** Barra sob o plano gerado no modo Planejamento: aprova e troca para o modo de execução escolhido. */
export function PlanApproval({
  defaultMode,
  disabled,
  onApprove
}: {
  defaultMode: PermissionMode
  disabled?: boolean
  onApprove: (mode: PermissionMode) => void
}): JSX.Element {
  const [mode, setMode] = useState<PermissionMode>(EXECUTION_MODES.includes(defaultMode) ? defaultMode : 'acceptEdits')
  return (
    <div className="plan-approval">
      <span className="plan-approval-label">
        <ClipboardCheck size={14} /> Plano pronto. Nada foi alterado ainda.
      </span>
      <label className="plan-approval-mode">
        Executar em
        <select value={mode} onChange={(e) => setMode(e.target.value as PermissionMode)} disabled={disabled}>
          {EXECUTION_MODES.map((item) => (
            <option key={item} value={item}>
              {PERMISSION_MODE_LABEL[item]}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="plan-approve-btn" disabled={disabled} onClick={() => onApprove(mode)}>
        Aprovar plano e iniciar execução
      </button>
    </div>
  )
}
