import { app, net } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { spawn, execFile } from 'child_process'
import { createHash } from 'crypto'
import { accessSync, constants, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import type { ReadableStream as WebReadableStream } from 'stream/web'
import { promisify } from 'util'
import { compareVersions, UPDATE_CHECK_INTERVAL_MS, type UpdateInfo, type UpdateProgress, type UpdateStatus } from '../shared/updates'

/**
 * Atualização automática a partir do GitHub Releases.
 *
 * - A verificação usa a API pública do GitHub (`releases/latest`), que nunca
 *   devolve rascunhos nem pré-releases.
 * - Windows (NSIS) e Linux (AppImage/.deb) baixam e instalam com o
 *   electron-updater, que confere o sha512 dos arquivos publicados no `latest*.yml`.
 * - No macOS o app sai sem assinatura da Apple, e o Squirrel.Mac recusa updates
 *   assim. Por isso o app baixa o .zip da release, confere o sha512, extrai e,
 *   ao fechar, um script troca o OsvaCode.app (com volta atrás se algo falhar).
 *
 * Configurações e histórico (~/.osvacode e a pasta de dados do app) ficam fora
 * dos binários e não são tocados em nenhum dos caminhos.
 */

const OWNER = 'OsvaldirJr'
const REPO = 'osva-code'
const LATEST_RELEASE_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`
const RELEASES_PAGE = `https://github.com/${OWNER}/${REPO}/releases/latest`
/** Quando a release existe mas o instalador deste sistema ainda está subindo. */
const ASSETS_RETRY_MS = 15 * 60 * 1000
const MAX_NOTES = 2000

const execFileAsync = promisify(execFile)

interface GithubAsset {
  name: string
  browser_download_url: string
}

interface GithubRelease {
  tag_name: string
  body: string | null
  html_url: string
  draft: boolean
  prerelease: boolean
  assets: GithubAsset[]
}

type Mode =
  | { kind: 'electron-updater' }
  | { kind: 'mac-swap' }
  | { kind: 'fake'; fail: boolean }
  | { kind: 'manual'; reason: string }

interface MacPending {
  bundle: string
  newApp: string
  root: string
}

let status: UpdateStatus = { state: 'idle', currentVersion: app.getVersion() }
let notify: (status: UpdateStatus) => void = () => {}
let inFlight: Promise<UpdateStatus> | null = null
let electronUpdater: AppUpdater | null = null
let macPending: MacPending | null = null
let macInstallStarted = false
let fakeFailedOnce = false
let periodicTimer: NodeJS.Timeout | null = null
let assetsRetryTimer: NodeJS.Timeout | null = null

function setStatus(next: UpdateStatus): void {
  status = next
  notify(next)
}

export function getUpdateStatus(): UpdateStatus {
  return status
}

function currentVersion(): string {
  return app.getVersion()
}

function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK|net::/i.test(message)) {
    return 'Sem conexão com o GitHub. Confira a internet e tente de novo.'
  }
  return message
}

/** Arquivo de metadados que o electron-builder publica para cada sistema. */
function requiredAsset(): string | null {
  if (process.platform === 'darwin') return 'latest-mac.yml'
  if (process.platform === 'win32') return 'latest.yml'
  if (process.platform === 'linux') return 'latest-linux.yml'
  return null
}

function updateMode(): Mode {
  if (!app.isPackaged) {
    const fake = process.env.OSVACODE_FAKE_UPDATE?.trim()
    if (fake) return { kind: 'fake', fail: fake === 'fail' }
    return { kind: 'manual', reason: 'Em modo de desenvolvimento o OsvaCode não se instala sozinho.' }
  }
  if (process.platform === 'darwin') {
    const problem = macBundleProblem()
    return problem ? { kind: 'manual', reason: problem } : { kind: 'mac-swap' }
  }
  if (process.platform === 'win32' || process.platform === 'linux') return { kind: 'electron-updater' }
  return { kind: 'manual', reason: 'Este sistema não tem instalador automático.' }
}

// ---------------------------------------------------------------------------
// Verificação
// ---------------------------------------------------------------------------

async function fetchLatestRelease(): Promise<GithubRelease | null> {
  if (updateMode().kind === 'fake') return fakeRelease()
  const res = await net.fetch(LATEST_RELEASE_API, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': `OsvaCode/${currentVersion()}`,
      'Cache-Control': 'no-cache'
    }
  })
  // Repositório sem nenhuma release estável publicada.
  if (res.status === 404) return null
  if (res.status === 403 || res.status === 429) {
    throw new Error('O GitHub limitou as consultas por agora. Tente de novo mais tarde.')
  }
  if (!res.ok) throw new Error(`O GitHub respondeu com erro (HTTP ${res.status}).`)
  return (await res.json()) as GithubRelease
}

function toUpdateInfo(release: GithubRelease): UpdateInfo {
  let notes = (release.body ?? '').trim()
  if (notes.length > MAX_NOTES) notes = `${notes.slice(0, MAX_NOTES).trimEnd()}…`
  return {
    version: release.tag_name.replace(/^v/i, ''),
    notes,
    url: release.html_url || RELEASES_PAGE
  }
}

/**
 * Consulta o GitHub e, havendo versão nova, já começa o download em segundo
 * plano. `manual` indica que o usuário pediu: só então erros de rede aparecem
 * (as verificações automáticas falham em silêncio e tentam de novo depois).
 */
export function checkForUpdates(manual: boolean): Promise<UpdateStatus> {
  if (inFlight) return inFlight
  if (status.state === 'downloaded' || status.state === 'installing') return Promise.resolve(status)
  inFlight = runCheck(manual).finally(() => {
    inFlight = null
  })
  return inFlight
}

async function runCheck(manual: boolean): Promise<UpdateStatus> {
  const previous = status
  // Em segundo plano, não esconde um aviso que já está na tela enquanto consulta.
  const keepVisible = !manual && 'update' in previous && previous.update
  if (!keepVisible) setStatus({ state: 'checking', currentVersion: currentVersion(), manual })
  let update: UpdateInfo | null = null
  try {
    const release = await fetchLatestRelease()
    if (!release || release.draft || release.prerelease || compareVersions(release.tag_name, currentVersion()) <= 0) {
      setStatus({ state: 'up-to-date', currentVersion: currentVersion(), checkedAt: Date.now() })
      return status
    }
    update = toUpdateInfo(release)

    const mode = updateMode()
    if (mode.kind === 'manual') {
      setStatus({ state: 'available', currentVersion: currentVersion(), update, manualOnly: true, reason: mode.reason })
      return status
    }

    const asset = requiredAsset()
    if (mode.kind !== 'fake' && asset && !release.assets.some((a) => a.name === asset)) {
      // O CI publica a release e sobe os instaladores de cada sistema em paralelo.
      scheduleAssetsRetry()
      if (manual) {
        throw new Error(`A versão ${update.version} foi publicada, mas o instalador do seu sistema ainda está sendo preparado. Tente de novo em alguns minutos.`)
      }
      setStatus(previous.state === 'checking' ? { state: 'idle', currentVersion: currentVersion() } : previous)
      return status
    }

    setStatus({ state: 'downloading', currentVersion: currentVersion(), update, progress: emptyProgress() })
    if (mode.kind === 'fake') await fakeDownload(mode.fail)
    else if (mode.kind === 'mac-swap') await macDownload(release)
    else {
      const ready = await electronUpdaterDownload()
      if (!ready) {
        setStatus({
          state: 'available',
          currentVersion: currentVersion(),
          update,
          manualOnly: true,
          reason: 'Este jeito de instalar o OsvaCode não se atualiza sozinho.'
        })
        return status
      }
    }
    setStatus({ state: 'downloaded', currentVersion: currentVersion(), update })
    return status
  } catch (err) {
    const message = errorText(err)
    console.error('[updater]', err)
    if (!manual && !update) {
      // Falha silenciosa da verificação automática: volta ao que estava.
      setStatus(previous.state === 'checking' ? { state: 'idle', currentVersion: currentVersion() } : previous)
      return status
    }
    setStatus({ state: 'error', currentVersion: currentVersion(), message, update })
    return status
  }
}

function emptyProgress(): UpdateProgress {
  return { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 }
}

function reportProgress(progress: UpdateProgress): void {
  if (status.state !== 'downloading') return
  setStatus({ ...status, progress })
}

function scheduleAssetsRetry(): void {
  if (assetsRetryTimer) return
  assetsRetryTimer = setTimeout(() => {
    assetsRetryTimer = null
    void checkForUpdates(false)
  }, ASSETS_RETRY_MS)
}

// ---------------------------------------------------------------------------
// Windows e Linux: electron-updater
// ---------------------------------------------------------------------------

async function loadElectronUpdater(): Promise<AppUpdater> {
  if (electronUpdater) return electronUpdater
  // electron-updater é CommonJS e expõe `autoUpdater` por getter. Importado via ESM,
  // o Node pode não reconhecê-lo como export nomeado — aí ele só existe em `default`.
  const mod = await import('electron-updater')
  const autoUpdater: AppUpdater | undefined = mod.autoUpdater ?? mod.default?.autoUpdater
  if (!autoUpdater) throw new Error('electron-updater não expôs autoUpdater')
  autoUpdater.autoDownload = false
  // Se o usuário não clicar em "Reiniciar e atualizar", instala ao fechar o app.
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.on('download-progress', (p) =>
    reportProgress({ percent: p.percent, transferred: p.transferred, total: p.total, bytesPerSecond: p.bytesPerSecond })
  )
  // Sem ouvinte, um 'error' derrubaria o processo; as falhas chegam pelas promessas.
  autoUpdater.on('error', (err) => console.error('[updater] electron-updater:', err))
  electronUpdater = autoUpdater
  return autoUpdater
}

/** Devolve false quando este pacote não se atualiza sozinho (ex.: Linux fora de AppImage/.deb). */
async function electronUpdaterDownload(): Promise<boolean> {
  const updater = await loadElectronUpdater()
  if (!updater.isUpdaterActive()) return false
  const result = await updater.checkForUpdates()
  if (!result) return false
  if (!result.isUpdateAvailable) {
    throw new Error('O instalador da versão nova ainda não está disponível para o seu sistema. Tente de novo em alguns minutos.')
  }
  await updater.downloadUpdate()
  return true
}

// ---------------------------------------------------------------------------
// macOS: troca do .app
// ---------------------------------------------------------------------------

function macBundlePath(): string {
  return resolve(app.getPath('exe'), '..', '..', '..')
}

/** Motivo pelo qual o .app não pode ser trocado no lugar, ou null se pode. */
function macBundleProblem(): string | null {
  const bundle = macBundlePath()
  if (!bundle.endsWith('.app')) return 'Não foi possível localizar o OsvaCode.app.'
  if (bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/')) {
    return 'Mova o OsvaCode para a pasta Aplicativos para que ele possa se atualizar sozinho.'
  }
  try {
    accessSync(dirname(bundle), constants.W_OK)
    accessSync(bundle, constants.W_OK)
  } catch {
    return `Sem permissão para substituir o OsvaCode em ${dirname(bundle)}.`
  }
  return null
}

interface YmlFile {
  url: string
  sha512: string
  size: number
}

/** Lê a lista `files:` do latest-mac.yml gerado pelo electron-builder. */
export function parseUpdateFiles(yml: string): YmlFile[] {
  const files: YmlFile[] = []
  let current: Partial<YmlFile> | null = null
  let inFiles = false
  const unquote = (value: string): string => value.trim().replace(/^(['"])(.*)\1$/, '$2')
  for (const line of yml.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inFiles = line.startsWith('files:')
      continue
    }
    if (!inFiles) continue
    const match = line.match(/^\s+(-\s+)?(url|sha512|size):\s*(.*)$/)
    if (!match) continue
    if (match[1]) {
      current = {}
      files.push(current as YmlFile)
    }
    if (!current) continue
    const value = unquote(match[3])
    if (match[2] === 'size') current.size = Number(value)
    else current[match[2] as 'url' | 'sha512'] = value
  }
  return files.filter((f) => f.url && f.sha512)
}

async function downloadFile(url: string, dest: string, file: YmlFile): Promise<void> {
  const res = await net.fetch(url)
  if (!res.ok || !res.body) throw new Error(`Falha ao baixar a atualização (HTTP ${res.status}).`)
  const total = Number(res.headers.get('content-length')) || file.size || 0
  const hash = createHash('sha512')
  const part = `${dest}.part`
  const started = Date.now()
  let transferred = 0
  let lastReport = 0
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk)
      transferred += chunk.length
      const now = Date.now()
      if (now - lastReport > 250) {
        lastReport = now
        const seconds = Math.max(0.001, (now - started) / 1000)
        reportProgress({
          percent: total ? Math.min(100, (transferred / total) * 100) : 0,
          transferred,
          total,
          bytesPerSecond: transferred / seconds
        })
      }
      callback(null, chunk)
    }
  })
  try {
    await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream), meter, createWriteStream(part))
  } catch (err) {
    rmSync(part, { force: true })
    throw err
  }
  if (hash.digest('base64') !== file.sha512) {
    rmSync(part, { force: true })
    throw new Error('O arquivo baixado não confere com o publicado (sha512). Tente de novo.')
  }
  renameSync(part, dest)
  reportProgress({ percent: 100, transferred, total: total || transferred, bytesPerSecond: 0 })
}

async function macDownload(release: GithubRelease): Promise<void> {
  const ymlAsset = release.assets.find((a) => a.name === 'latest-mac.yml')
  if (!ymlAsset) throw new Error('A release não traz o latest-mac.yml.')
  const ymlRes = await net.fetch(ymlAsset.browser_download_url)
  if (!ymlRes.ok) throw new Error(`Falha ao ler os dados da atualização (HTTP ${ymlRes.status}).`)
  const files = parseUpdateFiles(await ymlRes.text())
  const zips = files.filter((f) => f.url.endsWith('.zip'))
  const zip = zips.find((f) => f.url.includes(process.arch)) ?? zips[0]
  if (!zip) throw new Error('A release não traz o pacote .zip para macOS.')
  const asset = release.assets.find((a) => a.name === zip.url)
  const url =
    asset?.browser_download_url ??
    `https://github.com/${OWNER}/${REPO}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(zip.url)}`

  const root = join(app.getPath('userData'), 'updates')
  macPending = null
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  const zipPath = join(root, 'update.zip')
  await downloadFile(url, zipPath, zip)

  const stage = join(root, 'stage')
  mkdirSync(stage, { recursive: true })
  await execFileAsync('/usr/bin/ditto', ['-x', '-k', zipPath, stage])
  unlinkSync(zipPath)
  const appName = readdirSync(stage).find((name) => name.endsWith('.app'))
  if (!appName) throw new Error('O pacote baixado não contém o OsvaCode.app.')
  macPending = { bundle: macBundlePath(), newApp: join(stage, appName), root }
}

/**
 * Espera este processo terminar e troca o .app: o atual vira backup, o novo
 * entra no lugar e o backup só é apagado se a troca deu certo (senão volta).
 */
const MAC_SWAP_SCRIPT = `#!/bin/bash
PID="$1"; APP="$2"; NEW="$3"; ROOT="$4"; RELAUNCH="$5"
BACKUP="$APP.osvacode-old"
for _ in $(seq 1 300); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
if [ -d "$NEW" ] && [ -d "$APP" ]; then
  rm -rf "$BACKUP"
  if mv "$APP" "$BACKUP"; then
    if mv "$NEW" "$APP"; then
      rm -rf "$BACKUP"
    else
      rm -rf "$APP"
      mv "$BACKUP" "$APP"
    fi
  fi
  xattr -dr com.apple.quarantine "$APP" 2>/dev/null
fi
rm -rf "$ROOT"
if [ "$RELAUNCH" = "1" ]; then open "$APP"; fi
exit 0
`

function startMacSwap(relaunch: boolean): boolean {
  if (!macPending || macInstallStarted || !existsSync(macPending.newApp)) return false
  macInstallStarted = true
  const script = join(macPending.root, 'install.sh')
  writeFileSync(script, MAC_SWAP_SCRIPT, { mode: 0o755 })
  const child = spawn(
    '/bin/bash',
    [script, String(process.pid), macPending.bundle, macPending.newApp, macPending.root, relaunch ? '1' : '0'],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()
  return true
}

// ---------------------------------------------------------------------------
// Simulação (só em desenvolvimento: OSVACODE_FAKE_UPDATE=1 ou =fail)
// ---------------------------------------------------------------------------

function fakeRelease(): GithubRelease {
  return {
    tag_name: 'v99.0.0',
    body: '## Novidades\n\n- Atualização automática pelo GitHub Releases\n- Correções de bugs\n\n[Ver no GitHub](https://github.com/OsvaldirJr/osva-code/releases)',
    html_url: RELEASES_PAGE,
    draft: false,
    prerelease: false,
    assets: []
  }
}

async function fakeDownload(fail: boolean): Promise<void> {
  const total = 120 * 1024 * 1024
  for (let step = 1; step <= 40; step++) {
    await new Promise((r) => setTimeout(r, 200))
    const transferred = (total * step) / 40
    reportProgress({ percent: (step / 40) * 100, transferred, total, bytesPerSecond: total / 8 })
    if (fail && !fakeFailedOnce && step === 16) {
      fakeFailedOnce = true
      throw new Error('A conexão caiu no meio do download (simulação).')
    }
  }
}

// ---------------------------------------------------------------------------
// Instalação
// ---------------------------------------------------------------------------

/** "Reiniciar e atualizar agora". */
export async function installUpdateNow(): Promise<void> {
  if (status.state !== 'downloaded') return
  const update = status.update
  setStatus({ state: 'installing', currentVersion: currentVersion(), update })
  const mode = updateMode()
  if (mode.kind === 'fake') {
    setTimeout(() => setStatus({ state: 'up-to-date', currentVersion: currentVersion(), checkedAt: Date.now() }), 800)
    return
  }
  if (mode.kind === 'mac-swap') {
    if (!startMacSwap(true)) {
      setStatus({ state: 'error', currentVersion: currentVersion(), message: 'O pacote baixado sumiu. Baixe de novo.', update })
      return
    }
    app.quit()
    return
  }
  const updater = await loadElectronUpdater()
  // Silencioso e reabrindo o app ao final. O quit dispara o before-quit do app,
  // que encerra terminais, agentes e grava os dados dos Mini Apps antes da troca.
  setImmediate(() => updater.quitAndInstall(true, true))
}

/** Chamado no before-quit: aplica a atualização baixada ao fechar o app (macOS). */
export function applyUpdateOnQuit(): void {
  if (process.platform !== 'darwin') return // Windows/Linux: autoInstallOnAppQuit
  if (status.state !== 'downloaded' && status.state !== 'installing') return
  startMacSwap(false)
}

/** Começa a verificação ao abrir o app e repete periodicamente. */
export function initUpdater(onStatus: (status: UpdateStatus) => void): void {
  notify = onStatus
  setTimeout(() => void checkForUpdates(false), 10_000)
  if (periodicTimer) clearInterval(periodicTimer)
  periodicTimer = setInterval(() => void checkForUpdates(false), UPDATE_CHECK_INTERVAL_MS)
}

export const RELEASES_URL = RELEASES_PAGE
