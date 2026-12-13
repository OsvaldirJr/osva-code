// Áudio e vídeo do chat: lê as informações do arquivo, serve para o player da tela (com
// Range, para dar para pular), recorta e tira o som em PCM para a transcrição. Tudo pelo
// ffmpeg que vem junto com o app (ffmpeg-static).

import { spawn } from 'child_process'
import ffmpegStatic from 'ffmpeg-static'
import { randomUUID } from 'crypto'
import { accessSync, constants, createReadStream, existsSync, mkdirSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, extname, join } from 'path'
import { Readable } from 'stream'
import { osvaHome } from './cliProfiles'
import { mediaKindOf, type MediaInfo, type MediaTrimResult } from '../shared/media'

export const MEDIA_SCHEME = 'osva-media'

// o print do vídeo desenha o quadro num canvas: sem CORS o canvas fica bloqueado
const CORS = { 'access-control-allow-origin': '*' }

/** Caminho do ffmpeg embutido. No app empacotado ele fica fora do .asar (asarUnpack). */
function ffmpegPath(): string {
  const raw = ffmpegStatic as unknown as string | null
  if (!raw) throw new Error('O ffmpeg não veio junto com o app para este sistema.')
  return raw.replace(`app.asar${process.platform === 'win32' ? '\\' : '/'}`, `app.asar.unpacked${process.platform === 'win32' ? '\\' : '/'}`)
}

interface RunResult {
  code: number | null
  stdout: Buffer
  stderr: string
}

function runFfmpeg(args: string[], maxStdout = 0): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(ffmpegPath(), args, { windowsHide: true })
    } catch (err) {
      reject(err)
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      if (!maxStdout) return
      size += chunk.length
      if (size > maxStdout) {
        child.kill('SIGKILL')
        return
      }
      chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-20_000)
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(chunks), stderr }))
  })
}

const opened = new Map<string, MediaInfo>()
/** Recortes criados nesta execução: só estes podem ser reabertos pelo editor sem o seletor. */
const trimmedPaths = new Set<string>()

export function isTrimmedMedia(path: string): boolean {
  return trimmedPaths.has(path)
}

function parseDuration(text: string): number {
  const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text)
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0
}

/** Abre um arquivo de áudio/vídeo: lê duração, quadros por segundo e tamanho do vídeo. */
export async function openMedia(path: string): Promise<MediaInfo> {
  const stat = statSync(path)
  if (!stat.isFile()) throw new Error('Não é um arquivo.')
  const guessed = mediaKindOf(path)
  if (!guessed) throw new Error('Formato de áudio ou vídeo não reconhecido.')
  const probe = await runFfmpeg(['-hide_banner', '-i', path])
  const lines = probe.stderr.split('\n')
  // capa de MP3 aparece como vídeo ("attached pic"): não conta
  const videoLine = lines.find((line) => /Stream #.*Video:/.test(line) && !/attached pic/.test(line))
  const hasAudio = lines.some((line) => /Stream #.*Audio:/.test(line))
  if (!videoLine && !hasAudio) throw new Error('O arquivo não tem som nem imagem que o ffmpeg consiga ler.')
  const size = videoLine ? /,\s*(\d{2,5})x(\d{2,5})[\s,[]/.exec(videoLine) : null
  const fps = videoLine ? /([\d.]+)\s*fps/.exec(videoLine) : null
  const id = randomUUID()
  const name = basename(path)
  const info: MediaInfo = {
    id,
    path,
    name,
    kind: videoLine ? 'video' : 'audio',
    duration: parseDuration(probe.stderr),
    fps: fps ? Number(fps[1]) || null : null,
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    hasAudio,
    size: stat.size,
    url: `${MEDIA_SCHEME}://${id}/${encodeURIComponent(name)}`
  }
  opened.set(id, info)
  return info
}

/** Prévias tocáveis (formatos que o player da tela não abre, como AIFF, WMV, AVI). */
const previews = new Map<string, string>()

export function closeMedia(id: string): void {
  opened.delete(id)
  const preview = previews.get(id)
  previews.delete(id)
  if (preview) rmSync(preview, { force: true })
}

/** Ao sair do app: apaga as prévias temporárias. */
export function closeAllMedia(): void {
  for (const id of [...opened.keys()]) closeMedia(id)
}

/**
 * Converte o arquivo para um formato que o player toca (MP4 H.264 ou M4A) numa pasta
 * temporária. Só para ver e ouvir: recorte e transcrição usam sempre o original.
 */
export async function previewMedia(id: string): Promise<string> {
  const info = opened.get(id)
  if (!info) throw new Error('O arquivo não está mais aberto no editor.')
  const ready = previews.get(id)
  if (ready && existsSync(ready)) return `${MEDIA_SCHEME}://${id}/previa`
  const dir = join(tmpdir(), 'osvacode-midia')
  mkdirSync(dir, { recursive: true })
  const video = info.kind === 'video'
  const target = join(dir, `${id}${video ? '.mp4' : '.m4a'}`)
  const codec = video
    ? [
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
        // mantém o tamanho original até 1080p, com lados pares (exigência do H.264)
        '-vf', "scale='min(1920,iw)':-2",
        ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
        '-movflags', '+faststart'
      ]
    : ['-vn', '-c:a', 'aac', '-b:a', '160k']
  const result = await runFfmpeg(['-hide_banner', '-y', '-i', info.path, ...codec, target])
  if (result.code !== 0 || !existsSync(target)) {
    const reason = result.stderr.trim().split('\n').slice(-2).join(' ')
    throw new Error(`Não deu para preparar a prévia: ${reason || 'sem detalhes'}`)
  }
  previews.set(id, target)
  return `${MEDIA_SCHEME}://${id}/previa`
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.weba': 'audio/webm'
}

/** osva-media://<id>/<nome>: só serve arquivos abertos pelo usuário no editor, com Range. */
export function handleMediaRequest(request: Request): Response {
  const url = new URL(request.url)
  const info = opened.get(url.hostname)
  const preview = url.pathname === '/previa' ? previews.get(url.hostname) : undefined
  const file = preview ?? info?.path
  if (!info || !file || !existsSync(file)) return new Response('Não encontrado', { status: 404 })
  const total = statSync(file).size
  const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '')
  if (!range) {
    const stream = Readable.toWeb(createReadStream(file)) as ReadableStream
    return new Response(stream, {
      status: 200,
      headers: { ...CORS, 'content-type': type, 'content-length': String(total), 'accept-ranges': 'bytes' }
    })
  }
  let start = range[1] ? Number(range[1]) : 0
  let end = range[2] ? Number(range[2]) : total - 1
  if (!range[1] && range[2]) {
    // "bytes=-500": os últimos 500 bytes
    start = Math.max(0, total - Number(range[2]))
    end = total - 1
  }
  end = Math.min(end, total - 1)
  if (start > end || start >= total) {
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } })
  }
  const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream
  return new Response(stream, {
    status: 206,
    headers: {
      ...CORS,
      'content-type': type,
      'content-length': String(end - start + 1),
      'content-range': `bytes ${start}-${end}/${total}`,
      'accept-ranges': 'bytes'
    }
  })
}

function stamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}h${mm}m${ss}s` : `${mm}m${ss}s`
}

function writableDir(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

function clampRange(info: MediaInfo, start: number, end: number): { start: number; end: number } {
  const limit = info.duration > 0 ? info.duration : Number.POSITIVE_INFINITY
  const s = Math.max(0, Math.min(start, limit))
  const e = Math.max(s, Math.min(end, limit))
  if (e - s < 0.05) throw new Error('O trecho escolhido é curto demais.')
  return { start: s, end: e }
}

/**
 * Recorta o trecho [start, end] (segundos) num arquivo novo ao lado do original (ou em
 * ~/.osvacode/midia se a pasta não aceitar escrita). Recodifica para o corte cair no quadro certo.
 */
export async function trimMedia(id: string, start: number, end: number): Promise<MediaTrimResult> {
  const info = opened.get(id)
  if (!info) throw new Error('O arquivo não está mais aberto no editor.')
  const range = clampRange(info, start, end)
  const source = info.path
  const ext = extname(source).toLowerCase()
  const base = basename(source, extname(source))
  let outExt: string
  let codec: string[]
  if (info.kind === 'video') {
    outExt = '.mp4'
    codec = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p']
    codec.push(...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '160k'] : ['-an']), '-movflags', '+faststart')
  } else if (ext === '.mp3') {
    outExt = '.mp3'
    codec = ['-vn', '-c:a', 'libmp3lame', '-q:a', '2']
  } else if (ext === '.wav') {
    outExt = '.wav'
    codec = ['-vn', '-c:a', 'pcm_s16le']
  } else {
    outExt = '.m4a'
    codec = ['-vn', '-c:a', 'aac', '-b:a', '192k']
  }
  let dir = dirname(source)
  if (!writableDir(dir)) {
    dir = join(osvaHome(), 'midia')
    mkdirSync(dir, { recursive: true })
  }
  const stem = `${base}-recorte-${stamp(range.start)}-${stamp(range.end)}`
  let target = join(dir, `${stem}${outExt}`)
  for (let n = 2; existsSync(target); n += 1) target = join(dir, `${stem}-${n}${outExt}`)
  const result = await runFfmpeg([
    '-hide_banner',
    '-y',
    '-ss',
    range.start.toFixed(3),
    '-i',
    source,
    '-t',
    (range.end - range.start).toFixed(3),
    ...codec,
    target
  ])
  if (result.code !== 0 || !existsSync(target)) {
    const reason = result.stderr.trim().split('\n').slice(-3).join(' ')
    throw new Error(`O ffmpeg não conseguiu recortar: ${reason || 'sem detalhes'}`)
  }
  trimmedPaths.add(target)
  return { path: target, name: basename(target) }
}

/** Máximo de som que vai para a transcrição de uma vez: 3 horas. */
const MAX_PCM_SECONDS = 3 * 3600

/** O som do trecho em PCM float32, mono, 16 kHz: o formato que o Whisper espera. */
export async function extractPcm(id: string, start: number, end: number): Promise<Uint8Array> {
  const info = opened.get(id)
  if (!info) throw new Error('O arquivo não está mais aberto no editor.')
  if (!info.hasAudio) throw new Error('Este arquivo não tem som para transcrever.')
  const range = clampRange(info, start, end)
  const seconds = Math.min(range.end - range.start, MAX_PCM_SECONDS)
  const result = await runFfmpeg(
    [
      '-hide_banner',
      '-ss',
      range.start.toFixed(3),
      '-i',
      info.path,
      '-t',
      seconds.toFixed(3),
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      'f32le',
      'pipe:1'
    ],
    Math.ceil(seconds * 16000 * 4) + 1_000_000
  )
  if (result.code !== 0 || result.stdout.length === 0) {
    const reason = result.stderr.trim().split('\n').slice(-2).join(' ')
    throw new Error(`Não deu para ler o som do arquivo: ${reason || 'sem detalhes'}`)
  }
  return new Uint8Array(result.stdout.buffer, result.stdout.byteOffset, result.stdout.byteLength)
}
