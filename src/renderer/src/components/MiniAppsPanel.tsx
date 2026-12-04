import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Download,
  FileArchive,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  Link2,
  Play,
  Plus,
  RefreshCw,
  Trash2
} from 'lucide-react'
import {
  inferPermissions,
  MINI_APP_PERMISSIONS,
  type MiniAppImportPreview,
  type MiniAppPermission,
  type MiniAppSummary
} from '../../../shared/miniApps'
import { cleanError, MiniAppHost, waitForMiniAppCalls } from './MiniAppHost'

/** HTML vindo de um artefato do chat, esperando o usuário salvar como Mini App. */
export interface MiniAppDraft {
  title: string
  html: string
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function permissionLabel(id: MiniAppPermission): string {
  return MINI_APP_PERMISSIONS.find((item) => item.id === id)?.label ?? id
}

function AppIcon({ app, size = 'md' }: { app: MiniAppSummary; size?: 'md' | 'sm' }): JSX.Element {
  return (
    <span className={`miniapp-icon ${size}`} aria-hidden>
      {app.iconUrl ? <img src={app.iconUrl} alt="" /> : app.manifest.icon}
    </span>
  )
}

export function MiniAppsPanel({
  folder,
  openId,
  onOpenChange,
  draft,
  onDraftDone
}: {
  /** Pasta da conversa aberta: o "projeto atual" que os apps com permissão enxergam. */
  folder: string | null
  openId: string | null
  onOpenChange: (id: string | null) => void
  draft: MiniAppDraft | null
  onDraftDone: () => void
}): JSX.Element {
  const [apps, setApps] = useState<MiniAppSummary[] | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<MiniAppImportPreview | null>(null)
  const [urlOpen, setUrlOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const refresh = async (): Promise<MiniAppSummary[]> => {
    try {
      const list = await window.api.miniAppsList()
      setApps(list)
      return list
    } catch (err) {
      setStatus(cleanError(err))
      setApps([])
      return []
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  const task = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      await work()
    } catch (err) {
      setStatus(cleanError(err))
    } finally {
      setBusy(false)
    }
  }

  const openPreview = (next: MiniAppImportPreview | null): void => {
    if (preview && preview.token !== next?.token) void window.api.miniAppsCancelImport(preview.token)
    setPreview(next)
  }

  const install = (): Promise<void> =>
    task(async () => {
      if (!preview) return
      const installed = await window.api.miniAppsInstall(preview.token, Boolean(preview.existingVersion))
      setPreview(null)
      await refresh()
      setStatus(`${installed.manifest.name} instalado.`)
    })

  const current = openId ? (apps?.find((item) => item.manifest.id === openId) ?? null) : null

  // o app aberto sumiu (pasta apagada, manifest quebrado): volta para a galeria avisando
  useEffect(() => {
    if (openId && apps && !current) {
      onOpenChange(null)
      setStatus('Este Mini App não está mais instalado.')
    }
  }, [openId, apps, current, onOpenChange])

  if (openId && current) {
    return (
      <div className="miniapps-run">
        <header className="miniapps-run-head">
          <button type="button" className="ghost icon" title="Voltar para a galeria" onClick={() => onOpenChange(null)}>
            <ArrowLeft size={16} />
          </button>
          <AppIcon app={current} size="sm" />
          <div className="miniapps-run-title">
            <strong>{current.manifest.name}</strong>
            <span>
              v{current.manifest.version}
              {current.manifest.author && ` · ${current.manifest.author}`}
            </span>
          </div>
          <button type="button" className="ghost icon" title="Recarregar o app" onClick={() => void waitForMiniAppCalls(current.manifest.id).then(() => setReloadKey((n) => n + 1))}>
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            className="ghost icon"
            title="Exportar como .osvaapp"
            onClick={() =>
              void window.api
                .miniAppsExport(current.manifest.id)
                .then((path) => path && setStatus(`Exportado em ${path}`))
                .catch((err) => setStatus(cleanError(err)))
            }
          >
            <Download size={15} />
          </button>
        </header>
        {status && <p className="miniapps-run-status">{status}</p>}
        <MiniAppHost key={`${current.manifest.id}:${reloadKey}`} app={current} folder={folder} />
      </div>
    )
  }

  return (
    <div className="automations miniapps-panel">
      <div className="auto-list-header">
        <div>
          <h1>Mini Apps</h1>
          <p>
            Ferramentas pequenas que rodam aqui dentro, sem servidor: tudo fica em ~/.osvacode/mini-apps. Peça ao
            modelo "crie um mini app de …" e salve o artefato na galeria, ou importe um .osvaapp.
          </p>
        </div>
      </div>

      <div className="miniapps-actions">
        <button type="button" className="ghost" disabled={busy} onClick={() => void task(async () => {
          const created = await window.api.miniAppsCreateTemplate()
          await refresh()
          setStatus(`${created.manifest.name} criado a partir do modelo.`)
        })}>
          <Plus size={14} /> Novo a partir do modelo
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={() => void task(async () => {
          const next = await window.api.miniAppsImportFile()
          if (next) openPreview(next)
        })}>
          <FileArchive size={14} /> Importar arquivo
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={() => void task(async () => {
          const next = await window.api.miniAppsImportFolder()
          if (next) openPreview(next)
        })}>
          <FolderPlus size={14} /> Registrar pasta
        </button>
        <button type="button" className={`ghost${urlOpen ? ' active' : ''}`} disabled={busy} onClick={() => setUrlOpen((v) => !v)}>
          <Link2 size={14} /> Importar de URL
        </button>
      </div>

      {urlOpen && (
        <form
          className="miniapps-url"
          onSubmit={(event) => {
            event.preventDefault()
            if (!url.trim()) return
            void task(async () => {
              openPreview(await window.api.miniAppsImportUrl(url))
              setUrl('')
              setUrlOpen(false)
            })
          }}
        >
          <input
            value={url}
            autoFocus
            placeholder="https://…/meu-app.osvaapp (link direto para o .osvaapp ou .zip)"
            onChange={(event) => setUrl(event.target.value)}
          />
          <button type="submit" className="ghost" disabled={busy || !url.trim()}>
            {busy ? 'Baixando…' : 'Baixar'}
          </button>
        </form>
      )}

      {status && <p className="help">{status}</p>}

      {draft && (
        <DraftCard
          draft={draft}
          busy={busy}
          onCancel={onDraftDone}
          onSave={(input) =>
            void task(async () => {
              const created = await window.api.miniAppsCreateFromHtml({ ...input, html: draft.html })
              onDraftDone()
              await refresh()
              setStatus(`${created.manifest.name} salvo na galeria.`)
              onOpenChange(created.manifest.id)
            })
          }
        />
      )}

      {preview && (
        <div className="card miniapps-confirm">
          <div className="miniapps-confirm-head">
            <span className="miniapp-icon md" aria-hidden>
              {/\.(png|jpe?g|gif|webp|svg|ico)$/i.test(preview.manifest.icon) ? '🧩' : preview.manifest.icon}
            </span>
            <div>
              <strong>{preview.manifest.name}</strong>
              <span>
                v{preview.manifest.version}
                {preview.manifest.author && ` · ${preview.manifest.author}`} · {preview.fileCount} arquivo
                {preview.fileCount === 1 ? '' : 's'} · {formatBytes(preview.size)}
              </span>
            </div>
          </div>
          {preview.manifest.description && <p>{preview.manifest.description}</p>}
          <PermissionList permissions={preview.manifest.permissions} />
          <p className="help">Origem: {preview.source}</p>
          {preview.existingVersion && (
            <p className="help warn">
              Já existe um app com o id "{preview.manifest.id}" (v{preview.existingVersion}). Substituir troca os
              arquivos e mantém os dados salvos.
            </p>
          )}
          <div className="miniapps-confirm-actions">
            <button type="button" className="ghost" onClick={() => openPreview(null)}>
              Cancelar
            </button>
            <button type="button" className="primary" disabled={busy} onClick={() => void install()}>
              {preview.existingVersion ? 'Substituir' : 'Instalar'}
            </button>
          </div>
        </div>
      )}

      {apps === null ? (
        <p className="help">Carregando…</p>
      ) : apps.length === 0 ? (
        <div className="plugins-empty-box">
          <LayoutGrid size={28} />
          <strong>Nenhum Mini App instalado</strong>
          <p>Crie um a partir do modelo, importe um .osvaapp ou peça ao modelo para criar um no chat.</p>
        </div>
      ) : (
        <ul className="miniapps-grid">
          {apps.map((app) => {
            const id = app.manifest.id
            return (
              <li key={id} className="miniapp-card">
                <button type="button" className="miniapp-card-open" onClick={() => onOpenChange(id)} title="Abrir">
                  <AppIcon app={app} />
                  <div>
                    <strong>{app.manifest.name}</strong>
                    <span>
                      v{app.manifest.version}
                      {app.manifest.author && ` · ${app.manifest.author}`}
                    </span>
                  </div>
                </button>
                <p className="miniapp-card-desc">{app.manifest.description || 'Sem descrição.'}</p>
                <div className="miniapp-card-badges">
                  {app.manifest.permissions
                    .filter((permission) => permission !== 'storage')
                    .map((permission) => (
                      <span key={permission} className={`plugin-badge${permission === 'network' ? ' accent' : ''}`}>
                        {permissionLabel(permission)}
                      </span>
                    ))}
                  {app.dataSize > 0 && <span className="plugin-badge">dados {formatBytes(app.dataSize)}</span>}
                </div>
                <div className="miniapp-card-actions">
                  {confirmRemove === id ? (
                    <>
                      <span>Mandar para a Lixeira?</span>
                      <button type="button" className="ghost" onClick={() => setConfirmRemove(null)}>
                        Não
                      </button>
                      <button
                        type="button"
                        className="ghost danger"
                        onClick={() =>
                          void task(async () => {
                            await window.api.miniAppsRemove(id)
                            setConfirmRemove(null)
                            await refresh()
                            setStatus(`${app.manifest.name} foi para a Lixeira.`)
                          })
                        }
                      >
                        Sim
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="ghost primary-soft" onClick={() => onOpenChange(id)}>
                        <Play size={13} /> Abrir
                      </button>
                      <button
                        type="button"
                        className="ghost icon"
                        title="Exportar como .osvaapp"
                        onClick={() =>
                          void task(async () => {
                            const path = await window.api.miniAppsExport(id)
                            if (path) setStatus(`Exportado em ${path}`)
                          })
                        }
                      >
                        <Download size={14} />
                      </button>
                      <button
                        type="button"
                        className="ghost icon"
                        title="Mostrar a pasta do app"
                        onClick={() => void window.api.miniAppsReveal(id)}
                      >
                        <FolderOpen size={14} />
                      </button>
                      <button
                        type="button"
                        className="ghost icon"
                        title="Remover"
                        onClick={() => setConfirmRemove(id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function PermissionList({ permissions }: { permissions: MiniAppPermission[] }): JSX.Element {
  return (
    <ul className="miniapps-permissions">
      {MINI_APP_PERMISSIONS.filter((item) => permissions.includes(item.id)).map((item) => (
        <li key={item.id}>
          <strong>{item.label}</strong> — {item.detail}
        </li>
      ))}
    </ul>
  )
}

function DraftCard({
  draft,
  busy,
  onCancel,
  onSave
}: {
  draft: MiniAppDraft
  busy: boolean
  onCancel: () => void
  onSave: (input: { name: string; description: string; icon: string; permissions: MiniAppPermission[] }) => void
}): JSX.Element {
  const [name, setName] = useState(draft.title)
  const [description, setDescription] = useState('')
  const [icon, setIcon] = useState('🧩')
  const [permissions, setPermissions] = useState<MiniAppPermission[]>(() => inferPermissions(draft.html))

  useEffect(() => {
    setName(draft.title)
    setPermissions(inferPermissions(draft.html))
  }, [draft])

  const toggle = (id: MiniAppPermission): void =>
    setPermissions((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]))

  return (
    <form
      className="card miniapps-confirm"
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim()) onSave({ name: name.trim(), description: description.trim(), icon: icon.trim(), permissions })
      }}
    >
      <strong>Salvar artefato como Mini App</strong>
      <div className="miniapps-draft-row">
        <input
          className="miniapps-draft-icon"
          value={icon}
          maxLength={8}
          aria-label="Ícone (emoji)"
          onChange={(event) => setIcon(event.target.value)}
        />
        <input value={name} placeholder="Nome do app" aria-label="Nome do app" onChange={(event) => setName(event.target.value)} />
      </div>
      <input
        value={description}
        placeholder="Descrição curta (opcional)"
        aria-label="Descrição"
        onChange={(event) => setDescription(event.target.value)}
      />
      <fieldset className="miniapps-draft-perms">
        <legend>Permissões</legend>
        {MINI_APP_PERMISSIONS.map((item) => (
          <label key={item.id} title={item.detail}>
            <input
              type="checkbox"
              checked={item.id === 'storage' || permissions.includes(item.id)}
              disabled={item.id === 'storage'}
              onChange={() => toggle(item.id)}
            />
            {item.label}
          </label>
        ))}
      </fieldset>
      <p className="help">Marcadas a partir do que o código usa. Sem "Internet", o app não acessa a rede.</p>
      <div className="miniapps-confirm-actions">
        <button type="button" className="ghost" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="primary" disabled={busy || !name.trim()}>
          Salvar na galeria
        </button>
      </div>
    </form>
  )
}
