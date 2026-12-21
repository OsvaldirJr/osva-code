import type { RemotePairingPayload } from '../../../src/shared/remote'
import { REMOTE_DEFAULT_RELAY_URL } from '../../../src/shared/remote'
import { accessCodePairing, normalizeRelayUrl, parseAccessCode } from '../../../src/shared/remoteCrypto'
import { remoteCrypto } from '../crypto'
import {
  deleteHost,
  loadHosts,
  loadRelayUrl,
  saveHost,
  saveIndex,
  saveRelayUrl,
  type StoredHost
} from '../store/hostStore'
import { RemoteStore, type RemoteStoreEvents } from './RemoteStore'

export interface Toast {
  id: number
  message: string
}

export interface HostsState {
  loading: boolean
  /** Computadores pareados, todos com a própria conexão aberta. */
  hosts: RemoteStore[]
  /** O que está na tela; null só quando não há nenhum. */
  active: RemoteStore | null
  /** Tela de pareamento aberta para somar outro computador. */
  adding: boolean
  /** Pareamento em andamento (nome do computador do QR). */
  pairingHost: string | null
  /** Mensagem para a tela de pareamento (erro ou motivo de ter voltado para ela). */
  pairMessage: string | null
  /** Endereço do relay (wss://…) para parear por código; '' = nenhum. */
  relayUrl: string
  toasts: Toast[]
}

/** Parear de novo o mesmo computador substitui o registro antigo em vez de duplicar. */
function isSameComputer(a: StoredHost, b: StoredHost): boolean {
  const shared = a.urls.filter((url) => b.urls.includes(url))
  // o endereço do relay tem o ID fixo do computador; o IP local pode se repetir em outra rede
  return shared.some((url) => url.includes('/connect?id=')) || (shared.length > 0 && a.hostName === b.hostName)
}

/** Computadores pareados com o celular: todos conectados ao mesmo tempo, um na tela. */
export class HostsStore {
  private state: HostsState = {
    loading: true,
    hosts: [],
    active: null,
    adding: false,
    pairingHost: null,
    pairMessage: null,
    relayUrl: '',
    toasts: []
  }
  private listeners = new Set<() => void>()
  private toastId = 0
  /** App em primeiro plano. */
  private foreground = true
  private pairing: RemoteStore | null = null

  private readonly events: RemoteStoreEvents = {
    onPaired: (store) => this.onPaired(store),
    onPairFailed: (store, message) => {
      if (store !== this.pairing) return
      this.pairing = null
      this.set({ pairingHost: null, pairMessage: message })
      // pareamento por link com o app já em uso: a tela de parear não está aberta para mostrar o erro
      if (this.state.active && !this.state.adding) this.toast(message)
    },
    onForget: (store, message) => {
      // já esquecido aqui: é só o computador confirmando
      if (!this.state.hosts.includes(store)) return
      const { name } = store
      this.remove(store)
      if (this.state.active) this.toast(`${name}: ${message}`)
      else this.set({ pairMessage: message })
    },
    onToast: (store, message) => this.toast(store === this.state.active ? message : `${store.name}: ${message}`)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): HostsState => this.state

  private set(patch: Partial<HostsState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  async init(): Promise<void> {
    const [stored, relayUrl] = await Promise.all([loadHosts(), loadRelayUrl()])
    const saved = stored.hosts.map((host) => ({ host, store: new RemoteStore(this.events, host) }))
    // um link de pareamento pode ter chegado antes da leitura terminar
    const hosts = [...saved.map((item) => item.store), ...this.state.hosts]
    const active = this.state.active ?? hosts.find((store) => store.id === stored.activeId) ?? hosts[0] ?? null
    this.set({ loading: false, relayUrl, hosts, active })
    for (const { host, store } of saved) {
      store.connection.setFocused(store === active)
      store.connection.setActive(this.foreground)
      store.connection.connect(host)
    }
  }

  setForeground(foreground: boolean): void {
    this.foreground = foreground
    for (const store of this.state.hosts) store.connection.setActive(foreground)
    this.pairing?.connection.setActive(foreground)
  }

  /** Troca o computador da tela. Os outros continuam conectados. */
  select(store: RemoteStore): void {
    if (store === this.state.active || !this.state.hosts.includes(store)) return
    this.set({ active: store })
    for (const item of this.state.hosts) item.connection.setFocused(item === store)
    this.persist()
  }

  /** Abre ou fecha a tela para parear mais um computador. */
  setAdding(adding: boolean): void {
    this.set({ adding, pairMessage: null })
  }

  async forget(store: RemoteStore): Promise<void> {
    this.remove(store)
    await store.forget()
  }

  private remove(store: RemoteStore): void {
    const hosts = this.state.hosts.filter((item) => item !== store)
    const active = this.state.active === store ? (hosts[0] ?? null) : this.state.active
    this.set({ hosts, active })
    active?.connection.setFocused(true)
    if (store.id) void deleteHost(store.id)
    this.persist()
  }

  private persist(): void {
    const ids = this.state.hosts.map((store) => store.id).filter((id): id is string => id !== null)
    void saveIndex(ids, this.state.active?.id ?? null)
  }

  // -------------------------------------------------------------------------
  // Pareamento
  // -------------------------------------------------------------------------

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

  /** Pareia numa conexão nova; as dos outros computadores seguem abertas. */
  startPairing(payload: RemotePairingPayload): void {
    const problem =
      Date.now() > payload.expiresAt
        ? 'QR vencido, gere outro no computador'
        : payload.urls.length === 0
          ? 'O QR não tem endereço do computador.'
          : null
    if (problem) {
      this.set({ pairMessage: problem })
      if (this.state.active && !this.state.adding) this.toast(problem)
      return
    }
    this.pairing?.connection.disconnect()
    this.pairing = new RemoteStore(this.events)
    this.set({ pairingHost: payload.host, pairMessage: null })
    this.pairing.connection.pair(payload)
  }

  cancelPairing(): void {
    this.pairing?.connection.disconnect()
    this.pairing = null
    this.set({ pairingHost: null })
  }

  private onPaired(store: RemoteStore): void {
    const { host } = store.getSnapshot()
    if (store !== this.pairing || !host) return
    this.pairing = null
    const replaced = this.state.hosts.filter((item) => {
      const other = item.getSnapshot().host
      return other !== null && isSameComputer(other, host)
    })
    void saveHost(host)
    this.set({
      hosts: [...this.state.hosts.filter((item) => !replaced.includes(item)), store],
      active: store,
      adding: false,
      pairingHost: null,
      pairMessage: null
    })
    for (const item of this.state.hosts) item.connection.setFocused(item === store)
    for (const item of replaced) {
      if (item.id) void deleteHost(item.id)
      void item.forget()
    }
    this.persist()
  }

  // -------------------------------------------------------------------------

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
