// Sessão ao vivo: o servidor de desenvolvimento do Host (ex.: npm run dev), rodando na worktree
// de integração. Detecta o endereço local na saída para virar o link da prévia.

import { spawn, spawnSync, type ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}[^\s'"<>)]*/

export function detectDevServerUrl(line: string): string | null {
  const match = LOCAL_URL.exec(line.replace(ANSI, ''))
  return match ? match[0].replace('0.0.0.0', 'localhost') : null
}

export class DevServer {
  private child: ChildProcess | null = null
  private found: string | null = null
  private partial = ''

  constructor(
    private readonly cwd: string,
    private readonly command: string,
    private readonly onLog: (line: string) => void,
    private readonly onUrl: (url: string) => void
  ) {}

  start(): void {
    if (this.child) return
    // worktree nova não tem node_modules: instala antes de subir o servidor
    const needsInstall = existsSync(join(this.cwd, 'package.json')) && !existsSync(join(this.cwd, 'node_modules'))
    const command = needsInstall ? `npm install && ${this.command}` : this.command
    this.onLog(`$ ${command}`)
    const child = spawn(command, { cwd: this.cwd, shell: true, env: process.env, windowsHide: true })
    this.child = child
    const push = (chunk: Buffer): void => {
      const text = this.partial + chunk.toString('utf8')
      const lines = text.split(/\r?\n/)
      this.partial = lines.pop() ?? ''
      for (const line of lines) this.line(line)
    }
    child.stdout?.on('data', push)
    child.stderr?.on('data', push)
    child.on('close', (code) => {
      if (this.partial) this.line(this.partial)
      this.partial = ''
      if (this.child === child) this.child = null
      this.onLog(`O servidor parou (código ${code ?? 'interrompido'}).`)
    })
    child.on('error', (err) => this.onLog(err.message))
  }

  stop(): void {
    const child = this.child
    this.child = null
    if (!child?.pid) return
    if (process.platform === 'win32') {
      // o shell não repassa o sinal: derruba a árvore inteira (npm → node → vite)
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    } else {
      child.kill('SIGTERM')
    }
  }

  url(): string | null {
    return this.found
  }

  running(): boolean {
    return this.child !== null
  }

  private line(raw: string): void {
    const line = raw.replace(ANSI, '')
    if (!line.trim()) return
    this.onLog(line)
    if (this.found) return
    const url = detectDevServerUrl(line)
    if (url) {
      this.found = url
      this.onUrl(url)
    }
  }
}
