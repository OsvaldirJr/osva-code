import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { McpServerConfig, McpServerStatus, McpToolInfo } from '../shared/types'
import { resolveShellPath } from './terminal'

interface ConnectedServer {
  config: McpServerConfig
  client: Client
  tools: McpToolInfo[]
}

/** Nome de ferramenta aceito pela API OpenAI: [a-zA-Z0-9_-], até 64 chars. */
function sanitize(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_')
}

export interface NamespacedTool {
  /** Nome exposto ao modelo, ex.: "github__search_issues" */
  fullName: string
  serverId: string
  serverName: string
  tool: McpToolInfo & { inputSchema?: Record<string, unknown> }
}

/**
 * Ambiente dos servidores: aberto pelo Finder, o app não herda o PATH do terminal
 * e não acharia o npx instalado pelo nvm ou Homebrew.
 */
function serverEnv(extra?: Record<string, string>): Record<string, string> {
  const env = { ...(process.env as Record<string, string>) }
  // No Windows a variável pode vir como "Path": remove para não duplicar.
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]
  return { ...env, PATH: resolveShellPath(), ...extra }
}

/** Um servidor que falhou só é tentado de novo, com a mesma configuração, depois disso. */
const FAILED_RETRY_MS = 60_000

const WORKSPACE_ID = '__workspace'
const WORKSPACE_NAME = 'Pasta de trabalho'

interface WorkspaceServer {
  folder: string
  client: Client
  tools: (McpToolInfo & { inputSchema?: Record<string, unknown> })[]
  /** Ferramentas da pasta já com o nome exposto ao modelo. */
  entries: Map<string, NamespacedTool>
}

interface WorkspaceSlot {
  folder: string
  /** Gerações que estão usando esta pasta agora. */
  refs: number
  ready: Promise<WorkspaceServer | null>
  server: WorkspaceServer | null
  error: string | null
}

/** O que uma geração usa do MCP: os servidores do app mais a pasta da conversa dela. */
export interface McpTools {
  listNamespacedTools(): NamespacedTool[]
  lookup(fullName: string): NamespacedTool | undefined
  resolveTool(name: string): NamespacedTool | undefined
  callTool(fullName: string, args: Record<string, unknown>): Promise<string>
  workspaceFolder(): string | null
  serverConfig(id: string): McpServerConfig | undefined
}

/** Visão de uma pasta: duas conversas em pastas diferentes rodam juntas sem trocar a pasta uma da outra. */
export interface McpScope extends McpTools {
  release(): void
}

async function startWorkspace(folder: string): Promise<WorkspaceServer> {
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', folder],
    env: serverEnv()
  })
  const client = new Client({ name: 'osvacode-workspace', version: '0.1.0' })
  await client.connect(transport)
  const result = await client.listTools()
  const tools = result.tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema as Record<string, unknown>
  }))
  const entries = new Map<string, NamespacedTool>()
  for (const tool of tools) {
    const fullName = `workspace__${sanitize(tool.name)}`.slice(0, 64)
    entries.set(fullName, { fullName, serverId: WORKSPACE_ID, serverName: WORKSPACE_NAME, tool })
  }
  return { folder, client, tools, entries }
}

export class McpManager {
  private servers = new Map<string, ConnectedServer>()
  private errors = new Map<string, string>()
  private toolIndex = new Map<string, NamespacedTool>()
  /** Pastas com servidor de arquivos ligado, uma por pasta. */
  private workspaces = new Map<string, WorkspaceSlot>()
  /** Pasta da conversa aberta na tela (status e navegador embutido). */
  private activeFolder: string | null = null

  /** Fila das sincronizações: duas gravações seguidas não sobem o mesmo servidor duas vezes. */
  private syncing: Promise<void> = Promise.resolve()
  /** Servidores que falharam ao subir, com a configuração usada e quando. */
  private failed = new Map<string, { key: string; at: number }>()

  /**
   * Conecta servidores habilitados e desconecta os removidos/desabilitados.
   * Toda gravação das configurações passa aqui (até ligar uma automação), então
   * o que não mudou não é tocado e o que falhou só é tentado de novo depois de
   * FAILED_RETRY_MS ou quando a configuração dele muda.
   */
  sync(configs: McpServerConfig[]): Promise<void> {
    const run = this.syncing.then(() => this.syncNow(configs))
    this.syncing = run.catch(() => undefined)
    return run
  }

  private async syncNow(configs: McpServerConfig[]): Promise<void> {
    const launchKey = (cfg: McpServerConfig): string =>
      JSON.stringify([cfg.command, cfg.args, cfg.env ?? {}])
    for (const [id, server] of this.servers) {
      const cfg = configs.find((c) => c.id === id)
      // comando, argumentos ou ambiente mudaram (ex.: token novo): reinicia o servidor
      if (!cfg || !cfg.enabled || launchKey(cfg) !== launchKey(server.config)) {
        await server.client.close().catch(() => {})
        this.servers.delete(id)
      }
    }

    const now = Date.now()
    const pending = configs.filter((cfg) => {
      if (!cfg.enabled || this.servers.has(cfg.id)) return false
      const failure = this.failed.get(cfg.id)
      return !failure || failure.key !== launchKey(cfg) || now - failure.at >= FAILED_RETRY_MS
    })
    // erros de servidores removidos, desligados ou com configuração nova saem da tela
    for (const id of [...this.errors.keys()]) {
      const cfg = configs.find((c) => c.id === id)
      const failure = this.failed.get(id)
      if (!cfg || !cfg.enabled || !failure || failure.key !== launchKey(cfg)) {
        this.errors.delete(id)
        this.failed.delete(id)
      }
    }

    // em paralelo: um servidor lento (npx baixando o pacote) não segura os outros
    await Promise.all(
      pending.map(async (cfg) => {
        try {
          const transport = new StdioClientTransport({
            command: cfg.command,
            args: cfg.args,
            env: serverEnv(cfg.env)
          })
          const client = new Client({ name: 'osvacode', version: '0.1.0' })
          await client.connect(transport)
          const result = await client.listTools()
          const tools = result.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema as Record<string, unknown>
          }))
          this.servers.set(cfg.id, { config: cfg, client, tools })
          this.errors.delete(cfg.id)
          this.failed.delete(cfg.id)
        } catch (err) {
          this.errors.set(cfg.id, err instanceof Error ? err.message : String(err))
          this.failed.set(cfg.id, { key: launchKey(cfg), at: Date.now() })
        }
      })
    )
    this.rebuildToolIndex()
  }

  private slotFor(folder: string): WorkspaceSlot {
    const existing = this.workspaces.get(folder)
    // uma falha ao subir o servidor não fica gravada: a próxima mensagem tenta de novo
    if (existing && !(existing.error && existing.refs === 0)) return existing
    const slot: WorkspaceSlot = { folder, refs: 0, server: null, error: null, ready: Promise.resolve(null) }
    slot.ready = startWorkspace(folder).then(
      (server) => {
        slot.server = server
        return server
      },
      (err) => {
        slot.error = err instanceof Error ? err.message : String(err)
        return null
      }
    )
    this.workspaces.set(folder, slot)
    return slot
  }

  /** Desliga a pasta quando nenhuma geração a usa e ela não é a da tela. */
  private dropIfIdle(folder: string): void {
    const slot = this.workspaces.get(folder)
    if (!slot || slot.refs > 0 || folder === this.activeFolder) return
    this.workspaces.delete(folder)
    void slot.ready.then((server) => server?.client.close().catch(() => {}))
  }

  /**
   * Define a pasta da conversa aberta na tela. A pasta anterior só é
   * desligada quando nenhuma geração em andamento depende dela.
   */
  async setWorkspace(folder: string | null): Promise<void> {
    const previous = this.activeFolder
    this.activeFolder = folder
    if (folder) await this.slotFor(folder).ready
    if (previous && previous !== folder) this.dropIfIdle(previous)
  }

  /** Reserva a pasta para uma geração; chame release() quando ela terminar. */
  async acquire(folder: string | null): Promise<McpScope> {
    const slot = folder ? this.slotFor(folder) : null
    if (slot) slot.refs += 1
    const server = slot ? await slot.ready : null
    let released = false
    const lookup = (fullName: string): NamespacedTool | undefined =>
      server?.entries.get(fullName) ?? this.toolIndex.get(fullName)
    return {
      listNamespacedTools: () => [...this.toolIndex.values(), ...(server?.entries.values() ?? [])],
      lookup,
      resolveTool: (name) => {
        const direct = lookup(name)
        if (direct) return direct
        for (const entry of server?.entries.values() ?? []) if (entry.tool.name === name) return entry
        for (const entry of this.toolIndex.values()) if (entry.tool.name === name) return entry
        return undefined
      },
      callTool: (fullName, args) => this.callWith(lookup(fullName), fullName, args, server?.client),
      workspaceFolder: () => server?.folder ?? null,
      serverConfig: (id) => this.serverConfig(id),
      release: () => {
        if (released || !slot) return
        released = true
        slot.refs -= 1
        this.dropIfIdle(slot.folder)
      }
    }
  }

  /** Pasta da conversa aberta na tela, ou null. */
  workspaceFolder(): string | null {
    const slot = this.activeFolder ? this.workspaces.get(this.activeFolder) : undefined
    return slot?.server?.folder ?? null
  }

  private activeWorkspace(): WorkspaceServer | null {
    return (this.activeFolder ? this.workspaces.get(this.activeFolder)?.server : null) ?? null
  }

  private rebuildToolIndex(): void {
    this.toolIndex.clear()
    for (const [id, server] of this.servers) {
      for (const tool of server.tools) {
        const fullName = `${sanitize(id)}__${sanitize(tool.name)}`.slice(0, 64)
        this.toolIndex.set(fullName, {
          fullName,
          serverId: id,
          serverName: server.config.name,
          tool
        })
      }
    }
  }

  /** Configuração do servidor conectado com este id. */
  serverConfig(id: string): McpServerConfig | undefined {
    return this.servers.get(id)?.config
  }

  listNamespacedTools(): NamespacedTool[] {
    return [...this.toolIndex.values(), ...(this.activeWorkspace()?.entries.values() ?? [])]
  }

  lookup(fullName: string): NamespacedTool | undefined {
    return this.activeWorkspace()?.entries.get(fullName) ?? this.toolIndex.get(fullName)
  }

  /**
   * Resolve um nome vindo do modelo aceitando tanto o nome completo
   * (ex.: "workspace__read_file") quanto o nome "cru" da ferramenta
   * (ex.: apenas "read_file"), que modelos pequenos costumam escrever.
   */
  resolveTool(name: string): NamespacedTool | undefined {
    const direct = this.lookup(name)
    if (direct) return direct
    for (const entry of this.listNamespacedTools()) {
      if (entry.tool.name === name) return entry
    }
    return undefined
  }

  async callTool(fullName: string, args: Record<string, unknown>): Promise<string> {
    return this.callWith(this.lookup(fullName), fullName, args, this.activeWorkspace()?.client)
  }

  private async callWith(
    entry: NamespacedTool | undefined,
    fullName: string,
    args: Record<string, unknown>,
    workspaceClient: Client | undefined
  ): Promise<string> {
    if (!entry) throw new Error(`Ferramenta desconhecida: ${fullName}`)
    const client = entry.serverId === WORKSPACE_ID ? workspaceClient : this.servers.get(entry.serverId)?.client
    if (!client) throw new Error(`Servidor MCP desconectado: ${entry.serverName}`)

    const result = await client.callTool({ name: entry.tool.name, arguments: args })
    const content = Array.isArray(result.content) ? result.content : []
    const text = content
      .map((block: { type: string; text?: string }) =>
        block.type === 'text' ? (block.text ?? '') : `[conteúdo do tipo ${block.type}]`
      )
      .join('\n')
    if (result.isError) throw new Error(text || 'A ferramenta retornou um erro.')
    return text || '(a ferramenta não retornou texto)'
  }

  status(configs: McpServerConfig[]): McpServerStatus[] {
    const list = configs.map((cfg) => {
      const connected = this.servers.get(cfg.id)
      return {
        id: cfg.id,
        name: cfg.name,
        connected: Boolean(connected),
        error: this.errors.get(cfg.id),
        tools: connected?.tools.map(({ name, description }) => ({ name, description })) ?? []
      }
    })
    const slot = this.activeFolder ? this.workspaces.get(this.activeFolder) : undefined
    if (slot?.server || slot?.error) {
      list.push({
        id: WORKSPACE_ID,
        name: slot.server ? `${WORKSPACE_NAME} (${slot.server.folder})` : WORKSPACE_NAME,
        connected: Boolean(slot.server),
        error: slot.error ?? undefined,
        tools: slot.server?.tools.map(({ name, description }) => ({ name, description })) ?? []
      })
    }
    return list
  }

  async closeAll(): Promise<void> {
    for (const server of this.servers.values()) {
      await server.client.close().catch(() => {})
    }
    for (const slot of this.workspaces.values()) {
      const server = await slot.ready
      await server?.client.close().catch(() => {})
    }
    this.workspaces.clear()
    this.activeFolder = null
    this.servers.clear()
    this.toolIndex.clear()
  }
}
