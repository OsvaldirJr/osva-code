import { useEffect, useRef, useState } from 'react'
import { Dimensions, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import type { RemoteTerminalInfo } from '../../../src/shared/remote'
import { Button } from '../components/Button'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { newRef, shortPath } from '../format'
import { TERMINAL_FONT_SIZE } from '../terminal/xtermHtml'
import { colors, mono } from '../theme'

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
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.rowTop}>
        <View style={[styles.dot, { backgroundColor: item.running ? colors.online : colors.muted }]} />
        <Text style={styles.title} numberOfLines={1}>
          {item.command || item.target}
        </Text>
        <Text style={styles.owner} numberOfLines={1}>
          {item.owner}
        </Text>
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
        <Text style={styles.hint}>Os comandos rodam no computador.</Text>
        <Button label="Novo shell" onPress={openShell} disabled={!online} loading={opening !== null} small />
      </View>
      <FlatList
        style={styles.flex}
        data={terminals}
        keyExtractor={(item) => item.sessionId}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        renderItem={({ item }) => <TerminalRow item={item} onPress={() => onOpen(item.sessionId)} />}
        contentContainerStyle={terminals.length === 0 ? styles.emptyWrap : undefined}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {online ? 'Nenhum terminal aberto. Toque em "Novo shell".' : 'Os terminais aparecem quando o computador estiver online.'}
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
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  hint: { flex: 1, color: colors.muted, fontSize: 13 },
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  pressed: { backgroundColor: colors.panel },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { flex: 1, color: colors.text, fontFamily: mono, fontSize: 14 },
  owner: { color: colors.muted, fontSize: 12, maxWidth: 140 },
  cwd: { color: colors.muted, fontFamily: mono, fontSize: 12, marginLeft: 16 },
  ended: { color: colors.muted, fontSize: 12, marginLeft: 16 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 16 },
  emptyWrap: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyText: { color: colors.muted, fontSize: 14, textAlign: 'center' }
})
