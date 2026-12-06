// Copia o xterm.js, o CSS e o addon-fit para um módulo TS com strings, para a WebView
// do terminal funcionar sem internet (nada vem de CDN). Roda no postinstall.
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const read = (relative) => fs.readFileSync(path.join(root, 'node_modules', relative), 'utf8')

// Evita que o conteúdo feche a tag <script>/<style> quando for embutido no HTML.
const safeScript = (code) => code.replace(/<\/script/gi, '<\\/script')
const safeStyle = (css) => css.replace(/<\/style/gi, '<\\/style')

const xtermJs = safeScript(read('@xterm/xterm/lib/xterm.js'))
const xtermCss = safeStyle(read('@xterm/xterm/css/xterm.css'))
const fitJs = safeScript(read('@xterm/addon-fit/lib/addon-fit.js'))

const out = [
  '// Gerado por scripts/embed-xterm.js. Não edite.',
  '/* eslint-disable */',
  `export const XTERM_JS: string = ${JSON.stringify(xtermJs)}`,
  `export const XTERM_CSS: string = ${JSON.stringify(xtermCss)}`,
  `export const XTERM_FIT_JS: string = ${JSON.stringify(fitJs)}`,
  ''
].join('\n')

const target = path.join(root, 'src', 'terminal', 'xtermAssets.generated.ts')
fs.mkdirSync(path.dirname(target), { recursive: true })
fs.writeFileSync(target, out)
console.log(`xterm embutido em ${path.relative(root, target)} (${Math.round(out.length / 1024)} KB)`)
