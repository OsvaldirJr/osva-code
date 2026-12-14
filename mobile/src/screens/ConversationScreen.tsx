import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import type { RemotePermissionDecision, RemoteSessionSummary } from '../../../src/shared/remote'
import { SendArrowIcon, StopSquareIcon } from '../components/Icons'
import { MessageView } from '../components/MessageView'
import { ScreenHeader } from '../components/ScreenHeader'
import {
  ThinkingRow,
  groupMobileChatItems,
  isWaitingForModel,
  type MobileChatItem
} from '../components/ToolActivityGroup'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { basename } from '../format'
import { useBottomPadding } from '../hooks/useBottomPadding'
import { colors, radius } from '../theme'

const BOTTOM_SLACK = 48

export function ConversationScreen({
  session,
  onBack,
  firstMessage
}: {
  session: RemoteSessionSummary
  onBack: () => void
  /** Conversa recém-criada pelo celular: mostra a mensagem enquanto o computador não manda o conteúdo. */
  firstMessage?: string
}) {
  const store = useRemoteStore()
  const insets = useSafeAreaInsets()
  const composerBottom = useBottomPadding(14, 10)
  const { conversation: current, sessions, connection } = useRemote()
  const conversation = current?.id === session.id ? current : null
  const summary = sessions.find((s) => s.id === session.id) ?? session
  const running = conversation?.running ?? summary.running
  const online = connection === 'online'
  const [text, setText] = useState('')
  const list = useRef<FlatList<MobileChatItem>>(null)
  const atBottom = useRef(true)

  useEffect(() => {
    store.connection.send({ type: 'subscribe', conversationId: session.id })
    return () => {
      store.connection.send({ type: 'subscribe', conversationId: null })
      store.clearConversation()
    }
  }, [store, session.id])

  const items = useMemo(
    () => (conversation ? groupMobileChatItems(conversation.messages) : []),
    [conversation]
  )
  const waiting = conversation ? isWaitingForModel(conversation.messages, running) : false

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
    atBottom.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - BOTTOM_SLACK
  }, [])

  const keepAtBottom = useCallback(() => {
    if (atBottom.current) list.current?.scrollToEnd({ animated: false })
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
    } else {
      store.toast('Sem conexão com o computador.')
    }
  }

  const stop = () => {
    if (!store.connection.send({ type: 'abort', conversationId: session.id })) store.toast('Sem conexão com o computador.')
  }

  const canSend = online && text.trim().length > 0 && !running
  const subtitle = [summary.agentLabel, basename(summary.folder)].filter(Boolean).join(' · ')

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}
    >
      <ScreenHeader
        title={conversation?.title || summary.title || 'Conversa'}
        subtitle={subtitle}
        onBack={onBack}
        right={
          running ? (
            <View style={styles.livePill}>
              <ActivityIndicator size="small" color={colors.accent} style={styles.liveSpinner} />
              <Text style={styles.liveText}>Ativo</Text>
            </View>
          ) : null
        }
      />

      {!online ? (
        <Pressable onPress={() => store.connection.retryNow()} style={styles.offlineBanner}>
          <View style={styles.offlineDot} />
          <Text style={styles.offlineText}>Sem conexão com o computador · Toque para reconectar</Text>
        </Pressable>
      ) : null}

      {conversation ? (
        <FlatList
          ref={list}
          style={styles.flex}
          contentContainerStyle={styles.content}
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <MessageView item={item} onPermission={onPermission} disabled={!online} />}
          onScroll={onScroll}
          scrollEventThrottle={64}
          onContentSizeChange={keepAtBottom}
          onLayout={keepAtBottom}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            conversation.truncated > 0 ? (
              <View style={styles.truncatedWrap}>
                <Text style={styles.truncated}>
                  {conversation.truncated === 1 ? '1 mensagem antiga oculta' : `${conversation.truncated} mensagens antigas ocultas`}
                </Text>
              </View>
            ) : undefined
          }
          ListFooterComponent={waiting ? <ThinkingRow /> : undefined}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyTitle}>Conversa pronta</Text>
              <Text style={styles.empty}>Envie uma mensagem para começar com o agente.</Text>
            </View>
          }
        />
      ) : firstMessage ? (
        <View style={[styles.flex, styles.content]}>
          <MessageView item={{ kind: 'user', id: 'first', content: firstMessage, images: 0 }} onPermission={onPermission} disabled />
          <ThinkingRow />
        </View>
      ) : (
        <View style={[styles.flex, styles.loading]}>
          {online ? (
            <>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.loadingText}>Carregando conversa…</Text>
            </>
          ) : (
            <Text style={styles.empty}>Aguardando conexão com o computador…</Text>
          )}
        </View>
      )}

      <View style={[styles.composerOuter, { paddingBottom: composerBottom }]}>
        <View style={[styles.composerPill, running && styles.composerPillRunning]}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={running ? 'Agente respondendo…' : 'Mensagem para o agente…'}
            placeholderTextColor={colors.muted}
            multiline
            editable={!running}
            style={[styles.input, running && styles.inputOff]}
          />
          {running ? (
            <Pressable
              onPress={stop}
              disabled={!online}
              accessibilityRole="button"
              accessibilityLabel="Parar resposta"
              style={({ pressed }) => [
                styles.circleBtn,
                styles.stopBtn,
                pressed && styles.circlePressed,
                !online && styles.circleDisabled
              ]}
            >
              <StopSquareIcon size={15} color={colors.danger} />
            </Pressable>
          ) : (
            <Pressable
              onPress={send}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel="Enviar mensagem"
              style={({ pressed }) => [
                styles.circleBtn,
                canSend ? styles.sendBtnActive : styles.sendBtnIdle,
                pressed && canSend && styles.circlePressed
              ]}
            >
              <SendArrowIcon size={18} color={canSend ? colors.accentText : colors.muted} />
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 20 },
  loading: { alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { color: colors.muted, fontSize: 13.5 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginRight: 4
  },
  liveSpinner: { transform: [{ scale: 0.7 }], width: 14, height: 14 },
  liveText: { color: colors.accent, fontSize: 11.5, fontWeight: '600' },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.dangerBorder,
    paddingHorizontal: 14,
    paddingVertical: 7
  },
  offlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.danger },
  offlineText: { color: colors.danger, fontSize: 12, fontWeight: '500' },
  truncatedWrap: {
    alignItems: 'center',
    marginBottom: 10
  },
  truncated: {
    color: colors.muted,
    fontSize: 11.5,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 4,
    overflow: 'hidden'
  },
  emptyWrap: { alignItems: 'center', marginTop: 48, gap: 6, paddingHorizontal: 24 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  empty: { color: colors.muted, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  composerOuter: {
    paddingHorizontal: 12,
    paddingTop: 10,
    backgroundColor: colors.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border
  },
  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6
  },
  composerPillRunning: {
    borderColor: colors.accentBorder
  },
  input: {
    flex: 1,
    minHeight: 36,
    maxHeight: 132,
    color: colors.text,
    paddingTop: Platform.OS === 'ios' ? 8 : 6,
    paddingBottom: Platform.OS === 'ios' ? 8 : 6,
    fontSize: 15,
    lineHeight: 21
  },
  inputOff: { opacity: 0.55 },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sendBtnActive: {
    backgroundColor: colors.accentDeep
  },
  sendBtnIdle: {
    backgroundColor: colors.surfaceAlt
  },
  stopBtn: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder
  },
  circlePressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
  circleDisabled: { opacity: 0.4 }
})
