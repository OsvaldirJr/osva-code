import { useCallback, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowUp, Bot, Loader2, RefreshCw, Settings, Users, Workflow } from 'lucide-react'
import type { BotFlow, BotsConfig, OpenBotBot, OpenBotMessage, OpenBotStatus } from '../../../shared/types'
import { normalizeBotsConfig } from '../../../shared/bots'
import { BotAvatar } from './BotsSettingsPanel'

/** O que está aberto: um fluxo salvo ou um Bot sozinho. */
type Target = { kind: 'flow'; flow: BotFlow } | { kind: 'bot'; bot: OpenBotBot }

const POLL_MS = 1500
const WAIT_LIMIT_MS = 5 * 60_000
const PENDING = new Set(['queued', 'running'])

function targetKey(t: Target): string {
  return t.kind === 'flow' ? `flow:${t.flow.id}` : `bot:${t.bot.id}`
}

function targetBotIds(t: Target): string[] {
  return t.kind === 'flow' ? t.flow.botIds : [t.bot.id]
}

/** Terminou quando cada Bot do alvo já respondeu (ou falhou) depois da última mensagem da pessoa. */
function allAnswered(messages: OpenBotMessage[], botCount: number): boolean {
  let lastPerson = -1
  messages.forEach((m, i) => {
    if (m.role === 'person') lastPerson = i
  })
  if (lastPerson === -1) return true
  const replies = messages.slice(lastPerson + 1).filter((m) => m.role === 'bot')
  if (replies.some((m) => PENDING.has(m.status))) return false
  return replies.length >= botCount
}

export function BotsPanel({
  config,
  onOpenSettings
}: {
  config: BotsConfig | undefined
  onOpenSettings: () => void
}): JSX.Element {
  const cfg = normalizeBotsConfig(config)
  const [status, setStatus] = useState<OpenBotStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [target, setTarget] = useState<Target | null>(null)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<OpenBotMessage[]>([])
  const [draft, setDraft] = useState('')
  const [waitingSince, setWaitingSince] = useState<number | null>(null)
  const [error, setError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const openSeq = useRef(0)

  const bots = status?.ok ? (status.bots ?? []) : []
  const botById = new Map(bots.map((b) => [b.id, b]))

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setStatus(await window.api.testOpenBot(cfg.server))
    } finally {
      setLoading(false)
    }
    // o servidor salvo é a dependência real
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.server.url, cfg.server.organizationId, cfg.server.apiKey])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const singleBotId = target?.kind === 'bot' ? target.bot.id : target?.kind === 'flow' && target.flow.botIds.length === 1 ? target.flow.botIds[0] : null

  const loadMessages = useCallback(
    async (convId: string, botId: string | null): Promise<OpenBotMessage[]> => {
      const list = await window.api.listBotMessages(convId, botId)
      // a leitura repete a cada POLL_MS: lista igual não redesenha nem rola a conversa para o fim
      setMessages((prev) => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list))
      return list
    },
    []
  )

  const open = async (next: Target): Promise<void> => {
    const seq = ++openSeq.current
    setTarget(next)
    setConversationId(null)
    setMessages([])
    setWaitingSince(null)
    setError('')
    const ids = targetBotIds(next)
    if (ids.length === 0) {
      setError('Esse fluxo ainda não tem Bots. Adicione em Configurações → Bots.')
      return
    }
    try {
      const convId = await window.api.openBotConversation(ids)
      if (seq !== openSeq.current) return
      setConversationId(convId)
      const list = await loadMessages(convId, ids.length === 1 ? ids[0] : null)
      if (seq === openSeq.current && !allAnswered(list, ids.length)) setWaitingSince(Date.now())
    } catch (err) {
      if (seq === openSeq.current) setError(err instanceof Error ? err.message : String(err))
    }
  }

  // espera as respostas: o servidor responde de forma assíncrona
  useEffect(() => {
    if (!waitingSince || !conversationId || !target) return
    const count = targetBotIds(target).length
    const timer = setInterval(() => {
      if (Date.now() - waitingSince > WAIT_LIMIT_MS) {
        setWaitingSince(null)
        setError('Os Bots estão demorando. A resposta continua no servidor: clique em atualizar daqui a pouco.')
        return
      }
      void loadMessages(conversationId, singleBotId)
        .then((list) => {
          if (allAnswered(list, count)) setWaitingSince(null)
        })
        .catch(() => undefined)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [waitingSince, conversationId, target, singleBotId, loadMessages])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages])

  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || !conversationId || !target) return
    setDraft('')
    setError('')
    // mostra a mensagem na hora; a lista do servidor substitui na próxima leitura
    setMessages((prev) => [
      ...prev,
      { id: `local-${Date.now()}`, role: 'person', botId: null, text, status: 'completed', createdAt: new Date().toISOString() }
    ])
    try {
      await window.api.sendBotMessage(conversationId, text, singleBotId)
      setWaitingSince(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const notConfigured = !cfg.server.url

  return (
    <div className="bots-panel">
      <aside className="bots-side">
        <div className="bots-side-head">
          <h1>Bots</h1>
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="ghost icon" title="Atualizar" onClick={() => void refresh()} disabled={loading}>
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
            </button>
            <button className="ghost icon" title="Configurar servidor e fluxos" onClick={onOpenSettings}>
              <Settings size={14} />
            </button>
          </div>
        </div>
        {status && (
          <p className={`bots-side-status ${status.ok ? 'ok' : 'err'}`} title={status.error}>
            ● {status.ok ? `${cfg.server.url.replace(/^https?:\/\//, '')} · ${status.edition === 'personal' ? 'pessoal' : 'equipe'}` : 'Servidor indisponível'}
          </p>
        )}

        {cfg.flows.length > 0 && (
          <>
            <h2>
              <Workflow size={12} /> Fluxos
            </h2>
            <ul className="bots-target-list">
              {cfg.flows.map((flow) => (
                <li key={flow.id}>
                  <button
                    className={target && targetKey(target) === `flow:${flow.id}` ? 'active' : ''}
                    onClick={() => void open({ kind: 'flow', flow })}
                  >
                    <span className="bots-stack">
                      {flow.botIds.slice(0, 3).map((id) => (
                        <BotAvatar key={id} bot={botById.get(id) ?? { name: '?', avatarSeed: id }} size={22} />
                      ))}
                    </span>
                    <span className="bots-target-text">
                      <strong>{flow.name}</strong>
                      <span>
                        {flow.botIds.map((id) => botById.get(id)?.name ?? '?').join(' → ') || 'sem Bots'}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        <h2>
          <Bot size={12} /> Bots do servidor
        </h2>
        {bots.length === 0 ? (
          <p className="help" style={{ padding: '0 6px' }}>
            {status?.ok ? 'Nenhum Bot no servidor. Crie um no painel web do OpenBot.' : 'Conecte o servidor para ver os Bots.'}
          </p>
        ) : (
          <ul className="bots-target-list">
            {bots.map((bot) => (
              <li key={bot.id}>
                <button
                  className={target && targetKey(target) === `bot:${bot.id}` ? 'active' : ''}
                  onClick={() => void open({ kind: 'bot', bot })}
                  title={bot.roleDescription}
                >
                  <BotAvatar bot={bot} size={26} />
                  <span className="bots-target-text">
                    <strong>{bot.name}</strong>
                    <span>{bot.title || (bot.builtIn ? 'Do OpenBot' : 'Agente próprio')}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section className="bots-chat">
        {notConfigured || (status && !status.ok && !target) ? (
          <div className="bots-welcome">
            <Bot size={34} />
            <h2>{notConfigured ? 'Conecte um servidor do OpenBot' : 'Não consegui falar com o servidor'}</h2>
            <p>
              {notConfigured
                ? 'Os Bots rodam num servidor do OpenBot, na sua máquina ou na nuvem. Configure o endereço e veja o passo a passo em Configurações → Bots.'
                : status?.error}
            </p>
            <button type="button" className="add add-inline" onClick={onOpenSettings}>
              <Settings size={14} /> Abrir configurações dos Bots
            </button>
          </div>
        ) : !target ? (
          <div className="bots-welcome">
            <Users size={34} />
            <h2>Escolha com quem falar</h2>
            <p>
              Um Bot sozinho responde direto. Um fluxo põe vários Bots na mesma conversa, respondendo na ordem
              definida em Configurações → Bots.
            </p>
          </div>
        ) : (
          <>
            <header className="bots-chat-head">
              {target.kind === 'bot' ? (
                <>
                  <BotAvatar bot={target.bot} size={30} />
                  <div>
                    <strong>{target.bot.name}</strong>
                    <span>{target.bot.roleDescription || target.bot.title}</span>
                  </div>
                </>
              ) : (
                <>
                  <span className="bots-stack">
                    {target.flow.botIds.slice(0, 3).map((id) => (
                      <BotAvatar key={id} bot={botById.get(id) ?? { name: '?', avatarSeed: id }} size={26} />
                    ))}
                  </span>
                  <div>
                    <strong>{target.flow.name}</strong>
                    <span>{target.flow.botIds.map((id) => botById.get(id)?.name ?? '?').join(' → ')}</span>
                  </div>
                </>
              )}
            </header>

            <div className="bots-messages" ref={listRef}>
              {!conversationId && !error && (
                <p className="help" style={{ textAlign: 'center' }}>
                  <Loader2 size={14} className="spin" /> Abrindo conversa…
                </p>
              )}
              {conversationId && messages.length === 0 && !waitingSince && (
                <p className="help" style={{ textAlign: 'center' }}>Conversa nova. Escreva a primeira mensagem.</p>
              )}
              {messages.map((m) => {
                const bot = m.botId ? botById.get(m.botId) : undefined
                if (m.role === 'person') {
                  return (
                    <div className="bots-msg person" key={m.id}>
                      <div className="bots-bubble">{m.text}</div>
                    </div>
                  )
                }
                return (
                  <div className="bots-msg bot" key={m.id}>
                    <BotAvatar bot={bot ?? { name: '?', avatarSeed: m.botId ?? m.id }} size={26} />
                    <div className="bots-msg-body">
                      <span className="bots-msg-name">
                        {bot?.name ?? 'Bot'}
                        {PENDING.has(m.status) && <Loader2 size={11} className="spin" />}
                        {m.status === 'waiting' && <em> aguardando você{m.reason ? `: ${m.reason}` : ''}</em>}
                        {m.status === 'failed' && <em className="err"> falhou</em>}
                      </span>
                      <div className="bots-bubble markdown">
                        {m.text ? (
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.text}</ReactMarkdown>
                        ) : (
                          <span className="help">{PENDING.has(m.status) ? 'Escrevendo…' : 'Sem texto.'}</span>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
              {waitingSince && (
                <p className="help bots-thinking">
                  <Loader2 size={13} className="spin" /> Os Bots estão trabalhando…
                </p>
              )}
              {error && <p className="help warn">{error}</p>}
            </div>

            <div className="bots-composer">
              <div className="composer">
                <textarea
                  value={draft}
                  rows={1}
                  placeholder={conversationId ? 'Escreva para os Bots… (Enter envia, Shift+Enter quebra linha)' : 'Aguarde a conversa abrir…'}
                  disabled={!conversationId}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void send()
                    }
                  }}
                />
                <div className="composer-right">
                  <button
                    type="button"
                    className={`composer-icon-btn ${draft.trim() && conversationId ? 'send-ready' : ''}`}
                    disabled={!conversationId || !draft.trim()}
                    onClick={() => void send()}
                    title="Enviar"
                    aria-label="Enviar"
                  >
                    <ArrowUp size={16} />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
