import { useEffect, useRef, useState } from 'react'
import { Dimensions, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import type { RemoteTerminalInfo } from '../../../src/shared/remote'
import { Button } from '../components/Button'
import { TerminalIcon } from '../components/Icons'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { newRef, shortPath } from '../format'
import { TERMINAL_FONT_SIZE } from '../terminal/xtermHtml'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'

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
  const { palette } = useTheme()
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed ? palette.panelAlt : palette.panel,
          borderColor: item.running ? palette.borderStrong : palette.border
        }
      ]}
    >
      <View style={styles.rowTop}>
        <View style={[styles.dot, { backgroundColor: item.running ? palette.online : palette.muted }]} />
        <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
          {item.command || item.target}
        </Text>
        <View style={[styles.ownerPill, { backgroundColor: palette.panelAlt, borderColor: palette.border }]}>
          <Text style={[styles.owner, { color: palette.textSoft }]} numberOfLines={1}>
            {item.owner}
          </Text>
        </View>
      </View>
      <Text style={[styles.cwd, { color: palette.muted }]} numberOfLines={1} ellipsizeMode="head">
        {shortPath(item.cwd)}
      </Text>
      {!item.running ? <Text style={[styles.ended, { color: palette.warning }]}>Encerrado</Text> : null}
    </Pressable>
  )
}

export function TerminalsScreen({ onOpen }: { onOpen: (sessionId: string) => void }) {
  const store = useRemoteStore()
  const { palette } = useTheme()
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
    <View style={[styles.flex, { backgroundColor: palette.bg }]}>
      <View style={[styles.top, { borderBottomColor: palette.border, backgroundColor: palette.bg }]}>
        <View style={styles.topText}>
          <Text style={[styles.topTitle, { color: palette.text }]}>Terminais remotos</Text>
          <Text style={[styles.hint, { color: palette.muted }]}>Os comandos executam direto no computador.</Text>
        </View>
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
            <View style={[styles.emptyIcon, { backgroundColor: palette.panel, borderColor: palette.border }]}>
              <TerminalIcon color={palette.accent} size={26} />
            </View>
            <Text style={[styles.emptyTitle, { color: palette.text }]}>Nenhum terminal aberto</Text>
            <Text style={[styles.emptyText, { color: palette.muted }]}>
              {online
                ? 'Toque em "+ Novo shell" para iniciar um terminal na pasta do projeto.'
                : 'Os terminais aparecem quando o computador estiver online.'}
            </Text>
          </View>
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  topText: { flex: 1, gap: 2 },
  topTitle: { fontSize: 15, fontWeight: '700', letterSpacing: -0.2 },
  hint: { fontSize: 12.5 },
  listContent: { padding: 14, gap: 10 },
  row: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
    gap: 6
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { flex: 1, fontFamily: mono, fontSize: 14.5, fontWeight: '600' },
  ownerPill: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 2
  },
  owner: { fontSize: 11.5, maxWidth: 120 },
  cwd: { fontFamily: mono, fontSize: 12, marginLeft: 17 },
  ended: { fontSize: 12, fontWeight: '600', marginLeft: 17 },
  emptyWrap: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4
  },
  emptyTitle: { fontSize: 16, fontWeight: '700' },
  emptyText: { fontSize: 13.5, lineHeight: 20, textAlign: 'center', maxWidth: 280 }
})
