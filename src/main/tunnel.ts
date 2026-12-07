import localtunnel from 'localtunnel'

export interface Tunnel {
  url: () => string | null
  stop: () => void
  /** Abre um endereço público temporário até a porta local. Exige rede na hora. */
  start: (port: number, onClose: () => void) => Promise<string>
}

type LocalTunnel = Awaited<ReturnType<typeof localtunnel>>

const OPEN_TIMEOUT_MS = 45_000

/**
 * Um túnel do localtunnel; cada chamada cria um túnel independente (webhooks, acesso remoto).
 * Usa a biblioteca dentro do próprio processo: não depende de `npx`/Node no PATH, que some
 * quando o app é aberto pelo Finder e o Node foi instalado por nvm/asdf/volta.
 */
export function createTunnel(): Tunnel {
  let current: LocalTunnel | null = null
  let publicUrl: string | null = null
  // invalida tentativas antigas quando stop()/start() são chamados no meio da abertura
  let generation = 0

  const stop = (): void => {
    generation += 1
    publicUrl = null
    const tunnel = current
    current = null
    tunnel?.close()
  }

  const start = async (port: number, onClose: () => void): Promise<string> => {
    stop()
    const myGeneration = generation
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('O túnel demorou demais para abrir.')), OPEN_TIMEOUT_MS)
    })

    let tunnel: LocalTunnel
    try {
      tunnel = await Promise.race([localtunnel({ port, local_host: '127.0.0.1' }), timeout])
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      throw new Error(`Não foi possível abrir o túnel (${detail}). Verifique a conexão com a internet.`)
    } finally {
      clearTimeout(timer)
    }

    if (myGeneration !== generation) {
      // alguém pediu para parar enquanto abria
      tunnel.close()
      throw new Error('A abertura do túnel foi cancelada.')
    }

    current = tunnel
    publicUrl = tunnel.url
    tunnel.on('error', () => {
      // erro de rede no meio do caminho: fecha e avisa quem usa
      if (current === tunnel) tunnel.close()
    })
    tunnel.on('close', () => {
      if (current !== tunnel) return
      current = null
      publicUrl = null
      onClose()
    })
    return tunnel.url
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
