import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Power,
  QrCode,
  RotateCw,
  Smartphone,
  Wifi
} from 'lucide-react'
import {
  REMOTE_DEFAULT_RELAY_URL,
  type RemoteDeviceInfo,
  type RemoteHostState,
  type RemotePairingOffer,
  type RemoteRelayState
} from '../../../shared/remote'
import { formatAccessCode, formatHostId } from '../../../shared/remoteCrypto'
import type { BackgroundState } from '../../../shared/types'
import { RelaySubscriptionBox } from './RelaySubscriptionBox'

function Switch({
  on,
  label,
  disabled,
  onToggle
}: {
  on: boolean
  label: string
  disabled?: boolean
  onToggle: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      className={`auto-switch ${on ? 'on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
    >
      <span />
    </button>
  )
}

function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function agoText(ts: number, now: number): string {
  const minutes = Math.floor((now - ts) / 60_000)
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.floor(hours / 24)
  return `há ${days} dia${days === 1 ? '' : 's'}`
}

function deviceStatus(device: RemoteDeviceInfo, now: number): string {
  if (device.connected) {
    return device.latencyMs != null ? `conectado agora · ${device.latencyMs} ms` : 'conectado agora'
  }
  if (device.lastSeenAt == null) return 'nunca conectou'
  return `visto ${agoText(device.lastSeenAt, now)}`
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const RELAY_STATUS_TEXT: Record<RemoteRelayState['status'], string> = {
  off: 'Desligado',
  connecting: 'Conectando ao relay…',
  online: 'Conectado ao relay: dá para acessar este computador pelo código.',
  error: 'Erro no relay',
  unpaid: 'Falta a assinatura do relay para usar o acesso por código.'
}

/** Acesso por código: endereço fixo no relay + ID deste computador + token. */
/** Mostra o relay padrão no campo vazio (sem o wss://), ou um exemplo quando não há padrão. */
function relayPlaceholder(): string {
  return REMOTE_DEFAULT_RELAY_URL ? `${REMOTE_DEFAULT_RELAY_URL.replace(/^wss?:\/\//, '')} (padrão)` : 'relay.seudominio.com'
}

function RelayCard({
  relay,
  run
}: {
  relay: RemoteRelayState
  run: (action: () => Promise<RemoteHostState>) => Promise<void>
}): JSX.Element {
  const [url, setUrl] = useState(relay.url)
  useEffect(() => setUrl(relay.url), [relay.url])
  const [showToken, setShowToken] = useState(false)
  const [copied, setCopied] = useState(false)
  const hasCode = Boolean(relay.hostId && relay.token)
  const code = hasCode ? formatAccessCode(relay.hostId, relay.token) : ''
  const hiddenCode = hasCode ? `${formatHostId(relay.hostId)} · ••••-••••-••••-••••` : ''

  const saveUrl = (): void => {
    void run(() => window.api.remoteConfigureRelay({ url }))
  }

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  const regenerate = (): void => {
    if (
      !confirm(
        'Gerar outro token? O código atual para de valer para novos acessos. Quem já pareou continua conectando; para cortar, remova o aparelho na lista.'
      )
    ) {
      return
    }
    void run(() => window.api.remoteRegenerateToken())
  }

  const statusClass = relay.status === 'online' ? 'ok' : relay.status === 'error' || relay.status === 'unpaid' ? 'err' : ''

  return (
    <div className="card">
      <div className="remote-row">
        <div className="remote-row-text">
          <strong className="remote-inline">
            <KeyRound size={14} /> Acesso por código (relay)
          </strong>
          <span className="help">
            Endereço fixo pelo seu servidor relay: quem tem o código conecta de qualquer lugar, sem QR e sem túnel.
            Enquanto estiver ligado, o monitor fica sempre ligado.
          </span>
        </div>
        <Switch
          on={relay.enabled}
          label="Acesso por código"
          disabled={!relay.url && !url.trim() && !REMOTE_DEFAULT_RELAY_URL}
          onToggle={() =>
            void run(() =>
              window.api.remoteConfigureRelay(
                relay.enabled ? { enabled: false } : { enabled: true, ...(url.trim() !== relay.url ? { url } : {}) }
              )
            )
          }
        />
      </div>

      <form
        className="perm-row"
        onSubmit={(event) => {
          event.preventDefault()
          saveUrl()
        }}
      >
        <input
          className="remote-relay-input"
          value={url}
          placeholder={relayPlaceholder()}
          aria-label="Endereço do relay"
          onChange={(event) => setUrl(event.target.value)}
        />
        <button type="submit" className="ghost remote-inline" disabled={url.trim() === relay.url}>
          Salvar
        </button>
      </form>

      {relay.enabled && (
        <span className={`status ${statusClass}`}>
          ● {RELAY_STATUS_TEXT[relay.status]}
          {relay.error ? ` ${relay.error}` : ''}
        </span>
      )}
      {!relay.enabled && relay.error && <span className="status err">● {relay.error}</span>}

      <RelaySubscriptionBox relay={relay} />

      {hasCode && (
        <div className="remote-code-box">
          <span className="help">Código de acesso deste computador</span>
          <code className="remote-code">{showToken ? code : hiddenCode}</code>
          <div className="card-actions">
            <button type="button" className="ghost remote-inline" onClick={() => setShowToken((value) => !value)}>
              {showToken ? <EyeOff size={14} /> : <Eye size={14} />} {showToken ? 'Esconder' : 'Mostrar'}
            </button>
            <button type="button" className="ghost remote-inline" onClick={() => void copy()}>
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : 'Copiar código'}
            </button>
            <button type="button" className="ghost remote-inline" onClick={regenerate}>
              <RotateCw size={14} /> Gerar outro token
            </button>
          </div>
          <span className="help">
            No celular, digite o código na tela de pareamento; em outro OsvaCode, na seção Computadores. Os dois
            precisam ter o mesmo endereço de relay configurado.
          </span>
        </div>
      )}
    </div>
  )
}

/** Iniciar com o sistema escondido na bandeja: o celular manda pedidos sem a janela aberta. */
function BackgroundCard(): JSX.Element {
  const [state, setState] = useState<BackgroundState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void window.api
      .backgroundState()
      .then((next) => {
        if (alive) setState(next)
      })
      .catch((err) => {
        if (alive) setError(errorText(err))
      })
    return () => {
      alive = false
    }
  }, [])

  const toggle = async (): Promise<void> => {
    if (!state) return
    setBusy(true)
    setError(null)
    try {
      setState(await window.api.setOpenAtLogin(!state.openAtLogin))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <div className="remote-row">
        <div className="remote-row-text">
          <strong className="remote-inline">
            <Power size={14} /> Rodar em segundo plano
          </strong>
          <span className="help">
            Fechar a janela no X não encerra o OsvaCode: ele fica no ícone perto do relógio e continua recebendo
            pedidos do celular. Para encerrar de vez, use "Sair" nesse ícone.
            {state?.available
              ? ' Ligue abaixo para ele também abrir sozinho, escondido, quando o computador ligar.'
              : ' Abrir junto com o sistema só funciona no app instalado.'}
          </span>
        </div>
        {busy && <Loader2 size={14} className="remote-spin" />}
        <Switch
          on={Boolean(state?.openAtLogin)}
          label="Iniciar com o sistema"
          disabled={busy || !state?.available}
          onToggle={() => void toggle()}
        />
      </div>
      {error && <span className="status err">● {error}</span>}
    </div>
  )
}

/** Configurações → Acesso remoto: ligar/pausar, endereços, túnel, pareamento e dispositivos. */
export function RemoteAccessPanel(): JSX.Element {
  const [state, setState] = useState<RemoteHostState | null>(null)
  const [offer, setOffer] = useState<RemotePairingOffer | null>(null)
  const [pairing, setPairing] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [paired, setPaired] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [toggling, setToggling] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const offerRef = useRef<RemotePairingOffer | null>(null)
  offerRef.current = offer

  useEffect(() => {
    let alive = true
    void window.api
      .remoteState()
      .then((next) => {
        if (alive) setState(next)
      })
      .catch((error) => {
        if (alive) setActionError(errorText(error))
      })
    const offState = window.api.onRemoteState(setState)
    const offPaired = window.api.onRemotePaired((deviceName) => {
      setOffer(null)
      setLinkOpen(false)
      setPaired(deviceName)
    })
    return () => {
      alive = false
      offState()
      offPaired()
      // fechar a tela com o QR aberto invalida a oferta
      if (offerRef.current) void window.api.remoteCancelPairing().catch(() => {})
    }
  }, [])

  // relógio: contagem do QR e "visto há..."
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), offer ? 1000 : 30_000)
    return () => clearInterval(timer)
  }, [offer])

  useEffect(() => {
    if (!paired) return
    const timer = setTimeout(() => setPaired(null), 4000)
    return () => clearTimeout(timer)
  }, [paired])

  const run = async (action: () => Promise<RemoteHostState>): Promise<void> => {
    setActionError(null)
    try {
      setState(await action())
    } catch (error) {
      setActionError(errorText(error))
    }
  }

  const toggleEnabled = async (): Promise<void> => {
    if (!state) return
    setToggling(true)
    try {
      await run(() => window.api.remoteSetEnabled(!state.enabled))
    } finally {
      setToggling(false)
    }
  }

  const startPairing = async (): Promise<void> => {
    setActionError(null)
    setPairing(true)
    setPaired(null)
    setCopied(false)
    try {
      const next = await window.api.remoteStartPairing()
      setOffer(next)
      setNow(Date.now())
    } catch (error) {
      setActionError(errorText(error))
    } finally {
      setPairing(false)
    }
  }

  const cancelPairing = (): void => {
    setOffer(null)
    setLinkOpen(false)
    void window.api.remoteCancelPairing().catch(() => {})
  }

  const copyLink = async (): Promise<void> => {
    if (!offer) return
    try {
      await navigator.clipboard.writeText(offer.link)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  const revoke = (device: RemoteDeviceInfo): void => {
    if (!confirm(`Revogar o acesso de "${device.name}"? O celular é desconectado e precisa parear de novo.`)) return
    void run(() => window.api.remoteRevoke(device.id))
  }

  if (!state) {
    return (
      <div className="card">
        <p className="help">{actionError ? `Erro: ${actionError}` : 'Carregando…'}</p>
      </div>
    )
  }

  const expired = offer ? offer.expiresAt <= now : false
  const error = actionError ?? state.error

  return (
    <>
      <p className="help">
        Use o OsvaCode do celular para acompanhar as conversas deste computador, mandar mensagens, parar
        gerações, aprovar ferramentas e abrir terminais. Celular e computador na mesma rede Wi‑Fi, ou ligue o
        túnel para acessar de fora. Tudo vai criptografado de ponta a ponta.
      </p>

      <div className="card">
        <div className="remote-row">
          <div className="remote-row-text">
            <strong>{state.enabled ? 'Acesso remoto ligado' : 'Acesso remoto pausado'}</strong>
            <span className="help">
              {state.enabled
                ? 'Celulares pareados podem conectar.'
                : 'Servidor desligado: nenhum celular conecta.'}
            </span>
          </div>
          {toggling && <Loader2 size={14} className="remote-spin" />}
          <Switch
            on={state.enabled}
            label="Acesso remoto"
            disabled={toggling}
            onToggle={() => void toggleEnabled()}
          />
        </div>

        {state.enabled && (
          <div className="terminal-tools-status remote-addresses">
            {state.lanUrls.length > 0 ? (
              state.lanUrls.map((url) => (
                <span key={url} className="remote-address">
                  <Wifi size={12} /> <code>{url}</code>
                </span>
              ))
            ) : (
              <span className="help">Nenhum endereço de rede local encontrado.</span>
            )}
            {state.port != null && <span className="help">Porta {state.port}</span>}
          </div>
        )}

        <div className="remote-row">
          <div className="remote-row-text">
            <strong className="remote-inline">
              <Globe size={14} /> Acesso fora da rede (túnel)
            </strong>
            <span className="help">
              {state.tunnelBusy
                ? 'Abrindo o túnel…'
                : state.tunnelUrl
                  ? 'Aberto. O endereço muda a cada abertura; o celular recebe o novo sozinho. Enquanto ele estiver aberto, o monitor fica ligado e a tela não bloqueia por inatividade.'
                  : 'Para usar o celular fora da mesma Wi‑Fi. Com o túnel aberto, o monitor fica sempre ligado.'}
            </span>
          </div>
          {state.tunnelBusy && <Loader2 size={14} className="remote-spin" />}
          <Switch
            on={Boolean(state.tunnelUrl) || state.tunnelBusy}
            label="Túnel"
            disabled={state.tunnelBusy || !state.enabled}
            onToggle={() => void run(() => window.api.remoteSetTunnel(!state.tunnelUrl))}
          />
        </div>
        {state.tunnelUrl && (
          <span className="remote-address">
            <Globe size={12} /> <code>{state.tunnelUrl}</code>
          </span>
        )}

        {error && <span className="status err">● {error}</span>}
      </div>

      <RelayCard relay={state.relay} run={run} />

      <BackgroundCard />

      <div className="card">
        <strong className="remote-inline">
          <Smartphone size={14} /> Parear celular
        </strong>
        <p className="help">
          Instale o app OsvaCode no celular (veja <code>mobile/README.md</code>), toque em parear e leia o QR
          abaixo. O QR vale uma vez e por pouco tempo.
        </p>
        <p className="help">
          Para acessar este computador de outro OsvaCode desktop, gere o QR, abra “Copiar link” e cole o link
          na seção Computadores do outro desktop.
        </p>

        {paired && <span className="status ok">● {paired} pareado</span>}

        {offer ? (
          <div className="remote-pairing">
            <div className={`remote-qr ${expired ? 'expired' : ''}`}>
              <img src={offer.qrDataUrl} alt="QR de pareamento" width={240} height={240} />
              {expired && <div className="remote-qr-overlay">QR vencido</div>}
            </div>
            <span className={`help ${expired ? 'warn' : ''}`}>
              {expired ? 'QR vencido. Gere outro para parear.' : `Vale por ${countdown(offer.expiresAt - now)}`}
            </span>
            <div className="card-actions remote-pairing-actions">
              <button className="ghost" onClick={cancelPairing}>
                Cancelar
              </button>
              <button className="ghost" onClick={() => void startPairing()} disabled={pairing}>
                {pairing ? 'Gerando…' : 'Gerar outro'}
              </button>
            </div>
            {!expired && (
              <div className="remote-link">
                <button className="remote-link-toggle" onClick={() => setLinkOpen((open) => !open)}>
                  {linkOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Copiar link
                </button>
                {linkOpen && (
                  <div className="remote-link-body">
                    <p className="help">
                      Cole este link no app do celular (se a câmera não ler o QR) ou na seção Computadores de
                      outro OsvaCode desktop.
                    </p>
                    <div className="perm-row">
                      <code className="remote-link-text">{offer.link}</code>
                      <button className="ghost remote-inline" onClick={() => void copyLink()}>
                        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="card-actions">
            <button className="ghost remote-inline" onClick={() => void startPairing()} disabled={pairing}>
              {pairing ? <Loader2 size={14} className="remote-spin" /> : <QrCode size={14} />} Parear celular
            </button>
          </div>
        )}
      </div>

      <div className="card">
        <strong>Dispositivos pareados</strong>
        {state.devices.length === 0 ? (
          <p className="help">Nenhum celular pareado ainda.</p>
        ) : (
          state.devices.map((device) => (
            <div className="perm-row remote-device" key={device.id}>
              <div className="remote-row-text">
                <span className="remote-inline">
                  <Smartphone size={14} /> <strong>{device.name}</strong>
                  <span className="help">{device.platform}</span>
                </span>
                <span className="help">
                  Pareado em {new Date(device.pairedAt).toLocaleDateString('pt-BR')} ·{' '}
                  <span className={device.connected ? 'status ok' : ''}>{deviceStatus(device, now)}</span>
                </span>
              </div>
              <button className="danger" onClick={() => revoke(device)}>
                Revogar
              </button>
            </div>
          ))
        )}
      </div>
    </>
  )
}
