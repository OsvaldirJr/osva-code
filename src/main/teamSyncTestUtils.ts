// Ajudantes só dos testes da sessão ao vivo: repositórios git temporários.

import { execFileSync } from 'child_process'
import { mkdtempSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim()
}

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `osva-${prefix}-`))
}

export function writeFile(root: string, rel: string, content: string | Uint8Array): void {
  const full = join(root, rel)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}

/** Repositório com um commit inicial contendo os arquivos dados. */
export function tempRepo(files: Record<string, string>): string {
  const dir = tempDir('repo')
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.email', 'teste@example.com')
  git(dir, 'config', 'user.name', 'Teste')
  git(dir, 'config', 'core.autocrlf', 'false')
  for (const [rel, content] of Object.entries(files)) writeFile(dir, rel, content)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'inicial')
  return dir
}
