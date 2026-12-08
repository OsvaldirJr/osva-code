import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { RemoteSessionSummary } from '../../../src/shared/remote'
import { Button } from '../components/Button'
import { MessageView } from '../components/MessageView'
import { ScreenHeader } from '../components/ScreenHeader'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import type { PendingStart } from '../connection/RemoteStore'
import { basename } from '../format'
import { colors } from '../theme'

/** Pastas que o computador já usa, da conversa mais recente para a mais antiga. */
function knownFolders(sessions: RemoteSessionSummary[]): string[] {
  const seen = new Set<string>()
  for (const session of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (session.folder) seen.add(session.folder)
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
          <MessageView message={{ kind: 'user', id: start.ref, content: start.text, images: 0 }} onPermission={() => {}} disabled />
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

  const cwdLabel = status?.cwd ? `Aberta no computador (${basename(status.cwd)})` : 'Aberta no computador'

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="Nova conversa" subtitle={online ? undefined : 'Sem conexão: envia ao conectar'} onBack={onBack} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Pasta</Text>
        <View style={styles.chips}>
          <Chip label={cwdLabel} active={folder === null} onPress={() => setFolder(null)} />
          {folders
            .filter((item) => item !== status?.cwd)
            .map((item) => (
              <Chip key={item} label={basename(item) || item} active={folder === item} onPress={() => setFolder(item)} />
            ))}
        </View>
        <Text style={styles.hint}>O agente é o mesmo da última conversa dessa pasta no computador.</Text>
      </ScrollView>
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="O que o agente deve fazer?"
          placeholderTextColor={colors.muted}
          multiline
          autoFocus
          style={styles.input}
        />
        <Button label="Enviar" onPress={send} disabled={!text.trim()} style={styles.sendButton} />
      </View>
    </KeyboardAvoidingView>
  )
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 12, gap: 10 },
  label: { color: colors.muted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.panel
  },
  chipActive: { borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 13 },
  chipTextActive: { color: colors.accent, fontWeight: '600' },
  hint: { color: colors.muted, fontSize: 12 },
  status: { color: colors.muted, fontSize: 13, textAlign: 'center' },
  statusError: { color: colors.danger },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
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
    maxHeight: 160,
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
  sendButton: { minWidth: 84 }
})
