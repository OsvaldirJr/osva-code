import { execFile, spawn } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { cachedShellPath, findBinary } from './terminal'
import type { MobileDevice, MobileDeviceScan, MobilePlatform } from '../shared/devices'

/**
 * Emuladores Android e simuladores iOS. Nada aqui é obrigatório: se o SDK ou o
 * Xcode não existirem, cada etapa só devolve vazio — sem diálogos nem erros.
 * Os dispositivos sobem em processos soltos (detached), então fechar o OsvaCode
 * não espera por eles nem os derruba.
 */

const COMMAND_TIMEOUT = 8000
/** Quanto tempo um dispositivo recém-iniciado aparece como "Iniciando…" sem dar sinal de vida. */
const STARTING_GRACE_MS = 180_000

interface AndroidTools {
  emulator: string
  adb: string | null
}

interface IosTools {
  simctl: string
  developerDir: string
}

let lastScan: MobileDeviceScan = { android: false, ios: false, devices: [] }
let lastScanAt = 0
let pendingScan: Promise<MobileDeviceScan> | null = null
/** platform:id → quando o usuário mandou ligar. */
const starting = new Map<string, number>()
/** platform:id dos emuladores que este app abriu e que ainda estão rodando. */
const liveChildren = new Set<string>()
/** platform:id → última falha ao ligar (mostrada discretamente no menu). */
const startErrors = new Map<string, string>()

function key(platform: MobilePlatform, id: string): string {
  return `${platform}:${id}`
}

function run(file: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        { timeout: COMMAND_TIMEOUT, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024, env },
        (error, stdout) => resolve(error ? null : stdout)
      )
    } catch {
      resolve(null)
    }
  })
}

/** Roda até o processo sair sem herdar os pipes (o servidor do adb fica vivo e prenderia o execFile). */
function runDetachedAndWait(file: string, args: string[]): Promise<void> {
  return new Promise((resolve) => {
    try {
      const child = spawn(file, args, { stdio: 'ignore', windowsHide: true })
      const timer = setTimeout(resolve, COMMAND_TIMEOUT)
      child.on('error', () => {
        clearTimeout(timer)
        resolve()
      })
      child.on('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    } catch {
      resolve()
    }
  })
}

// ---------------------------------------------------------------- Android

function androidSdkRoots(): string[] {
  const home = homedir()
  const roots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]
  if (process.platform === 'darwin') roots.push(join(home, 'Library', 'Android', 'sdk'))
  else if (process.platform === 'win32')
    roots.push(join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Android', 'Sdk'))
  else roots.push(join(home, 'Android', 'Sdk'), join(home, 'Android', 'sdk'))
  return roots.filter((root): root is string => Boolean(root && root.trim()))
}

function findAndroidTools(): AndroidTools | null {
  const exe = process.platform === 'win32' ? '.exe' : ''
  let emulator: string | null = null
  let adb: string | null = null
  for (const root of androidSdkRoots()) {
    const emulatorPath = join(root, 'emulator', `emulator${exe}`)
    const adbPath = join(root, 'platform-tools', `adb${exe}`)
    if (!emulator && existsSync(emulatorPath)) emulator = emulatorPath
    if (!adb && existsSync(adbPath)) adb = adbPath
  }
  if (!emulator || !adb) {
    // o PATH do shell de login é resolvido de forma síncrona; aqui só usamos se já estiver pronto
    const envPath = cachedShellPath() ?? process.env.PATH ?? ''
    emulator ??= findBinary('emulator', envPath)
    adb ??= findBinary('adb', envPath)
  }
  return emulator ? { emulator, adb } : null
}

/** Nomes de AVD só têm letras, números, ponto, hífen e sublinhado; o resto é log do emulador. */
function parseAvdList(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => AVD_NAME.test(line))
}

const AVD_NAME = /^[\w.-]+$/

/**
 * AVDs com processo de emulador vivo, lidos da linha de comando do qemu.
 * Serve para não acordar o adb (que deixa um servidor rodando) quando não há
 * emulador nenhum, e para reconhecer um emulador que o adb não soube nomear.
 * No Windows a linha de comando não vem no tasklist: só dizemos se há algum.
 */
async function runningAvdProcesses(): Promise<{ any: boolean; avds: Set<string> }> {
  if (process.platform === 'win32') {
    const out = await run('tasklist', ['/FI', 'IMAGENAME eq qemu-system*', '/NH'])
    return { any: Boolean(out && /qemu-system/i.test(out)), avds: new Set() }
  }
  const out = await run('/bin/ps', ['-Ao', 'command'])
  const avds = new Set<string>()
  let any = false
  for (const line of out?.split('\n') ?? []) {
    if (!/qemu-system|[/\\]emulator\s/.test(line)) continue
    const match = line.match(/\s-avd\s+(\S+)/)
    if (match && AVD_NAME.test(match[1])) {
      any = true
      avds.add(match[1])
    }
  }
  return { any, avds }
}

interface RunningEmulator {
  serial: string
  avd: string | null
  booted: boolean
}

async function runningAndroidEmulators(adb: string): Promise<RunningEmulator[]> {
  await runDetachedAndWait(adb, ['start-server'])
  const listed = await run(adb, ['devices'])
  if (!listed) return []
  const entries = listed
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial?.startsWith('emulator-') && Boolean(state))
  return Promise.all(
    entries.map(async ([serial, state]) => {
      const name = await run(adb, ['-s', serial, 'emu', 'avd', 'name'])
      const avd = name?.split(/\r?\n/)[0]?.trim() || null
      let booted = false
      if (state === 'device') {
        const prop = await run(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'])
        booted = prop?.trim() === '1'
      }
      return { serial, avd, booted }
    })
  )
}

async function scanAndroid(): Promise<{ available: boolean; devices: MobileDevice[] }> {
  const tools = findAndroidTools()
  if (!tools) return { available: false, devices: [] }
  const [listed, processes] = await Promise.all([run(tools.emulator, ['-list-avds']), runningAvdProcesses()])
  const weStarted = [...liveChildren].some((id) => id.startsWith('android:'))
  const running =
    tools.adb && (processes.any || weStarted) ? await runningAndroidEmulators(tools.adb) : []
  const avds = listed ? parseAvdList(listed) : []
  const devices = avds.map<MobileDevice>((avd) => {
    const live = running.find((emu) => emu.avd === avd)
    let state: MobileDevice['state'] = live ? (live.booted ? 'booted' : 'starting') : 'off'
    // processo vivo que o adb não reconheceu (sem adb, ou ainda subindo): não oferecer ligar de novo
    if (state === 'off' && (processes.avds.has(avd) || liveChildren.has(key('android', avd)))) {
      state = tools.adb ? 'starting' : 'booted'
    }
    return { id: avd, platform: 'android', name: avd.replace(/_/g, ' '), runtime: '', state, serial: live?.serial }
  })
  return { available: true, devices }
}

// ---------------------------------------------------------------- iOS

/**
 * Procura o simctl direto dentro do Xcode. Chamar o /usr/bin/xcrun sem as
 * ferramentas instaladas abre o instalador do macOS — exatamente o alerta
 * intrusivo que não queremos.
 */
async function findIosTools(): Promise<IosTools | null> {
  if (process.platform !== 'darwin') return null
  const candidates: string[] = []
  if (process.env.DEVELOPER_DIR) candidates.push(process.env.DEVELOPER_DIR)
  if (existsSync('/usr/bin/xcode-select')) {
    const selected = await run('/usr/bin/xcode-select', ['-p'])
    if (selected?.trim()) candidates.push(selected.trim())
  }
  candidates.push('/Applications/Xcode.app/Contents/Developer')
  for (const developerDir of candidates) {
    const simctl = join(developerDir, 'usr', 'bin', 'simctl')
    if (existsSync(simctl)) return { simctl, developerDir }
  }
  return null
}

/** "com.apple.CoreSimulator.SimRuntime.iOS-18-2" → "iOS 18.2" */
function runtimeLabel(runtimeKey: string): string {
  const raw = runtimeKey.split('.').pop() ?? runtimeKey
  const [os, ...version] = raw.split('-')
  return version.length > 0 ? `${os} ${version.join('.')}` : raw
}

function versionOf(label: string): number[] {
  return (label.split(' ')[1] ?? '').split('.').map((part) => Number(part) || 0)
}

interface SimctlDevice {
  udid?: string
  name?: string
  state?: string
  isAvailable?: boolean
}

async function scanIos(): Promise<{ available: boolean; devices: MobileDevice[] }> {
  const tools = await findIosTools()
  if (!tools) return { available: false, devices: [] }
  const output = await run(tools.simctl, ['list', 'devices', 'available', '-j'], {
    ...process.env,
    DEVELOPER_DIR: tools.developerDir
  })
  if (!output) return { available: false, devices: [] }
  let parsed: { devices?: Record<string, SimctlDevice[]> }
  try {
    parsed = JSON.parse(output)
  } catch {
    return { available: false, devices: [] }
  }
  const devices: MobileDevice[] = []
  for (const [runtimeKey, list] of Object.entries(parsed.devices ?? {})) {
    // watchOS, tvOS e visionOS ficam de fora: o menu é para apps de celular/tablet
    if (!/\.iOS-/.test(runtimeKey) || !Array.isArray(list)) continue
    const runtime = runtimeLabel(runtimeKey)
    for (const device of list) {
      if (!device.udid || !device.name || device.isAvailable === false) continue
      devices.push({
        id: device.udid,
        platform: 'ios',
        name: device.name,
        runtime,
        state: device.state === 'Booted' ? 'booted' : device.state === 'Booting' ? 'starting' : 'off'
      })
    }
  }
  devices.sort((a, b) => {
    const [va, vb] = [versionOf(a.runtime), versionOf(b.runtime)]
    for (let i = 0; i < Math.max(va.length, vb.length); i += 1) {
      const diff = (vb[i] ?? 0) - (va[i] ?? 0)
      if (diff !== 0) return diff
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true })
  })
  return { available: true, devices }
}

// ---------------------------------------------------------------- varredura

function applyStarting(devices: MobileDevice[]): MobileDevice[] {
  const now = Date.now()
  return devices.map((device) => {
    const id = key(device.platform, device.id)
    const since = starting.get(id)
    if (device.state !== 'off') startErrors.delete(id)
    const error = startErrors.get(id)
    if (error) return { ...device, error }
    const expired = since !== undefined && now - since > STARTING_GRACE_MS && !liveChildren.has(id)
    if (device.state === 'booted' || expired) {
      starting.delete(id)
      return device
    }
    if (device.state === 'off' && since !== undefined) {
      return { ...device, state: 'starting' }
    }
    return device
  })
}

/** Procura SDKs e dispositivos sem bloquear; varreduras simultâneas compartilham o mesmo resultado. */
export function scanMobileDevices(folder?: string | null): Promise<MobileDeviceScan> {
  pendingScan ??= (async () => {
    const [android, ios] = await Promise.all([
      scanAndroid().catch(() => ({ available: false, devices: [] as MobileDevice[] })),
      scanIos().catch(() => ({ available: false, devices: [] as MobileDevice[] }))
    ])
    lastScanAt = Date.now()
    lastScan = {
      android: android.available,
      ios: ios.available,
      devices: applyStarting([...android.devices, ...ios.devices])
    }
    return lastScan
  })().finally(() => {
    pendingScan = null
  })
  return pendingScan.then((scan) => withRunCommands(scan, folder ?? null))
}

// ---------------------------------------------------------------- ligar

function markStarting(platform: MobilePlatform, id: string): void {
  starting.set(key(platform, id), Date.now())
  startErrors.delete(key(platform, id))
}

function markFailed(platform: MobilePlatform, id: string, message: string): void {
  starting.delete(key(platform, id))
  startErrors.set(key(platform, id), message)
}

function startAndroid(avd: string): void {
  const tools = findAndroidTools()
  if (!tools) throw new Error('Android SDK não encontrado.')
  if (!AVD_NAME.test(avd)) throw new Error('Nome de AVD inválido.')
  markStarting('android', avd)
  liveChildren.add(key('android', avd))
  const startedAt = Date.now()
  const child = spawn(tools.emulator, ['-avd', avd], { detached: true, stdio: 'ignore', windowsHide: true })
  child.on('error', (error) => {
    liveChildren.delete(key('android', avd))
    markFailed('android', avd, `Não foi possível abrir o emulador: ${error.message}`)
  })
  child.on('exit', (code) => {
    liveChildren.delete(key('android', avd))
    // fechar o emulador depois de um tempo é normal; sair logo de cara é falha ao ligar
    if (code && Date.now() - startedAt < 30_000) markFailed('android', avd, `O emulador fechou ao iniciar (código ${code}).`)
    else starting.delete(key('android', avd))
  })
  child.unref()
}

async function startIos(udid: string): Promise<void> {
  const tools = await findIosTools()
  if (!tools) throw new Error('Xcode não encontrado.')
  if (!/^[0-9A-Fa-f-]+$/.test(udid)) throw new Error('UDID inválido.')
  markStarting('ios', udid)
  const env = { ...process.env, DEVELOPER_DIR: tools.developerDir }
  // o boot pode levar dezenas de segundos; corre solto e só registra a falha
  execFile(tools.simctl, ['boot', udid], { env, timeout: 120_000, encoding: 'utf8' }, (error, _stdout, stderr) => {
    if (error && !/current state: Booted/i.test(stderr || '')) {
      markFailed('ios', udid, (stderr || error.message).trim().split('\n').pop() || 'Falha ao ligar o simulador.')
    }
  })
  const open = spawn('/usr/bin/open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', udid], {
    detached: true,
    stdio: 'ignore'
  })
  open.on('error', () => undefined)
  open.unref()
}

export async function startMobileDevice(platform: MobilePlatform, id: string): Promise<void> {
  if (platform === 'android') startAndroid(id)
  else if (platform === 'ios') await startIos(id)
  else throw new Error('Plataforma desconhecida.')
}

// ---------------------------------------------------------------- comandos e contexto da IA

type MobileStack = 'expo' | 'react-native' | 'capacitor' | 'flutter'

function detectStack(folder: string | null): MobileStack | null {
  if (!folder) return null
  if (existsSync(join(folder, 'pubspec.yaml'))) return 'flutter'
  try {
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const deps = { ...pkg.dependencies, ...pkg.devDependencies }
    if (deps.expo) return 'expo'
    if (deps['react-native']) return 'react-native'
    if (deps['@capacitor/core']) return 'capacitor'
  } catch {
    // sem package.json legível: não é um projeto mobile reconhecido
  }
  return null
}

function runCommandFor(stack: MobileStack, device: MobileDevice): string {
  const target = device.platform === 'android' ? device.serial ?? device.id : device.id
  switch (stack) {
    case 'flutter':
      return `flutter run -d ${target}`
    case 'expo':
      return device.platform === 'android' ? 'npx expo start --android' : 'npx expo start --ios'
    case 'react-native':
      return device.platform === 'android'
        ? `npx react-native run-android --deviceId ${target}`
        : `npx react-native run-ios --udid ${target}`
    case 'capacitor':
      return `npx cap run ${device.platform} --target ${target}`
  }
}

function withRunCommands(scan: MobileDeviceScan, folder: string | null): MobileDeviceScan {
  const stack = detectStack(folder)
  if (!stack) return scan
  return {
    ...scan,
    devices: scan.devices.map((device) =>
      device.state === 'booted' ? { ...device, runCommand: runCommandFor(stack, device) } : device
    )
  }
}

const PROMPT_SCAN_MAX_AGE_MS = 10_000
const PROMPT_SCAN_WAIT_MS = 4000

/**
 * Bloco do prompt de sistema com os dispositivos ligados. Se havia algum ligado
 * na última varredura, confere de novo (no máximo alguns segundos) para não
 * anunciar um emulador já fechado; senão, só atualiza em segundo plano.
 */
export async function mobileDevicesPromptBlock(folder: string | null): Promise<string> {
  if (!lastScan.android && !lastScan.ios && lastScanAt > 0) return ''
  if (Date.now() - lastScanAt > PROMPT_SCAN_MAX_AGE_MS) {
    const fresh = scanMobileDevices(null)
    if (lastScan.devices.some((device) => device.state !== 'off')) {
      await Promise.race([fresh, new Promise((resolve) => setTimeout(resolve, PROMPT_SCAN_WAIT_MS))])
    }
  }
  const booted = withRunCommands(lastScan, folder).devices.filter((device) => device.state === 'booted')
  if (booted.length === 0) return ''
  const lines = booted.map((device) => {
    const label =
      device.platform === 'android'
        ? `Emulador Android "${device.name}" (serial ${device.serial ?? '?'})`
        : `Simulador iOS "${device.name}" ${device.runtime} (UDID ${device.id})`
    return `- ${label}${device.runCommand ? ` — para rodar o projeto: \`${device.runCommand}\`` : ''}`
  })
  return (
    '\n\nDispositivos móveis ligados nesta máquina (prontos para receber o app):\n' +
    lines.join('\n') +
    '\nSe o usuário pedir para rodar o app no celular/emulador/simulador, use esses dispositivos.'
  )
}
