import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { RemoteAudio, RemotePermissionDecision, RemoteSessionSummary } from '../../../src/shared/remote'
import { REMOTE_MAX_IMAGES } from '../../../src/shared/remote'
import { CloseIcon, MicIcon, PlusIcon, SendArrowIcon, StopSquareIcon } from '../components/Icons'
import { MAX_RECORDING_SECONDS, pickImages, useVoiceRecorder, type DraftImage } from '../media/attachments'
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

/** Perto do fim (px): mensagem nova rola junto; mais acima, a leitura fica parada. */
const BOTTOM_SLACK = 48
/** Sem resposta do computador depois disso, o aviso de transcrição some. */
const TRANSCRIBE_NOTICE_MS = 5 * 60_000

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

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
  const [images, setImages] = useState<DraftImage[]>([])
  const [picking, setPicking] = useState(false)
  /** Áudio enviado e o computador ainda transcrevendo (até a conversa começar a responder). */
  const [transcribing, setTranscribing] = useState(false)
  const recorder = useVoiceRecorder()
  const recording = recorder.status !== 'idle'
  const list = useRef<FlatList<MobileChatItem>>(null)

  useEffect(() => {
    store.connection.send({ type: 'subscribe', conversationId: session.id, views: true })
    return () => {
      store.connection.send({ type: 'subscribe', conversationId: null })
      store.clearConversation()
    }
  }, [store, session.id])

  const items = useMemo(
    () => (conversation ? groupMobileChatItems(conversation.messages) : []),
    [conversation]
  )
  // Lista invertida (padrão de chat): o deslocamento 0 é o fim da conversa, então ela abre na
  // última mensagem e a resposta crescendo fica sempre à vista. O scrollToEnd da lista normal
  // calculava o fim com alturas estimadas e parava no meio em conversas longas.
  const reversed = useMemo(() => [...items].reverse(), [items])
  const waiting = conversation ? isWaitingForModel(conversation.messages, running) : false

  const toBottom = useCallback(() => {
    list.current?.scrollToOffset({ offset: 0, animated: true })
  }, [])

  // a conversa começou a responder: a transcrição terminou
  useEffect(() => {
    if (running) setTranscribing(false)
  }, [running])
  useEffect(() => {
    if (!transcribing) return
    const timer = setTimeout(() => setTranscribing(false), TRANSCRIBE_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [transcribing])

  const onPermission = useCallback(
    (permissionId: string, decision: RemotePermissionDecision) => {
      if (!store.connection.send({ type: 'permission', permissionId, decision })) store.toast('Sem conexão com o computador.')
    },
    [store]
  )

  const sendPrompt = (audio?: RemoteAudio): boolean => {
    const value = text.trim()
    if ((!value && images.length === 0 && !audio) || running) return false
    const sent = store.connection.send({
      type: 'prompt',
      conversationId: session.id,
      text: value,
      ...(images.length > 0 ? { images: images.map(({ mime, data }) => ({ mime, data })) } : {}),
      ...(audio ? { audio } : {})
    })
    if (!sent) {
      store.toast('Sem conexão com o computador.')
      return false
    }
    setText('')
    setImages([])
    if (audio) setTranscribing(true)
    toBottom()
    return true
  }

  const send = () => {
    sendPrompt()
  }

  const addImages = async (source: 'library' | 'camera') => {
    setPicking(true)
    try {
      const result = await pickImages(source, REMOTE_MAX_IMAGES - images.length)
      if ('error' in result) store.toast(result.error)
      else if (result.images.length > 0) setImages((current) => [...current, ...result.images].slice(0, REMOTE_MAX_IMAGES))
    } catch (err) {
      store.toast(`Não deu para abrir as fotos: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setPicking(false)
    }
  }

  const chooseImageSource = () => {
    Alert.alert('Anexar foto', undefined, [
      { text: 'Galeria', onPress: () => void addImages('library') },
      { text: 'Câmera', onPress: () => void addImages('camera') },
      { text: 'Cancelar', style: 'cancel' }
    ])
  }

  const startRecording = async () => {
    const error = await recorder.start()
    if (error) store.toast(error)
  }

  const sendRecording = async () => {
    const result = await recorder.finish()
    if (!result) {
      store.toast('Áudio curto demais.')
      return
    }
    if ('error' in result) {
      store.toast(result.error)
      return
    }
    sendPrompt(result)
  }
  const sendRecordingRef = useRef(sendRecording)
  sendRecordingRef.current = sendRecording

  // limite de duração: envia sozinho o que já foi gravado
  useEffect(() => {
    if (recorder.status === 'recording' && recorder.seconds >= MAX_RECORDING_SECONDS) void sendRecordingRef.current()
  }, [recorder.status, recorder.seconds])

  const stop = () => {
    if (!store.connection.send({ type: 'abort', conversationId: session.id })) store.toast('Sem conexão com o computador.')
  }

  const hasDraft = text.trim().length > 0 || images.length > 0
  const canSend = online && hasDraft && !running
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
          data={reversed}
          inverted
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <MessageView item={item} onPermission={onPermission} disabled={!online} />}
          // perto do fim, mensagem nova rola junto; lendo mais acima, a tela não pula
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: BOTTOM_SLACK }}
          keyboardShouldPersistTaps="handled"
          // invertida: o cabeçalho fica embaixo (perto da última mensagem) e o rodapé em cima
          ListHeaderComponent={
            waiting || transcribing ? (
              <View>
                {transcribing && !running ? (
                  <Text style={styles.transcribing}>
                    Áudio enviado. O computador está transcrevendo (na primeira vez ele baixa o modelo de voz)…
                  </Text>
                ) : null}
                {waiting ? <ThinkingRow /> : null}
              </View>
            ) : undefined
          }
          ListFooterComponent={
            conversation.truncated > 0 ? (
              <View style={styles.truncatedWrap}>
                <Text style={styles.truncated}>
                  {conversation.truncated === 1 ? '1 mensagem antiga oculta' : `${conversation.truncated} mensagens antigas ocultas`}
                </Text>
              </View>
            ) : undefined
          }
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
        {images.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
            {images.map((image) => (
              <View key={image.id} style={styles.thumbWrap}>
                <Image source={{ uri: image.uri }} style={styles.thumb} />
                <Pressable
                  onPress={() => setImages((current) => current.filter((item) => item.id !== image.id))}
                  accessibilityRole="button"
                  accessibilityLabel="Remover foto"
                  hitSlop={8}
                  style={styles.thumbRemove}
                >
                  <CloseIcon size={11} color={colors.text} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <View style={[styles.composerPill, running && styles.composerPillRunning, recording && styles.composerPillRecording]}>
          {recording ? (
            <>
              <Pressable
                onPress={() => void recorder.cancel()}
                accessibilityRole="button"
                accessibilityLabel="Descartar gravação"
                style={({ pressed }) => [styles.circleBtn, styles.sendBtnIdle, pressed && styles.circlePressed]}
              >
                <CloseIcon size={15} color={colors.muted} />
              </Pressable>
              <View style={styles.recordingInfo}>
                <View style={styles.recordingDot} />
                <Text style={styles.recordingText}>
                  {recorder.status === 'preparing' ? 'Preparando o microfone…' : `Gravando ${clock(recorder.seconds)}`}
                </Text>
              </View>
            </>
          ) : (
            <>
              <Pressable
                onPress={chooseImageSource}
                disabled={running || picking || images.length >= REMOTE_MAX_IMAGES}
                accessibilityRole="button"
                accessibilityLabel="Anexar foto"
                style={({ pressed }) => [
                  styles.circleBtn,
                  styles.attachBtn,
                  pressed && styles.circlePressed,
                  (running || images.length >= REMOTE_MAX_IMAGES) && styles.circleDisabled
                ]}
              >
                {picking ? <ActivityIndicator size="small" color={colors.muted} /> : <PlusIcon size={16} color={colors.muted} />}
              </Pressable>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={running ? 'Agente respondendo…' : 'Mensagem para o agente…'}
                placeholderTextColor={colors.muted}
                multiline
                editable={!running}
                style={[styles.input, running && styles.inputOff]}
              />
            </>
          )}
          {recording ? (
            <Pressable
              onPress={() => void sendRecording()}
              disabled={recorder.status !== 'recording' || !online}
              accessibilityRole="button"
              accessibilityLabel="Enviar áudio"
              style={({ pressed }) => [styles.circleBtn, styles.sendBtnActive, pressed && styles.circlePressed]}
            >
              <SendArrowIcon size={18} color={colors.accentText} />
            </Pressable>
          ) : !running && !hasDraft ? (
            <Pressable
              onPress={() => void startRecording()}
              disabled={!online}
              accessibilityRole="button"
              accessibilityLabel="Gravar áudio"
              style={({ pressed }) => [
                styles.circleBtn,
                styles.sendBtnIdle,
                pressed && styles.circlePressed,
                !online && styles.circleDisabled
              ]}
            >
              <MicIcon size={18} color={colors.text} />
            </Pressable>
          ) : running ? (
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
    paddingLeft: 6,
    paddingRight: 6,
    paddingVertical: 6
  },
  composerPillRunning: {
    borderColor: colors.accentBorder
  },
  composerPillRecording: {
    borderColor: colors.dangerBorder
  },
  attachBtn: {
    backgroundColor: 'transparent'
  },
  recordingInfo: {
    flex: 1,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6
  },
  recordingDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.danger },
  recordingText: { color: colors.text, fontSize: 15, fontVariant: ['tabular-nums'] },
  thumbs: { gap: 8, paddingBottom: 8, paddingHorizontal: 2 },
  thumbWrap: { width: 64, height: 64 },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border
  },
  thumbRemove: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.62)'
  },
  transcribing: {
    color: colors.muted,
    fontSize: 12.5,
    textAlign: 'center',
    marginVertical: 8,
    paddingHorizontal: 12
  },
  input: {
    flex: 1,
    paddingHorizontal: 4,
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
