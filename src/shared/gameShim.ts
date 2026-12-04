/**
 * Prefixo das mensagens que o script injetado no jogo manda pelo console.
 * O processo principal lê essas linhas e não as mostra no mini-console.
 */
export const GAME_SHIM_MARK = '__osvacode_game__:'

/**
 * Script que roda dentro do jogo, antes do código dele, para o painel conseguir:
 * - pausar e retomar (segura os callbacks de requestAnimationFrame, congela o
 *   relógio de performance.now e suspende áudio e mídia);
 * - medir FPS pelos quadros de requestAnimationFrame;
 * - capturar erros não tratados com a pilha completa.
 *
 * Fala com o app só pelo console (console.debug com GAME_SHIM_MARK), então o
 * jogo não ganha nenhuma ponte para o processo principal.
 */
export const GAME_SHIM = `(() => {
  if (window.__osvacodeGame) return
  const MARK = ${JSON.stringify(GAME_SHIM_MARK)}
  const debug = console.debug.bind(console)
  const send = (kind, payload) => {
    try { debug(MARK + kind + ':' + JSON.stringify(payload)) } catch (_) {}
  }

  const nativeRaf = window.requestAnimationFrame.bind(window)
  const nativeCancel = window.cancelAnimationFrame.bind(window)
  const nativeNow = performance.now.bind(performance)
  let paused = false
  let pausedAt = 0
  let offset = 0
  let usesRaf = false
  let frames = 0
  let lastFrame = -1
  let nextHeldId = -1
  const held = new Map()
  // id nativo -> id segurado, para cancelAnimationFrame achar o callback que a pausa guardou
  const heldByNative = new Map()

  window.requestAnimationFrame = function (callback) {
    usesRaf = true
    if (paused) {
      const id = nextHeldId--
      held.set(id, callback)
      return id
    }
    const nativeId = nativeRaf((timestamp) => {
      if (paused) {
        const heldId = nextHeldId--
        held.set(heldId, callback)
        heldByNative.set(nativeId, heldId)
        return
      }
      if (timestamp !== lastFrame) {
        lastFrame = timestamp
        frames++
      }
      callback(timestamp - offset)
    })
    return nativeId
  }
  window.cancelAnimationFrame = function (id) {
    if (typeof id === 'number' && id < 0) {
      held.delete(id)
      return
    }
    if (heldByNative.has(id)) {
      held.delete(heldByNative.get(id))
      heldByNative.delete(id)
      return
    }
    nativeCancel(id)
  }
  performance.now = function () {
    return (paused ? pausedAt : nativeNow()) - offset
  }

  const contexts = new Set()
  const suspended = new Set()
  const wrapAudio = (name) => {
    const Native = window[name]
    if (typeof Native !== 'function') return
    window[name] = class extends Native {
      constructor(...args) {
        super(...args)
        contexts.add(this)
        if (paused) {
          suspended.add(this)
          this.suspend().catch(() => {})
        }
      }
    }
  }
  wrapAudio('AudioContext')
  wrapAudio('webkitAudioContext')

  const media = new Set()
  const pausedMedia = new Set()
  const nativePlay = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...args) {
    media.add(this)
    if (paused) {
      pausedMedia.add(this)
      return Promise.resolve()
    }
    return nativePlay.apply(this, args)
  }

  const setPaused = (value) => {
    value = Boolean(value)
    if (value === paused) return paused
    if (value) {
      pausedAt = nativeNow()
      paused = true
      for (const context of contexts) {
        if (context.state === 'running') {
          suspended.add(context)
          context.suspend().catch(() => {})
        }
      }
      for (const element of new Set([...media, ...document.querySelectorAll('audio, video')])) {
        if (!element.paused) {
          pausedMedia.add(element)
          element.pause()
        }
      }
    } else {
      offset += nativeNow() - pausedAt
      paused = false
      for (const context of suspended) context.resume().catch(() => {})
      suspended.clear()
      for (const element of pausedMedia) nativePlay.call(element).catch(() => {})
      pausedMedia.clear()
      const callbacks = [...held.values()]
      held.clear()
      heldByNative.clear()
      if (callbacks.length) {
        nativeRaf((timestamp) => {
          for (const callback of callbacks) callback(timestamp - offset)
        })
      }
    }
    send('paused', paused)
    return paused
  }

  const describe = (value) => {
    if (value instanceof Error) return { message: value.name + ': ' + value.message, stack: value.stack || '' }
    try { return { message: typeof value === 'string' ? value : JSON.stringify(value), stack: '' } }
    catch (_) { return { message: String(value), stack: '' } }
  }
  window.addEventListener('error', (event) => {
    // falha de recurso (img, script, link): o Chromium já registra "Failed to load resource" no console
    if (event.target && event.target !== window) return
    const info = event.error ? describe(event.error) : { message: event.message || 'Erro desconhecido', stack: '' }
    const where = event.filename ? event.filename + ':' + event.lineno + ':' + event.colno : ''
    send('error', { message: info.message, detail: info.stack || where })
  }, true)
  window.addEventListener('unhandledrejection', (event) => {
    const info = describe(event.reason)
    send('error', { message: 'Promise rejeitada: ' + info.message, detail: info.stack })
  })

  setInterval(() => {
    send('fps', usesRaf ? frames : -1)
    frames = 0
  }, 1000)

  Object.defineProperty(window, '__osvacodeGame', {
    value: Object.freeze({ setPaused, isPaused: () => paused }),
    configurable: false,
    enumerable: false,
    writable: false
  })
  send('ready', true)
})()`
