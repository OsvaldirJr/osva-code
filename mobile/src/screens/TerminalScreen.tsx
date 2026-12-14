import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from '../components/Button'
import { SendArrowIcon } from '../components/Icons'
import { ScreenHeader } from '../components/ScreenHeader'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { shortPath } from '../format'
import { useBottomPadding } from '../hooks/useBottomPadding'
import { KeyBar, type KeyBarAction } from '../terminal/KeyBar'
import { TerminalView, type TerminalHandle } from '../terminal/TerminalView'
import { colors, mono, radius } from '../theme'

/** Um terminal do computador espelhado no celular. */
export function TerminalScreen({ sessionId, onBack }: { sessionId: string; onBack: () => void }) {
  const store = useRemoteStore()
  const insets = useSafeAreaInsets()
  const bottomPad = useBottomPadding(12, 8)
  const { terminals, connection } = useRemote()
  const info = terminals.find((t) => t.sessionId === sessionId) ?? null
  const online = connection === 'online'
  const terminal = useRef<TerminalHandle>(null)
  const size = useRef<{ cols: number; rows: number } | null>(null)
  const closed = useRef(false)
  const [exited, setExited] = useState(false)
  const ended = exited || (info ? !info.running : false)
  const [line, setLine] = useState('')

  // Anexa ao abrir e desanexa ao sair. A conexão reanexa sozinha se cair.
  useEffect(() => {
    const off = store.connection.on('message', (message) => {
      switch (message.type) {
        case 'term-history':
          if (message.sessionId === sessionId) terminal.current?.reset(message.buffer)
          break
        case 'term-data':
          if (message.sessionId === sessionId) terminal.current?.write(message.data)
          break
        case 'term-exit':
          if (message.sessionId === sessionId) {
            setExited(true)
            terminal.current?.note(message.code === null ? 'Processo encerrado.' : `Processo encerrado (código ${message.code}).`)
          }
          break
        default:
          break
      }
    })
    store.connection.send({ type: 'term-attach', sessionId })
    return () => {
      off()
      if (!closed.current) store.connection.send({ type: 'term-detach', sessionId })
    }
  }, [store, sessionId])

  // Ao reconectar, manda o tamanho de novo (o host pode ter outro valor).
  useEffect(() => {
    if (online && size.current) {
      store.connection.send({ type: 'term-resize', sessionId, ...size.current })
    }
  }, [online, store, sessionId])

  const sendInput = useCallback(
    (data: string) => {
      if (ended) return
      store.connection.send({ type: 'term-input', sessionId, data })
    },
    [store, sessionId, ended]
  )

  const onResize = useCallback(
    (cols: number, rows: number) => {
      if (size.current && size.current.cols === cols && size.current.rows === rows) return
      size.current = { cols, rows }
      store.connection.send({ type: 'term-resize', sessionId, cols, rows })
    },
    [store, sessionId]
  )

  const onKey = useCallback(
    (action: KeyBarAction) => {
      if (action.kind === 'arrow') terminal.current?.arrow(action.key)
      else sendInput(action.data)
    },
    [sendInput]
  )

  const sendLine = () => {
    if (!online || ended) return
    sendInput(`${line}\r`)
    setLine('')
  }

  const detach = () => {
    onBack()
  }

  const close = () => {
    Alert.alert('Encerrar terminal?', 'O processo será finalizado no computador.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Encerrar',
        style: 'destructive',
        onPress: () => {
          if (store.connection.send({ type: 'term-close', sessionId })) {
            closed.current = true
            onBack()
          } else {
            store.toast('Sem conexão com o computador.')
          }
        }
      }
    ])
  }

  const title = info ? info.command || info.target : 'Terminal'
  const subtitle = info ? `${shortPath(info.cwd)} · ${info.owner}` : undefined
  const canSend = online && !ended

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}
    >
      <ScreenHeader
        title={title}
        subtitle={subtitle}
        onBack={detach}
        right={
          <View style={styles.headerActions}>
            <Button small variant="danger" label="Encerrar" onPress={close} disabled={!canSend} />
          </View>
        }
      />
      {!online ? (
        <Pressable onPress={() => store.connection.retryNow()} style={styles.banner}>
          <Text style={styles.bannerText}>Sem conexão. A saída volta quando reconectar.</Text>
        </Pressable>
      ) : ended ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>Este terminal foi encerrado.</Text>
        </View>
      ) : null}
      <TerminalView ref={terminal} onInput={sendInput} onResize={onResize} />
      <KeyBar onKey={onKey} disabled={!canSend} />
      <View style={[styles.inputRow, { paddingBottom: bottomPad }]}>
        <TextInput
          value={line}
          onChangeText={setLine}
          placeholder="Digite um comando…"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={sendLine}
          editable={!ended}
          style={styles.input}
        />
        <Pressable
          onPress={sendLine}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Enviar comando"
          style={({ pressed }) => [styles.sendBtn, !canSend && styles.sendDisabled, pressed && canSend && styles.sendPressed]}
        >
          <SendArrowIcon size={17} color={canSend ? colors.accentText : colors.muted} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  headerActions: { flexDirection: 'row', gap: 6 },
  banner: {
    backgroundColor: colors.warningSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.warningBorder,
    paddingHorizontal: 14,
    paddingVertical: 7
  },
  bannerText: { color: colors.warning, fontSize: 12, fontWeight: '500' },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingTop: 8,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border
  },
  input: {
    flex: 1,
    height: 40,
    color: colors.text,
    backgroundColor: colors.bg,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: 14,
    fontFamily: mono,
    fontSize: 13.5
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accentDeep,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sendPressed: { opacity: 0.8 },
  sendDisabled: { backgroundColor: colors.surfaceAlt, opacity: 0.6 }
})
