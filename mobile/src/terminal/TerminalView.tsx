import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react'
import { StyleSheet, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { colors } from '../theme'
import { terminalHtml, type TerminalPageMessage } from './xtermHtml'

export type ArrowKey = 'up' | 'down' | 'left' | 'right'

export interface TerminalHandle {
  /** Acrescenta saída do terminal. */
  write: (data: string) => void
  /** Limpa e escreve o histórico inteiro. */
  reset: (buffer: string) => void
  /** Seta respeitando o modo de cursor do programa (vim, less...). */
  arrow: (key: ArrowKey) => void
  /** Linha de aviso em cinza (ex.: processo encerrado). */
  note: (text: string) => void
  focus: () => void
}

interface Props {
  ref?: Ref<TerminalHandle>
  onInput: (data: string) => void
  onResize: (cols: number, rows: number) => void
}

const FLUSH_MS = 16

/** xterm.js dentro de uma WebView. A saída chega em lotes para não travar a ponte. */
export function TerminalView({ ref, onInput, onResize }: Props) {
  // O tipo do pacote usa P = undefined, que zera as props; P = object resolve.
  const webview = useRef<WebView<object>>(null)
  const ready = useRef(false)
  const pendingReset = useRef<string | null>(null)
  const pendingData = useRef('')
  const pendingCalls = useRef<string[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const html = useMemo(() => terminalHtml(), [])

  const flush = useCallback(() => {
    timer.current = null
    if (!ready.current || !webview.current) return
    const parts: string[] = []
    if (pendingReset.current !== null) {
      parts.push(`window.__osva.reset(${JSON.stringify(pendingReset.current + pendingData.current)});`)
    } else if (pendingData.current) {
      parts.push(`window.__osva.write(${JSON.stringify(pendingData.current)});`)
    }
    parts.push(...pendingCalls.current)
    pendingReset.current = null
    pendingData.current = ''
    pendingCalls.current = []
    if (parts.length > 0) webview.current.injectJavaScript(`${parts.join('\n')}\ntrue;`)
  }, [])

  const schedule = useCallback(() => {
    if (timer.current || !ready.current) return
    timer.current = setTimeout(flush, FLUSH_MS)
  }, [flush])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )

  useImperativeHandle(
    ref,
    () => ({
      write: (data) => {
        pendingData.current += data
        schedule()
      },
      reset: (buffer) => {
        pendingReset.current = buffer
        pendingData.current = ''
        schedule()
      },
      arrow: (key) => {
        pendingCalls.current.push(`window.__osva.arrow(${JSON.stringify(key)});`)
        schedule()
      },
      note: (text) => {
        pendingCalls.current.push(`window.__osva.note(${JSON.stringify(text)});`)
        schedule()
      },
      focus: () => {
        pendingCalls.current.push('window.__osva.focus();')
        schedule()
      }
    }),
    [schedule]
  )

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let message: TerminalPageMessage
      try {
        message = JSON.parse(event.nativeEvent.data) as TerminalPageMessage
      } catch {
        return
      }
      switch (message.type) {
        case 'ready':
          ready.current = true
          onResize(message.cols, message.rows)
          flush()
          break
        case 'resize':
          onResize(message.cols, message.rows)
          break
        case 'input':
          onInput(message.data)
          break
      }
    },
    [flush, onInput, onResize]
  )

  return (
    <View style={styles.wrap}>
      <WebView<object>
        ref={webview}
        source={{ html, baseUrl: '' }}
        originWhitelist={['*']}
        onMessage={onMessage}
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        keyboardDisplayRequiresUserAction={false}
        hideKeyboardAccessoryView
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        setSupportMultipleWindows={false}
        textZoom={100}
        style={styles.webview}
        onContentProcessDidTerminate={() => {
          ready.current = false
          webview.current?.reload()
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  webview: { flex: 1, backgroundColor: colors.bg }
})
