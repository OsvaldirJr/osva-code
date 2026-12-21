import { Platform } from 'react-native'
import Constants from 'expo-constants'
import type {
  RemoteConversation,
  RemoteHostStatus,
  RemoteSessionSummary,
  RemoteTerminalInfo
} from '../../../src/shared/remote'
import { newRef } from '../format'
import { saveHost, type StoredHost } from '../store/hostStore'
import { RemoteConnection, type ConnectionState } from './RemoteConnection'

/**
 * Conversa nova criada no celular, esperando o computador. queued = sem conexão, sai ao conectar;
 * sent = pedido enviado, esperando o 'started'; failed = o computador recusou (error diz o motivo).
 */
export interface PendingStart {
  ref: string
  text: string
  /** null = a pasta da conversa aberta no computador. */
  folder: string | null
  status: 'queued' | 'sent' | 'failed'
  conversationId: string | null
  error: string | null
}

export interface RemoteState {
  host: StoredHost | null
  connection: ConnectionState
  connectionDetail: string | null
  latencyMs: number | null
  status: RemoteHostStatus | null
  sessions: RemoteSessionSummary[]
  terminals: RemoteTerminalInfo[]
  conversation: RemoteConversation | null
  /** Conversas novas a caminho do computador. */
  starts: PendingStart[]
}

const initialState: RemoteState = {
  host: null,
  connection: 'idle',
  connectionDetail: null,
  latencyMs: null,
  status: null,
  sessions: [],
  terminals: [],
  conversation: null,
  starts: []
}

function deviceName(): string {
  const name = Constants.deviceName
  if (name) return name
  return Platform.OS === 'ios' ? 'iPhone' : 'Android'
}

/** O que um computador avisa ao resto do app (ver HostsStore). */
export interface RemoteStoreEvents {
  /** O computador aceitou o pareamento. */
  onPaired: (store: RemoteStore) => void
  onPairFailed: (store: RemoteStore, message: string) => void
  /** O computador removeu este aparelho. */
  onForget: (store: RemoteStore, message: string) => void
  onToast: (store: RemoteStore, message: string) => void
}

/** Um computador: a conexão dele e o estado que ela alimenta; a interface lê com useSyncExternalStore. */
export class RemoteStore {
  readonly connection = new RemoteConnection({ name: deviceName(), platform: Platform.OS })
  private state: RemoteState
  private listeners = new Set<() => void>()

  constructor(
    private readonly events: RemoteStoreEvents,
    host: StoredHost | null = null
  ) {
    this.state = { ...initialState, host }
    const c = this.connection
    c.on('state', ({ state, detail }) => {
      this.set({ connection: state, connectionDetail: detail, latencyMs: state === 'online' ? this.state.latencyMs : null })
      // conectou: manda as conversas novas que esperavam (as já enviadas vão de novo; o computador não duplica)
      if (state === 'online') this.flushStarts()
    })
    c.on('latency', (latencyMs) => this.set({ latencyMs }))
    c.on('paired', (paired) => {
      this.set({ host: paired })
      this.events.onPaired(this)
    })
    c.on('hostUpdated', (updated) => {
      void saveHost(updated)
      this.set({ host: updated })
    })
    c.on('pairFailed', (message) => this.events.onPairFailed(this, message))
    c.on('forget', (message) => this.events.onForget(this, message))
    c.on('fatal', (message) => this.toast(message))
    c.on('message', (message) => {
      switch (message.type) {
        case 'status':
          this.set({ status: message.status })
          break
        case 'sessions':
          this.set({ sessions: message.items })
          break
        case 'terminals':
          this.set({ terminals: message.items })
          break
        case 'conversation':
          this.set({ conversation: message.conversation })
          break
        case 'started':
          this.patchStart(message.ref, { conversationId: message.conversationId, error: null })
          break
        case 'error':
          if (message.ref && this.state.starts.some((item) => item.ref === message.ref)) {
            this.patchStart(message.ref, { status: 'failed', error: message.message })
            break
          }
          this.toast(message.message)
          break
        default:
          break
      }
    })
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): RemoteState => this.state

  private set(patch: Partial<RemoteState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /** Identifica o computador neste aparelho; null enquanto está pareando. */
  get id(): string | null {
    return this.state.host?.deviceId ?? null
  }

  get name(): string {
    return this.state.status?.hostName || this.state.host?.hostName || 'Computador'
  }

  /** Avisa o computador para remover este aparelho e fecha; offline, ele continua listado lá até ser revogado. */
  async forget(): Promise<void> {
    if (this.connection.send({ type: 'forget' })) await new Promise((resolve) => setTimeout(resolve, 300))
    this.connection.disconnect()
  }

  /**
   * Conversa nova: nasce aqui na hora e vai ao computador num pedido só (texto + pasta).
   * Sem conexão fica na fila e sai sozinha ao conectar. Devolve o ref para a tela acompanhar.
   */
  startConversation(text: string, folder: string | null): string {
    const start: PendingStart = { ref: newRef('start'), text, folder, status: 'queued', conversationId: null, error: null }
    this.set({ starts: [...this.state.starts, start] })
    this.sendStart(start)
    return start.ref
  }

  /** Tenta de novo uma conversa que o computador recusou. */
  retryStart(ref: string): void {
    const start = this.state.starts.find((item) => item.ref === ref)
    if (!start) return
    // ref novo: o recusado já foi esquecido pelo computador
    const next: PendingStart = { ...start, ref: newRef('start'), status: 'queued', error: null }
    this.set({ starts: this.state.starts.map((item) => (item.ref === ref ? next : item)) })
    this.sendStart(next)
  }

  /** A tela já abriu a conversa criada (ou o usuário desistiu): sai da fila. */
  dismissStart(ref: string): void {
    this.set({ starts: this.state.starts.filter((item) => item.ref !== ref) })
  }

  private sendStart(start: PendingStart): void {
    if (this.connection.send({ type: 'start', ref: start.ref, text: start.text, folder: start.folder })) {
      if (start.status !== 'sent') this.patchStart(start.ref, { status: 'sent' })
    }
  }

  private flushStarts(): void {
    for (const start of this.state.starts) {
      if (start.status !== 'failed' && !start.conversationId) this.sendStart(start)
    }
  }

  private patchStart(ref: string, patch: Partial<PendingStart>): void {
    this.set({ starts: this.state.starts.map((item) => (item.ref === ref ? { ...item, ...patch } : item)) })
  }

  /** Limpa a conversa ao sair da tela, para a próxima não piscar a anterior. */
  clearConversation(): void {
    this.set({ conversation: null })
  }

  toast(message: string): void {
    this.events.onToast(this, message)
  }
}
