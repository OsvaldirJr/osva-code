// Liga as prévias de HTML/SVG (shared/artifactView.ts) à aparência escolhida no desktop.
import { useEffect, useState } from 'react'
import { APPEARANCE_EVENT, effectiveTheme } from './appearance'
import { SERIES, viewDocument } from '../../shared/artifactView'

const THEME_VARS = [
  '--bg',
  '--bg-raised',
  '--bg-raised-2',
  '--border',
  '--border-strong',
  '--text',
  '--text-soft',
  '--text-dim',
  '--accent',
  '--accent-soft',
  '--ok',
  '--warn',
  '--err'
]

function themeCss(): string {
  const root = document.documentElement
  const computed = getComputedStyle(root)
  const theme = effectiveTheme()
  const vars = [
    ...THEME_VARS.map((name) => `${name}:${computed.getPropertyValue(name).trim()}`),
    ...SERIES[theme].map((color, index) => `--s${index + 1}:${color}`)
  ]
  const still =
    root.dataset.motion === 'reduced' ? '*,*::before,*::after{animation:none!important;transition:none!important}' : ''
  return `:root{color-scheme:${theme};${vars.join(';')}}${still}`
}

/** Variáveis do tema atual; muda junto com a aba Aparência. */
export function useViewTheme(): string {
  const [css, setCss] = useState(themeCss)
  useEffect(() => {
    const update = (): void => setCss(themeCss())
    update()
    window.addEventListener(APPEARANCE_EVENT, update)
    return () => window.removeEventListener(APPEARANCE_EVENT, update)
  }, [])
  return css
}

/** Arquivo que abre igual fora do app: leva junto os estilos que a visualização usa. */
export function standaloneView(content: string, title: string): string {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return viewDocument(`<title>${safeTitle}</title>\n${content}`, themeCss())
    .replace('<html data-osva-view>', '<html>')
    .replace('<meta charset="utf-8" data-osva-injected>', '<meta charset="utf-8">')
    .replace('<style data-osva-injected>', '<style>')
    .replace('<script data-osva-injected>', '<script>')
}
