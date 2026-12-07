import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Gamepad2,
  Keyboard,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCcw,
  RotateCw,
  Search,
  Send,
  Server,
  FileCode2,
  Square,
  Trash2,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { GameLogEntry, GameSource, GameSourceScan, GameState } from '../../../shared/types'

type Aspect = 'free' | '16:9' | '9:16' | '4:3' | '1:1'

const ASPECTS: { id: Aspect; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Livre', ratio: null },
  { id: '16:9', label: '16:9 Desktop', ratio: 16 / 9 },
  { id: '9:16', label: '9:16 Celular', ratio: 9 / 16 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '1:1', label: '1:1', ratio: 1 }
]

const EMPTY_STATE: GameState = {
  url: '',
  title: '',
  status: 'idle',
  sourceLabel: '',
  muted: false,
  paused: false,
  focused: false,
  fps: null,
  autoReload: true,
  watching: false
}

const STATUS_LABEL: Record<GameState['status'], string> = {
  idle: 'Parado',
  loading: 'Carregando',
  running: 'Rodando',
  paused: 'Pausado',
  crashed: 'Travou',
  error: 'Erro'
}

const ASPECT_KEY = 'osvacode.game.aspect'
const lastSourceKey = (folder: string | null): string => `osvacode.game.last:${folder ?? ''}`

function readAspect(): Aspect {
  const value = localStorage.getItem(ASPECT_KEY)
  return ASPECTS.some((item) => item.id === value) ? (value as Aspect) : 'free'
}

function readLastSource(folder: string | null): GameSource | null {
  try {
    const value = JSON.parse(localStorage.getItem(lastSourceKey(folder)) ?? 'null') as GameSource | null
    return value && (value.kind === 'server' || value.kind === 'file') && typeof value.target === 'string' ? value : null
  } catch {
    return null
  }
}

/** Interpreta o que foi digitado: endereço vira servidor, o resto é um HTML da pasta. */
function sourceFromInput(input: string): GameSource | null {
  const value = input.trim()
  if (!value) return null
  if (/^https?:\/\//i.test(value) || /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(value)) {
    return { kind: 'server', target: value, label: value.replace(/^https?:\/\//i, '') }
  }
  return { kind: 'file', target: value.replace(/^\.\//, ''), label: value.replace(/^\.\//, '') }
}

export function GamePreview({
  folder,
  active,
  onDraftPrompt
}: {
  folder: string | null
  /** Aba do jogo visível e sem modal por cima: só aí a view nativa aparece. */
  active: boolean
  onDraftPrompt: (text: string) => void
}): JSX.Element {
  const embedded = typeof window.api?.setGameBounds === 'function'
  const [state, setState] = useState<GameState>(EMPTY_STATE)
  const [logs, setLogs] = useState<GameLogEntry[]>([])
  const [scan, setScan] = useState<GameSourceScan | null>(null)
  const [scanning, setScanning] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [aspect, setAspect] = useState<Aspect>(readAspect)
  const [expanded, setExpanded] = useState(false)
  const [consoleOpen, setConsoleOpen] = useState(true)
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [area, setArea] = useState({ width: 0, height: 0 })
  const areaRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const logBodyRef = useRef<HTMLDivElement>(null)
  const lastSource = useMemo(() => readLastSource(folder), [folder, state.sourceLabel])

  const loaded = state.status !== 'idle'
  const showView = embedded && active && loaded && !pickerOpen

  useEffect(() => {
    if (!embedded) return
    void window.api.getGameState().then(setState)
    void window.api.getGameLogs().then(setLogs)
    const offState = window.api.onGameState(setState)
    const offLogs = window.api.onGameLogs(setLogs)
    return () => {
      offState()
      offLogs()
    }
  }, [embedded])

  const detect = (): void => {
    if (!embedded) return
    setScanning(true)
    void window.api
      .detectGameSources(folder)
      .then(setScan)
      .finally(() => setScanning(false))
  }

  // procura fontes ao abrir a aba sem jogo ou ao trocar de pasta
  useEffect(() => {
    if (active && (!loaded || pickerOpen)) detect()
  }, [active, folder, pickerOpen, loaded])

  useLayoutEffect(() => {
    const node = areaRef.current
    if (!node) return
    const measure = (): void => setArea({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [loaded, pickerOpen])

  const stageSize = useMemo(() => {
    const ratio = ASPECTS.find((item) => item.id === aspect)?.ratio ?? null
    if (!ratio) return { width: area.width, height: area.height }
    const width = Math.min(area.width, area.height * ratio)
    return { width: Math.floor(width), height: Math.floor(width / ratio) }
  }, [aspect, area])

  // posiciona a view nativa do jogo exatamente sobre o palco
  useEffect(() => {
    const node = stageRef.current
    if (!embedded) return
    if (!showView || !node) {
      void window.api.setGameBounds(null)
      return
    }
    const report = (): void => {
      const rect = node.getBoundingClientRect()
      void window.api.setGameBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(node)
    window.addEventListener('resize', report)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      void window.api.setGameBounds(null)
    }
  }, [embedded, showView, stageSize.width, stageSize.height, expanded, consoleOpen])

  useEffect(() => {
    localStorage.setItem(ASPECT_KEY, aspect)
  }, [aspect])

  useEffect(() => {
    const node = logBodyRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [logs, consoleOpen, errorsOnly])

  const run = (source: GameSource): void => {
    if (!embedded) return
    localStorage.setItem(lastSourceKey(folder), JSON.stringify(source))
    setPickerOpen(false)
    setDraft('')
    void window.api.loadGame(source, folder).then(setState)
  }

  const command = (name: Parameters<typeof window.api.gameCommand>[0]): void => {
    if (!embedded) return
    void window.api.gameCommand(name).then(setState)
  }

  // F5 recarrega o jogo (Shift+F5 sem cache) quando o foco está no app, fora de campos de texto.
  // Com o foco no jogo, F5 e ⌘R/Ctrl+R são tratados no processo principal.
  useEffect(() => {
    if (!active || !loaded) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'F5') return
      event.preventDefault()
      command(event.shiftKey ? 'hard-reload' : 'reload')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, loaded])

  const errors = logs.filter((entry) => entry.level === 'error')
  const warnings = logs.filter((entry) => entry.level === 'warn')
  const visibleLogs = errorsOnly ? logs.filter((entry) => entry.level === 'error' || entry.level === 'warn') : logs

  const sendErrors = (): void => {
    const picked = (errors.length ? errors : warnings).slice(-15)
    if (picked.length === 0) return
    const lines = picked
      .map((entry) => {
        const repeat = entry.count > 1 ? ` (×${entry.count})` : ''
        return `[${entry.level}] ${entry.message}${repeat}${entry.detail ? `\n    ${entry.detail.split('\n').join('\n    ')}` : ''}`
      })
      .join('\n')
    onDraftPrompt(
      `O jogo rodando no painel de pré-visualização (${state.sourceLabel || state.url}) mostrou ${
        errors.length ? 'estes erros' : 'estes avisos'
      }:\n\n\`\`\`\n${lines}\n\`\`\`\n\nEncontre a causa no código do projeto e corrija.`
    )
  }

  if (!embedded) {
    return (
      <div className="workbench-body">
        <div className="workbench-empty">A pré-visualização de jogos roda na janela do aplicativo OsvaCode.</div>
      </div>
    )
  }

  const sources = scan?.sources ?? []
  const picker = (
    <div className="game-picker">
      <div className="game-picker-head">
        <Gamepad2 size={18} />
        <div>
          <strong>Rodar um jogo no painel</strong>
          <span>Escolha um servidor de dev rodando ou um HTML da pasta. Arquivos da pasta são servidos por um servidor local, com recarga ao salvar.</span>
        </div>
      </div>
      <form
        className="game-source-form"
        onSubmit={(event) => {
          event.preventDefault()
          const source = sourceFromInput(draft)
          if (source) run(source)
        }}
      >
        <input
          value={draft}
          spellCheck={false}
          placeholder="http://localhost:5173 ou dist/index.html"
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" disabled={!draft.trim()}>
          <Play size={13} /> Rodar
        </button>
      </form>
      {lastSource && (
        <button type="button" className="game-source last" onClick={() => run(lastSource)}>
          {lastSource.kind === 'server' ? <Server size={14} /> : <FileCode2 size={14} />}
          <span className="game-source-text">
            <span>{lastSource.label}</span>
            <small>Último usado</small>
          </span>
        </button>
      )}
      <div className="game-picker-section">
        <span>Encontrados</span>
        <button type="button" onClick={detect} disabled={scanning} title="Procurar de novo">
          <Search size={12} /> {scanning ? 'Procurando…' : 'Procurar de novo'}
        </button>
      </div>
      {sources.length === 0 && !scanning && (
        <p className="game-picker-empty">
          {folder
            ? 'Nenhum servidor de dev nem index.html encontrado.'
            : 'Nenhum servidor de dev encontrado. Escolha uma pasta para listar os HTML do projeto.'}
        </p>
      )}
      {sources.map((source) => (
        <button
          type="button"
          key={`${source.kind}:${source.target}`}
          className="game-source"
          onClick={() => run(source)}
          title={source.target}
        >
          {source.kind === 'server' ? <Server size={14} /> : <FileCode2 size={14} />}
          <span className="game-source-text">
            <span>{source.label}</span>
            {source.detail && <small>{source.detail}</small>}
          </span>
        </button>
      ))}
      {scan?.hint && <p className="game-picker-hint">{scan.hint}</p>}
      {loaded && (
        <button type="button" className="game-picker-cancel" onClick={() => setPickerOpen(false)}>
          Voltar ao jogo
        </button>
      )}
    </div>
  )

  return (
    <div className={`workbench-body game-body${expanded ? ' expanded' : ''}`}>
      <div className="game-bar">
        <button
          type="button"
          className="game-source-chip"
          title={state.url || 'Escolher o que rodar'}
          onClick={() => setPickerOpen((open) => !open)}
        >
          <Gamepad2 size={14} />
          <span>{loaded ? state.sourceLabel || state.title || state.url : 'Escolher jogo'}</span>
          <ChevronDown size={12} />
        </button>
        <button type="button" title="Recarregar (F5)" disabled={!loaded} onClick={() => command('reload')}>
          <RotateCw size={14} />
        </button>
        <button
          type="button"
          title="Reinício limpo, sem cache (Shift+F5)"
          disabled={!loaded}
          onClick={() => command('hard-reload')}
        >
          <RefreshCcw size={14} />
        </button>
        <button
          type="button"
          title={state.paused ? 'Retomar' : 'Pausar (congela requestAnimationFrame e áudio)'}
          disabled={!loaded || state.status === 'crashed'}
          onClick={() => command(state.paused ? 'resume' : 'pause')}
        >
          {state.paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
        <button
          type="button"
          title={state.muted ? 'Ativar som' : 'Mutar'}
          disabled={!loaded}
          className={state.muted ? 'on' : ''}
          onClick={() => command(state.muted ? 'unmute' : 'mute')}
        >
          {state.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
        <select
          value={aspect}
          title="Proporção da tela do jogo"
          onChange={(event) => setAspect(event.target.value as Aspect)}
        >
          {ASPECTS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          title={expanded ? 'Mostrar barra e console' : 'Tela cheia no painel'}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button type="button" title="Parar o jogo" disabled={!loaded} onClick={() => command('stop')}>
          <Square size={12} />
        </button>
      </div>

      {!expanded && (
        <div className="game-status">
          <span className={`game-pill ${state.status}`}>{STATUS_LABEL[state.status]}</span>
          {loaded && (
            <span className="game-fps" title="Quadros por segundo do requestAnimationFrame">
              {state.fps === null ? '— FPS' : `${state.fps} FPS`}
            </span>
          )}
          {loaded && (
            <span
              className={`game-focus${state.focused ? ' on' : ''}`}
              title={
                state.focused
                  ? 'Teclado, mouse e controle vão só para o jogo. Clique fora dele para voltar ao app.'
                  : 'Clique no jogo para jogar. Até lá, as teclas ficam com o app.'
              }
            >
              <Keyboard size={12} /> {state.focused ? 'Teclado no jogo' : 'Clique no jogo para jogar'}
            </span>
          )}
          <label className="game-auto" title="Recarrega quando um arquivo da pasta servida muda (servidores de dev usam o próprio hot reload)">
            <input
              type="checkbox"
              checked={state.autoReload}
              onChange={(event) => void window.api.setGameAutoReload(event.target.checked).then(setState)}
            />
            Recarregar ao salvar
          </label>
        </div>
      )}

      {state.error && !expanded && <div className="game-error-banner">{state.error}</div>}

      <div className="game-area" ref={areaRef}>
        {!loaded || pickerOpen ? (
          picker
        ) : (
          <div
            className="game-stage"
            ref={stageRef}
            style={{ width: stageSize.width, height: stageSize.height }}
          />
        )}
      </div>

      {!expanded && (
        <div className={`game-console${consoleOpen ? ' open' : ''}`}>
          <div className="game-console-head">
            <button type="button" className="game-console-toggle" onClick={() => setConsoleOpen((open) => !open)}>
              {consoleOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />} Console
              {errors.length > 0 && <span className="game-count error">{errors.length}</span>}
              {warnings.length > 0 && <span className="game-count warn">{warnings.length}</span>}
            </button>
            <label className="game-auto">
              <input type="checkbox" checked={errorsOnly} onChange={(event) => setErrorsOnly(event.target.checked)} />
              Só erros
            </label>
            <button
              type="button"
              title="Colocar os erros no campo de mensagem para a IA corrigir"
              disabled={errors.length === 0 && warnings.length === 0}
              onClick={sendErrors}
            >
              <Send size={12} /> Enviar à IA
            </button>
            <button type="button" title="Limpar console" disabled={logs.length === 0} onClick={() => void window.api.clearGameLogs()}>
              <Trash2 size={12} />
            </button>
          </div>
          {consoleOpen && (
            <div className="game-console-body" ref={logBodyRef}>
              {visibleLogs.length === 0 ? (
                <p className="game-console-empty">
                  {loaded ? 'Nada no console ainda.' : 'console.log, avisos e erros do jogo aparecem aqui.'}
                </p>
              ) : (
                visibleLogs.map((entry) => (
                  <div key={entry.id} className={`game-log ${entry.level}`}>
                    <span className="game-log-time">
                      {new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                    <div className="game-log-text">
                      <span>
                        {entry.message}
                        {entry.count > 1 && <span className="game-log-repeat">×{entry.count}</span>}
                      </span>
                      {entry.detail && <pre>{entry.detail}</pre>}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
