import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Copy, Globe, Loader2, QrCode, Smartphone, Wifi } from 'lucide-react'
import type { RemoteDeviceInfo, RemoteHostState, RemotePairingOffer } from '../../../shared/remote'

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
                  ? 'Aberto. O endereço muda a cada abertura; o celular recebe o novo sozinho.'
                  : 'Para usar o celular fora da mesma Wi‑Fi.'}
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

      <div className="card">
        <strong className="remote-inline">
          <Smartphone size={14} /> Parear celular
        </strong>
        <p className="help">
          Instale o app OsvaCode no celular (veja <code>mobile/README.md</code>), toque em parear e leia o QR
          abaixo. O QR vale uma vez e por pouco tempo.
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
                    <p className="help">Se a câmera não ler o QR, cole este link no app do celular.</p>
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
