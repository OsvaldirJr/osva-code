import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { RemoteMessage, RemotePermissionDecision, RemoteSessionSummary } from '../../../src/shared/remote'
import { Button } from '../components/Button'
import { MessageView } from '../components/MessageView'
import { ScreenHeader } from '../components/ScreenHeader'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { basename } from '../format'
import { colors } from '../theme'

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
  const { conversation: current, sessions, connection } = useRemote()
  const conversation = current?.id === session.id ? current : null
  const summary = sessions.find((s) => s.id === session.id) ?? session
  const running = conversation?.running ?? summary.running
  const online = connection === 'online'
  const [text, setText] = useState('')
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

  const subtitle = [summary.agentLabel, basename(summary.folder)].filter(Boolean).join(' · ')

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader
        title={conversation?.title || summary.title || 'Conversa'}
        subtitle={subtitle}
        onBack={onBack}
        right={running ? <ActivityIndicator color={colors.accent} style={styles.headerSpinner} /> : null}
      />
      {conversation ? (
        <FlatList
          ref={list}
          style={styles.flex}
          contentContainerStyle={styles.content}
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
              <Text style={styles.truncated}>
                {conversation.truncated === 1 ? '1 mensagem antiga oculta' : `${conversation.truncated} mensagens antigas ocultas`}
              </Text>
            ) : undefined
          }
          ListEmptyComponent={<Text style={styles.empty}>Nenhuma mensagem ainda.</Text>}
        />
      ) : firstMessage ? (
        <View style={[styles.flex, styles.content]}>
          <MessageView message={{ kind: 'user', id: 'first', content: firstMessage, images: 0 }} onPermission={onPermission} disabled />
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <View style={[styles.flex, styles.loading]}>
          {online ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.empty}>Aguardando conexão…</Text>}
        </View>
      )}
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={running ? 'Gerando resposta…' : 'Mensagem'}
          placeholderTextColor={colors.muted}
          multiline
          editable={!running}
          style={[styles.input, running && styles.inputOff]}
        />
        {running ? (
          <Button label="Parar" variant="danger" onPress={stop} disabled={!online} style={styles.sendButton} />
        ) : (
          <Button label="Enviar" onPress={send} disabled={!online || !text.trim()} style={styles.sendButton} />
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 12, paddingBottom: 16 },
  loading: { alignItems: 'center', justifyContent: 'center' },
  headerSpinner: { marginRight: 8 },
  truncated: { color: colors.muted, fontSize: 12, textAlign: 'center', marginBottom: 8 },
  empty: { color: colors.muted, fontSize: 14, textAlign: 'center', marginTop: 24 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingTop: 8,
    backgroundColor: colors.panel,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    color: colors.text,
    backgroundColor: colors.bg,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 11,
    fontSize: 15
  },
  inputOff: { opacity: 0.6 },
  sendButton: { minWidth: 84 }
})
