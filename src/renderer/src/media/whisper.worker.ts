// Transcrição local com o Whisper (transformers.js), fora da linha principal da tela.
// Os arquivos do modelo vêm de osva-models:// (o app baixa uma vez e guarda em ~/.osvacode/models);
// o WebAssembly vem junto com o app. Usa a GPU (WebGPU) quando dá, senão a CPU.

import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'

export type WhisperRequest = {
  type: 'transcribe'
  id: number
  model: string
  language: string | null
  audio: Float32Array
}

export type WhisperMessage =
  | { type: 'progress'; id: number; stage: 'download' | 'load' | 'transcribe'; progress: number | null; detail?: string }
  | { type: 'chunk'; id: number; text: string }
  | {
      type: 'done'
      id: number
      text: string
      chunks: { start: number; end: number | null; text: string }[]
      device: string
    }
  | { type: 'error'; id: number; message: string }

env.allowLocalModels = false
env.useBrowserCache = false
// a biblioteca só aceita endereços http(s): mantém o do Hugging Face e desvia para o app,
// que entrega do disco ou baixa uma vez e guarda
const HF = 'https://huggingface.co/'
env.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  return fetch(url.startsWith(HF) ? `osva-models://hf/${url.slice(HF.length)}` : input, init)
}) as typeof fetch
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } }
if (onnx.wasm) {
  onnx.wasm.wasmPaths = { mjs: new URL(ortMjs, self.location.href).href, wasm: new URL(ortWasm, self.location.href).href }
  onnx.wasm.numThreads = Math.max(1, Math.min(8, (self.navigator.hardwareConcurrency || 4) - 1))
}

const post = (message: WhisperMessage): void => self.postMessage(message)

let loaded: { model: string; device: string; pipe: AutomaticSpeechRecognitionPipeline } | null = null

async function hasWebGpu(): Promise<boolean> {
  const gpu = (self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return !!(await gpu.requestAdapter())
  } catch {
    return false
  }
}

async function load(id: number, model: string): Promise<{ pipe: AutomaticSpeechRecognitionPipeline; device: string }> {
  if (loaded?.model === model) return loaded
  loaded = null
  const files = new Map<string, { loaded: number; total: number }>()
  const progress_callback = (info: { status: string; file?: string; loaded?: number; total?: number }): void => {
    if (info.status === 'progress' && info.file) {
      files.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 0 })
      let done = 0
      let total = 0
      for (const item of files.values()) {
        done += item.loaded
        total += item.total
      }
      post({ type: 'progress', id, stage: 'download', progress: total ? done / total : null, detail: `${Math.round(done / 1e6)} de ${Math.round(total / 1e6)} MB` })
    } else if (info.status === 'ready') {
      post({ type: 'progress', id, stage: 'load', progress: null })
    }
  }
  const gpu = await hasWebGpu()
  const attempts: { device: 'webgpu' | 'wasm'; dtype: Record<string, string> }[] = gpu
    ? [
        { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } },
        { device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } }
      ]
    : [{ device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } }]
  let lastError: unknown = null
  for (const attempt of attempts) {
    try {
      const pipe = (await pipeline('automatic-speech-recognition', model, {
        device: attempt.device,
        dtype: attempt.dtype as never,
        progress_callback: progress_callback as never
      })) as AutomaticSpeechRecognitionPipeline
      loaded = { model, device: attempt.device, pipe }
      return loaded
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

self.onmessage = async (event: MessageEvent<WhisperRequest>): Promise<void> => {
  const request = event.data
  if (request.type !== 'transcribe') return
  const { id } = request
  try {
    post({ type: 'progress', id, stage: 'load', progress: null })
    const { pipe, device } = await load(id, request.model)
    const seconds = request.audio.length / 16000
    post({ type: 'progress', id, stage: 'transcribe', progress: 0 })
    let doneChunks = 0
    const totalChunks = Math.max(1, Math.ceil(seconds / 25))
    const output = await pipe(request.audio, {
      language: request.language ?? undefined,
      task: 'transcribe',
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
      chunk_callback: () => {
        doneChunks += 1
        post({ type: 'progress', id, stage: 'transcribe', progress: Math.min(0.99, doneChunks / totalChunks) })
      }
    } as never)
    const result = (Array.isArray(output) ? output[0] : output) as {
      text: string
      chunks?: { timestamp: [number, number | null]; text: string }[]
    }
    post({
      type: 'done',
      id,
      device,
      text: result.text.trim(),
      chunks: (result.chunks ?? []).map((chunk) => ({
        start: chunk.timestamp[0] ?? 0,
        end: chunk.timestamp[1],
        text: chunk.text.trim()
      }))
    })
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) })
  }
}
