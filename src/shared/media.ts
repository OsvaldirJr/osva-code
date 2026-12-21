// Áudio e vídeo anexados no chat: o editor recorta, transcreve e tira prints antes de enviar.

export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'weba', 'wma', 'aiff', 'aif']
export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'wmv', 'flv', 'mpeg', 'mpg', '3gp', 'ogv', 'ts']

export type MediaKind = 'audio' | 'video'

/** Tipo pela extensão do arquivo; null se não for áudio nem vídeo. */
export function mediaKindOf(fileName: string): MediaKind | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? ''
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video'
  if (AUDIO_EXTENSIONS.includes(ext)) return 'audio'
  return null
}

/** Arquivo de mídia aberto no editor. `url` toca o arquivo na tela (osva-media://). */
export interface MediaInfo {
  id: string
  path: string
  name: string
  /** Vídeo sem faixa de imagem (ex.: .mp4 só com som) vira áudio. */
  kind: MediaKind
  /** Segundos; 0 quando o ffmpeg não informa. */
  duration: number
  fps: number | null
  width: number | null
  height: number | null
  hasAudio: boolean
  size: number
  url: string
}

export interface MediaTrimResult {
  path: string
  name: string
}

/** 75.5 → "01:15.5"; com hora quando passa de 60 min. */
export function formatMediaTime(seconds: number, decimals = 1): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const rest = safe % 60
  const secs = decimals > 0 ? rest.toFixed(decimals).padStart(3 + decimals, '0') : String(Math.floor(rest)).padStart(2, '0')
  const mm = String(minutes).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${secs}` : `${mm}:${secs}`
}
