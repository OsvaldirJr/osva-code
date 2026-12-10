import { useEffect, useRef, useState } from 'react'
import { Dimensions, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import type { RemoteTerminalInfo } from '../../../src/shared/remote'
import { Button } from '../components/Button'
import { TerminalIcon } from '../components/Icons'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { newRef, shortPath } from '../format'
import { TERMINAL_FONT_SIZE } from '../terminal/xtermHtml'
import { colors, mono, radius } from '../theme'

const OPEN_TIMEOUT_MS = 10_000

/** Tamanho aproximado antes da WebView medir; o term-resize corrige depois. */
function estimateSize(): { cols: number; rows: number } {
  const { width, height } = Dimensions.get('window')
  const charWidth = TERMINAL_FONT_SIZE * 0.6
  const lineHeight = TERMINAL_FONT_SIZE * 1.2
  return {
    cols: Math.max(20, Math.floor((width - 12) / charWidth)),
    rows: Math.max(8, Math.floor((height * 0.5) / lineHeight))
  }
}

function TerminalRow({ item, onPress }: { item: RemoteTerminalInfo; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}>
      <View style={styles.rowTop}>
        <View style={[styles.dot, { backgroundColor: item.running ? colors.online : colors.muted }]} />
        <Text style={styles.title} numberOfLines={1}>
          {item.command || item.target}
        </Text>
        <View style={styles.ownerPill}>
          <Text style={styles.owner} numberOfLines={1}>
            {item.owner}
          </Text>
        </View>
      </View>
      <Text style={styles.cwd} numberOfLines={1} ellipsizeMode="head">
        {shortPath(item.cwd)}
      </Text>
      {!item.running ? <Text style={styles.ended}>Encerrado</Text> : null}
    </Pressable>
  )
}

export function TerminalsScreen({ onOpen }: { onOpen: (sessionId: string) => void }) {
  const store = useRemoteStore()
  const { terminals, connection, status } = useRemote()
  const [opening, setOpening] = useState<string | null>(null)
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const online = connection === 'online'

  // Espera o 'term-opened' (ou um 'error') com o mesmo ref.
  useEffect(() => {
    if (!opening) return
    const off = store.connection.on('message', (message) => {
      if (message.type === 'term-opened' && message.ref === opening) {
        setOpening(null)
        onOpen(message.session.sessionId)
      } else if (message.type === 'error' && message.ref === opening) {
        setOpening(null)
      }
    })
    timeout.current = setTimeout(() => {
      setOpening(null)
      store.toast('O computador não abriu o shell a tempo.')
    }, OPEN_TIMEOUT_MS)
    return () => {
      off()
      if (timeout.current) clearTimeout(timeout.current)
    }
  }, [opening, onOpen, store])

  useEffect(() => {
    if (online) store.connection.send({ type: 'term-list' })
  }, [online, store])

  const openShell = () => {
    const ref = newRef('term')
    const size = estimateSize()
    if (store.connection.send({ type: 'term-open', ref, cols: size.cols, rows: size.rows, cwd: status?.cwd ?? null })) {
      setOpening(ref)
    } else {
      store.toast('Sem conexão com o computador.')
    }
  }

  return (
    <View style={styles.flex}>
      <View style={styles.top}>
        <Text style={styles.hint}>Os comandos rodam diretamente no computador.</Text>
        <Button label="+ Novo shell" onPress={openShell} disabled={!online} loading={opening !== null} small />
      </View>
      <FlatList
        style={styles.flex}
        data={terminals}
        keyExtractor={(item) => item.sessionId}
        renderItem={({ item }) => <TerminalRow item={item} onPress={() => onOpen(item.sessionId)} />}
        contentContainerStyle={terminals.length === 0 ? styles.emptyWrap : styles.listContent}
        ListEmptyComponent={
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <TerminalIcon size={24} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>{online ? 'Nenhum terminal aberto' : 'Aguardando conexão'}</Text>
            <Text style={styles.emptyText}>
              {online ? 'Toque em "+ Novo shell" para abrir um terminal remoto.' : 'Os terminais aparecem quando o computador estiver online.'}
            </Text>
          </View>
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  hint: { flex: 1, color: colors.muted, fontSize: 13 },
  listContent: { padding: 14, gap: 10 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 6
  },
  cardPressed: { backgroundColor: colors.surfaceAlt },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { flex: 1, color: colors.text, fontFamily: mono, fontSize: 14, fontWeight: '600' },
  ownerPill: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border
  },
  owner: { color: colors.textSoft, fontSize: 11, maxWidth: 120 },
  cwd: { color: colors.muted, fontFamily: mono, fontSize: 12, marginLeft: 16 },
  ended: { color: colors.danger, fontSize: 11.5, fontWeight: '500', marginLeft: 16 },
  emptyWrap: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4
  },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  emptyText: { color: colors.muted, fontSize: 13.5, textAlign: 'center', lineHeight: 20, maxWidth: 280 }
})
