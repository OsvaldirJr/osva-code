import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Copy,
  Laptop,
  Lightbulb,
  Plus,
  PlugZap,
  Server,
  Trash2,
  User,
  X
} from 'lucide-react'
import type { AppSettings, BotFlow, BotsConfig, OpenBotBot, OpenBotHostMode, OpenBotServerConfig, OpenBotStatus } from '../../../shared/types'
import { OPENBOT_LOCAL_URL, OPENBOT_TIPS, normalizeBotsConfig } from '../../../shared/bots'

export function botInitials(name: string): string {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

/** Cor estável por Bot, a partir do avatarSeed. */
export function botHue(seed: string): number {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

export function BotAvatar({ bot, size = 28 }: { bot: Pick<OpenBotBot, 'name' | 'avatarSeed'>; size?: number }): JSX.Element {
  const hue = botHue(bot.avatarSeed || bot.name)
  return (
    <span
      className="bot-avatar"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.4,
        background: `hsl(${hue} 60% 30%)`,
        color: `hsl(${hue} 90% 85%)`
      }}
    >
      {botInitials(bot.name)}
    </span>
  )
}

function CopyLine({ command }: { command: string }): JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="bots-cmd">
      <code>{command}</code>
      <button
        type="button"
        className="ghost icon"
        title="Copiar"
        onClick={() => {
          void navigator.clipboard.writeText(command).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </div>
  )
}

export function BotsSettingsPanel({
  draft,
  setDraft
}: {
  draft: AppSettings
  setDraft: Dispatch<SetStateAction<AppSettings>>
}): JSX.Element {
  const cfg = normalizeBotsConfig(draft.bots)
  const [status, setStatus] = useState<OpenBotStatus | null>(null)
  const [testing, setTesting] = useState(false)

  const setCfg = (fn: (c: BotsConfig) => BotsConfig): void =>
    setDraft((d) => ({ ...d, bots: fn(normalizeBotsConfig(d.bots)) }))
  const setServer = (patch: Partial<OpenBotServerConfig>): void =>
    setCfg((c) => ({ ...c, server: { ...c.server, ...patch } }))
  const setFlow = (id: string, patch: Partial<BotFlow>): void =>
    setCfg((c) => ({ ...c, flows: c.flows.map((f) => (f.id === id ? { ...f, ...patch } : f)) }))

  const test = async (server: OpenBotServerConfig = cfg.server): Promise<void> => {
    setTesting(true)
    try {
      setStatus(await window.api.testOpenBot(server))
    } finally {
      setTesting(false)
    }
  }

  // confere o servidor salvo ao abrir a aba, para já listar os Bots nos fluxos
  useEffect(() => {
    if (cfg.server.url) void test()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const bots = status?.ok ? (status.bots ?? []) : []
  const botById = new Map(bots.map((b) => [b.id, b]))

  const switchMode = (mode: OpenBotHostMode): void => {
    const patch: Partial<OpenBotServerConfig> = { mode }
    if (mode === 'local' && !cfg.server.url) patch.url = OPENBOT_LOCAL_URL
    if (mode === 'server' && cfg.server.url === OPENBOT_LOCAL_URL) patch.url = ''
    setServer(patch)
    setStatus(null)
  }

  const addFlow = (): void => {
    setCfg((c) => ({
      ...c,
      flows: [
        ...c.flows,
        { id: crypto.randomUUID(), name: `Fluxo ${c.flows.length + 1}`, botIds: bots[0] ? [bots[0].id] : [] }
      ]
    }))
  }

  const moveBot = (flow: BotFlow, index: number, delta: number): void => {
    const next = [...flow.botIds]
    const target = index + delta
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    setFlow(flow.id, { botIds: next })
  }

  const tips = OPENBOT_TIPS[cfg.server.mode]

  return (
    <div className="bots-settings">
      <p className="help">
        Os Bots vêm do <a href="https://open.bot" target="_blank" rel="noreferrer">OpenBot</a> (CopilotKit): um
        servidor que roda assistentes com navegador, ferramentas e memória próprios. O OsvaCode conversa com esse
        servidor pela API. Configure o servidor aqui e monte fluxos de Bots que respondem um depois do outro.
      </p>

      {/* 1. Servidor */}
      <section className="card bots-section">
        <header className="bots-section-head">
          <span className="bots-step">1</span>
          <div>
            <strong>Servidor do OpenBot</strong>
            <span>Onde os Bots rodam.</span>
          </div>
          {status && (
            <span className={`status ${status.ok ? 'ok' : 'err'}`}>● {status.ok ? 'conectado' : 'sem conexão'}</span>
          )}
        </header>

        <div className="bots-mode">
          <button type="button" className={cfg.server.mode === 'local' ? 'active' : ''} onClick={() => switchMode('local')}>
            <Laptop size={18} />
            <strong>Nesta máquina</strong>
            <span>Docker no seu computador</span>
          </button>
          <button type="button" className={cfg.server.mode === 'server' ? 'active' : ''} onClick={() => switchMode('server')}>
            <Server size={18} />
            <strong>Num servidor</strong>
            <span>VPS, nuvem ou Kubernetes</span>
          </button>
        </div>

        <div className="card-row">
          <label>
            Endereço da API
            <input
              value={cfg.server.url}
              placeholder={cfg.server.mode === 'local' ? OPENBOT_LOCAL_URL : 'https://bots.seudominio.com'}
              onChange={(e) => setServer({ url: e.target.value })}
            />
          </label>
          <label style={{ maxWidth: 170 }}>
            Organização
            <input
              value={cfg.server.organizationId}
              placeholder="default"
              onChange={(e) => setServer({ organizationId: e.target.value })}
            />
          </label>
        </div>
        <div className="card-row">
          <label>
            Chave de API {status?.edition === 'personal' ? '(não precisa na edição pessoal)' : '(obk_…)'}
            <input
              type="password"
              value={cfg.server.apiKey}
              placeholder={status?.edition === 'personal' ? 'Edição pessoal: deixe vazio' : 'obk_…'}
              onChange={(e) => setServer({ apiKey: e.target.value })}
            />
          </label>
        </div>
        <div className="card-actions">
          <button
            className="ghost"
            disabled={testing || !cfg.server.url}
            onClick={() => void test()}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <PlugZap size={14} /> {testing ? 'Testando…' : 'Testar conexão'}
          </button>
        </div>
        {status &&
          (status.ok ? (
            <div className="bots-status ok">
              <Check size={14} />
              <span>
                Conectado em {status.latencyMs} ms · edição {status.edition === 'personal' ? 'pessoal' : 'equipe'} ·{' '}
                {bots.length} {bots.length === 1 ? 'Bot disponível' : 'Bots disponíveis'}
              </span>
            </div>
          ) : (
            <div className="bots-status err">
              <X size={14} />
              <span>{status.error}</span>
            </div>
          ))}
      </section>

      {/* 2. Fluxos */}
      <section className="card bots-section">
        <header className="bots-section-head">
          <span className="bots-step">2</span>
          <div>
            <strong>Fluxos de Bots</strong>
            <span>
              Com um Bot, ele responde sozinho. Com dois ou mais, vira uma conversa em grupo: cada um responde na
              ordem da seta, vendo o que os anteriores disseram.
            </span>
          </div>
        </header>

        {cfg.flows.length === 0 && (
          <div className="bots-empty">
            <Bot size={22} />
            <span>
              Nenhum fluxo ainda. No menu Bots você já pode falar com cada Bot sozinho; um fluxo junta vários, por
              exemplo "Pesquisador → Revisor".
            </span>
          </div>
        )}

        {cfg.flows.map((flow) => {
          const available = bots.filter((b) => !flow.botIds.includes(b.id))
          return (
            <div className="bots-flow" key={flow.id}>
              <div className="card-row bots-flow-head">
                <label>
                  Nome do fluxo
                  <input value={flow.name} onChange={(e) => setFlow(flow.id, { name: e.target.value })} />
                </label>
                <label>
                  Para que serve (opcional)
                  <input
                    value={flow.description ?? ''}
                    placeholder="ex.: pesquisar e revisar um texto"
                    onChange={(e) => setFlow(flow.id, { description: e.target.value })}
                  />
                </label>
                <button
                  className="ghost icon"
                  title="Apagar fluxo"
                  onClick={() => setCfg((c) => ({ ...c, flows: c.flows.filter((f) => f.id !== flow.id) }))}
                >
                  <Trash2 size={14} />
                </button>
              </div>

              <div className="bots-pipeline">
                <div className="bots-node you">
                  <span className="bot-avatar" style={{ width: 28, height: 28 }}>
                    <User size={14} />
                  </span>
                  <span>Você</span>
                </div>
                {flow.botIds.map((id, index) => {
                  const bot = botById.get(id)
                  return (
                    <div className="bots-pipeline-step" key={id}>
                      <span className="bots-arrow">→</span>
                      <div className={`bots-node ${bot ? '' : 'missing'}`} title={bot?.roleDescription || id}>
                        <BotAvatar bot={bot ?? { name: '?', avatarSeed: id }} />
                        <div className="bots-node-text">
                          <strong>{bot?.name ?? 'Bot não encontrado'}</strong>
                          <span>{bot ? bot.title || (bot.builtIn ? 'Do OpenBot' : 'Agente próprio') : id.slice(0, 12)}</span>
                        </div>
                        <div className="bots-node-tools">
                          <button className="ghost icon" title="Responder antes" disabled={index === 0} onClick={() => moveBot(flow, index, -1)}>
                            <ArrowLeft size={12} />
                          </button>
                          <button
                            className="ghost icon"
                            title="Responder depois"
                            disabled={index === flow.botIds.length - 1}
                            onClick={() => moveBot(flow, index, 1)}
                          >
                            <ArrowRight size={12} />
                          </button>
                          <button
                            className="ghost icon"
                            title="Tirar do fluxo"
                            onClick={() => setFlow(flow.id, { botIds: flow.botIds.filter((b) => b !== id) })}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
                <div className="bots-pipeline-step">
                  <span className="bots-arrow">→</span>
                  <select
                    className="bots-add-select"
                    value=""
                    disabled={available.length === 0 || flow.botIds.length >= 20}
                    onChange={(e) => {
                      if (e.target.value) setFlow(flow.id, { botIds: [...flow.botIds, e.target.value] })
                    }}
                  >
                    <option value="">
                      {bots.length === 0 ? 'Conecte o servidor para ver os Bots' : available.length === 0 ? 'Todos os Bots já estão aqui' : '+ Adicionar Bot'}
                    </option>
                    {available.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.title ? ` — ${b.title}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="help">
                {flow.botIds.length === 0
                  ? 'Adicione pelo menos um Bot.'
                  : flow.botIds.length === 1
                    ? 'Conversa direta com um Bot.'
                    : `Conversa em grupo: ${flow.botIds.length} Bots respondem em sequência a cada mensagem. Cite um pelo nome para só ele responder.`}
              </p>
            </div>
          )
        })}

        <button className="add" onClick={addFlow} style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
          <Plus size={16} /> Novo fluxo
        </button>
      </section>

      {/* 3. Como usar */}
      <section className="card bots-section">
        <header className="bots-section-head">
          <span className="bots-step">3</span>
          <div>
            <strong>Como usar no OsvaCode</strong>
            <span>Depois de salvar.</span>
          </div>
        </header>
        <ol className="bots-usage">
          <li>
            Abra <strong>Bots</strong> no menu da esquerda.
          </li>
          <li>Escolha um fluxo ou um Bot sozinho e escreva a mensagem.</li>
          <li>
            O servidor roda os Bots mesmo que você feche a janela: a resposta aparece quando ficar pronta, e a mesma
            conversa também fica no painel web do OpenBot.
          </li>
          <li>Para criar Bots, dar ferramentas (apps), rotinas e memória, use o painel web do OpenBot (porta 3010 na máquina local).</li>
        </ol>
      </section>

      {/* Dicas */}
      <section className="card bots-section bots-tips">
        <header className="bots-section-head">
          <span className="bots-step tip">
            <Lightbulb size={14} />
          </span>
          <div>
            <strong>{cfg.server.mode === 'local' ? 'Dicas: rodar na sua máquina' : 'Dicas: rodar num servidor'}</strong>
            <span>{tips.intro}</span>
          </div>
        </header>
        <ol className="bots-tip-list">
          {tips.steps.map((step) => (
            <li key={step.title}>
              <strong>{step.title}</strong>
              <span>{step.text}</span>
              {step.commands?.map((c) => <CopyLine key={c} command={c} />)}
            </li>
          ))}
        </ol>
        <p className="help">
          Documentação completa:{' '}
          <a href="https://github.com/CopilotKit/OpenBot#readme" target="_blank" rel="noreferrer">
            github.com/CopilotKit/OpenBot
          </a>
          . Problemas de conexão: confira se a porta 3001 responde, se o endereço não tem /api no final e, na edição
          equipe, se a chave é da mesma organização.
        </p>
      </section>
    </div>
  )
}
