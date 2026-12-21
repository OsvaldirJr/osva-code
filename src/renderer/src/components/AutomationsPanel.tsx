import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, Plus, Trash2, Play, Plug, Copy, Share2, Download, FileUp, X, Check, AlertCircle } from 'lucide-react'
import type {
  Automation,
  AutomationHookSource,
  AutomationRun,
  AutomationSchedule,
  AutomationTrigger,
  CliUsageStatus,
  McpServerStatus,
  ModelFlow,
  ProviderConfig
} from '../../../shared/types'
import {
  cliAgentLabel,
  cliChoiceValue,
  parseCliChoice,
  parseCliModel,
  parseModelChoice,
  FLOW_PREFIX
} from '../../../shared/types'
import { ModelChoiceOptions } from './ModelChoice'
import { automationHookUrl } from '../../../shared/types'
import { folderLabel } from '../App'
import {
  editScheduleTrigger,
  newScheduleTrigger,
  nextScheduledSlot,
  parseScheduleTime,
  SCHEDULE_OPTIONS,
  scheduleIsDue,
  scheduleLabel,
  WEEKDAY_NAMES
} from '../../../shared/automationSchedule'
import {
  automationFromShared,
  exportAutomation,
  parseShared,
  shareFileName,
  ShareImportError,
  toShareCode,
  toShareJson
} from '../../../shared/automationShare'

type Toast = { id: number; kind: 'ok' | 'err'; text: string }

function removedNote(removed: string[]): string {
  return removed.length ? ` Removido por segurança: ${removed.join(', ')}.` : ''
}

export const HOOK_SOURCES: { source: AutomationHookSource; label: string; hint: string }[] = [
  { source: 'github', label: 'GitHub', hint: 'Cole a URL em Webhooks do repositório.' },
  { source: 'slack', label: 'Slack', hint: 'Cole a URL num workflow do Slack.' },
  { source: 'teams', label: 'Microsoft Teams', hint: 'Cole a URL num webhook de saída do Teams.' },
  { source: 'sentry', label: 'Sentry', hint: 'Cole a URL nos webhooks do projeto.' },
  { source: 'linear', label: 'Linear', hint: 'Cole a URL nos webhooks do Linear.' },
  { source: 'webhook', label: 'Webhook', hint: 'Envie um POST para esta URL.' },
  { source: 'pagerduty', label: 'PagerDuty', hint: 'Cole a URL numa extensão de webhook.' }
]

export const SCHEDULES = SCHEDULE_OPTIONS
export { scheduleIsDue }

/** Horário, dia da semana e dia do mês de um gatilho agendado, editáveis na própria linha. */
function ScheduleFields({
  trigger,
  onChange
}: {
  trigger: AutomationTrigger
  onChange: (next: AutomationTrigger) => void
}): JSX.Element | null {
  if (trigger.kind !== 'schedule' || trigger.schedule === 'hourly') return null
  const edit = (change: Partial<Pick<AutomationTrigger, 'time' | 'weekday' | 'monthDay'>>): void =>
    onChange(editScheduleTrigger(trigger, change))
  const next = nextScheduledSlot(trigger, Date.now())
  return (
    <div className="auto-schedule">
      {trigger.schedule === 'weekly' && (
        <select
          aria-label="Dia da semana"
          value={trigger.weekday ?? 1}
          onChange={(event) => edit({ weekday: Number(event.target.value) })}
        >
          {WEEKDAY_NAMES.map((name, index) => (
            <option key={name} value={index}>
              {name}
            </option>
          ))}
        </select>
      )}
      {trigger.schedule === 'monthly' && (
        <select
          aria-label="Dia do mês"
          value={trigger.monthDay ?? 1}
          onChange={(event) => edit({ monthDay: Number(event.target.value) })}
        >
          {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
            <option key={day} value={day}>
              dia {day}
            </option>
          ))}
        </select>
      )}
      <input
        type="time"
        aria-label="Horário"
        value={trigger.time ?? ''}
        onChange={(event) => {
          // o campo fica vazio enquanto a pessoa apaga: só grava horário válido
          if (parseScheduleTime(event.target.value)) edit({ time: event.target.value })
        }}
      />
      {next !== null && <span className="auto-schedule-next">Próxima: {formatWhen(next)}</span>}
    </div>
  )
}

function ready(raw: Automation): Automation {
  return {
    ...raw,
    name: raw.name || 'Sem título',
    prompt: raw.prompt || '',
    kind: raw.kind === 'dev' ? 'dev' : 'chat',
    enabled: raw.enabled !== false,
    providerId: raw.providerId ?? null,
    flowId: raw.flowId ?? null,
    cliAgent: raw.cliAgent ?? null,
    cliModel: raw.cliAgent ? (raw.cliModel ?? null) : null,
    triggers: raw.triggers?.length
      ? raw.triggers
      : [{ id: `${raw.id}-manual`, kind: 'manual', label: 'Quando eu rodar' }],
    runs: raw.runs ?? []
  }
}

function formatWhen(timestamp: number): string {
  return new Date(timestamp).toLocaleString('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function Switch({
  on,
  label,
  onToggle
}: {
  on: boolean
  label: string
  onToggle: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      className={`auto-switch ${on ? 'on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
    >
      <span />
    </button>
  )
}

export function AutomationsPanel({
  automations,
  providers,
  flows,
  agents,
  activeProviderId,
  activeFlowId,
  mcpStatus,
  userName,
  hookPort,
  tunnelUrl,
  tunnelBusy,
  tunnelMessage,
  onToggleTunnel,
  runningIds,
  onSave,
  onDelete,
  onRun,
  onOpenSettings
}: {
  automations: Automation[]
  providers: ProviderConfig[]
  flows: ModelFlow[]
  /** CLIs de agente deste computador (Claude Code, Cursor…). */
  agents: CliUsageStatus[]
  activeProviderId: string | null
  activeFlowId: string | null
  mcpStatus: McpServerStatus[]
  userName: string
  hookPort: number
  tunnelUrl: string | null
  tunnelBusy: boolean
  tunnelMessage: string
  onToggleTunnel: () => void
  /** Automações rodando agora: cada uma espera a própria execução terminar. */
  runningIds: string[]
  onSave: (automation: Automation) => void
  onDelete: (id: string) => void
  onRun: (automation: Automation) => void
  onOpenSettings: () => void
}): JSX.Element {
  const items = automations.map(ready)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Automation | null>(null)
  const [tab, setTab] = useState<'settings' | 'history'>('settings')
  const [addingTrigger, setAddingTrigger] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importError, setImportError] = useState('')
  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>()

  const notify = useCallback((kind: Toast['kind'], text: string) => {
    clearTimeout(toastTimer.current)
    setToast({ id: Date.now(), kind, text })
    toastTimer.current = setTimeout(() => setToast(null), kind === 'err' ? 6000 : 4500)
  }, [])

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const share = async (automation: Automation, how: 'code' | 'json' | 'file'): Promise<void> => {
    setShareOpen(false)
    try {
      const { data, removed } = exportAutomation(automation, providers, flows)
      if (how === 'file') {
        const saved = await window.api.saveShareFile(shareFileName(data.automation.name), toShareJson(data))
        if (saved) notify('ok', `Arquivo exportado.${removedNote(removed)}`)
        return
      }
      await navigator.clipboard.writeText(how === 'code' ? toShareCode(data) : toShareJson(data))
      notify('ok', `${how === 'code' ? 'Código' : 'JSON'} copiado para a área de transferência.${removedNote(removed)}`)
    } catch (error) {
      notify('err', `Não deu para exportar: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const closeImport = (): void => {
    setImportOpen(false)
    setImportText('')
    setImportError('')
  }

  const runImport = (text: string): void => {
    try {
      const shared = parseShared(text)
      const automation = ready(
        automationFromShared(shared, {
          providers,
          flows,
          activeProviderId,
          activeFlowId,
          newId: () => crypto.randomUUID()
        })
      )
      onSave(automation)
      closeImport()
      setDraft(automation)
      setEditingId(automation.id)
      notify('ok', `"${automation.name}" importada. Ela entra desligada: revise e ative quando quiser.`)
    } catch (error) {
      const message =
        error instanceof ShareImportError ? error.message : 'Não deu para ler a automatização.'
      setImportError(message)
      notify('err', message)
    }
  }

  const pickImportFile = (): void => {
    void window.api
      .openShareFile()
      .then((content) => {
        if (content === null) return
        setImportText(content)
        runImport(content)
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error)
        setImportError(message)
        notify('err', message)
      })
  }

  const overlays = (
    <>
      {importOpen && (
        <div className="auto-modal-backdrop" onClick={closeImport}>
          <div
            className="auto-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Importar automatização"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="auto-modal-head">
              <h2>Importar automatização</h2>
              <button type="button" className="auto-icon" title="Fechar" onClick={closeImport}>
                <X size={16} />
              </button>
            </div>
            <p>Cole o código ou o JSON que recebeu, ou abra um arquivo .json exportado do OsvaCode.</p>
            <textarea
              autoFocus
              value={importText}
              placeholder="osvacode-automation:… ou { &quot;format&quot;: &quot;osvacode.automation&quot;, … }"
              onChange={(event) => {
                setImportText(event.target.value)
                setImportError('')
              }}
            />
            {importError && (
              <p className="auto-modal-error">
                <AlertCircle size={13} /> {importError}
              </p>
            )}
            <div className="auto-modal-actions">
              <button type="button" className="ghost" onClick={pickImportFile}>
                <FileUp size={14} /> Abrir arquivo…
              </button>
              <button
                type="button"
                className="add add-inline"
                disabled={!importText.trim()}
                onClick={() => runImport(importText)}
              >
                Importar
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div key={toast.id} className={`auto-toast ${toast.kind}`} role="status" aria-live="polite">
          {toast.kind === 'ok' ? <Check size={15} /> : <AlertCircle size={15} />}
          <span>{toast.text}</span>
          <button type="button" title="Fechar" onClick={() => setToast(null)}>
            <X size={13} />
          </button>
        </div>
      )}
    </>
  )

  useEffect(() => {
    setTab('settings')
    setAddingTrigger(false)
    setShareOpen(false)
    if (!editingId) setDraft(null)
  }, [editingId])

  const savedRuns: AutomationRun[] = items.find((item) => item.id === editingId)?.runs ?? []

  const commit = (next: Automation): void => {
    setDraft(next)
    onSave(next)
  }

  const create = (): void => {
    const id = crypto.randomUUID()
    const automation = ready({
      id,
      name: 'Sem título',
      prompt: '',
      kind: 'chat',
      enabled: false,
      providerId: activeFlowId ? null : activeProviderId,
      flowId: activeFlowId,
      triggers: [{ id: crypto.randomUUID(), kind: 'manual', label: 'Quando eu rodar' }],
      runs: []
    })
    onSave(automation)
    setDraft(automation)
    setEditingId(id)
  }

  if (!draft) {
    return (
      <div className="automations">
        <header className="auto-list-header">
          <div>
            <h1>Automatizações</h1>
            <p>Ligue ou desligue cada uma. Abrir entra na configuração.</p>
          </div>
          <div className="auto-header-actions">
            <button type="button" className="ghost" onClick={() => setImportOpen(true)}>
              <Download size={14} /> Importar
            </button>
            <button type="button" className="add add-inline" onClick={create}>
              <Plus size={15} /> Nova
            </button>
          </div>
        </header>

        {items.length === 0 ? (
          <p className="automations-empty">Nenhuma automatização ainda.</p>
        ) : (
          <ul className="auto-list">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="auto-list-open"
                  onClick={() => {
                    setDraft(item)
                    setEditingId(item.id)
                  }}
                >
                  <strong>{item.name}</strong>
                  <span>
                    {item.enabled !== false ? 'Ativa' : 'Inativa'}
                    {' · '}
                    {item.folder ? folderLabel(item.folder) : 'Chat'}
                  </span>
                </button>
                <Switch
                  on={item.enabled !== false}
                  label={item.enabled !== false ? 'Desativar' : 'Ativar'}
                  onToggle={() => onSave({ ...item, enabled: item.enabled === false })}
                />
              </li>
            ))}
          </ul>
        )}
        {overlays}
      </div>
    )
  }

  const selectedAgent = draft.cliAgent ?? null
  const selectedFlow = selectedAgent ? null : (flows.find((item) => item.id === draft.flowId) ?? null)
  const provider =
    selectedAgent || selectedFlow
      ? undefined
      : providers.find((item) => item.id === (draft.providerId || activeProviderId))
  const modelLabel = selectedAgent
    ? cliAgentLabel(selectedAgent, draft.cliModel)
    : selectedFlow?.name.trim() || provider?.name || 'Modelo'
  const modelValue = selectedAgent
    ? cliChoiceValue(selectedAgent, draft.cliModel)
    : draft.flowId
      ? `${FLOW_PREFIX}${draft.flowId}`
      : draft.providerId || activeProviderId || ''
  const hasManual = (draft.triggers ?? []).some((trigger) => trigger.kind === 'manual')
  // com horário dá para repetir (ex.: todo dia às 09:00 e às 18:00); só "A cada hora" é único
  const hasSchedule = (schedule: AutomationSchedule): boolean =>
    schedule === 'hourly' && (draft.triggers ?? []).some((trigger) => trigger.schedule === schedule)
  const canRun = draft.enabled !== false && draft.prompt.trim().length > 0 && !runningIds.includes(draft.id)

  return (
    <div className="automations auto-editor">
      <button
        type="button"
        className="auto-back"
        onClick={() => {
          onSave(draft)
          setEditingId(null)
        }}
      >
        <ChevronLeft size={16} /> Automatizações
      </button>

      <div className="auto-title-row">
        <input
          className="auto-title"
          value={draft.name}
          aria-label="Nome"
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          onBlur={() => onSave({ ...draft, name: draft.name.trim() || 'Sem título' })}
        />
        <div className="auto-share-wrap">
          <button
            type="button"
            className="auto-icon"
            title="Compartilhar"
            aria-expanded={shareOpen}
            onClick={() => setShareOpen((open) => !open)}
          >
            <Share2 size={15} /> Compartilhar
          </button>
          {shareOpen && (
            <div className="auto-add-menu auto-share-menu">
              <button type="button" onClick={() => void share(draft, 'code')}>
                <Copy size={13} /> Copiar código
              </button>
              <button type="button" onClick={() => void share(draft, 'json')}>
                <Copy size={13} /> Copiar JSON
              </button>
              <button type="button" onClick={() => void share(draft, 'file')}>
                <Download size={13} /> Salvar arquivo .json
              </button>
              <p className="auto-add-label">
                Chaves, tokens, pasta, URLs de webhook e histórico ficam de fora.
              </p>
            </div>
          )}
        </div>
        <button
          type="button"
          className="auto-icon"
          title="Apagar"
          onClick={() => {
            onDelete(draft.id)
            setEditingId(null)
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>

      <div className="auto-meta">
        <Switch
          on={draft.enabled !== false}
          label={draft.enabled !== false ? 'Desativar' : 'Ativar'}
          onToggle={() => commit({ ...draft, enabled: draft.enabled === false })}
        />
        <span>{draft.enabled !== false ? 'Ativa' : 'Inativa'}</span>
        <span className="auto-meta-sep" />
        <button
          type="button"
          className="auto-meta-btn"
          onClick={() => {
            void window.api.pickFolder().then((picked) => {
              if (!picked) return
              commit({ ...draft, kind: 'dev', folder: picked })
            })
          }}
        >
          {draft.folder ? folderLabel(draft.folder) : 'Selecionar pasta'}
        </button>
        {draft.folder && (
          <button
            type="button"
            className="auto-meta-btn"
            onClick={() => {
              const next = { ...draft, kind: 'chat' as const }
              delete next.folder
              commit(next)
            }}
          >
            Chat
          </button>
        )}
        <span className="auto-meta-sep" />
        <span>Por {userName}</span>
      </div>

      <div className="auto-tabs">
        <button type="button" className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>
          Configurações
        </button>
        <button type="button" className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
          Histórico
        </button>
      </div>

      {tab === 'history' ? (
        <section className="auto-block">
          <h2>Histórico</h2>
          {savedRuns.length === 0 ? (
            <p className="automations-empty">Nenhuma execução ainda.</p>
          ) : (
            <ul className="auto-card">
              {savedRuns.map((run) => (
                <li key={`${run.conversationId}-${run.at}`}>
                  <span>Rodou</span>
                  <time>{formatWhen(run.at)}</time>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          <section className="auto-block">
            <h2>Gatilhos</h2>
            <div className="auto-card">
              {(draft.triggers ?? []).map((trigger) => (
                <div key={trigger.id} className="auto-tool">
                  <div className="auto-trigger-main">
                    {trigger.kind === 'schedule' ? scheduleLabel(trigger) : trigger.label}
                    <ScheduleFields
                      trigger={trigger}
                      onChange={(next) =>
                        commit({
                          ...draft,
                          triggers: (draft.triggers ?? []).map((item) => (item.id === next.id ? next : item))
                        })
                      }
                    />
                    {trigger.kind === 'hook' && trigger.token && (
                      <button
                        type="button"
                        className="auto-hook-url"
                        title={HOOK_SOURCES.find((item) => item.source === trigger.source)?.hint}
                        onClick={() =>
                          void navigator.clipboard.writeText(
                            tunnelUrl
                              ? `${tunnelUrl.replace(/\/$/, '')}/hooks/${trigger.token}`
                              : automationHookUrl(trigger.token!, hookPort)
                          )
                        }
                      >
                        <Copy size={12} />{' '}
                        {tunnelUrl
                          ? `${tunnelUrl.replace(/\/$/, '')}/hooks/${trigger.token}`
                          : automationHookUrl(trigger.token, hookPort)}
                      </button>
                    )}
                  </div>
                  <div className="auto-tool-actions">
                    {trigger.kind === 'manual' && (
                      <button type="button" disabled={!canRun} onClick={() => onRun(draft)}>
                        <Play size={13} /> Rodar
                      </button>
                    )}
                    <button
                      type="button"
                      title="Remover gatilho"
                      onClick={() =>
                        commit({
                          ...draft,
                          triggers: (draft.triggers ?? []).filter((item) => item.id !== trigger.id)
                        })
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
              <div className="auto-add-wrap">
                <button type="button" className="auto-add" onClick={() => setAddingTrigger((open) => !open)}>
                  <Plus size={14} /> Adicionar gatilho
                </button>
                {addingTrigger && (
                  <div className="auto-add-menu">
                    <button
                      type="button"
                      disabled={hasManual}
                      onClick={() => {
                        if (hasManual) return
                        commit({
                          ...draft,
                          triggers: [
                            ...(draft.triggers ?? []),
                            { id: crypto.randomUUID(), kind: 'manual', label: 'Quando eu rodar', createdAt: Date.now() }
                          ]
                        })
                        setAddingTrigger(false)
                      }}
                    >
                      Quando eu rodar
                    </button>
                    <p className="auto-add-label">Agendado</p>
                    {SCHEDULES.map((item) => (
                      <button
                        key={item.schedule}
                        type="button"
                        disabled={hasSchedule(item.schedule)}
                        onClick={() => {
                          if (hasSchedule(item.schedule)) return
                          commit({
                            ...draft,
                            triggers: [...(draft.triggers ?? []), newScheduleTrigger(crypto.randomUUID(), item.schedule)]
                          })
                          setAddingTrigger(false)
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                    <p className="auto-add-label">Ferramentas</p>
                    {HOOK_SOURCES.map((item) => (
                      <button
                        key={item.source}
                        type="button"
                        onClick={() => {
                          commit({
                            ...draft,
                            triggers: [
                              ...(draft.triggers ?? []),
                              {
                                id: crypto.randomUUID(),
                                kind: 'hook',
                                source: item.source,
                                label: item.label,
                                token: crypto.randomUUID().replace(/-/g, ''),
                                createdAt: Date.now()
                              }
                            ]
                          })
                          setAddingTrigger(false)
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="auto-tunnel">
              <button type="button" disabled={tunnelBusy} onClick={onToggleTunnel}>
                {tunnelBusy ? 'Abrindo túnel…' : tunnelUrl ? 'Encerrar túnel' : 'Abrir túnel público'}
              </button>
              {tunnelUrl && <span className="auto-tunnel-url">{tunnelUrl}</span>}
            </div>
            {tunnelMessage && <p className="auto-hint">{tunnelMessage}</p>}
            <p className="auto-hint">
              O ícone na barra de menus mantém horários e webhooks com a janela fechada. Se o app estiver fechado no
              horário marcado, a automatização roda uma vez assim que ele abrir. Sem túnel, a URL fica neste
              computador. Com o túnel aberto, a URL copiada chega da internet.
            </p>
          </section>

          <section className="auto-block">
            <h2>Instruções do agente</h2>
            <div className="auto-instructions">
              <textarea
                value={draft.prompt}
                placeholder="Digite o pedido. Use / para comandos."
                onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
                onBlur={() => onSave(draft)}
              />
              <label className="auto-model">
                <span>{modelLabel}</span>
                <select
                  value={modelValue}
                  onChange={(event) => {
                    const value = event.target.value
                    const agent = parseCliChoice(value)
                    if (agent) {
                      commit({
                        ...draft,
                        cliAgent: agent,
                        cliModel: parseCliModel(value),
                        providerId: null,
                        flowId: null
                      })
                      return
                    }
                    const choice = parseModelChoice(value)
                    commit({
                      ...draft,
                      cliAgent: null,
                      cliModel: null,
                      providerId: choice.flowId ? null : choice.providerId,
                      flowId: choice.flowId
                    })
                  }}
                >
                  <ModelChoiceOptions providers={providers} flows={flows} agents={agents} />
                </select>
              </label>
            </div>
          </section>

          <section className="auto-block">
            <h2>Ferramentas</h2>
            <div className="auto-card">
              {mcpStatus.filter((server) => server.connected).map((server) => (
                <div key={server.id} className="auto-tool">
                  <span>
                    <Plug size={14} /> {server.name}
                    <em>{server.tools.length} ferramenta{server.tools.length === 1 ? '' : 's'}</em>
                  </span>
                </div>
              ))}
              <button type="button" className="auto-add" onClick={onOpenSettings}>
                <Plus size={14} /> Adicionar ferramenta ou MCP
              </button>
            </div>
          </section>
        </>
      )}
      {overlays}
    </div>
  )
}
