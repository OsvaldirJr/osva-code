import type { FileChange } from '../../shared/types'
import type { CanvaDesign } from '../../shared/canva'
import { ARTIFACT_CONTEXT_MARKER } from '../../shared/artifactPrompt'
import { isFullPage } from './artifactView'

export { ARTIFACT_CONTEXT_MARKER }

export type ArtifactKind = 'html' | 'svg' | 'markdown' | 'code' | 'canva'

export type ArtifactSource = 'model' | 'manual' | 'visual' | 'file' | 'restore' | 'canva'

export interface ArtifactVersion {
  content: string
  canva?: CanvaDesign
  at: number
  source: ArtifactSource
  /** Mensagem (ou cartão de ferramenta) que gerou esta versão. */
  messageId?: string
}

/** Artefato da conversa, com todas as versões da sessão. */
export interface Artifact {
  id: string
  title: string
  kind: ArtifactKind
  language: string
  versions: ArtifactVersion[]
  /** Visualização do chat: trecho de HTML que usa o visual do OsvaCode. */
  view?: boolean
  /** Índice da versão aberta no painel. */
  current: number
}

/** Uma versão candidata, antes de entrar na lista. */
export interface ArtifactDraft {
  id: string
  title: string
  kind: ArtifactKind
  language: string
  content: string
  canva?: CanvaDesign
  messageId?: string
  /** O modelo marcou o bloco com "artifact". */
  explicit?: boolean
}

const FENCE = /```([^\n`]*)\n([\s\S]*?)```/g

const PREVIEW_LANG = /^(html|htm|svg|xml|markdown|md)$/i

export interface FenceMeta {
  language: string
  id?: string
  title?: string
  artifact: boolean
}

export function parseInfo(info: string): FenceMeta {
  const trimmed = info.trim()
  const language = (trimmed.split(/\s+/)[0] ?? '').toLowerCase()
  const attr = (name: string): string | undefined =>
    trimmed.match(new RegExp(`${name}=(?:"([^"]*)"|'([^']*)'|(\\S+))`))?.slice(1).find((v) => v !== undefined)
  return {
    language,
    id: attr('id')?.trim() || undefined,
    title: attr('title')?.trim() || undefined,
    artifact: /\bartifact\b/i.test(trimmed.slice(language.length))
  }
}

/**
 * Bloco cercado da resposta que vira artefato. Prefere o marcado com "artifact",
 * depois HTML, SVG e Markdown; senão o maior bloco (só para o botão manual).
 */
export function artifactFromMessage(
  messageId: string,
  content: string,
  options: { fallbackId?: string; previewOnly?: boolean } = {}
): ArtifactDraft | null {
  const fences = [...content.matchAll(FENCE)].map((match) => ({
    meta: parseInfo(match[1]),
    body: match[2].replace(/\s+$/, '')
  }))
  if (fences.length === 0) return null
  const marked = fences.filter((fence) => fence.meta.artifact)
  const preferred =
    marked[marked.length - 1] ?? [...fences].reverse().find((fence) => PREVIEW_LANG.test(fence.meta.language))
  if (!preferred && options.previewOnly) return null
  const chosen =
    preferred ?? fences.reduce((best, fence) => (fence.body.trim().length > best.body.trim().length ? fence : best))
  if (!preferred && chosen.body.length < 20) return null
  const language = chosen.meta.language || 'text'
  const kind = kindOf(language)
  return {
    id: chosen.meta.id ?? options.fallbackId ?? `msg-${messageId.slice(0, 8)}`,
    title: chosen.meta.title ?? titleFromContent(kind, chosen.body) ?? titleFor(kind, language),
    kind,
    language,
    content: chosen.body,
    messageId,
    explicit: chosen.meta.artifact
  }
}

/**
 * Todos os artefatos da resposta. Uma resposta pode trazer várias visualizações
 * marcadas; sem isso vale a escolha de artifactFromMessage.
 */
export function artifactsFromMessage(messageId: string, content: string, fallbackId?: string): ArtifactDraft[] {
  const marked = [...content.matchAll(FENCE)]
    .map((match) => ({ meta: parseInfo(match[1]), body: match[2].replace(/\s+$/, '') }))
    .filter((fence) => fence.meta.artifact)
  if (marked.length > 1) {
    return marked.map((fence, index) => draftFromFence(messageId, fence.meta, fence.body, `-${index + 1}`))
  }
  const single = artifactFromMessage(messageId, content, { fallbackId, previewOnly: true })
  return single && (single.kind === 'html' || single.kind === 'svg' || single.explicit) ? [single] : []
}

export function draftFromFence(messageId: string, meta: FenceMeta, body: string, suffix = ''): ArtifactDraft {
  const language = meta.language || 'text'
  const kind = kindOf(language)
  return {
    id: meta.id ?? `msg-${messageId.slice(0, 8)}${suffix}`,
    title: meta.title ?? titleFromContent(kind, body) ?? titleFor(kind, language),
    kind,
    language,
    content: body,
    messageId,
    explicit: meta.artifact
  }
}

/** Bloco que o chat mostra já desenhado. Trecho solto de HTML, sem marcação, continua como código. */
export function isPreviewFence(meta: FenceMeta, body: string): boolean {
  const kind = kindOf(meta.language)
  if (kind === 'svg') return true
  return kind === 'html' && meta.language !== 'xml' && (meta.artifact || isFullPage(body))
}

/** Visualização que vive no chat: não abre o painel sozinha, ao contrário de páginas e protótipos. */
export function isChatView(draft: ArtifactDraft): boolean {
  if (!draft.explicit) return false
  return draft.kind === 'svg' || (draft.kind === 'html' && !isFullPage(draft.content))
}

/** Texto para telas que não desenham HTML (celular): a visualização vira um aviso curto. */
export function withoutChatViews(content: string): string {
  return content.replace(/```([^\n`]*)\n([\s\S]*?)(?:```|$)/g, (whole, info: string, body: string) => {
    const meta = parseInfo(info)
    if (!isChatView(draftFromFence('', meta, body))) return whole
    return `**Visualização: ${meta.title ?? 'sem título'}** (abra a conversa no computador para ver)`
  })
}

export function artifactFromChange(change: FileChange): ArtifactDraft | null {
  if (!change.preview) return null
  const language = change.path.split('.').pop()?.toLowerCase() ?? 'text'
  const name = change.path.split('/').pop() ?? change.path
  return {
    id: `file:${change.path}`,
    title: name,
    kind: kindOf(language),
    language,
    content: change.preview
  }
}

export function artifactFromCanva(design: CanvaDesign, messageId?: string): ArtifactDraft {
  return {
    id: `canva:${design.designId}`,
    title: design.title || 'Design do Canva',
    kind: 'canva',
    language: 'canva',
    content: JSON.stringify(design),
    canva: design,
    messageId
  }
}

/** Id do artefato que o usuário mandou junto com a mensagem, se houver. */
export function contextArtifactId(userText: string): string | null {
  const at = userText.indexOf(ARTIFACT_CONTEXT_MARKER)
  if (at < 0) return null
  return userText.slice(at).match(/\(id: ([^,)]+)/)?.[1]?.trim() ?? null
}

export function currentVersion(artifact: Artifact): ArtifactVersion {
  return artifact.versions[Math.min(artifact.current, artifact.versions.length - 1)]
}

/**
 * Junta a versão à lista: o mesmo id ganha uma versão nova (se o conteúdo mudou)
 * e passa a mostrar essa versão; um id novo vira artefato novo no fim.
 */
export function upsertArtifact(
  list: Artifact[],
  draft: ArtifactDraft,
  source: ArtifactSource
): { list: Artifact[]; artifact: Artifact; added: boolean } {
  const existing = list.find((item) => item.id === draft.id)
  const version: ArtifactVersion = {
    content: draft.content,
    ...(draft.canva ? { canva: draft.canva } : {}),
    at: Date.now(),
    source,
    ...(draft.messageId ? { messageId: draft.messageId } : {})
  }
  if (!existing) {
    const artifact: Artifact = {
      id: draft.id,
      title: draft.title,
      kind: draft.kind,
      language: draft.language,
      versions: [version],
      ...(isChatView(draft) ? { view: true } : {}),
      current: 0
    }
    return { list: [...list, artifact], artifact, added: true }
  }
  const same = existing.versions.findIndex((item) => item.content === draft.content)
  const merged: Artifact =
    same >= 0
      ? { ...existing, current: same }
      : {
          ...existing,
          title: draft.title || existing.title,
          view: existing.view || isChatView(draft),
          versions: [...existing.versions, version],
          current: existing.versions.length
        }
  return { list: list.map((item) => (item.id === draft.id ? merged : item)), artifact: merged, added: same < 0 }
}

/** Texto anexado à mensagem do usuário para o modelo editar o artefato ativo. */
export function artifactContextBlock(artifact: Artifact): string {
  const version = currentVersion(artifact)
  const header = `${ARTIFACT_CONTEXT_MARKER}: “${artifact.title}” (id: ${artifact.id}, v${artifact.current + 1}) ---`
  if (artifact.kind === 'canva' && version.canva) {
    const design = version.canva
    return (
      `${header}\nDesign do Canva. design_id: ${design.designId}` +
      (design.editUrl ? `\nLink de edição: ${design.editUrl}` : '') +
      (design.designType ? `\nTipo: ${design.designType}` : '') +
      '\nUse as ferramentas do Canva para aplicar o pedido neste design (abra uma transação de edição, ' +
      'altere textos ou títulos e confirme). Não crie um design novo, a menos que o usuário peça.'
    )
  }
  return (
    `${header}\nAplique o pedido acima neste artefato e devolva o arquivo completo com o mesmo id.\n` +
    `\`\`\`${artifact.language} artifact id="${artifact.id}" title="${artifact.title.replace(/"/g, "'")}"\n` +
    `${version.content}\n\`\`\``
  )
}

export function fileNameFor(artifact: Artifact): string {
  const base =
    artifact.title
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'artefato'
  const ext =
    artifact.kind === 'html' ? 'html' : artifact.kind === 'svg' ? 'svg' : artifact.kind === 'markdown' ? 'md' : artifact.language || 'txt'
  return `${base}.${ext}`
}

function kindOf(language: string): ArtifactKind {
  if (language === 'html' || language === 'xml' || language === 'htm') return 'html'
  if (language === 'svg') return 'svg'
  if (language === 'markdown' || language === 'md') return 'markdown'
  return 'code'
}

function titleFromContent(kind: ArtifactKind, body: string): string | null {
  if (kind !== 'html') return null
  const raw = body.match(/<title[^>]*>([^<]{1,80})<\/title>/i)?.[1] ?? body.match(/<h1[^>]*>([^<]{1,80})<\/h1>/i)?.[1]
  return raw?.trim() || null
}

function titleFor(kind: ArtifactKind, language: string): string {
  if (kind === 'html') return 'Página HTML'
  if (kind === 'svg') return 'Imagem SVG'
  if (kind === 'markdown') return 'Documento'
  return `Código ${language}`
}
