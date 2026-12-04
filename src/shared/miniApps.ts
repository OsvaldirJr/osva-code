/**
 * Mini Apps: pequenas ferramentas em HTML/JS/CSS que rodam dentro do OsvaCode,
 * 100% locais. Cada app é uma pasta com `manifest.json` e o arquivo de entrada.
 *
 *   ~/.osvacode/mini-apps/<id>/manifest.json
 *   ~/.osvacode/mini-apps/<id>/index.html (+ outros arquivos estáticos)
 *
 * Os dados que o app grava ficam fora da pasta do app
 * (~/.osvacode/mini-apps-data/<id>.json), para o pacote exportado não levar
 * nada pessoal de quem exportou.
 */

export const MINI_APP_SCHEME = 'osva-app'
export const MINI_APP_EXTENSION = 'osvaapp'
export const MINI_APP_MANIFEST_VERSION = 1
/** Caminho reservado onde o OsvaCode serve o SDK (window.osva). */
export const MINI_APP_RESERVED_DIR = '__osva__'

/** Limites do pacote e dos dados gravados. */
export const MINI_APP_LIMITS = {
  maxFiles: 1000,
  maxTotalBytes: 25 * 1024 * 1024,
  maxStorageBytes: 5 * 1024 * 1024
} as const

export type MiniAppPermission = 'storage' | 'clipboard' | 'project' | 'network'

export const MINI_APP_PERMISSIONS: { id: MiniAppPermission; label: string; detail: string }[] = [
  { id: 'storage', label: 'Dados locais', detail: 'Guarda os próprios dados neste computador.' },
  { id: 'clipboard', label: 'Área de transferência', detail: 'Lê e escreve texto copiado.' },
  { id: 'project', label: 'Projeto atual', detail: 'Vê a pasta da conversa aberta e lê os arquivos dela.' },
  { id: 'network', label: 'Internet', detail: 'Faz requisições para sites e APIs externas.' }
]

export interface MiniAppManifest {
  manifestVersion: number
  /** Slug único: minúsculas, números e hífen. Vira a pasta e o endereço do app. */
  id: string
  name: string
  description: string
  version: string
  author: string
  /** Emoji ou caminho relativo de uma imagem do pacote (ex.: "icon.png"). */
  icon: string
  /** Arquivo HTML aberto ao iniciar, relativo à pasta do app. */
  entry: string
  permissions: MiniAppPermission[]
}

/** App instalado, como a galeria mostra. */
export interface MiniAppSummary {
  manifest: MiniAppManifest
  /** Caminho absoluto da pasta do app. */
  path: string
  installedAt: number
  updatedAt: number
  /** Bytes do pacote (sem os dados). */
  size: number
  /** Bytes dos dados gravados pelo app. */
  dataSize: number
  /** URL da imagem do ícone, quando o ícone é um arquivo. */
  iconUrl?: string
}

/** Pacote lido e validado, antes de o usuário confirmar a instalação. */
export interface MiniAppImportPreview {
  token: string
  manifest: MiniAppManifest
  fileCount: number
  size: number
  /** Versão já instalada com o mesmo id, se houver. */
  existingVersion?: string
  source: string
}

/** Pedidos do app que passam pela ponte (window.osva). */
export type MiniAppCallMethod =
  | 'storage.set'
  | 'storage.remove'
  | 'storage.clear'
  | 'clipboard.readText'
  | 'clipboard.writeText'
  | 'project.info'
  | 'project.list'
  | 'project.readFile'

export const METHOD_PERMISSION: Record<MiniAppCallMethod, MiniAppPermission> = {
  'storage.set': 'storage',
  'storage.remove': 'storage',
  'storage.clear': 'storage',
  'clipboard.readText': 'clipboard',
  'clipboard.writeText': 'clipboard',
  'project.info': 'project',
  'project.list': 'project',
  'project.readFile': 'project'
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

/** Transforma um nome em id válido ("Conversor JSON → YAML" → "conversor-json-yaml"). */
export function slugifyMiniAppId(name: string): string {
  const slug = String(name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  return slug || 'mini-app'
}

/**
 * Normaliza um caminho relativo do pacote. Null quando ele sai da pasta do app,
 * é absoluto ou usa o caminho reservado do SDK.
 */
export function safeRelativePath(input: string): string | null {
  const raw = String(input).replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.includes('\0')) return null
  const parts: string[] = []
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') return null
    parts.push(part)
  }
  if (parts.length === 0) return null
  if (parts[0] === MINI_APP_RESERVED_DIR) return null
  return parts.join('/')
}

function text(value: unknown, field: string, max: number, required = true): string {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`O manifest.json não tem o campo "${field}".`)
    return ''
  }
  if (typeof value !== 'string') throw new Error(`O campo "${field}" do manifest.json precisa ser texto.`)
  const trimmed = value.trim()
  if (trimmed.length > max) throw new Error(`O campo "${field}" passa de ${max} caracteres.`)
  return trimmed
}

/** Lê e valida um manifest.json. Lança um erro em português quando algo não serve. */
export function parseMiniAppManifest(input: unknown): MiniAppManifest {
  let raw = input
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      throw new Error('O manifest.json não é um JSON válido.')
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('O manifest.json precisa ser um objeto JSON.')
  }
  const data = raw as Record<string, unknown>
  const manifestVersion = data.manifestVersion ?? MINI_APP_MANIFEST_VERSION
  if (typeof manifestVersion !== 'number' || manifestVersion > MINI_APP_MANIFEST_VERSION) {
    throw new Error('Este Mini App foi feito para uma versão mais nova do OsvaCode.')
  }
  const id = text(data.id, 'id', 63)
  if (!ID_PATTERN.test(id)) {
    throw new Error('O "id" do manifest.json só aceita letras minúsculas, números e hífen.')
  }
  const version = text(data.version, 'version', 40, false) || '1.0.0'
  if (!VERSION_PATTERN.test(version)) {
    throw new Error('O "version" do manifest.json precisa seguir o formato 1.2.3.')
  }
  const entry = safeRelativePath(text(data.entry, 'entry', 200, false) || 'index.html')
  if (!entry || !/\.html?$/i.test(entry)) {
    throw new Error('O "entry" do manifest.json precisa ser um arquivo .html dentro do app.')
  }
  const icon = text(data.icon, 'icon', 200, false) || '🧩'
  if (/[/.]/.test(icon) && !safeRelativePath(icon)) {
    throw new Error('O "icon" do manifest.json precisa ser um emoji ou uma imagem dentro do app.')
  }
  const permissionsRaw = data.permissions ?? ['storage']
  if (!Array.isArray(permissionsRaw)) throw new Error('O "permissions" do manifest.json precisa ser uma lista.')
  const known = new Set(MINI_APP_PERMISSIONS.map((item) => item.id))
  const permissions: MiniAppPermission[] = []
  for (const item of permissionsRaw) {
    if (typeof item !== 'string' || !known.has(item as MiniAppPermission)) {
      throw new Error(`Permissão desconhecida no manifest.json: ${String(item)}.`)
    }
    if (!permissions.includes(item as MiniAppPermission)) permissions.push(item as MiniAppPermission)
  }
  return {
    manifestVersion: MINI_APP_MANIFEST_VERSION,
    id,
    name: text(data.name, 'name', 80),
    description: text(data.description, 'description', 500, false),
    version,
    author: text(data.author, 'author', 120, false),
    icon,
    entry,
    permissions
  }
}

/** O ícone é um arquivo do pacote (e não um emoji)? */
export function iconIsFile(icon: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(icon)
}

/** Permissões que o HTML parece usar, para pré-marcar ao salvar um artefato. */
export function inferPermissions(html: string): MiniAppPermission[] {
  const found: MiniAppPermission[] = ['storage']
  if (/osva\.clipboard|navigator\.clipboard/.test(html)) found.push('clipboard')
  if (/osva\.project/.test(html)) found.push('project')
  // só chamadas de rede e recursos carregados de fora; links <a href> e textos com URL não contam
  const remote =
    /\bfetch\s*\(|XMLHttpRequest|new\s+(?:WebSocket|EventSource)|\bsrc\s*=\s*["']https?:|<link\b[^>]*\bhref\s*=\s*["']https?:|@import\s+(?:url\()?\s*["']?https?:|url\(\s*["']?https?:/i
  if (remote.test(html)) found.push('network')
  return found
}

/** Mini App de exemplo criado pelo botão "Novo a partir do modelo". */
export function templateMiniApp(name: string, author: string): { manifest: MiniAppManifest; html: string } {
  const manifest: MiniAppManifest = {
    manifestVersion: MINI_APP_MANIFEST_VERSION,
    id: slugifyMiniAppId(name),
    name,
    description: 'Bloco de notas que guarda o texto neste computador.',
    version: '1.0.0',
    author,
    icon: '📝',
    entry: 'index.html',
    permissions: ['storage', 'clipboard']
  }
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>${name.replace(/</g, '&lt;')}</title>
<style>
  :root { color-scheme: dark; font-family: system-ui, sans-serif; }
  body { margin: 0; padding: 16px; background: #0f1218; color: #e6e9ef; display: flex; flex-direction: column; gap: 10px; height: 100vh; box-sizing: border-box; }
  textarea { flex: 1; background: #161a22; color: inherit; border: 1px solid #2a3040; border-radius: 8px; padding: 12px; font: 14px/1.5 ui-monospace, monospace; resize: none; }
  .bar { display: flex; gap: 8px; align-items: center; }
  button { background: #2a3040; color: inherit; border: 0; border-radius: 6px; padding: 6px 12px; cursor: pointer; }
  small { opacity: .6; margin-left: auto; }
</style>
</head>
<body>
  <div class="bar">
    <button id="copy">Copiar</button>
    <button id="clear">Limpar</button>
    <small id="status">Salvo</small>
  </div>
  <textarea id="note" placeholder="Escreva aqui. O texto fica salvo mesmo depois de fechar o OsvaCode."></textarea>
<script>
  const note = document.getElementById('note')
  const status = document.getElementById('status')
  // localStorage funciona como num site comum: o OsvaCode guarda os dados do app.
  note.value = localStorage.getItem('nota') || ''
  note.addEventListener('input', () => {
    localStorage.setItem('nota', note.value)
    status.textContent = 'Salvo às ' + new Date().toLocaleTimeString()
  })
  document.getElementById('copy').onclick = async () => {
    await osva.clipboard.writeText(note.value)
    status.textContent = 'Copiado'
  }
  document.getElementById('clear').onclick = () => {
    note.value = ''
    localStorage.removeItem('nota')
    status.textContent = 'Limpo'
  }
</script>
</body>
</html>
`
  return { manifest, html }
}
