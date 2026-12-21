// Fotos e áudio da conversa no celular. As fotos saem reduzidas (JPEG, lado maior ≤ 1600 px)
// para caberem no quadro cifrado; o áudio é gravado em m4a mono e o computador transcreve.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type RecordingOptions
} from 'expo-audio'
import { File } from 'expo-file-system'
import { manipulateAsync, SaveFormat, type Action } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import {
  REMOTE_MAX_AUDIO_CHARS,
  REMOTE_MAX_IMAGE_CHARS,
  REMOTE_MAX_IMAGES,
  type RemoteAudio,
  type RemoteImage
} from '../../../src/shared/remote'

const MAX_SIDE = 1600

/** Foto pronta para enviar, com o caminho local para a miniatura. */
export interface DraftImage extends RemoteImage {
  id: string
  uri: string
}

export type PickResult = { images: DraftImage[] } | { error: string }

async function shrink(asset: ImagePicker.ImagePickerAsset): Promise<DraftImage | null> {
  const larger = Math.max(asset.width, asset.height)
  const actions: Action[] =
    larger > MAX_SIDE ? [{ resize: asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE } }] : []
  for (const compress of [0.7, 0.5, 0.35]) {
    const result = await manipulateAsync(asset.uri, actions, { compress, format: SaveFormat.JPEG, base64: true })
    if (result.base64 && result.base64.length <= REMOTE_MAX_IMAGE_CHARS) {
      return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, uri: result.uri, mime: 'image/jpeg', data: result.base64 }
    }
  }
  return null
}

/** Abre a galeria ou a câmera. `room` = quantas fotos ainda cabem na mensagem. */
export async function pickImages(source: 'library' | 'camera', room: number): Promise<PickResult> {
  if (room <= 0) return { error: `Dá para mandar até ${REMOTE_MAX_IMAGES} fotos por mensagem.` }
  const permission =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!permission.granted) {
    return { error: source === 'camera' ? 'Sem permissão para usar a câmera.' : 'Sem permissão para abrir as fotos.' }
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 }
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: room > 1, selectionLimit: room })
  if (result.canceled) return { images: [] }
  const images: DraftImage[] = []
  for (const asset of result.assets.slice(0, room)) {
    const image = await shrink(asset)
    if (image) images.push(image)
  }
  if (images.length < Math.min(result.assets.length, room)) return { error: 'Alguma foto ficou grande demais para enviar.' }
  return { images }
}

export { REMOTE_MAX_AUDIO_SECONDS as MAX_RECORDING_SECONDS } from '../../../src/shared/remote'

/** m4a mono com taxa baixa: 5 minutos cabem com folga no limite do quadro. */
const VOICE_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64_000
}

export type RecorderStatus = 'idle' | 'recording' | 'preparing'

export interface VoiceRecorder {
  status: RecorderStatus
  /** Segundos gravados até agora. */
  seconds: number
  start: () => Promise<string | null>
  /** Para e devolve o áudio pronto para enviar (null se curto demais ou cancelado). */
  finish: () => Promise<RemoteAudio | { error: string } | null>
  cancel: () => Promise<void>
}

/** Gravador de voz da conversa. `start` devolve uma mensagem de erro ou null. */
export function useVoiceRecorder(): VoiceRecorder {
  const recorder = useAudioRecorder(VOICE_OPTIONS)
  const state = useAudioRecorderState(recorder, 250)
  const [status, setStatus] = useState<RecorderStatus>('idle')
  const statusRef = useRef(status)
  statusRef.current = status
  const seconds = status === 'recording' ? Math.floor(state.durationMillis / 1000) : 0

  const start = useCallback(async (): Promise<string | null> => {
    if (statusRef.current !== 'idle') return null
    setStatus('preparing')
    try {
      const permission = await requestRecordingPermissionsAsync()
      if (!permission.granted) {
        setStatus('idle')
        return 'Sem permissão para usar o microfone. Libere nas configurações do celular.'
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      await recorder.prepareToRecordAsync()
      recorder.record()
      setStatus('recording')
      return null
    } catch (err) {
      setStatus('idle')
      return `Não deu para gravar: ${err instanceof Error ? err.message : String(err)}`
    }
  }, [recorder])

  const stopRecording = useCallback(async (): Promise<{ uri: string | null; seconds: number }> => {
    // marca na hora: um segundo toque (ou o limite de tempo) não para a gravação duas vezes
    statusRef.current = 'idle'
    const duration = recorder.currentTime
    await recorder.stop()
    setStatus('idle')
    void setAudioModeAsync({ allowsRecording: false }).catch(() => {})
    return { uri: recorder.uri, seconds: duration }
  }, [recorder])

  const finish = useCallback(async (): Promise<RemoteAudio | { error: string } | null> => {
    if (statusRef.current !== 'recording') return null
    const { uri, seconds: duration } = await stopRecording()
    if (!uri) return { error: 'A gravação não foi salva.' }
    const file = new File(uri)
    try {
      if (duration < 0.6) return null
      const data = await file.base64()
      if (data.length > REMOTE_MAX_AUDIO_CHARS) return { error: 'O áudio ficou grande demais. Grave até 5 minutos.' }
      return { mime: 'audio/mp4', data, seconds: Math.round(duration) }
    } finally {
      try {
        file.delete()
      } catch {
        // o sistema limpa o cache depois
      }
    }
  }, [stopRecording])

  const cancel = useCallback(async (): Promise<void> => {
    if (statusRef.current !== 'recording') return
    const { uri } = await stopRecording()
    if (uri) {
      try {
        new File(uri).delete()
      } catch {
        // o sistema limpa o cache depois
      }
    }
  }, [stopRecording])

  // sair da tela no meio da gravação solta o microfone
  useEffect(
    () => () => {
      if (statusRef.current === 'recording') void recorder.stop().catch(() => {})
    },
    [recorder]
  )

  return { status, seconds, start, finish, cancel }
}
