import { type ChildProcess, spawn } from 'child_process'

export interface Tunnel {
  url: () => string | null
  stop: () => void
  /** Abre um endereço público temporário até a porta local. Exige rede na hora. */
  start: (port: number, onClose: () => void) => Promise<string>
}

/** Um túnel do localtunnel; cada chamada cria um túnel independente (webhooks, acesso remoto). */
export function createTunnel(): Tunnel {
  let child: ChildProcess | null = null
  let publicUrl: string | null = null

  const stop = (): void => {
    publicUrl = null
    if (!child) return
    child.kill('SIGTERM')
    child = null
  }

  const start = (port: number, onClose: () => void): Promise<string> => {
    stop()
    return new Promise((resolve, reject) => {
      const proc = spawn(`npx --yes localtunnel --port ${port}`, {
        shell: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`
        }
      })
      child = proc
      let settled = false
      const fail = (message: string): void => {
        if (settled) return
        settled = true
        if (child === proc) stop()
        reject(new Error(message))
      }
      const timer = setTimeout(() => fail('O túnel demorou demais para abrir.'), 45_000)
      const onData = (chunk: Buffer): void => {
        const text = chunk.toString('utf8')
        const match = text.match(/https:\/\/[^\s]+/)
        if (!match || settled) return
        settled = true
        clearTimeout(timer)
        publicUrl = match[0].replace(/[).,]+$/, '')
        resolve(publicUrl)
      }
      proc.stdout?.on('data', onData)
      proc.stderr?.on('data', onData)
      proc.on('error', () => fail('Não foi possível iniciar o túnel.'))
      proc.on('exit', (code) => {
        clearTimeout(timer)
        if (!settled) fail(`O túnel encerrou antes de informar o endereço (código ${code ?? 'desconhecido'}).`)
        if (child === proc) {
          child = null
          publicUrl = null
          onClose()
        }
      })
    })
  }

  return { url: () => publicUrl, stop, start }
}

// Túnel dos webhooks das automações (API antiga, usada pelo index e pela bandeja).
const hooksTunnel = createTunnel()

export function tunnelUrl(): string | null {
  return hooksTunnel.url()
}

export function stopTunnel(): void {
  hooksTunnel.stop()
}

export function startTunnel(port: number, onClose: () => void): Promise<string> {
  return hooksTunnel.start(port, onClose)
}
