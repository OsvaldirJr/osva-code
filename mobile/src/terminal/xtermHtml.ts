import { colors } from '../theme'
import { XTERM_CSS, XTERM_FIT_JS, XTERM_JS } from './xtermAssets.generated'

/** Mensagens que a página do terminal manda para o React Native. */
export type TerminalPageMessage =
  | { type: 'ready'; cols: number; rows: number }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'input'; data: string }

export const TERMINAL_FONT_SIZE = 13

// Ponte: o RN chama window.__osva.* com injectJavaScript; a página responde com
// window.ReactNativeWebView.postMessage(JSON).
const BRIDGE = `
(function () {
  function post(message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); }
  var el = document.getElementById('terminal');
  var term = new Terminal({
    fontSize: ${TERMINAL_FONT_SIZE},
    fontFamily: 'Menlo, "DejaVu Sans Mono", "Roboto Mono", monospace',
    cursorBlink: true,
    scrollback: 5000,
    theme: {
      background: '${colors.bg}',
      foreground: '${colors.text}',
      cursor: '${colors.accent}',
      cursorAccent: '${colors.bg}',
      selectionBackground: 'rgba(124,156,255,0.35)'
    }
  });
  var fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(el);
  function doFit() { try { fit.fit(); } catch (e) {} }
  doFit();
  term.onData(function (data) { post({ type: 'input', data: data }); });
  term.onResize(function (size) { post({ type: 'resize', cols: size.cols, rows: size.rows }); });
  window.addEventListener('resize', doFit);
  if (window.ResizeObserver) new ResizeObserver(doFit).observe(el);
  var ARROWS = { up: 'A', down: 'B', right: 'C', left: 'D' };
  window.__osva = {
    write: function (data) { term.write(data); },
    reset: function (data) { term.reset(); term.write(data); },
    focus: function () { term.focus(); },
    blur: function () { term.blur(); },
    arrow: function (dir) {
      var app = term.modes && term.modes.applicationCursorKeysMode;
      post({ type: 'input', data: (app ? '\\x1bO' : '\\x1b[') + ARROWS[dir] });
    },
    note: function (text) { term.write('\\r\\n\\x1b[90m' + text + '\\x1b[0m\\r\\n'); }
  };
  post({ type: 'ready', cols: term.cols, rows: term.rows });
})();
`

let cached: string | null = null

/** HTML da WebView com o xterm.js embutido (sem CDN). */
export function terminalHtml(): string {
  if (cached) return cached
  cached = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>${XTERM_CSS}</style>
<style>
  html, body { margin: 0; padding: 0; height: 100%; width: 100%; background: ${colors.bg}; overflow: hidden; }
  #terminal { position: absolute; top: 4px; left: 6px; right: 6px; bottom: 4px; }
  .xterm .xterm-viewport { background-color: ${colors.bg} !important; }
</style>
</head>
<body>
<div id="terminal"></div>
<script>${XTERM_JS}</script>
<script>${XTERM_FIT_JS}</script>
<script>${BRIDGE}</script>
</body>
</html>`
  return cached
}
