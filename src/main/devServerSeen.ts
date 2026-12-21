// Percebe um servidor local subindo (ex.: "Local: http://localhost:5173/") na saída do terminal
// ou de um comando do agente, para o chat perguntar se é para usar o do time ou disponibilizar.
// Só avisa: nunca abre nada (o navegador interno só abre por clique).

import { detectDevServerUrl } from './teamSyncDevServer'

const REPEAT_MS = 10 * 60_000
const PARTIAL_LIMIT = 2_000

export class DevServerSeen {
  private readonly partial = new Map<string, string>()
  private readonly lastSeen = new Map<string, number>()

  constructor(
    private readonly onSeen: (seen: { folder: string; url: string }) => void,
    private readonly now: () => number = Date.now
  ) {}

  /** Junta a saída de uma pasta em linhas e avisa cada endereço local novo. */
  feed(folder: string, chunk: string): void {
    const text = (this.partial.get(folder) ?? '') + chunk
    const lines = text.split(/\r?\n/)
    this.partial.set(folder, (lines.pop() ?? '').slice(-PARTIAL_LIMIT))
    for (const line of lines) this.line(folder, line)
  }

  /** Texto já completo (resultado de uma ferramenta): todas as linhas, sem guardar sobra. */
  feedText(folder: string, text: string): void {
    for (const line of text.split(/\r?\n/)) this.line(folder, line)
  }

  private line(folder: string, line: string): void {
    const url = detectDevServerUrl(line)
    if (!url) return
    const key = `${folder}|${url}`
    const now = this.now()
    const last = this.lastSeen.get(key)
    if (last !== undefined && now - last <= REPEAT_MS) return
    this.lastSeen.set(key, now)
    this.onSeen({ folder, url })
  }
}
