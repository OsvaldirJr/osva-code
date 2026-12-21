import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Download, ExternalLink, Loader2, RefreshCw, RotateCw, X } from 'lucide-react'
import { UPDATE_CHECK_INTERVAL_MS, type UpdateInfo, type UpdateProgress, type UpdateStatus } from '../../../shared/updates'

/** Estado da atualização vindo do processo principal, sempre em dia. */
export function useUpdateStatus(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    let alive = true
    void window.api.updateStatus().then((s) => {
      if (alive) setStatus(s)
    })
    const off = window.api.onUpdateStatus(setStatus)
    return () => {
      alive = false
      off()
    }
  }, [])
  return status
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 MB'
  const mb = bytes / (1024 * 1024)
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
}

function progressText(progress: UpdateProgress): string {
  const pct = `${Math.floor(progress.percent)}%`
  if (!progress.total) return pct
  return `${pct} · ${formatBytes(progress.transferred)} de ${formatBytes(progress.total)}`
}

function ProgressBar({ progress }: { progress: UpdateProgress }): JSX.Element {
  return (
    <div
      className="update-progress"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.floor(progress.percent)}
      aria-label="Progresso do download"
    >
      <span style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }} />
    </div>
  )
}

function ReleaseNotes({ update, defaultOpen = false }: { update: UpdateInfo; defaultOpen?: boolean }): JSX.Element | null {
  const [open, setOpen] = useState(defaultOpen)
  if (!update.notes) return null
  return (
    <div className="update-notes">
      <button type="button" className="update-notes-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Novidades da versão {update.version}
      </button>
      {open && (
        <div className="update-notes-body">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              // target=_blank cai no setWindowOpenHandler e abre no navegador, sem trocar a janela do app.
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noreferrer">
                  {children}
                </a>
              )
            }}
          >
            {update.notes}
          </ReactMarkdown>
        </div>
      )}
    </div>
  )
}

function bannerKey(status: UpdateStatus): string | null {
  switch (status.state) {
    case 'available':
    case 'downloading':
    case 'downloaded':
    case 'installing':
      return `${status.state}:${status.update.version}`
    case 'error':
      return status.update ? `error:${status.update.version}:${status.message}` : null
    default:
      return null
  }
}

/**
 * Aviso discreto no canto da janela: download em andamento, pronto para
 * instalar, falha com "tentar de novo" ou, quando o sistema não instala
 * sozinho, o link da release.
 */
export function UpdateBanner(): JSX.Element | null {
  const status = useUpdateStatus()
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (!status) return null
  const key = bannerKey(status)
  if (!key || key === dismissed) return null
  const dismiss = (): void => setDismissed(key)

  let icon = <Download size={16} />
  let tone = ''
  let title = ''
  let body: JSX.Element | null = null
  let actions: JSX.Element | null = null
  let update: UpdateInfo | null = null

  switch (status.state) {
    case 'downloading':
      update = status.update
      title = `Baixando o OsvaCode ${update.version}`
      body = (
        <>
          <ProgressBar progress={status.progress} />
          <p className="update-toast-meta">{progressText(status.progress)} · você pode continuar usando o app</p>
        </>
      )
      break
    case 'downloaded':
      update = status.update
      icon = <CheckCircle2 size={16} />
      tone = 'ok'
      title = `OsvaCode ${update.version} pronto para instalar`
      body = <p className="update-toast-meta">Se preferir, a atualização é aplicada quando você fechar o app.</p>
      actions = (
        <>
          <button type="button" className="primary" onClick={() => void window.api.installUpdate()}>
            <RotateCw size={13} /> Reiniciar e atualizar agora
          </button>
          <button type="button" className="ghost" onClick={dismiss}>
            Depois
          </button>
        </>
      )
      break
    case 'installing':
      update = status.update
      icon = <Loader2 size={16} className="spin" />
      title = `Reiniciando para instalar o OsvaCode ${update.version}…`
      break
    case 'available':
      update = status.update
      title = `OsvaCode ${update.version} disponível`
      body = <p className="update-toast-meta">{status.reason}</p>
      actions = (
        <button type="button" className="primary" onClick={() => void window.api.openUpdatePage()}>
          <ExternalLink size={13} /> Baixar no GitHub
        </button>
      )
      break
    case 'error':
      update = status.update
      icon = <AlertTriangle size={16} />
      tone = 'err'
      title = update ? `Não foi possível baixar o OsvaCode ${update.version}` : 'Falha na atualização'
      body = <p className="update-toast-meta">{status.message} Sua instalação atual continua intacta.</p>
      actions = (
        <>
          <button type="button" className="primary" onClick={() => void window.api.checkForUpdates()}>
            <RefreshCw size={13} /> Tentar de novo
          </button>
          <button type="button" className="ghost" onClick={() => void window.api.openUpdatePage()}>
            <ExternalLink size={13} /> Abrir no GitHub
          </button>
        </>
      )
      break
    default:
      return null
  }

  return (
    <div className={`update-toast ${tone}`} role="status" aria-live="polite">
      <span className="update-toast-icon">{icon}</span>
      <div className="update-toast-content">
        <strong>{title}</strong>
        {body}
        {update && status.state !== 'installing' && <ReleaseNotes update={update} />}
        {actions && <div className="update-toast-actions">{actions}</div>}
      </div>
      {status.state !== 'installing' && (
        <button type="button" className="update-toast-close" onClick={dismiss} aria-label="Esconder aviso de atualização">
          <X size={14} />
        </button>
      )}
    </div>
  )
}

function timeText(ts: number): string {
  return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/** Configurações → Sobre: versão, verificação manual e estado da atualização. */
export function AboutPanel(): JSX.Element {
  const status = useUpdateStatus()
  const [asked, setAsked] = useState(false)
  const busy = status?.state === 'checking' || status?.state === 'downloading' || status?.state === 'installing'
  const hours = Math.round(UPDATE_CHECK_INTERVAL_MS / 3_600_000)

  const check = (): void => {
    setAsked(true)
    void window.api.checkForUpdates()
  }

  let line: JSX.Element
  switch (status?.state) {
    case undefined:
    case 'idle':
      line = <p className="help">O OsvaCode procura versões novas ao abrir e a cada {hours} horas.</p>
      break
    case 'checking':
      line = (
        <p className="update-status-line">
          <Loader2 size={14} className="spin" /> Procurando versões novas…
        </p>
      )
      break
    case 'up-to-date':
      line = (
        <p className="update-status-line ok">
          <CheckCircle2 size={14} /> Você está na versão mais recente ({status.currentVersion}).
          <span className="update-status-time">Verificado às {timeText(status.checkedAt)}</span>
        </p>
      )
      break
    case 'downloading':
      line = (
        <div className="update-status-block">
          <p className="update-status-line">
            <Download size={14} /> Baixando a versão {status.update.version} em segundo plano…
          </p>
          <ProgressBar progress={status.progress} />
          <p className="help">{progressText(status.progress)}</p>
        </div>
      )
      break
    case 'downloaded':
      line = (
        <div className="update-status-block">
          <p className="update-status-line ok">
            <CheckCircle2 size={14} /> A versão {status.update.version} está pronta. Ela é aplicada ao reiniciar ou ao fechar o app.
          </p>
          <button type="button" className="primary" onClick={() => void window.api.installUpdate()}>
            <RotateCw size={13} /> Reiniciar e atualizar agora
          </button>
        </div>
      )
      break
    case 'installing':
      line = (
        <p className="update-status-line">
          <Loader2 size={14} className="spin" /> Reiniciando para instalar a versão {status.update.version}…
        </p>
      )
      break
    case 'available':
      line = (
        <div className="update-status-block">
          <p className="update-status-line">
            <Download size={14} /> A versão {status.update.version} está disponível. {status.reason}
          </p>
          <button type="button" className="primary" onClick={() => void window.api.openUpdatePage()}>
            <ExternalLink size={13} /> Baixar no GitHub
          </button>
        </div>
      )
      break
    case 'error':
      line = (
        <div className="update-status-block">
          <p className="update-status-line err">
            <AlertTriangle size={14} /> {status.message}
          </p>
          {status.update && <p className="help">Sua instalação atual continua intacta.</p>}
        </div>
      )
      break
  }

  const update = status && 'update' in status ? status.update : null

  return (
    <>
      <div className="card about-card">
        <div className="about-head">
          <div>
            <h3>OsvaCode</h3>
            <p className="help">Versão {status?.currentVersion ?? '…'}</p>
          </div>
          <button type="button" className="ghost small" onClick={check} disabled={busy}>
            {status?.state === 'checking' && asked ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            <span>Verificar atualizações</span>
          </button>
        </div>
        {line}
        {update && <ReleaseNotes update={update} defaultOpen />}
      </div>
      <p className="help">
        Só versões estáveis publicadas no GitHub são instaladas (rascunhos e pré-releases ficam de fora). Suas
        configurações, conversas e a pasta ~/.osvacode ficam fora do app e são mantidas na atualização.
      </p>
    </>
  )
}
