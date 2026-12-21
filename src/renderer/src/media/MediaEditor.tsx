// Editor de áudio e vídeo antes de enviar ao modelo: recortar um trecho, transcrever o som
// (Whisper local) e tirar prints de quadros, pausando e andando quadro a quadro.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  Camera,
  ChevronLeft,
  ChevronRight,
  Film,
  Loader2,
  Music,
  Pause,
  Play,
  Scissors,
  Trash2,
  X
} from 'lucide-react'
import { formatMediaTime, type MediaInfo } from '../../../shared/media'
import { transcribe, WHISPER_LANGUAGES, WHISPER_MODELS, type TranscriptResult } from './whisper'

export type MediaOutput = { kind: 'image'; name: string; dataUrl: string } | { kind: 'file'; name: string; text: string }

type Tab = 'trim' | 'transcribe' | 'frames'

interface Frame {
  id: string
  time: number
  dataUrl: string
}

interface Props {
  media: MediaInfo
  onClose: () => void
  /** Anexa ao campo de mensagem (o editor continua aberto). */
  onAttach: (items: MediaOutput[]) => void
  /** Troca o arquivo do editor (ex.: continuar no recorte recém-criado). */
  onReplace: (media: MediaInfo) => void
}

const SPEEDS = [0.25, 0.5, 1, 1.5, 2]

function fileStamp(seconds: number): string {
  return formatMediaTime(seconds, 1).replace(/:/g, 'm').replace(/\.(\d)$/, '.$1s')
}

export function MediaEditor({ media, onClose, onAttach, onReplace }: Props): JSX.Element {
  const isVideo = media.kind === 'video'
  const playerRef = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [duration, setDuration] = useState(media.duration)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [range, setRange] = useState<{ start: number; end: number }>({ start: 0, end: media.duration })
  const [tab, setTab] = useState<Tab>(isVideo ? 'frames' : 'transcribe')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // formatos que o player não abre (AIFF, WMV, AVI…) tocam por uma cópia convertida
  const [src, setSrc] = useState(media.url)
  const [preparing, setPreparing] = useState(false)

  // recorte
  const [trimming, setTrimming] = useState(false)
  const [trimmed, setTrimmed] = useState<{ path: string; name: string } | null>(null)

  // transcrição
  const [model, setModel] = useState<string>(WHISPER_MODELS[0].id)
  const [language, setLanguage] = useState<string>(WHISPER_LANGUAGES[0].id)
  const [scope, setScope] = useState<'range' | 'all'>('range')
  const [busy, setBusy] = useState<{ label: string; progress: number | null } | null>(null)
  const [transcript, setTranscript] = useState<TranscriptResult | null>(null)
  const [transcriptText, setTranscriptText] = useState('')

  // prints
  const [frames, setFrames] = useState<Frame[]>([])
  const [autoCount, setAutoCount] = useState(6)
  const [capturing, setCapturing] = useState(false)

  const frameStep = media.fps ? 1 / media.fps : 1 / 30
  const end = duration || range.end
  const hasRange = range.start > 0.01 || (end > 0 && range.end < end - 0.01)

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])

  const seek = useCallback((value: number) => {
    const player = playerRef.current
    if (!player) return
    const limit = player.duration && Number.isFinite(player.duration) ? player.duration : duration
    player.currentTime = Math.max(0, Math.min(value, limit || value))
    setTime(player.currentTime)
  }, [duration])

  const togglePlay = useCallback(() => {
    const player = playerRef.current
    if (!player) return
    if (player.paused) void player.play()
    else player.pause()
  }, [])

  const step = useCallback(
    (direction: 1 | -1, big = false) => {
      const player = playerRef.current
      if (!player) return
      player.pause()
      seek(player.currentTime + direction * (big ? 1 : isVideo ? frameStep : 0.1))
    },
    [frameStep, isVideo, seek]
  )

  const markStart = useCallback(() => {
    const now = playerRef.current?.currentTime ?? 0
    setRange((current) => ({ start: Math.min(now, current.end - 0.05), end: current.end }))
  }, [])

  const markEnd = useCallback(() => {
    const now = playerRef.current?.currentTime ?? 0
    setRange((current) => ({ start: current.start, end: Math.max(now, current.start + 0.05) }))
  }, [])

  /** Quadro atual do vídeo como PNG. */
  const grabFrame = useCallback((): string | null => {
    const video = playerRef.current
    if (!video || !isVideo || !video.videoWidth) return null
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  }, [isVideo])

  const captureNow = useCallback(() => {
    const video = playerRef.current
    if (!video) return
    video.pause()
    try {
      const dataUrl = grabFrame()
      if (!dataUrl) return
      setFrames((list) => [...list, { id: crypto.randomUUID(), time: video.currentTime, dataUrl }].sort((a, b) => a.time - b.time))
      setTab('frames')
    } catch (err) {
      setError(`Não deu para tirar o print: ${err instanceof Error ? err.message : String(err)}`)
    }
  }, [grabFrame])

  /** Espera o vídeo chegar no ponto pedido para poder desenhar o quadro. */
  const seekAndWait = useCallback((value: number) => {
    const video = playerRef.current
    if (!video) return Promise.resolve()
    return new Promise<void>((resolve) => {
      const done = (): void => {
        video.removeEventListener('seeked', done)
        resolve()
      }
      video.addEventListener('seeked', done)
      video.currentTime = value
      window.setTimeout(done, 3000)
    })
  }, [])

  const captureSpread = useCallback(async () => {
    const video = playerRef.current
    if (!video || capturing) return
    video.pause()
    setCapturing(true)
    setError(null)
    const back = video.currentTime
    const count = Math.max(1, Math.min(60, autoCount))
    const span = Math.max(0, range.end - range.start)
    const taken: Frame[] = []
    try {
      for (let index = 0; index < count; index += 1) {
        // pontos no meio de cada fatia, para não cair na borda do trecho
        const at = range.start + (span * (index + 0.5)) / count
        await seekAndWait(at)
        const dataUrl = grabFrame()
        if (dataUrl) taken.push({ id: crypto.randomUUID(), time: video.currentTime, dataUrl })
      }
      setFrames((list) => [...list, ...taken].sort((a, b) => a.time - b.time))
      setNotice(`${taken.length} prints tirados`)
    } catch (err) {
      setError(`Não deu para tirar os prints: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      await seekAndWait(back)
      setCapturing(false)
    }
  }, [autoCount, capturing, grabFrame, range.end, range.start, seekAndWait])

  const attachFrames = useCallback(() => {
    if (frames.length === 0) return
    const base = media.name.replace(/\.[^.]+$/, '')
    onAttach(frames.map((frame) => ({ kind: 'image', name: `${base}-quadro-${fileStamp(frame.time)}.png`, dataUrl: frame.dataUrl })))
    setNotice(`${frames.length} ${frames.length === 1 ? 'print anexado' : 'prints anexados'}`)
    setFrames([])
  }, [frames, media.name, onAttach])

  const doTrim = useCallback(async () => {
    setTrimming(true)
    setError(null)
    try {
      const result = await window.api.mediaTrim(media.id, range.start, range.end)
      setTrimmed(result)
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      setTrimming(false)
    }
  }, [media.id, range.end, range.start])

  const attachTrimmed = useCallback(() => {
    if (!trimmed) return
    const label = isVideo ? 'Vídeo recortado' : 'Áudio recortado'
    onAttach([
      {
        kind: 'file',
        name: trimmed.name,
        text: `--- ${label}: ${trimmed.name} ---\nArquivo: ${trimmed.path}\nTrecho ${formatMediaTime(range.start)}–${formatMediaTime(range.end)} de ${media.name} (${media.path}).`
      }
    ])
    setNotice('Recorte anexado')
  }, [isVideo, media.name, media.path, onAttach, range.end, range.start, trimmed])

  const editTrimmed = useCallback(async () => {
    if (!trimmed) return
    try {
      const opened = await window.api.mediaOpen(trimmed.path)
      onReplace(opened)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [onReplace, trimmed])

  const doTranscribe = useCallback(async () => {
    if (busy) return
    setError(null)
    const from = scope === 'range' ? range.start : 0
    const to = scope === 'range' ? range.end : end
    setBusy({ label: 'Lendo o som do arquivo…', progress: null })
    try {
      const pcm = await window.api.mediaPcm(media.id, from, to)
      const audio = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength))
      const result = await transcribe(audio, model, language || null, (progress) => {
        if (progress.stage === 'download') {
          setBusy({ label: `Baixando o modelo (só na primeira vez)${progress.detail ? ` · ${progress.detail}` : ''}`, progress: progress.progress })
        } else if (progress.stage === 'load') {
          setBusy({ label: 'Preparando o modelo…', progress: null })
        } else {
          setBusy({ label: 'Transcrevendo…', progress: progress.progress })
        }
      })
      const chunks = result.chunks.map((chunk) => ({
        ...chunk,
        start: chunk.start + from,
        end: chunk.end == null ? null : chunk.end + from
      }))
      setTranscript({ ...result, chunks })
      setTranscriptText(
        chunks.length > 0
          ? chunks.map((chunk) => `[${formatMediaTime(chunk.start, 0)}] ${chunk.text}`).join('\n')
          : result.text
      )
    } catch (err) {
      setError(`A transcrição falhou: ${err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)}`)
    } finally {
      setBusy(null)
    }
  }, [busy, end, language, media.id, model, range.end, range.start, scope])

  const attachTranscript = useCallback(() => {
    const text = transcriptText.trim()
    if (!text) return
    const part = scope === 'range' && hasRange ? ` (trecho ${formatMediaTime(range.start)}–${formatMediaTime(range.end)})` : ''
    onAttach([
      {
        kind: 'file',
        name: `Transcrição de ${media.name}`,
        text: `--- Transcrição de ${media.name}${part} ---\n${text}`
      }
    ])
    setNotice('Transcrição anexada')
  }, [hasRange, media.name, onAttach, range.end, range.start, scope, transcriptText])

  // atalhos: espaço toca/pausa, setas andam quadro (Shift = 1 s), I/O marcam, S tira print
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === ' ') {
        event.preventDefault()
        togglePlay()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        step(event.key === 'ArrowRight' ? 1 : -1, event.shiftKey)
      } else if (event.key.toLowerCase() === 'i') {
        markStart()
      } else if (event.key.toLowerCase() === 'o') {
        markEnd()
      } else if (event.key.toLowerCase() === 's' && isVideo && !event.metaKey && !event.ctrlKey) {
        event.preventDefault()
        captureNow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [captureNow, isVideo, markEnd, markStart, onClose, step, togglePlay])

  // arrastar o cursor ou as alças do trecho na linha do tempo
  const dragRef = useRef<'seek' | 'start' | 'end' | null>(null)
  const timeAt = useCallback(
    (clientX: number) => {
      const box = trackRef.current?.getBoundingClientRect()
      if (!box || !end) return 0
      return Math.max(0, Math.min(end, ((clientX - box.left) / box.width) * end))
    },
    [end]
  )
  useEffect(() => {
    const move = (event: PointerEvent): void => {
      const mode = dragRef.current
      if (!mode) return
      const at = timeAt(event.clientX)
      if (mode === 'seek') seek(at)
      else if (mode === 'start') setRange((current) => ({ ...current, start: Math.min(at, current.end - 0.05) }))
      else setRange((current) => ({ ...current, end: Math.max(at, current.start + 0.05) }))
    }
    const up = (): void => {
      dragRef.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [seek, timeAt])

  const pct = useCallback((value: number) => `${end ? (value / end) * 100 : 0}%`, [end])
  const rangeLabel = useMemo(
    () => `${formatMediaTime(range.start)} – ${formatMediaTime(range.end)}  ·  ${formatMediaTime(range.end - range.start)}`,
    [range.end, range.start]
  )

  const playerProps = {
    ref: playerRef,
    src,
    crossOrigin: 'anonymous' as const,
    onError: () => {
      if (src !== media.url || preparing) {
        if (src !== media.url) setError('O player não conseguiu abrir este arquivo, nem a cópia convertida.')
        return
      }
      setPreparing(true)
      window.api
        .mediaPreview(media.id)
        .then((url) => setSrc(url))
        .catch((err) => setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)))
        .finally(() => setPreparing(false))
    },
    preload: 'auto',
    onLoadedMetadata: () => {
      const player = playerRef.current
      if (player && Number.isFinite(player.duration) && player.duration > 0) {
        setDuration(player.duration)
        setRange((current) => (current.end > 0 ? current : { start: 0, end: player.duration }))
      }
    },
    onTimeUpdate: () => setTime(playerRef.current?.currentTime ?? 0),
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onClick: togglePlay
  }

  return (
    <div className="modal-backdrop media-editor-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal media-editor" role="dialog" aria-label={`Editar ${media.name}`}>
        <div className="modal-header">
          <h2 className="media-editor-title">
            {isVideo ? <Film size={16} /> : <Music size={16} />}
            <span title={media.path}>{media.name}</span>
            <small>
              {isVideo ? 'Vídeo' : 'Áudio'} · {formatMediaTime(end, 0)}
              {isVideo && media.width ? ` · ${media.width}×${media.height}` : ''}
              {isVideo && media.fps ? ` · ${Math.round(media.fps * 100) / 100} fps` : ''}
            </small>
          </h2>
          <button type="button" className="media-icon-btn" title="Fechar (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="media-editor-body">
          <div className={`media-stage ${isVideo ? 'video' : 'audio'}`}>
            {preparing && (
              <div className="media-stage-overlay">
                <Loader2 size={16} className="spin" /> Convertendo para tocar aqui…
              </div>
            )}
            {isVideo ? (
              <video {...playerProps} playsInline />
            ) : (
              <>
                <AudioLines size={42} />
                <audio {...playerProps} />
              </>
            )}
          </div>

          <div className="media-controls">
            <button type="button" className="media-icon-btn" title="Voltar (←, Shift+← = 1 s)" onClick={() => step(-1)}>
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="media-play" title="Tocar/pausar (espaço)" onClick={togglePlay}>
              {playing ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <button type="button" className="media-icon-btn" title="Avançar (→, Shift+→ = 1 s)" onClick={() => step(1)}>
              <ChevronRight size={16} />
            </button>
            <span className="media-time">
              {formatMediaTime(time, isVideo ? 2 : 1)} <span>/ {formatMediaTime(end, 1)}</span>
            </span>
            <select
              className="media-speed"
              value={speed}
              title="Velocidade"
              onChange={(e) => {
                const value = Number(e.target.value)
                setSpeed(value)
                if (playerRef.current) playerRef.current.playbackRate = value
              }}
            >
              {SPEEDS.map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
            <span className="media-controls-spacer" />
            <button type="button" className="media-chip" title="Marcar início do trecho (I)" onClick={markStart}>
              [ Início
            </button>
            <button type="button" className="media-chip" title="Marcar fim do trecho (O)" onClick={markEnd}>
              Fim ]
            </button>
            {hasRange && (
              <button type="button" className="media-chip" title="Usar o arquivo inteiro" onClick={() => setRange({ start: 0, end })}>
                Tudo
              </button>
            )}
            {isVideo && (
              <button type="button" className="media-chip accent" title="Print deste quadro (S)" onClick={captureNow}>
                <Camera size={14} /> Print
              </button>
            )}
          </div>

          <div
            className="media-track"
            ref={trackRef}
            onPointerDown={(e) => {
              dragRef.current = 'seek'
              seek(timeAt(e.clientX))
            }}
          >
            <div className="media-track-range" style={{ left: pct(range.start), width: pct(range.end - range.start) }} />
            {frames.map((frame) => (
              <div key={frame.id} className="media-track-frame" style={{ left: pct(frame.time) }} />
            ))}
            {transcript?.chunks.map((chunk, index) => (
              <div key={index} className="media-track-chunk" style={{ left: pct(chunk.start) }} />
            ))}
            <div
              className="media-track-handle start"
              style={{ left: pct(range.start) }}
              title="Arraste para mudar o início"
              onPointerDown={(e) => {
                e.stopPropagation()
                dragRef.current = 'start'
              }}
            />
            <div
              className="media-track-handle end"
              style={{ left: pct(range.end) }}
              title="Arraste para mudar o fim"
              onPointerDown={(e) => {
                e.stopPropagation()
                dragRef.current = 'end'
              }}
            />
            <div className="media-track-head" style={{ left: pct(time) }} />
          </div>
          <div className="media-range-label">
            Trecho: {rangeLabel}
            <span> · I/O marcam · setas andam {isVideo ? 'um quadro' : '0,1 s'} · Shift anda 1 s</span>
          </div>

          <div className="media-tabs">
            <button type="button" className={tab === 'trim' ? 'active' : ''} onClick={() => setTab('trim')}>
              <Scissors size={14} /> Recortar
            </button>
            {media.hasAudio && (
              <button type="button" className={tab === 'transcribe' ? 'active' : ''} onClick={() => setTab('transcribe')}>
                <AudioLines size={14} /> Transcrever
              </button>
            )}
            {isVideo && (
              <button type="button" className={tab === 'frames' ? 'active' : ''} onClick={() => setTab('frames')}>
                <Camera size={14} /> Prints{frames.length > 0 ? ` (${frames.length})` : ''}
              </button>
            )}
          </div>

          <div className="media-panel">
            {tab === 'trim' && (
              <>
                <p className="media-hint">
                  Marque o trecho na linha do tempo e recorte. O arquivo novo fica ao lado do original, e o
                  original não muda.
                </p>
                <div className="media-actions">
                  <button type="button" className="send" disabled={trimming} onClick={() => void doTrim()}>
                    {trimming ? <Loader2 size={14} className="spin" /> : <Scissors size={14} />}
                    {trimming ? 'Recortando…' : `Recortar ${formatMediaTime(range.end - range.start)}`}
                  </button>
                </div>
                {trimmed && (
                  <div className="media-result">
                    <span title={trimmed.path}>✓ {trimmed.name}</span>
                    <button type="button" className="media-chip" onClick={() => void window.api.revealWorkspaceItem(null, trimmed.path, 'reveal')}>
                      Mostrar na pasta
                    </button>
                    <button type="button" className="media-chip" onClick={() => void editTrimmed()}>
                      Editar o recorte
                    </button>
                    <button type="button" className="media-chip accent" onClick={attachTrimmed}>
                      Anexar o recorte
                    </button>
                  </div>
                )}
              </>
            )}

            {tab === 'transcribe' && (
              <>
                <div className="media-form">
                  <label>
                    Modelo
                    <select value={model} onChange={(e) => setModel(e.target.value)} disabled={!!busy}>
                      {WHISPER_MODELS.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Idioma
                    <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={!!busy}>
                      {WHISPER_LANGUAGES.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    O quê
                    <select value={scope} onChange={(e) => setScope(e.target.value as 'range' | 'all')} disabled={!!busy}>
                      <option value="range">Só o trecho ({formatMediaTime(range.end - range.start, 0)})</option>
                      <option value="all">Arquivo inteiro ({formatMediaTime(end, 0)})</option>
                    </select>
                  </label>
                  <button type="button" className="send" disabled={!!busy} onClick={() => void doTranscribe()}>
                    {busy ? <Loader2 size={14} className="spin" /> : <AudioLines size={14} />}
                    {busy ? 'Transcrevendo…' : 'Transcrever'}
                  </button>
                </div>
                {busy && (
                  <div className="media-progress">
                    <div className="media-progress-bar">
                      <div
                        className={busy.progress == null ? 'indeterminate' : ''}
                        style={busy.progress == null ? undefined : { width: `${Math.round(busy.progress * 100)}%` }}
                      />
                    </div>
                    <span>{busy.label}</span>
                  </div>
                )}
                {!busy && !transcript && (
                  <p className="media-hint">
                    Roda no seu computador, sem mandar o áudio para fora. Na primeira vez o app baixa o modelo e guarda
                    em ~/.osvacode/models.
                  </p>
                )}
                {transcript && (
                  <>
                    {transcript.chunks.length > 0 && (
                      <div className="media-chunks">
                        {transcript.chunks.map((chunk, index) => (
                          <button key={index} type="button" onClick={() => seek(chunk.start)} title="Ir para este ponto">
                            <span>{formatMediaTime(chunk.start, 0)}</span> {chunk.text}
                          </button>
                        ))}
                      </div>
                    )}
                    <textarea
                      className="media-transcript"
                      value={transcriptText}
                      onChange={(e) => setTranscriptText(e.target.value)}
                      rows={6}
                      spellCheck={false}
                    />
                    <div className="media-actions">
                      <span className="media-hint">
                        Dá para corrigir o texto antes de anexar · {transcript.device === 'webgpu' ? 'GPU' : 'CPU'}
                      </span>
                      <button type="button" className="media-chip" onClick={() => void navigator.clipboard.writeText(transcriptText)}>
                        Copiar
                      </button>
                      <button type="button" className="media-chip accent" onClick={attachTranscript}>
                        Anexar transcrição
                      </button>
                    </div>
                  </>
                )}
              </>
            )}

            {tab === 'frames' && isVideo && (
              <>
                <div className="media-form">
                  <span className="media-hint">
                    Pause no quadro que quiser e aperte <b>Print</b> (ou S), ou tire vários espalhados pelo trecho:
                  </span>
                  <label className="inline">
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={autoCount}
                      onChange={(e) => setAutoCount(Number(e.target.value) || 1)}
                    />
                    prints
                  </label>
                  <button type="button" className="media-chip" disabled={capturing} onClick={() => void captureSpread()}>
                    {capturing ? <Loader2 size={14} className="spin" /> : <Camera size={14} />} Espalhar no trecho
                  </button>
                </div>
                {frames.length > 0 ? (
                  <>
                    <div className="media-frames">
                      {frames.map((frame) => (
                        <figure key={frame.id}>
                          <img src={frame.dataUrl} alt="" onClick={() => seek(frame.time)} title="Ir para este quadro" />
                          <figcaption>{formatMediaTime(frame.time, 2)}</figcaption>
                          <button
                            type="button"
                            title="Tirar"
                            onClick={() => setFrames((list) => list.filter((item) => item.id !== frame.id))}
                          >
                            <Trash2 size={12} />
                          </button>
                        </figure>
                      ))}
                    </div>
                    <div className="media-actions">
                      <button type="button" className="media-chip" onClick={() => setFrames([])}>
                        Limpar
                      </button>
                      <button type="button" className="media-chip accent" onClick={attachFrames}>
                        Anexar {frames.length} {frames.length === 1 ? 'print' : 'prints'}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="media-hint">Nenhum print ainda.</p>
                )}
              </>
            )}
          </div>
          {error && <div className="media-error">{error}</div>}
        </div>

        <div className="modal-footer media-footer">
          {notice && <span className="media-notice">✓ {notice}</span>}
          <button type="button" className="send" onClick={onClose}>
            Concluir
          </button>
        </div>
      </div>
    </div>
  )
}
