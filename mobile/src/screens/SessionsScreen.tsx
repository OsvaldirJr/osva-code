import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import type { RemoteSessionSummary } from '../../../src/shared/remote'
import { Button } from '../components/Button'
import { useRemote } from '../connection/RemoteContext'
import { basename, relativeTime } from '../format'
import { colors } from '../theme'

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

function SessionRow({ session, now, active, onPress }: { session: RemoteSessionSummary; now: number; active: boolean; onPress: () => void }) {
  const folder = basename(session.folder)
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.rowTop}>
        <Text style={styles.title} numberOfLines={1}>
          {session.title || 'Sem título'}
        </Text>
        {session.running ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        <Text style={styles.time}>{relativeTime(session.updatedAt, now)}</Text>
      </View>
      <View style={styles.tags}>
        {active ? <Text style={[styles.tag, styles.tagActive]}>aberta no computador</Text> : null}
        <Text style={styles.tag}>{session.agentLabel}</Text>
        {folder ? (
          <Text style={styles.tag} numberOfLines={1}>
            {folder}
          </Text>
        ) : null}
        {session.awaitingPermission ? <Text style={[styles.tag, styles.tagWarn]}>aguardando aprovação</Text> : null}
      </View>
      {session.preview ? (
        <Text style={styles.preview} numberOfLines={2}>
          {session.preview}
        </Text>
      ) : null}
    </Pressable>
  )
}

export function SessionsScreen({
  onOpen,
  onNew
}: {
  onOpen: (session: RemoteSessionSummary) => void
  /** Conversa nova: o rascunho abre na hora, mesmo sem conexão. */
  onNew: () => void
}) {
  const { sessions, connection, status } = useRemote()
  const now = useNow(30_000)
  const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

  return (
    <FlatList
      style={styles.list}
      data={sorted}
      keyExtractor={(item) => item.id}
      contentContainerStyle={sorted.length === 0 ? styles.emptyWrap : styles.content}
      ListHeaderComponent={
        <View style={styles.header}>
          <Button label="+ Nova conversa" onPress={onNew} small />
        </View>
      }
      ItemSeparatorComponent={() => <View style={styles.sep} />}
      renderItem={({ item }) => (
        <SessionRow session={item} now={now} active={item.id === status?.activeConversationId} onPress={() => onOpen(item)} />
      )}
      ListEmptyComponent={
        <View style={styles.empty}>
          {connection === 'online' ? (
            <Text style={styles.emptyText}>Nenhuma sessão aberta no computador.</Text>
          ) : (
            <Text style={styles.emptyText}>As sessões aparecem quando o computador estiver online.</Text>
          )}
        </View>
      }
    />
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingVertical: 8 },
  content: { paddingVertical: 4 },
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 6 },
  pressed: { backgroundColor: colors.panel },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' },
  time: { color: colors.muted, fontSize: 12 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: {
    color: colors.muted,
    fontSize: 11,
    backgroundColor: colors.panel,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
    maxWidth: 180
  },
  tagActive: { color: colors.accent },
  tagWarn: { color: colors.warning, backgroundColor: 'rgba(251,191,36,0.12)' },
  preview: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 16 },
  emptyWrap: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyText: { color: colors.muted, fontSize: 14, textAlign: 'center' }
})
