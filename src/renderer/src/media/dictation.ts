// Ditado do campo de mensagem: grava o microfone e transcreve com o Whisper local.
// O webkitSpeechRecognition do Chromium não funciona no Electron (depende de um serviço do
// Google que só o Chrome tem): o botão acendia e apagava sem escrever nada.

import { useCallback, useEffect, useRef, useState } from 'react'
import { QUICK_WHISPER_MODEL as DICTATION_MODEL, transcribe } from './whisper'
const SAMPLE_RATE = 16_000

export type DictationState =
  | { status: 'idle' }
  | { status: 'recording' }
  | { status: 'transcribing'; label: string; progress: number | null }
  | { status: 'error'; message: string }

export interface VoiceDictation {
  state: DictationState
  toggle: () => void
  dismissError: () => void
}

/** Áudio gravado → PCM mono 16 kHz, o formato que o Whisper espera. */
async function toPcm(blob: Blob): Promise<Float32Array> {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer())
    const mono = new Float32Array(decoded.length)
    for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
      const data = decoded.getChannelData(channel)
      for (let i = 0; i < data.length; i += 1) mono[i] += data[i] / decoded.numberOfChannels
    }
    return mono
  } finally {
    void context.close()
  }
}

function microphoneError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'O acesso ao microfone foi negado. Libere o microfone para o OsvaCode nas configurações de privacidade do sistema.'
  }
  if (name === 'NotFoundError') return 'Nenhum microfone encontrado.'
  return `Não deu para usar o microfone: ${err instanceof Error ? err.message : String(err)}`
}

/** `onText` recebe o texto transcrito para pôr no campo. */
export function useVoiceDictation(onText: (text: string) => void): VoiceDictation {
  const [state, setState] = useState<DictationState>({ status: 'idle' })
  const recorderRef = useRef<MediaRecorder | null>(null)
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  const finish = useCallback(async (blob: Blob): Promise<void> => {
    setState({ status: 'transcribing', label: 'Transcrevendo…', progress: null })
    try {
      const audio = await toPcm(blob)
      if (audio.length < SAMPLE_RATE / 4) {
        setState({ status: 'idle' })
        return
      }
      const result = await transcribe(audio, DICTATION_MODEL, 'portuguese', (progress) => {
        const label =
          progress.stage === 'download'
            ? `Baixando o modelo de voz (só na primeira vez)${progress.detail ? ` · ${progress.detail}` : ''}`
            : progress.stage === 'load'
              ? 'Preparando o modelo de voz…'
              : 'Transcrevendo…'
        setState({ status: 'transcribing', label, progress: progress.progress })
      })
      const text = result.text.trim()
      if (text) onTextRef.current(text)
      setState({ status: 'idle' })
    } catch (err) {
      setState({ status: 'error', message: `A transcrição falhou: ${err instanceof Error ? err.message : String(err)}` })
    }
  }, [])

  const start = useCallback(async (): Promise<void> => {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (err) {
      setState({ status: 'error', message: microphoneError(err) })
      return
    }
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.onstop = () => {
      for (const track of stream.getTracks()) track.stop()
      recorderRef.current = null
      void finish(new Blob(chunks, { type: recorder.mimeType }))
    }
    recorderRef.current = recorder
    recorder.start()
    setState({ status: 'recording' })
  }, [finish])

  const toggle = useCallback((): void => {
    if (state.status === 'transcribing') return
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
      return
    }
    void start()
  }, [start, state.status])

  const dismissError = useCallback(() => setState({ status: 'idle' }), [])

  // fechar a janela no meio da gravação solta o microfone
  useEffect(
    () => () => {
      const recorder = recorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null
        recorder.stop()
        for (const track of recorder.stream.getTracks()) track.stop()
      }
    },
    []
  )

  return { state, toggle, dismissError }
}
