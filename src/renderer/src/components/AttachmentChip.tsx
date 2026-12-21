import { useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

interface PreviewAnchor {
  left: number
  bottom: number
}

const PREVIEW_MAX = 240
const PREVIEW_GAP = 8

/**
 * Chip de um anexo no campo de mensagem. Se for imagem, mostra a miniatura e, com o mouse em
 * cima do chip, uma prévia maior logo acima. A prévia vai para o <body> porque o chip e o
 * campo cortam o que sai deles.
 */
export function AttachmentChip({
  name,
  imageUrl,
  onRemove
}: {
  name: string
  imageUrl?: string
  onRemove: () => void
}): JSX.Element {
  const [anchor, setAnchor] = useState<PreviewAnchor | null>(null)

  const showPreview = (event: MouseEvent<HTMLSpanElement>): void => {
    if (!imageUrl) return
    const rect = event.currentTarget.getBoundingClientRect()
    // não deixa a prévia sair pela direita da janela
    const left = Math.max(PREVIEW_GAP, Math.min(rect.left, window.innerWidth - PREVIEW_MAX - PREVIEW_GAP * 2))
    setAnchor({ left, bottom: window.innerHeight - rect.top + PREVIEW_GAP })
  }

  return (
    <span className="composer-chip" onMouseEnter={showPreview} onMouseLeave={() => setAnchor(null)}>
      {imageUrl && <img className="composer-chip-thumb" src={imageUrl} alt="" />}
      {name}
      <button type="button" title="Remover anexo" onClick={onRemove}>
        <X size={12} />
      </button>
      {imageUrl &&
        anchor &&
        createPortal(
          <div className="composer-thumb-preview" style={{ left: anchor.left, bottom: anchor.bottom }}>
            <img src={imageUrl} alt={name} />
          </div>,
          document.body
        )}
    </span>
  )
}
