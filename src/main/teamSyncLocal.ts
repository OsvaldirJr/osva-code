// Sessão ao vivo, lado do participante: junta os arquivos alterados em relação ao commit base
// e roda a checagem (typecheck/lint/test) antes de enviar ao Host. Só lê o git; nunca escreve.

import { spawn, spawnSync } from 'child_process'
import { createHash } from 'crypto'
import { existsSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { TEAM_SYNC_MAX_BYTES, TEAM_SYNC_MAX_FILES, type SyncFile } from '../shared/teamSync'

const BINARY_SNIFF = 8000
const GATE_TIMEOUT_MS = 10 * 60_000
const GATE_OUTPUT_LIMIT = 20_000
export const TEAM_SYNC_TOO_BIG = 'Envio grande demais (limite de 200 arquivos e 8 MB).'

export function isBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, BINARY_SNIFF)
  for (let i = 0; i < end; i += 1) if (bytes[i] === 0) return true
  return false
}

/**
 * sha256 em hex. Em texto, CRLF vira LF antes: o mesmo arquivo pode estar com fim de linha
 * diferente em cada máquina (core.autocrlf), e isso não é conflito.
 */
export function hashContent(bytes: Uint8Array): string {
  const hash = createHash('sha256')
  if (isBinary(bytes)) {
    hash.update(bytes)
  } else {
    hash.update(Buffer.from(bytes).toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
  }
  return hash.digest('hex')
}

function gitText(folder: string, args: string[]): string | null {
  const result = spawnSync('git', args, { cwd: folder, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  return result.status === 0 ? result.stdout : null
}

export function headCommit(folder: string): string | null {
  return gitText(folder, ['rev-parse', 'HEAD'])?.trim() || null
}

export function currentBranch(folder: string): string | null {
  return gitText(folder, ['branch', '--show-current'])?.trim() || null
}

/** Caminhos alterados (rastreados e novos não ignorados) em relação ao commit base. */
export function changedPaths(folder: string, baseCommit: string): string[] {
  const diff = gitText(folder, ['diff', '--name-only', '--no-renames', '-z', baseCommit])
  const untracked = gitText(folder, ['ls-files', '--others', '--exclude-standard', '-z'])
  if (diff === null || untracked === null) throw new Error('Não consegui ler as alterações do git nesta pasta.')
  const all = [...diff.split('\0'), ...untracked.split('\0')].filter(Boolean)
  return [...new Set(all)].sort()
}

/** Conteúdo de cada caminho no commit base (null = não existia), numa só chamada ao git. */
function gitTextAsync(folder: string, args: string[]): Promise<string | null> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', args, { cwd: folder, windowsHide: true })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', () => resolvePromise(null))
    child.on('close', (code) => resolvePromise(code === 0 ? Buffer.concat(chunks).toString('utf8') : null))
  })
}

/**
 * Igual a changedPaths, sem bloquear o processo principal: é a que roda periodicamente (presença).
 * Erro do git (pasta sem repositório, commit sumiu) vira lista vazia.
 */
export async function changedPathsAsync(folder: string, baseCommit: string): Promise<string[]> {
  const [diff, untracked] = await Promise.all([
    gitTextAsync(folder, ['diff', '--name-only', '--no-renames', '-z', baseCommit]),
    gitTextAsync(folder, ['ls-files', '--others', '--exclude-standard', '-z'])
  ])
  if (diff === null || untracked === null) return []
  return [...new Set([...diff.split('\0'), ...untracked.split('\0')].filter(Boolean))].sort()
}

function baseBlobs(folder: string, baseCommit: string, paths: string[]): Map<string, Buffer | null> {
  const blobs = new Map<string, Buffer | null>()
  if (paths.length === 0) return blobs
  const result = spawnSync('git', ['cat-file', '--batch'], {
    cwd: folder,
    windowsHide: true,
    input: paths.map((path) => `${baseCommit}:${path}`).join('\n') + '\n',
    maxBuffer: 256 * 1024 * 1024
  })
  if (result.status !== 0) throw new Error('Não consegui ler o commit base no git.')
  const out = result.stdout
  let offset = 0
  for (const path of paths) {
    const lineEnd = out.indexOf(0x0a, offset)
    if (lineEnd < 0) throw new Error('Resposta inesperada do git.')
    const header = out.subarray(offset, lineEnd).toString('utf8')
    offset = lineEnd + 1
    const match = /^\S+ (\S+) (\d+)$/.exec(header)
    if (!match) {
      // "<nome> missing" (ou ambíguo): não existia no commit base
      blobs.set(path, null)
      continue
    }
    const size = Number(match[2])
    blobs.set(path, match[1] === 'blob' ? out.subarray(offset, offset + size) : null)
    offset += size + 1
  }
  return blobs
}

function readCurrent(folder: string, path: string): Buffer | null {
  const full = join(folder, path)
  if (!existsSync(full) || !statSync(full).isFile()) return null
  return readFileSync(full)
}

/**
 * Arquivos a enviar: os alterados em relação ao commit base, mais os já enviados que voltaram ao
 * original, menos os que estão iguais ao último envio aceito (lastSent: caminho → hash; null = apagado).
 */
export function collectChanges(folder: string, baseCommit: string, lastSent: Map<string, string | null>): SyncFile[] {
  const paths = [...new Set([...changedPaths(folder, baseCommit), ...lastSent.keys()])].sort()
  const bases = baseBlobs(folder, baseCommit, paths)
  const files: SyncFile[] = []
  let total = 0
  for (const path of paths) {
    const current = readCurrent(folder, path)
    const currentHash = current ? hashContent(current) : null
    if (lastSent.has(path) && lastSent.get(path) === currentHash) continue
    const base = bases.get(path) ?? null
    const baseHash = base ? hashContent(base) : null
    // não está no diff e nunca foi enviado diferente: nada a fazer
    if (!lastSent.has(path) && baseHash === currentHash) continue
    const binary = current ? isBinary(current) : false
    total += current?.length ?? 0
    files.push({
      path,
      baseHash,
      content: current ? current.toString(binary ? 'base64' : 'utf8') : null,
      encoding: binary ? 'base64' : 'utf8'
    })
    if (files.length > TEAM_SYNC_MAX_FILES || total > TEAM_SYNC_MAX_BYTES) throw new Error(TEAM_SYNC_TOO_BIG)
  }
  return files
}

export interface GateCommand {
  label: string
  command: string
}

const GATE_SCRIPTS = ['typecheck', 'lint', 'test'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Checagem padrão: os scripts typecheck, lint e test que existirem no package.json. */
export function detectGateCommands(packageJsonText: string | null): GateCommand[] {
  if (!packageJsonText) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(packageJsonText)
  } catch {
    return []
  }
  if (!isRecord(parsed) || !isRecord(parsed.scripts)) return []
  const scripts = parsed.scripts
  return GATE_SCRIPTS.filter((name) => typeof scripts[name] === 'string').map((name) => ({
    label: name,
    command: `npm run ${name}`
  }))
}

export function gateCommandsFor(folder: string): GateCommand[] {
  const file = join(folder, 'package.json')
  return detectGateCommands(existsSync(file) ? readFileSync(file, 'utf8') : null)
}

export interface GateResult {
  ok: boolean
  failed: string | null
  output: string
}

function runOne(folder: string, command: string, signal?: AbortSignal): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(command, { cwd: folder, shell: true, env: process.env, windowsHide: true })
    let output = ''
    const push = (chunk: Buffer): void => {
      output += chunk.toString('utf8')
      if (output.length > GATE_OUTPUT_LIMIT) output = output.slice(-GATE_OUTPUT_LIMIT)
    }
    child.stdout?.on('data', push)
    child.stderr?.on('data', push)
    const stop = (): void => {
      child.kill()
    }
    const timer = setTimeout(stop, GATE_TIMEOUT_MS)
    signal?.addEventListener('abort', stop)
    const finish = (ok: boolean, extra = ''): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      resolvePromise({ ok, output: output + extra })
    }
    child.on('close', (code) => finish(code === 0))
    child.on('error', (err) => finish(false, err.message))
  })
}

/** Roda os comandos em ordem e para no primeiro que falhar. */
export async function runGate(folder: string, commands: GateCommand[], signal?: AbortSignal): Promise<GateResult> {
  let output = ''
  for (const item of commands) {
    const result = await runOne(folder, item.command, signal)
    output += `▶ ${item.label}\n${result.output.trim()}\n`
    if (output.length > GATE_OUTPUT_LIMIT) output = output.slice(-GATE_OUTPUT_LIMIT)
    if (!result.ok) return { ok: false, failed: item.label, output }
    if (signal?.aborted) return { ok: false, failed: item.label, output }
  }
  return { ok: true, failed: null, output }
}
