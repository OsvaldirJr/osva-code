import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, Smartphone } from 'lucide-react'
import { EMPTY_DEVICE_SCAN, type MobileDevice, type MobileDeviceScan } from '../../../shared/devices'

/** Enquanto algo está ligando (ou o menu está aberto), confere o estado com frequência. */
const FAST_POLL_MS = 4000
/** Com um dispositivo ligado, confere de vez em quando se ele ainda está aberto. */
const SLOW_POLL_MS = 30000

function stateLabel(device: MobileDevice): string {
  if (device.state === 'booted') return 'Ativo'
  if (device.state === 'starting') return 'Iniciando…'
  return ''
}

/**
 * Atalho para ligar emuladores Android e simuladores iOS.
 * Sem SDK/Xcode (ou sem dispositivos criados), o botão simplesmente não aparece.
 */
export function DeviceMenu({ folder }: { folder: string | null }): JSX.Element | null {
  const [scan, setScan] = useState<MobileDeviceScan>(EMPTY_DEVICE_SCAN)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [launching, setLaunching] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const refresh = useCallback(async () => {
    try {
      setScan(await window.api.scanMobileDevices(folder))
    } catch {
      // sem ferramentas mobile: segue sem o botão
    }
  }, [folder])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const anyStarting = scan.devices.some((device) => device.state === 'starting')
  const anyBooted = scan.devices.some((device) => device.state === 'booted')

  useEffect(() => {
    if (!open && !anyStarting && !anyBooted) return
    const timer = window.setInterval(() => void refresh(), open || anyStarting ? FAST_POLL_MS : SLOW_POLL_MS)
    return () => window.clearInterval(timer)
  }, [open, anyStarting, anyBooted, refresh])

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent): void => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  if (scan.devices.length === 0) return null

  const start = async (device: MobileDevice): Promise<void> => {
    const id = `${device.platform}:${device.id}`
    setLaunching(id)
    try {
      await window.api.startMobileDevice(device.platform, device.id)
    } catch {
      // o erro volta na próxima varredura, ao lado do dispositivo
    } finally {
      setLaunching(null)
      void refresh()
    }
  }

  const copy = (command: string): void => {
    void navigator.clipboard.writeText(command).then(() => {
      setCopied(command)
      window.setTimeout(() => setCopied((current) => (current === command ? null : current)), 1500)
    })
  }

  const groups: { title: string; devices: MobileDevice[] }[] = [
    { title: 'Android', devices: scan.devices.filter((device) => device.platform === 'android') },
    { title: 'iOS', devices: scan.devices.filter((device) => device.platform === 'ios') }
  ].filter((group) => group.devices.length > 0)

  const bootedCount = scan.devices.filter((device) => device.state === 'booted').length

  return (
    <div className="device-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`folder-chip ${open ? 'active' : ''}`}
        title="Emuladores e simuladores"
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value)
          if (!open) void refresh()
        }}
      >
        <Smartphone size={14} />
        {bootedCount > 0 && <span className="device-dot booted" aria-label={`${bootedCount} ativo(s)`} />}
        {bootedCount === 0 && anyStarting && <span className="device-dot starting" aria-label="Iniciando" />}
      </button>
      {open && (
        <div className="device-menu" role="menu">
          {groups.map((group) => (
            <div key={group.title} className="device-group">
              <div className="device-group-title">{group.title}</div>
              {group.devices.map((device) => {
                const id = `${device.platform}:${device.id}`
                const label = stateLabel(device)
                return (
                  <div key={id} className="device-row">
                    <button
                      type="button"
                      className="device-item"
                      role="menuitem"
                      disabled={device.state !== 'off' || launching === id}
                      title={device.state === 'off' ? `Ligar ${device.name}` : device.name}
                      onClick={() => void start(device)}
                    >
                      <span className="device-name">
                        {device.name}
                        {device.runtime && <span className="device-runtime"> · {device.runtime}</span>}
                      </span>
                      {label && <span className={`device-state ${device.state}`}>{label}</span>}
                    </button>
                    {device.error && <div className="device-error">{device.error}</div>}
                    {device.runCommand && (
                      <button
                        type="button"
                        className="device-command"
                        title="Copiar o comando para rodar o projeto neste dispositivo"
                        onClick={() => copy(device.runCommand!)}
                      >
                        {copied === device.runCommand ? <Check size={12} /> : <Copy size={12} />}
                        <code>{device.runCommand}</code>
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
