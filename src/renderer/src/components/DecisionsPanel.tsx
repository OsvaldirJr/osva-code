import { useState, type Dispatch, type SetStateAction } from 'react'
import { Plus, Sparkles, PlugZap, Key } from 'lucide-react'
import type { AppSettings, DecisionProviderConfig, DecisionsConfig, JevHost } from '../../../shared/types'
import { GOOGLE_DECISIONS_PRESET, JEV_PRESETS, decisionPreset } from '../../../shared/decisions'

type TestState = { status: 'running' } | { status: 'ok'; text: string } | { status: 'error'; text: string }

const EMPTY: DecisionsConfig = { providers: [], activeProviderId: null }

export function DecisionsPanel({
  draft,
  setDraft
}: {
  draft: AppSettings
  setDraft: Dispatch<SetStateAction<AppSettings>>
}): JSX.Element {
  const cfg = draft.decisions ?? EMPTY
  const [tests, setTests] = useState<Record<string, TestState>>({})

  const setCfg = (fn: (c: DecisionsConfig) => DecisionsConfig): void =>
    setDraft((d) => ({ ...d, decisions: fn(d.decisions ?? EMPTY) }))

  const update = (id: string, patch: Partial<DecisionProviderConfig>): void =>
    setCfg((c) => ({ ...c, providers: c.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))

  const add = (provider: Omit<DecisionProviderConfig, 'id'>): void => {
    const id = crypto.randomUUID()
    setCfg((c) => ({
      providers: [...c.providers, { id, ...provider }],
      activeProviderId: c.activeProviderId ?? id
    }))
  }

  const addJev = (): void => {
    const p = JEV_PRESETS.typesafe
    add({ name: 'Jev (TypeSafe)', kind: 'jev', host: 'typesafe', endpoint: p.endpoint, apiKey: '', model: p.model })
  }

  const addGoogle = (): void => {
    const p = GOOGLE_DECISIONS_PRESET
    add({ name: p.label, kind: 'google', endpoint: p.endpoint, apiKey: '', model: p.model })
  }

  const remove = (id: string): void =>
    setCfg((c) => {
      const providers = c.providers.filter((p) => p.id !== id)
      return {
        providers,
        activeProviderId: c.activeProviderId === id ? (providers[0]?.id ?? null) : c.activeProviderId
      }
    })

  /** Trocar o serviço do Jev reaplica URL e modelo padrão daquele serviço. */
  const changeHost = (id: string, host: JevHost): void => {
    const preset = JEV_PRESETS[host]
    update(id, { host, endpoint: preset.endpoint, model: preset.model })
  }

  const test = async (p: DecisionProviderConfig): Promise<void> => {
    setTests((t) => ({ ...t, [p.id]: { status: 'running' } }))
    try {
      const r = await window.api.testDecisionProvider(p)
      const a = r.answers.is_greeting
      const detail =
        a?.type === 'noul' ? `"Olá, tudo bem?" é cumprimento: ${Math.round(a.yes * 100)}%` : 'sem resposta do modelo'
      setTests((t) => ({ ...t, [p.id]: { status: 'ok', text: `Funcionou (${r.model}, ${r.latencyMs} ms). ${detail}.` } }))
    } catch (err) {
      const msg = (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      setTests((t) => ({ ...t, [p.id]: { status: 'error', text: msg } }))
    }
  }

  return (
    <>
      <p className="help">
        Modelos de decisão não escrevem texto: recebem um conteúdo e perguntas fechadas (sim/não, escolha entre opções
        ou nota numa escala) e devolvem a probabilidade de cada resposta. São rápidos e baratos para rotear pedidos,
        checar políticas e decidir se uma ferramenta pode rodar. O provedor marcado como ativo é o que o app usa.
      </p>

      {cfg.providers.length === 0 && (
        <p className="help">Nenhuma API de decisão configurada ainda.</p>
      )}

      {cfg.providers.map((p) => {
        const preset = decisionPreset(p)
        const t = tests[p.id]
        return (
          <div className="card" key={p.id}>
            <div className="card-row">
              <label>
                Nome
                <input value={p.name} onChange={(e) => update(p.id, { name: e.target.value })} />
              </label>
              {p.kind === 'jev' ? (
                <label>
                  Serviço do Jev
                  <select value={p.host ?? 'typesafe'} onChange={(e) => changeHost(p.id, e.target.value as JevHost)}>
                    {(Object.keys(JEV_PRESETS) as JevHost[]).map((h) => (
                      <option key={h} value={h}>
                        {JEV_PRESETS[h].label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  Provedor
                  <input value="Google (Gemini Decisions)" disabled />
                </label>
              )}
            </div>
            <div className="card-row">
              <label>
                Endpoint
                <input
                  value={p.endpoint}
                  placeholder={preset.endpoint}
                  onChange={(e) => update(p.id, { endpoint: e.target.value })}
                />
              </label>
              <label>
                Modelo
                <input
                  value={p.model}
                  placeholder={preset.model}
                  onChange={(e) => update(p.id, { model: e.target.value })}
                />
              </label>
            </div>
            <div className="card-row">
              <label>
                Chave de API
                <input type="password" value={p.apiKey} onChange={(e) => update(p.id, { apiKey: e.target.value })} />
              </label>
            </div>
            <p className="help">
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <Key size={14} /> Crie a chave
              </strong>{' '}
              em{' '}
              <a href={preset.keyUrl} target="_blank" rel="noreferrer">
                {preset.keyUrl.replace(/^https:\/\//, '')}
              </a>
              .
            </p>
            <div className="card-actions">
              <label className="radio">
                <input
                  type="radio"
                  name="active-decision-provider"
                  checked={cfg.activeProviderId === p.id}
                  onChange={() => setCfg((c) => ({ ...c, activeProviderId: p.id }))}
                />
                Usar esta API de decisão
              </label>
              <button
                className="ghost"
                disabled={t?.status === 'running' || !p.apiKey}
                onClick={() => void test(p)}
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <PlugZap size={14} /> {t?.status === 'running' ? 'Testando…' : 'Testar conexão'}
              </button>
              <button className="danger" onClick={() => remove(p.id)}>
                Remover
              </button>
            </div>
            {t && t.status !== 'running' && <p className={`help ${t.status === 'error' ? 'warn' : ''}`}>{t.text}</p>}
          </div>
        )
      })}

      <div className="add-row">
        <button className="add" onClick={addJev} style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
          <Plus size={16} /> Adicionar Jev (TypeSafe)
        </button>
        <button className="add" onClick={addGoogle} style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
          <Sparkles size={16} /> Adicionar Gemini Decisions (Google)
        </button>
      </div>
    </>
  )
}
