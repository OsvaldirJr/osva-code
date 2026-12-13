// Fala com o worker do Whisper: um só por janela, criado na primeira transcrição.

import WhisperWorker from './whisper.worker.ts?worker'
import type { WhisperMessage } from './whisper.worker'

export const WHISPER_MODELS = [
  { id: 'onnx-community/whisper-base', label: 'Rápido (base, ~210 MB)' },
  { id: 'onnx-community/whisper-small', label: 'Mais preciso (small, maior e mais lento)' }
] as const

export const WHISPER_LANGUAGES = [
  { id: 'portuguese', label: 'Português' },
  { id: '', label: 'Detectar sozinho' },
  { id: 'english', label: 'Inglês' },
  { id: 'spanish', label: 'Espanhol' }
] as const

export interface TranscriptChunk {
  start: number
  end: number | null
  text: string
}

export interface TranscriptResult {
  text: string
  chunks: TranscriptChunk[]
  device: string
}

export type TranscribeProgress = Extract<WhisperMessage, { type: 'progress' }> | { type: 'chunk'; text: string }

let worker: Worker | null = null
let nextId = 1
const listeners = new Map<number, (message: WhisperMessage) => void>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new WhisperWorker()
  worker.onmessage = (event: MessageEvent<WhisperMessage>) => listeners.get(event.data.id)?.(event.data)
  worker.onerror = (event) => {
    for (const listener of listeners.values()) {
      listener({ type: 'error', id: 0, message: event.message || 'O worker da transcrição parou.' })
    }
    worker?.terminate()
    worker = null
  }
  return worker
}

export function transcribe(
  audio: Float32Array,
  model: string,
  language: string | null,
  onProgress: (progress: Extract<WhisperMessage, { type: 'progress' }>) => void
): Promise<TranscriptResult> {
  const id = nextId++
  return new Promise((resolve, reject) => {
    listeners.set(id, (message) => {
      if (message.type === 'progress') onProgress(message)
      else if (message.type === 'done') {
        listeners.delete(id)
        resolve({ text: message.text, chunks: message.chunks, device: message.device })
      } else if (message.type === 'error') {
        listeners.delete(id)
        reject(new Error(message.message))
      }
    })
    getWorker().postMessage({ type: 'transcribe', id, model, language, audio }, [audio.buffer])
  })
}
