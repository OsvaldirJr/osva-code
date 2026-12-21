import { spawn, spawnSync } from 'child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { createHash } from 'crypto'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'path'
import { changeBetween } from './changes'
import { osvaHome } from './cliProfiles'
import type { FileChange, GitBranchInfo, WorkspaceDocument, WorkspaceFileContent, WorkspaceFileStatus } from '../shared/types'

const SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  'coverage',
  '.cache',
  '.osvacode',
  'venv',
  '.venv',
  'vendor',
  '__pycache__'
])
const MAX_MATCHES = 40
const MAX_FILE_BYTES = 300_000
const MAX_LIST_ENTRIES = 500
const MAX_LIST_DEPTH = 5

const VSCODE_CLI_PATHS = [
  '/usr/local/bin/code',
  '/opt/homebrew/bin/code',
  '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
]

export interface HunkEdit {
  removed: string[]
  added: string[]
  after: string | null
}

/** Onde ficam as worktrees criadas pelo app: ~/.osvacode/worktrees/<projeto>-<hash>/<nome>. */
export function osvaWorktreesRoot(): string {
  return join(osvaHome(), 'worktrees')
}

/**
 * Repositório principal da pasta: numa worktree, o projeto de onde ela saiu (pelo diretório git
 * comum); fora disso, a raiz do repositório. null se não for git.
 */
function mainRepoRoot(folder: string): string | null {
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: folder,
    encoding: 'utf8',
    windowsHide: true
  })
  const dir = common.status === 0 ? common.stdout.trim() : ''
  return dir && basename(dir) === '.git' ? dirname(dir) : null
}

export function createWorkspaceWorktree(
  folder: string,
  slug: string
): { path: string; branch: string; project: string } {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: folder,
    encoding: 'utf8',
    windowsHide: true
  })
  if (top.status !== 0) {
    throw new Error('Esta pasta não é um repositório git, então não dá para criar uma worktree.')
  }
  const root = top.stdout.trim()
  // aba nova a partir de uma worktree: continua agrupada no projeto original
  const project = mainRepoRoot(root) ?? root
  const safe = slug.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 24) || 'aba'
  const branch = `osvacode/${safe}`
  // o hash separa projetos de mesmo nome em pastas diferentes
  const hash = createHash('sha1').update(project).digest('hex').slice(0, 6)
  const destParent = join(osvaWorktreesRoot(), `${basename(project)}-${hash}`)
  // cria ~/.osvacode e ~/.osvacode/worktrees se ainda não existirem
  mkdirSync(destParent, { recursive: true })
  const dest = resolve(destParent, safe)
  if (existsSync(dest)) throw new Error('Já existe uma worktree com esse nome.')
  const created = spawnSync('git', ['worktree', 'add', '-b', branch, dest, 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true
  })
  if (created.status !== 0) {
    const message = (created.stderr || created.stdout || 'Não consegui criar a worktree.').trim()
    throw new Error(message)
  }
  return { path: dest, branch, project }
}

/**
 * Worktree de integração da sessão ao vivo: cópia destacada (sem branch) do commit atual, onde o
 * Host roda o projeto e recebe os envios. A pasta em que o Host programa não é tocada.
 */
export function createIntegrationWorktree(
  folder: string,
  sessionId: string,
  root: string = osvaWorktreesRoot()
): { path: string; baseCommit: string; branch: string | null } {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8', windowsHide: true })
  if (top.status !== 0) {
    throw new Error('Esta pasta não é um repositório git, então não dá para criar a worktree da sessão.')
  }
  const repo = top.stdout.trim()
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8', windowsHide: true })
  if (head.status !== 0) throw new Error('O repositório ainda não tem nenhum commit.')
  const branch = spawnSync('git', ['branch', '--show-current'], { cwd: repo, encoding: 'utf8', windowsHide: true })
  const project = mainRepoRoot(repo) ?? repo
  const hash = createHash('sha1').update(project).digest('hex').slice(0, 6)
  const destParent = join(root, `${basename(project)}-${hash}`)
  mkdirSync(destParent, { recursive: true })
  const safe = sessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'sessao'
  const dest = resolve(destParent, `team-${safe}`)
  if (existsSync(dest)) throw new Error('Já existe uma worktree para esta sessão.')
  const created = spawnSync('git', ['worktree', 'add', '--detach', dest, 'HEAD'], {
    cwd: repo,
    encoding: 'utf8',
    windowsHide: true
  })
  if (created.status !== 0) {
    throw new Error((created.stderr || created.stdout || 'Não consegui criar a worktree da sessão.').trim())
  }
  return { path: dest, baseCommit: head.stdout.trim(), branch: branch.stdout.trim() || null }
}

export function removeIntegrationWorktree(folder: string, path: string): void {
  spawnSync('git', ['worktree', 'remove', '--force', path], { cwd: folder, encoding: 'utf8', windowsHide: true })
}

/**
 * Worktrees que o app criou em ~/.osvacode/worktrees e o projeto de cada uma, lido do arquivo
 * `.git` da worktree ("gitdir: /projeto/.git/worktrees/nome").
 */
export function listOsvaWorktrees(): { path: string; project: string }[] {
  const root = osvaWorktreesRoot()
  if (!existsSync(root)) return []
  const out: { path: string; project: string }[] = []
  for (const group of readdirSync(root, { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    const groupDir = join(root, group.name)
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const path = join(groupDir, entry.name)
      try {
        const gitFile = readFileSync(join(path, '.git'), 'utf8')
        const gitdir = /^gitdir:\s*(.+)$/m.exec(gitFile)?.[1]?.trim()
        if (!gitdir) continue
        const common = resolve(path, gitdir, '..', '..')
        if (basename(common) === '.git') out.push({ path, project: dirname(common) })
      } catch {
        // pasta solta, sem worktree: fica de fora
      }
    }
  }
  return out
}

/** Saída crua do git (pode ser vazia); null se o comando falhar, por exemplo fora de um repositório. */
function gitRaw(folder: string, args: string[]): Promise<string | null> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', args, { cwd: folder, windowsHide: true })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
    })
    child.on('error', () => resolvePromise(null))
    child.on('close', (code) => resolvePromise(code === 0 ? out : null))
  })
}

async function gitOutput(folder: string, args: string[]): Promise<string | null> {
  const out = await gitRaw(folder, args)
  return out?.trim() || null
}

const MAX_STATUS_ENTRIES = 5000

/**
 * Arquivos alterados segundo o git, relativos à pasta (com barras /): novos (inclui os não
 * rastreados) ou modificados. Apagados ficam de fora, já que não aparecem na lista de documentos.
 * null se a pasta não estiver num repositório git.
 */
export async function workspaceGitStatus(folder: string): Promise<Record<string, WorkspaceFileStatus> | null> {
  if (!folder || !existsSync(folder)) return null
  // O git devolve caminhos a partir da raiz do repositório; o prefixo leva à pasta aberta.
  const prefix = await gitRaw(folder, ['rev-parse', '--show-prefix'])
  if (prefix === null) return null
  const base = prefix.trim()
  const out = await gitRaw(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  if (out === null) return null
  const result: Record<string, WorkspaceFileStatus> = {}
  const entries = out.split('\0')
  let count = 0
  for (let i = 0; i < entries.length && count < MAX_STATUS_ENTRIES; i++) {
    const entry = entries[i]
    if (entry.length < 4) continue
    const x = entry[0]
    const y = entry[1]
    const path = entry.slice(3)
    // Renomeado/copiado: o próximo item é o caminho antigo.
    if (x === 'R' || x === 'C') i++
    if (!path.startsWith(base)) continue
    const conflict = x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')
    if (!conflict && (x === 'D' || y === 'D')) continue
    const status: WorkspaceFileStatus =
      !conflict && (x === '?' || x === 'A' || x === 'R' || x === 'C') ? 'added' : 'modified'
    result[path.slice(base.length)] = status
    count++
  }
  return result
}

/** Branch atual da pasta (ou o hash curto se o HEAD estiver solto); null fora de um repositório git. */
export async function currentGitBranch(folder: string): Promise<string | null> {
  if (!folder || !existsSync(folder)) return null
  const branch = await gitOutput(folder, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch !== 'HEAD') return branch
  const sha = await gitOutput(folder, ['rev-parse', '--short', 'HEAD'])
  return sha ? `HEAD solto (${sha})` : null
}

/**
 * Branches locais da pasta, das usadas mais recentemente para as mais antigas.
 * `worktree` traz a pasta de outra worktree que já está nessa branch (o git não deixa trocar para ela).
 * null fora de um repositório git.
 */
export async function listGitBranches(folder: string): Promise<GitBranchInfo[] | null> {
  if (!folder || !existsSync(folder)) return null
  const out = await gitRaw(folder, [
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(HEAD)%00%(refname:short)%00%(worktreepath)',
    'refs/heads'
  ])
  if (out === null) return null
  return out
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line): GitBranchInfo => {
      const [head = '', name = '', worktreePath = ''] = line.split('\0')
      const current = head === '*'
      return { name, current, worktree: !current && worktreePath !== '' ? worktreePath : null }
    })
    .filter((branch) => branch.name !== '')
}

/**
 * Troca a pasta para outra branch local. Só aceita nomes que existem em refs/heads,
 * então nada vindo da tela vira opção do git. Alterações não commitadas seguem junto
 * quando não conflitam; se conflitarem, o git recusa e a mensagem dele volta para a tela.
 */
export async function checkoutGitBranch(folder: string, branch: string): Promise<{ ok: boolean; error?: string }> {
  const branches = await listGitBranches(folder)
  if (!branches) return { ok: false, error: 'Esta pasta não é um repositório git.' }
  const target = branches.find((item) => item.name === branch)
  if (!target) return { ok: false, error: `A branch "${branch}" não existe neste repositório.` }
  if (target.current) return { ok: true }
  if (target.worktree) {
    return { ok: false, error: `A branch "${branch}" já está aberta em outra worktree:\n${target.worktree}` }
  }
  return new Promise((resolvePromise) => {
    const child = spawn('git', ['switch', '--no-guess', target.name], { cwd: folder, windowsHide: true })
    let err = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8')
    })
    child.on('error', (error) => resolvePromise({ ok: false, error: error.message }))
    child.on('close', (code) =>
      resolvePromise(code === 0 ? { ok: true } : { ok: false, error: err.trim() || 'O git não conseguiu trocar de branch.' })
    )
  })
}

export function resolveInside(folder: string, input: string): string | null {
  const abs = resolve(folder, input)
  const rel = relative(folder, abs)
  if (rel.startsWith('..') || isAbsolute(rel)) return null
  return abs
}

function relativePath(folder: string, abs: string): string {
  return relative(folder, abs).split(sep).join('/')
}

export function restoreWorkspaceFile(folder: string, filePath: string, previous: string | null): FileChange | null {
  const abs = resolveInside(folder, filePath)
  if (!abs) throw new Error('Caminho fora da pasta de trabalho.')
  if (previous === null) {
    if (existsSync(abs)) unlinkSync(abs)
    return null
  }
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, previous, 'utf8')
  return null
}

export function rejectWorkspaceHunk(
  folder: string,
  filePath: string,
  previous: string | null,
  hunk: HunkEdit
): FileChange | null {
  const abs = resolveInside(folder, filePath)
  if (!abs || !existsSync(abs)) throw new Error('Arquivo não encontrado na pasta de trabalho.')
  let text = readFileSync(abs, 'utf8')
  const added = hunk.added.join('\n')
  const removed = hunk.removed.join('\n')
  if (hunk.added.length > 0) {
    const index = text.indexOf(added)
    if (index < 0) throw new Error('Não encontrei esse trecho no arquivo.')
    text = text.slice(0, index) + removed + text.slice(index + added.length)
  } else if (hunk.removed.length > 0) {
    const anchor = hunk.after?.trim() ? hunk.after : ''
    const at = anchor ? text.indexOf(anchor) : -1
    text = at >= 0 ? `${text.slice(0, at)}${removed}\n${text.slice(at)}` : `${text.replace(/\n?$/, '\n')}${removed}\n`
  } else {
    throw new Error('Esse trecho não tem linhas para recusar.')
  }
  writeFileSync(abs, text, 'utf8')
  const rel = relativePath(folder, abs)
  if (previous !== null && text === previous) return null
  if (previous === null && text === '') return null
  return changeBetween(rel, previous, text)
}

export function searchWorkspace(folder: string, query: string, subpath?: string): string {
  const needle = query.trim().toLowerCase()
  if (needle.length < 2) throw new Error('A busca precisa de pelo menos 2 caracteres.')
  const root = subpath?.trim() ? resolveInside(folder, subpath.trim()) : folder
  if (!root || !existsSync(root)) throw new Error('Pasta de busca não encontrada.')
  const hits: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (hits.length >= MAX_MATCHES || depth > 6) return
    let entries: string[] = []
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (hits.length >= MAX_MATCHES) return
      if (SKIP.has(name)) continue
      const abs = resolve(dir, name)
      let info: ReturnType<typeof statSync>
      try {
        info = statSync(abs)
      } catch {
        continue
      }
      const rel = relativePath(folder, abs)
      if (info.isDirectory()) {
        walk(abs, depth + 1)
        continue
      }
      if (!info.isFile() || info.size > MAX_FILE_BYTES) continue
      if (name.toLowerCase().includes(needle)) hits.push(`${rel} · nome`)
      let raw: Buffer
      try {
        raw = readFileSync(abs)
      } catch {
        continue
      }
      if (raw.includes(0)) continue
      const lines = raw.toString('utf8').split(/\r?\n/)
      for (let i = 0; i < lines.length && hits.length < MAX_MATCHES; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 180)}`)
        }
      }
    }
  }
  walk(root, 0)
  if (hits.length === 0) return 'Nenhuma ocorrência.'
  const more = hits.length >= MAX_MATCHES ? '\n… busca interrompida no limite de resultados.' : ''
  return `${hits.join('\n')}${more}`
}

export function runInFolder(
  folder: string,
  command: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; output: string }> {
  const text = command.trim()
  if (!text) throw new Error('Comando vazio.')
  if (text.length > 400) throw new Error('Comando longo demais.')
  if (/^\s*sudo\b/.test(text)) throw new Error('Não executo comandos com sudo.')
  return new Promise((resolvePromise) => {
    const child = spawn(text, { cwd: folder, shell: true, env: process.env })
    let output = ''
    const push = (chunk: Buffer): void => {
      if (output.length >= 12_000) return
      output += chunk.toString('utf8').slice(0, 12_000 - output.length)
    }
    child.stdout?.on('data', push)
    child.stderr?.on('data', push)
    const timer = setTimeout(() => child.kill('SIGTERM'), 30_000)
    const stop = (): void => {
      child.kill('SIGTERM')
    }
    signal?.addEventListener('abort', stop)
    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      const body = output.trim() || '(sem saída)'
      resolvePromise({ ok: code === 0, output: `código ${code ?? 'interrompido'}\n${body}` })
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolvePromise({ ok: false, output: err.message })
    })
  })
}

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'])
const EDIT_LIMIT = 2_000_000

function imageMime(ext: string): string {
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'svg') return 'image/svg+xml'
  return `image/${ext}`
}

export function readWorkspaceFile(folder: string, filePath: string): WorkspaceFileContent {
  const root = resolve(folder)
  const abs = resolveInside(root, filePath.trim())
  if (!abs || !existsSync(abs)) throw new Error('Documento não encontrado na pasta de trabalho.')
  const info = statSync(abs)
  if (!info.isFile()) throw new Error('Isso é uma pasta. Abra um arquivo.')
  const name = basename(abs)
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  const path = relativePath(root, abs)
  if (IMAGE_EXT.has(ext)) {
    if (info.size > 4_000_000) {
      return { path, name, kind: 'binary', message: 'Esta imagem é grande demais para abrir aqui.' }
    }
    const dataUrl = `data:${imageMime(ext)};base64,${readFileSync(abs).toString('base64')}`
    return { path, name, kind: 'image', dataUrl }
  }
  if (info.size > EDIT_LIMIT) {
    const raw = Buffer.alloc(MAX_FILE_BYTES)
    const fd = openSync(abs, 'r')
    try {
      readSync(fd, raw, 0, MAX_FILE_BYTES, 0)
    } finally {
      closeSync(fd)
    }
    if (raw.includes(0)) {
      return { path, name, kind: 'binary', message: 'Este arquivo não é texto e não dá para ler aqui.' }
    }
    return {
      path,
      name,
      kind: ext === 'md' || ext === 'mdx' ? 'markdown' : 'text',
      text: raw.toString('utf8'),
      truncated: true
    }
  }
  const raw = readFileSync(abs)
  if (raw.includes(0)) {
    return { path, name, kind: 'binary', message: 'Este arquivo não é texto e não dá para ler aqui.' }
  }
  return {
    path,
    name,
    kind: ext === 'md' || ext === 'mdx' ? 'markdown' : 'text',
    text: raw.toString('utf8')
  }
}

export function writeWorkspaceFile(folder: string, filePath: string, text: string): void {
  const root = resolve(folder)
  const abs = resolveInside(root, filePath.trim())
  if (!abs || !existsSync(abs)) throw new Error('Documento não encontrado na pasta de trabalho.')
  const info = statSync(abs)
  if (!info.isFile()) throw new Error('Isso é uma pasta.')
  if (text.length > EDIT_LIMIT) throw new Error('O texto ficou grande demais para salvar por aqui.')
  writeFileSync(abs, text, 'utf8')
}

export function listWorkspaceFiles(folder: string): WorkspaceDocument[] {
  if (!folder || !existsSync(folder)) return []
  const items: WorkspaceDocument[] = []

  const walk = (dir: string, depth: number): void => {
    if (depth > MAX_LIST_DEPTH || items.length >= MAX_LIST_ENTRIES) return
    let entries: string[] = []
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    const sorted = entries
      .filter((name) => !name.startsWith('.') && !SKIP.has(name))
      .sort((a, b) => a.localeCompare(b))

    const dirs: string[] = []
    const files: string[] = []
    for (const name of sorted) {
      const abs = resolve(dir, name)
      try {
        const info = statSync(abs)
        if (info.isDirectory()) dirs.push(name)
        else if (info.isFile()) files.push(name)
      } catch {
        // ignora entradas inacessíveis
      }
    }

    for (const name of dirs) {
      if (items.length >= MAX_LIST_ENTRIES) return
      const abs = resolve(dir, name)
      try {
        const info = statSync(abs)
        items.push({
          path: relativePath(folder, abs),
          name,
          kind: 'folder',
          size: 0,
          updatedAt: info.mtimeMs
        })
        walk(abs, depth + 1)
      } catch {
        // ignora
      }
    }

    for (const name of files) {
      if (items.length >= MAX_LIST_ENTRIES) return
      const abs = resolve(dir, name)
      try {
        const info = statSync(abs)
        items.push({
          path: relativePath(folder, abs),
          name,
          kind: 'file',
          size: info.size,
          updatedAt: info.mtimeMs
        })
      } catch {
        // ignora
      }
    }
  }

  walk(folder, 1)
  return items
}

export function openInVscode(
  folder: string,
  filePath?: string
): Promise<{ ok: boolean; error?: string }> {
  const root = resolve(folder)
  if (!existsSync(root)) {
    return Promise.resolve({ ok: false, error: 'Pasta de trabalho não encontrada.' })
  }
  const target = filePath?.trim() ? resolveInside(root, filePath.trim()) : root
  if (!target || !existsSync(target)) {
    return Promise.resolve({ ok: false, error: 'Documento não encontrado na pasta de trabalho.' })
  }

  const cliBin = VSCODE_CLI_PATHS.find((candidate) => existsSync(candidate))
  if (cliBin) {
    const args = target === root ? [root] : [root, target]
    return new Promise((resolvePromise) => {
      const child = spawn(cliBin, args, { detached: true, stdio: 'ignore' })
      child.on('error', (err) => resolvePromise({ ok: false, error: err.message }))
      child.unref()
      resolvePromise({ ok: true })
    })
  }

  if (process.platform === 'darwin') {
    return new Promise((resolvePromise) => {
      const args =
        target === root
          ? ['-a', 'Visual Studio Code', root]
          : ['-a', 'Visual Studio Code', target]
      const child = spawn('open', args)
      let stderr = ''
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
      })
      child.on('close', (code) => {
        if (code === 0) {
          resolvePromise({ ok: true })
          return
        }
        const fallback = spawn('code', target === root ? [root] : [root, target], {
          shell: true,
          detached: true,
          stdio: 'ignore'
        })
        fallback.on('error', () => {
          resolvePromise({
            ok: false,
            error:
              stderr.trim() ||
              'Não foi possível abrir o VS Code. Verifique se o Visual Studio Code está instalado.'
          })
        })
        fallback.unref()
        resolvePromise({ ok: true })
      })
      child.on('error', (err) => resolvePromise({ ok: false, error: err.message }))
    })
  }

  return new Promise((resolvePromise) => {
    const child = spawn('code', target === root ? [root] : [root, target], {
      shell: true,
      detached: true,
      stdio: 'ignore'
    })
    child.on('error', (err) => resolvePromise({ ok: false, error: err.message }))
    child.unref()
    resolvePromise({ ok: true })
  })
}
