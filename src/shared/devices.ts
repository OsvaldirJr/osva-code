/**
 * Emuladores Android (AVD) e simuladores iOS encontrados na máquina.
 * Tudo é opcional: sem Android SDK nem Xcode, a varredura volta vazia e a UI some.
 */

export type MobilePlatform = 'android' | 'ios'

/** off: desligado · starting: subindo (ainda sem boot completo) · booted: pronto para receber o app. */
export type MobileDeviceState = 'off' | 'starting' | 'booted'

export interface MobileDevice {
  /** Android: nome do AVD. iOS: UDID do simulador. */
  id: string
  platform: MobilePlatform
  name: string
  /** iOS: versão do sistema (ex.: "iOS 18.2"). Android: vazio. */
  runtime: string
  state: MobileDeviceState
  /** Android ligado: serial do adb (ex.: "emulator-5554"). */
  serial?: string
  /** Comando para rodar o projeto aberto neste dispositivo, quando a stack é reconhecida. */
  runCommand?: string
  /** Falha na última tentativa de ligar (mostrada discretamente no menu). */
  error?: string
}

export interface MobileDeviceScan {
  /** emulator encontrado (SDK ou PATH). */
  android: boolean
  /** xcrun simctl respondeu (só macOS). */
  ios: boolean
  devices: MobileDevice[]
}

export const EMPTY_DEVICE_SCAN: MobileDeviceScan = { android: false, ios: false, devices: [] }
