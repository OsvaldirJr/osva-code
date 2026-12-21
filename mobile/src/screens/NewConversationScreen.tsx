import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { RemoteSessionSummary } from '../../../src/shared/remote'
import { Button } from '../components/Button'
import { FolderIcon, SendArrowIcon } from '../components/Icons'
import { MessageView } from '../components/MessageView'
import { ScreenHeader } from '../components/ScreenHeader'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import type { PendingStart } from '../connection/RemoteStore'
import { basename, projectFolder } from '../format'
import { useBottomPadding } from '../hooks/useBottomPadding'
import { colors, radius } from '../theme'

/** Pastas que o computador já usa, da conversa mais recente para a mais antiga. */
function knownFolders(sessions: RemoteSessionSummary[]): string[] {
  const seen = new Set<string>()
  for (const session of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (session.folder) seen.add(projectFolder(session.folder))
  }
  return [...seen]
}

function statusText(start: PendingStart, online: boolean): string {
  if (start.status === 'failed') return start.error ?? 'O computador não criou a conversa.'
  if (start.status === 'queued' || !online) return 'Sem conexão. A mensagem sai sozinha quando o computador conectar.'
  return 'Criando a conversa no computador…'
}

/**
 * Conversa nova: o rascunho nasce no celular, sem esperar o computador. Ao enviar, pasta e
 * mensagem vão num pedido só; quando o computador confirma, a tela vira a conversa de verdade.
 */
export function NewConversationScreen({
  onBack,
  onStarted
}: {
  onBack: () => void
  onStarted: (session: RemoteSessionSummary, firstMessage: string) => void
}) {
  const store = useRemoteStore()
  const insets = useSafeAreaInsets()
  const composerBottom = useBottomPadding(14, 10)
  const { sessions, status, connection, starts } = useRemote()
  const online = connection === 'online'
  const [text, setText] = useState('')
  /** null = a pasta da conversa aberta no computador. */
  const [folder, setFolder] = useState<string | null>(null)
  const [ref, setRef] = useState<string | null>(null)
  const start = ref ? (starts.find((item) => item.ref === ref) ?? null) : null
  const folders = knownFolders(sessions)

  // o computador confirmou: abre a conversa criada
  useEffect(() => {
    if (!start?.conversationId) return
    const created = sessions.find((item) => item.id === start.conversationId)
    onStarted(
      created ?? {
        id: start.conversationId,
        title: start.text.slice(0, 60),
        folder: start.folder ?? status?.cwd ?? null,
        agentLabel: '',
        updatedAt: Date.now(),
        running: true,
        awaitingPermission: false,
        preview: start.text
      },
      start.text
    )
    store.dismissStart(start.ref)
  }, [start, sessions, status, onStarted, store])

  const send = () => {
    const value = text.trim()
    if (!value) return
    setRef(store.startConversation(value, folder))
  }

  const cancel = () => {
    if (ref) store.dismissStart(ref)
    onBack()
  }

  // depois de enviar: mostra a mensagem e o andamento
  if (start) {
    const failed = start.status === 'failed'
    return (
      <View style={styles.flex}>
        <ScreenHeader title="Nova conversa" subtitle={basename(start.folder ?? status?.cwd ?? null) || undefined} onBack={cancel} />
        <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
          <MessageView item={{ kind: 'user', id: start.ref, content: start.text, images: 0 }} onPermission={() => {}} disabled />
          <Text style={[styles.status, failed && styles.statusError]}>{statusText(start, online)}</Text>
          {failed ? (
            <View style={styles.actions}>
              <Button label="Tentar de novo" onPress={() => store.retryStart(start.ref)} small />
              <Button
                label="Editar"
                variant="secondary"
                onPress={() => {
                  setText(start.text)
                  store.dismissStart(start.ref)
                  setRef(null)
                }}
                small
              />
            </View>
          ) : null}
        </ScrollView>
      </View>
    )
  }

  const cwdLabel = status?.cwd ? `Aberta no PC (${basename(status.cwd)})` : 'Aberta no PC'
  const canSend = text.trim().length > 0

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}
    >
      <ScreenHeader title="Nova conversa" subtitle={online ? 'Escolha a pasta do projeto' : 'Sem conexão: envia ao conectar'} onBack={onBack} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <View style={styles.cardTitleRow}>
            <FolderIcon size={15} color={colors.accent} />
            <Text style={styles.label}>Pasta do projeto</Text>
          </View>
          <View style={styles.chips}>
            <Chip label={cwdLabel} active={folder === null} onPress={() => setFolder(null)} />
            {folders
              .filter((item) => item !== (status?.cwd ? projectFolder(status.cwd) : null))
              .map((item) => (
                <Chip key={item} label={basename(item) || item} active={folder === item} onPress={() => setFolder(item)} />
              ))}
          </View>
          <Text style={styles.hint}>O agente será o mesmo usado na última conversa dessa pasta no computador.</Text>
        </View>
      </ScrollView>

      <View style={[styles.composerOuter, { paddingBottom: composerBottom }]}>
        <View style={styles.composerPill}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="O que o agente deve fazer?"
            placeholderTextColor={colors.muted}
            multiline
            autoFocus
            style={styles.input}
          />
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
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.chipPressed]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 12 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 14,
    gap: 12
  },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { color: colors.text, fontSize: 13.5, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceAlt
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder
  },
  chipPressed: { opacity: 0.78 },
  chipText: { color: colors.textSoft, fontSize: 13, fontWeight: '500' },
  chipTextActive: { color: colors.accent, fontWeight: '600' },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  status: { color: colors.muted, fontSize: 13.5, textAlign: 'center', marginTop: 8 },
  statusError: { color: colors.danger },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 6 },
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
  input: {
    flex: 1,
    minHeight: 36,
    maxHeight: 148,
    color: colors.text,
    paddingTop: Platform.OS === 'ios' ? 8 : 6,
    paddingBottom: Platform.OS === 'ios' ? 8 : 6,
    fontSize: 15,
    lineHeight: 21
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sendBtnActive: { backgroundColor: colors.accentDeep },
  sendBtnIdle: { backgroundColor: colors.surfaceAlt },
  circlePressed: { opacity: 0.78, transform: [{ scale: 0.96 }] }
})
