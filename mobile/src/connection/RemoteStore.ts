import { Platform } from 'react-native'
import Constants from 'expo-constants'
import type {
  RemoteConversation,
  RemoteHostStatus,
  RemotePairingPayload,
  RemoteSessionSummary,
  RemoteTerminalInfo
} from '../../../src/shared/remote'
import { REMOTE_DEFAULT_RELAY_URL } from '../../../src/shared/remote'
import { accessCodePairing, normalizeRelayUrl, parseAccessCode } from '../../../src/shared/remoteCrypto'
import { remoteCrypto } from '../crypto'
import { clearHost, loadHost, loadRelayUrl, saveHost, saveRelayUrl, type StoredHost } from '../store/hostStore'
import { RemoteConnection, type ConnectionState } from './RemoteConnection'

export interface Toast {
  id: number
  message: string
}

export interface RemoteState {
  /** loading = lendo o armazenamento; unpaired = tela de pareamento; paired = abas. */
  phase: 'loading' | 'unpaired' | 'paired'
  host: StoredHost | null
  connection: ConnectionState
  connectionDetail: string | null
  latencyMs: number | null
  status: RemoteHostStatus | null
  sessions: RemoteSessionSummary[]
  terminals: RemoteTerminalInfo[]
  conversation: RemoteConversation | null
  /** Pareamento em andamento (nome do computador do QR). */
  pairingHost: string | null
  /** Mensagem para a tela de pareamento (erro ou motivo de ter voltado para ela). */
  pairMessage: string | null
  /** Endereço do relay (wss://…) para parear por código; '' = nenhum. */
  relayUrl: string
  toasts: Toast[]
}

const initialState: RemoteState = {
  phase: 'loading',
  host: null,
  connection: 'idle',
  connectionDetail: null,
  latencyMs: null,
  status: null,
  sessions: [],
  terminals: [],
  conversation: null,
  pairingHost: null,
  pairMessage: null,
  relayUrl: '',
  toasts: []
}

function deviceName(): string {
  const name = Constants.deviceName
  if (name) return name
  return Platform.OS === 'ios' ? 'iPhone' : 'Android'
}

/** Estado do app alimentado pela conexão; a interface lê com useSyncExternalStore. */
export class RemoteStore {
  readonly connection = new RemoteConnection({ name: deviceName(), platform: Platform.OS })
  private state: RemoteState = initialState
  private listeners = new Set<() => void>()
  private toastId = 0

  constructor() {
    const c = this.connection
    c.on('state', ({ state, detail }) => {
      this.set({ connection: state, connectionDetail: detail, latencyMs: state === 'online' ? this.state.latencyMs : null })
    })
    c.on('latency', (latencyMs) => this.set({ latencyMs }))
    c.on('paired', (host) => {
      void saveHost(host)
      this.set({ phase: 'paired', host, pairingHost: null, pairMessage: null })
    })
    c.on('hostUpdated', (host) => {
      void saveHost(host)
      this.set({ host })
    })
    c.on('pairFailed', (message) => {
      this.set({ pairingHost: null, pairMessage: message })
      // Pareamento por link com um computador já pareado: volta para o que havia antes.
      if (this.state.phase === 'paired' && this.state.host) {
        this.toast(message)
        this.connection.connect(this.state.host)
      }
    })
    c.on('forget', (message) => {
      void clearHost()
      this.set({ ...initialState, phase: 'unpaired', pairMessage: message, relayUrl: this.state.relayUrl })
    })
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
        case 'error':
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

  async init(): Promise<void> {
    const [host, relayUrl] = await Promise.all([loadHost(), loadRelayUrl()])
    this.set({ relayUrl })
    if (host) {
      this.set({ phase: 'paired', host })
      this.connection.connect(host)
    } else {
      this.set({ phase: 'unpaired' })
    }
  }

  /** Guarda o endereço do relay. Devolve false se não der para entender o endereço. */
  setRelayUrl(text: string): boolean {
    const trimmed = text.trim()
    const url = trimmed ? normalizeRelayUrl(trimmed) : ''
    if (url === null) return false
    void saveRelayUrl(url)
    this.set({ relayUrl: url })
    return true
  }

  /**
   * Pareia pelo código de acesso (ID + token) através do relay.
   * 'not-code' se o texto não for um código; 'no-relay' se falta o endereço do relay.
   */
  pairWithCode(text: string): 'ok' | 'not-code' | 'no-relay' {
    const code = parseAccessCode(text)
    if (!code) return 'not-code'
    const relayUrl = this.state.relayUrl || REMOTE_DEFAULT_RELAY_URL
    if (!relayUrl) return 'no-relay'
    this.startPairing(accessCodePairing(remoteCrypto, relayUrl, code))
    return 'ok'
  }

  startPairing(payload: RemotePairingPayload): void {
    if (Date.now() > payload.expiresAt) {
      this.set({ pairMessage: 'QR vencido, gere outro no computador' })
      return
    }
    if (payload.urls.length === 0) {
      this.set({ pairMessage: 'O QR não tem endereço do computador.' })
      return
    }
    this.set({ pairingHost: payload.host, pairMessage: null })
    this.connection.pair(payload)
  }

  cancelPairing(): void {
    this.connection.disconnect()
    this.set({ pairingHost: null })
    if (this.state.phase === 'paired' && this.state.host) this.connection.connect(this.state.host)
  }

  async forgetHost(): Promise<void> {
    // avisa o computador para remover este aparelho; offline, ele continua listado lá até ser revogado
    if (this.connection.send({ type: 'forget' })) await new Promise((resolve) => setTimeout(resolve, 300))
    this.connection.disconnect()
    await clearHost()
    this.set({ ...initialState, phase: 'unpaired' })
  }

  /** Limpa a conversa ao sair da tela, para a próxima não piscar a anterior. */
  clearConversation(): void {
    this.set({ conversation: null })
  }

  toast(message: string): void {
    const id = ++this.toastId
    this.set({ toasts: [...this.state.toasts, { id, message }].slice(-3) })
    setTimeout(() => this.dismissToast(id), 4_500)
  }

  dismissToast(id: number): void {
    if (!this.state.toasts.some((t) => t.id === id)) return
    this.set({ toasts: this.state.toasts.filter((t) => t.id !== id) })
  }
}
