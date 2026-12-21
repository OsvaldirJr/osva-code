import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { RemoteMessage, RemotePermissionDecision, RemoteSessionSummary } from '../../../src/shared/remote'
import { BrandLogo } from '../components/BrandLogo'
import { ChevronIcon, FolderIcon, SendIcon, StopIcon } from '../components/Icons'
import { MessageView } from '../components/MessageView'
import { ScreenHeader } from '../components/ScreenHeader'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { basename } from '../format'
import { useTheme } from '../theme/ThemeContext'

const BOTTOM_SLACK = 64

export function ConversationScreen({ session, onBack }: { session: RemoteSessionSummary; onBack: () => void }) {
  const store = useRemoteStore()
  const { palette } = useTheme()
  const insets = useSafeAreaInsets()
  const { conversation: current, sessions, connection } = useRemote()
  const conversation = current?.id === session.id ? current : null
  const summary = sessions.find((s) => s.id === session.id) ?? session
  const running = conversation?.running ?? summary.running
  const online = connection === 'online'
  const [text, setText] = useState('')
  const [focused, setFocused] = useState(false)
  const [showScrollDown, setShowScrollDown] = useState(false)
  const list = useRef<FlatList<RemoteMessage>>(null)
  const atBottom = useRef(true)

  useEffect(() => {
    store.connection.send({ type: 'subscribe', conversationId: session.id })
    return () => {
      store.connection.send({ type: 'subscribe', conversationId: null })
      store.clearConversation()
    }
  }, [store, session.id])

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
    const nearBottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - BOTTOM_SLACK
    atBottom.current = nearBottom
    setShowScrollDown(!nearBottom && contentSize.height > layoutMeasurement.height + 80)
  }, [])

  const keepAtBottom = useCallback(() => {
    if (atBottom.current) list.current?.scrollToEnd({ animated: false })
  }, [])

  const scrollToBottom = useCallback(() => {
    atBottom.current = true
    setShowScrollDown(false)
    list.current?.scrollToEnd({ animated: true })
  }, [])

  const onPermission = useCallback(
    (permissionId: string, decision: RemotePermissionDecision) => {
      if (!store.connection.send({ type: 'permission', permissionId, decision })) store.toast('Sem conexão com o computador.')
    },
    [store]
  )

  const send = () => {
    const value = text.trim()
    if (!value || running) return
    if (store.connection.send({ type: 'prompt', conversationId: session.id, text: value })) {
      setText('')
      atBottom.current = true
      setShowScrollDown(false)
    } else {
      store.toast('Sem conexão com o computador.')
    }
  }

  const stop = () => {
    if (!store.connection.send({ type: 'abort', conversationId: session.id })) store.toast('Sem conexão com o computador.')
  }

  const folderName = basename(summary.folder)
  const subtitle = [summary.agentLabel, folderName].filter(Boolean).join(' · ')
  const canSend = online && Boolean(text.trim())

  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader
        title={conversation?.title || summary.title || 'Conversa'}
        subtitle={subtitle}
        onBack={onBack}
        right={
          running ? (
            <View style={[styles.runningBadge, { backgroundColor: palette.accentSoft, borderColor: palette.accentBorder }]}>
              <ActivityIndicator size="small" color={palette.accent} />
            </View>
          ) : null
        }
      />

      <View style={styles.flex}>
        {conversation ? (
          <FlatList
            ref={list}
            style={styles.flex}
            contentContainerStyle={
              conversation.messages.length === 0 ? styles.emptyContainer : styles.content
            }
            data={conversation.messages}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => <MessageView message={item} onPermission={onPermission} disabled={!online} />}
            onScroll={onScroll}
            scrollEventThrottle={64}
            onContentSizeChange={keepAtBottom}
            onLayout={keepAtBottom}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              conversation.truncated > 0 ? (
                <View style={[styles.truncatedPill, { backgroundColor: palette.panel, borderColor: palette.border }]}>
                  <Text style={[styles.truncated, { color: palette.muted }]}>
                    {conversation.truncated === 1
                      ? '1 mensagem antiga oculta'
                      : `${conversation.truncated} mensagens antigas ocultas`}
                  </Text>
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <View style={styles.emptyHero}>
                <BrandLogo size={54} />
                <Text style={[styles.emptyTitle, { color: palette.text }]}>
                  {conversation.title || summary.title || 'Nova conversa'}
                </Text>
                <View style={styles.emptyPills}>
                  {folderName ? (
                    <View style={[styles.emptyPill, { backgroundColor: palette.panel, borderColor: palette.border }]}>
                      <FolderIcon color={palette.accent} size={13} />
                      <Text style={[styles.emptyPillText, { color: palette.textSoft }]}>{folderName}</Text>
                    </View>
                  ) : null}
                  <View style={[styles.emptyPill, { backgroundColor: palette.panel, borderColor: palette.border }]}>
                    <Text style={[styles.emptyPillText, { color: palette.muted }]}>{summary.agentLabel}</Text>
                  </View>
                </View>
                <Text style={[styles.emptySub, { color: palette.muted }]}>
                  Envie uma mensagem abaixo para começar neste projeto.
                </Text>
              </View>
            }
          />
        ) : (
          <View style={[styles.flex, styles.loading]}>
            {online ? (
              <ActivityIndicator color={palette.accent} />
            ) : (
              <Text style={[styles.waiting, { color: palette.muted }]}>Aguardando conexão…</Text>
            )}
          </View>
        )}

        {showScrollDown ? (
          <Pressable
            onPress={scrollToBottom}
            style={[
              styles.scrollDown,
              {
                backgroundColor: palette.popover,
                borderColor: palette.borderStrong
              }
            ]}
            accessibilityLabel="Ir para o final da conversa"
          >
            <ChevronIcon color={palette.text} size={16} direction="down" />
          </Pressable>
        ) : null}
      </View>

      <View
        style={[
          styles.composerWrap,
          {
            backgroundColor: palette.bg,
            borderTopColor: palette.border,
            paddingBottom: Math.max(insets.bottom, 10)
          }
        ]}
      >
        <View
          style={[
            styles.composerPill,
            {
              backgroundColor: palette.panelAlt,
              borderColor: focused ? palette.accentBorder : palette.borderStrong
            }
          ]}
        >
          <TextInput
            value={text}
            onChangeText={setText}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={running ? 'Gerando resposta…' : 'Escreva uma mensagem…'}
            placeholderTextColor={palette.muted}
            multiline
            editable={!running}
            style={[styles.input, { color: palette.text }, running && styles.inputOff]}
          />
          {running ? (
            <Pressable
              onPress={stop}
              disabled={!online}
              style={({ pressed }) => [
                styles.circleBtn,
                { backgroundColor: palette.dangerBg, borderColor: palette.dangerBorder, borderWidth: 1 },
                (!online || pressed) && { opacity: !online ? 0.45 : 0.75 }
              ]}
              accessibilityRole="button"
              accessibilityLabel="Parar"
            >
              <StopIcon color={palette.danger} size={14} />
            </Pressable>
          ) : (
            <Pressable
              onPress={send}
              disabled={!canSend}
              style={({ pressed }) => [
                styles.circleBtn,
                {
                  backgroundColor: canSend ? palette.accentDeep : palette.panelRaised2,
                  opacity: pressed && canSend ? 0.8 : 1
                }
              ]}
              accessibilityRole="button"
              accessibilityLabel="Enviar"
            >
              <SendIcon color={canSend ? palette.onAccent : palette.muted} size={16} />
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 20 },
  emptyContainer: { flexGrow: 1, paddingHorizontal: 24 },
  loading: { alignItems: 'center', justifyContent: 'center' },
  waiting: { fontSize: 14 },
  runningBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center'
  },
  truncatedPill: {
    alignSelf: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 12
  },
  truncated: { fontSize: 12 },
  emptyHero: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12
  },
  emptyTitle: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3, textAlign: 'center' },
  emptyPills: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  emptyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth
  },
  emptyPillText: { fontSize: 12.5, fontWeight: '500' },
  emptySub: { fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 270, marginTop: 2 },
  scrollDown: {
    position: 'absolute',
    right: 16,
    bottom: 14,
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 6
  },
  composerWrap: {
    paddingHorizontal: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth
  },
  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    borderRadius: 22,
    borderWidth: 1,
    paddingLeft: 16,
    paddingRight: 7,
    paddingVertical: 6
  },
  input: {
    flex: 1,
    minHeight: 36,
    maxHeight: 132,
    paddingTop: Platform.OS === 'ios' ? 8 : 6,
    paddingBottom: Platform.OS === 'ios' ? 8 : 6,
    fontSize: 15.5,
    lineHeight: 21
  },
  inputOff: { opacity: 0.55 },
  circleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
