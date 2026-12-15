// Documento das prévias de HTML/SVG: visual do OsvaCode, altura automática e bloqueio de rede.
import { useEffect, useState } from 'react'
import { APPEARANCE_EVENT, effectiveTheme } from './appearance'

/** Página completa (tem visual próprio). Sem isso é uma visualização, que herda o visual do app. */
export function isFullPage(content: string): boolean {
  return /<!doctype\s+html|<html[\s>]/i.test(content)
}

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

/** Cores das séries, em ordem fixa. Conferidas para daltonismo sobre o fundo de cada tema. */
const SERIES = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23']
}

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

/** Estilos prontos, descritos ao modelo em shared/artifactPrompt.ts. */
const VIEW_CSS = `
*{box-sizing:border-box}
html{background:var(--bg-raised)}
body{margin:0;padding:18px 20px;font:14px/1.55 'SF Pro Text',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:var(--text);-webkit-font-smoothing:antialiased;overflow-wrap:break-word}
body>:first-child{margin-top:0}body>:last-child{margin-bottom:0}
h1,h2,h3{line-height:1.3;letter-spacing:-.01em;margin:1.3em 0 .5em;font-weight:650}
h1{font-size:20px}h2{font-size:16px}h3{font-size:14px}
p{margin:.6em 0}small,.muted,figcaption{color:var(--text-dim);font-size:12.5px}
a{color:var(--accent)}hr{border:0;border-top:1px solid var(--border);margin:18px 0}
code{font:.88em 'SF Mono',ui-monospace,Menlo,Consolas,monospace;background:var(--accent-soft);border-radius:5px;padding:1px 5px}
.table-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;margin:12px 0;font-size:13.5px}
th{text-align:left;color:var(--text-dim);font-size:12px;font-weight:600;border-bottom:1px solid var(--border-strong)}
th,td{padding:8px 12px 8px 0;vertical-align:top}td{border-bottom:1px solid var(--border)}
tbody tr:last-child td{border-bottom:0}
th:last-child,td:last-child{padding-right:0}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0}
.card{background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:12px 14px;min-width:0}
.card .label{color:var(--text-dim);font-size:12px}
.card .value{font-size:24px;font-weight:650;letter-spacing:-.02em;line-height:1.3}
.up{color:var(--ok)}.down{color:var(--err)}
.badge{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:550;background:var(--accent-soft);color:var(--accent)}
figure{margin:16px 0}figcaption{margin-top:6px}
svg{display:block;max-width:100%}
svg text{fill:var(--text-dim);font-size:12px;font-family:inherit}
svg .grid{stroke:var(--border);stroke-width:1}svg .axis{stroke:var(--border-strong);stroke-width:1}
[data-tip]{cursor:default}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;color:var(--text-soft);font-size:12.5px;margin:8px 0}
.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
button,select,input{font:inherit;color:var(--text);background:var(--bg-raised-2);border:1px solid var(--border-strong);border-radius:8px;padding:5px 11px}
button{cursor:pointer}button:hover{border-color:var(--accent)}
input[type=range],input[type=checkbox],input[type=radio]{padding:0;accent-color:var(--accent)}
.osva-tip{position:fixed;z-index:99999;pointer-events:none;max-width:260px;padding:6px 9px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-raised-2);color:var(--text);font-size:12.5px;line-height:1.4;white-space:pre-line}
`

/** Dica ao passar o mouse em qualquer elemento com data-tip. */
const TIP_SCRIPT = `
(function(){
  var tip=null;
  function hide(){ if(tip){ tip.remove(); tip=null; } }
  document.addEventListener('mousemove',function(e){
    var t=e.target&&e.target.closest?e.target.closest('[data-tip]'):null;
    if(!t||!document.body){ hide(); return; }
    if(!tip){ tip=document.createElement('div'); tip.className='osva-tip'; tip.setAttribute('data-osva-injected',''); document.body.appendChild(tip); }
    tip.textContent=t.getAttribute('data-tip');
    var w=tip.offsetWidth,h=tip.offsetHeight;
    tip.style.left=Math.max(4,Math.min(e.clientX+12,innerWidth-w-4))+'px';
    tip.style.top=(e.clientY-h-10>4?e.clientY-h-10:Math.min(e.clientY+16,innerHeight-h-4))+'px';
  });
  document.addEventListener('mouseleave',hide);
})();
`

/**
 * Avisa a altura do conteúdo ao chat e segura os links (a navegação é bloqueada e
 * trocaria a prévia por uma tela de erro).
 */
const CHAT_SCRIPT = `
(function(){
  var last=0,step=0,repeats=0;
  function measure(){
    var b=document.body; if(!b) return;
    var cs=getComputedStyle(b);
    var h=Math.ceil(Math.max(b.getBoundingClientRect().height,b.scrollHeight)+parseFloat(cs.marginTop)+parseFloat(cs.marginBottom));
    var d=h-last; if(!d) return;
    // conteúdo preso à altura da janela (100vh) cresceria sem parar
    repeats=d>0&&d===step?repeats+1:0; step=d;
    if(repeats>2) return;
    last=h; top.postMessage({__osvaView:'height',height:h},'*');
  }
  document.addEventListener('click',function(e){
    var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;
    if(a&&a.getAttribute('href').charAt(0)!=='#') e.preventDefault();
  });
  document.addEventListener('DOMContentLoaded',function(){ new ResizeObserver(measure).observe(document.body); measure(); });
  addEventListener('load',measure);
})();
`

/**
 * Documento de uma visualização. O cabeçalho vai sempre na frente: o parser junta
 * o que o conteúdo trouxer (style, title, body) ao mesmo documento.
 */
export function viewDocument(content: string, theme: string): string {
  return (
    '<!doctype html><html data-osva-view><meta charset="utf-8" data-osva-injected>' +
    `<style data-osva-injected>${theme}${VIEW_CSS}</style><script data-osva-injected>${TIP_SCRIPT}</script>${content}`
  )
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

// Só o que vem embutido no próprio HTML carrega. frame-src 'none' também impede que a
// prévia navegue para um endereço externo, o que levaria dados na URL.
const CHAT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; " +
  "font-src data:; media-src data: blob:; frame-src 'none'; form-action 'none'; base-uri 'none'"

/**
 * Prévia do chat. São dois quadros: o de fora só carrega a política de segurança, que
 * o de dentro herda e não consegue trocar.
 */
export function chatDocument(kind: 'html' | 'svg', content: string, theme: string): string {
  const script = `<script data-osva-injected>${CHAT_SCRIPT}</script>`
  const themed = kind === 'html' && !isFullPage(content)
  let inner: string
  if (kind === 'svg') {
    inner =
      '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px}svg{display:block;max-width:100%;height:auto;margin:0 auto}</style>' +
      `${script}<body>${content.replace(/^\s*<\?xml[^>]*\?>/, '')}`
  } else if (themed) {
    inner = viewDocument(script + content, theme)
  } else {
    inner = `<!doctype html><meta charset="utf-8">${script}${content.replace(/<!doctype[^>]*>/i, '')}`
  }
  const escaped = inner.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  const scheme = themed ? effectiveTheme() : 'light'
  return (
    `<!doctype html><html style="color-scheme:${scheme}"><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${CHAT_CSP}">` +
    '<style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%}</style>' +
    `<body><iframe ${themed ? '' : 'style="background:#fff" '}sandbox="allow-scripts" srcdoc="${escaped}"></iframe>`
  )
}
