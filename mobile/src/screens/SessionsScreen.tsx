import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { RemoteFolderInfo, RemoteSessionSummary } from '../../../src/shared/remote'
import { BrandLogo } from '../components/BrandLogo'
import { ChatIcon, ChevronIcon, CloseIcon, FolderIcon, PlusIcon, SearchIcon } from '../components/Icons'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { basename, deriveFolders, newRef, normalizeFolderPath, relativeTime, shortPath, stripMarkdown } from '../format'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'

const CREATE_TIMEOUT_MS = 10_000

interface FolderSection {
  key: string
  folderPath: string | null
  label: string
  pathLabel: string
  totalCount: number
  data: RemoteSessionSummary[]
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

function SessionCard({
  session,
  now,
  active,
  onPress
}: {
  session: RemoteSessionSummary
  now: number
  active: boolean
  onPress: () => void
}) {
  const { palette } = useTheme()
  const preview = session.preview ? stripMarkdown(session.preview) : ''

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: pressed ? palette.panelAlt : palette.panel,
          borderColor: session.awaitingPermission
            ? palette.warningBorder
            : active
              ? palette.accentBorder
              : palette.border
        }
      ]}
    >
      <View style={styles.cardTop}>
        {session.running ? <ActivityIndicator size="small" color={palette.accent} /> : null}
        <Text style={[styles.cardTitle, { color: palette.text }]} numberOfLines={1}>
          {session.title || 'Nova conversa'}
        </Text>
        <Text style={[styles.time, { color: palette.muted }]}>{relativeTime(session.updatedAt, now)}</Text>
      </View>

      {preview ? (
        <Text style={[styles.preview, { color: palette.textSoft }]} numberOfLines={2}>
          {preview}
        </Text>
      ) : (
        <Text style={[styles.previewEmpty, { color: palette.muted }]}>Sem mensagens ainda</Text>
      )}

      <View style={styles.tags}>
        <View style={[styles.tag, { backgroundColor: palette.panelAlt, borderColor: palette.border }]}>
          <Text style={[styles.tagText, { color: palette.muted }]} numberOfLines={1}>
            {session.agentLabel}
          </Text>
        </View>
        {active ? (
          <View style={[styles.tag, { backgroundColor: palette.mintSoft, borderColor: 'transparent' }]}>
            <Text style={[styles.tagText, { color: palette.mintBright, fontWeight: '600' }]}>Ativa no PC</Text>
          </View>
        ) : null}
        {session.awaitingPermission ? (
          <View style={[styles.tag, { backgroundColor: palette.warningBg, borderColor: palette.warningBorder }]}>
            <Text style={[styles.tagText, { color: palette.warning, fontWeight: '600' }]}>Aprovação</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  )
}

export function SessionsScreen({ onOpen }: { onOpen: (session: RemoteSessionSummary) => void }) {
  const store = useRemoteStore()
  const { palette } = useTheme()
  const insets = useSafeAreaInsets()
  const { sessions, connection, status } = useRemote()
  const now = useNow(30_000)
  const online = connection === 'online'

  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [pickerOpen, setPickerOpen] = useState(false)
  const [creating, setCreating] = useState<{ ref: string; folder: string } | null>(null)
  const createTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const openFolders = useMemo(() => deriveFolders(status, sessions), [status, sessions])
  const activeCwdKey = status?.cwd ? normalizeFolderPath(status.cwd) : ''

  useEffect(() => {
    if (!creating) return
    const off = store.connection.on('message', (message) => {
      if (message.type === 'conversation-created' && message.ref === creating.ref) {
        setCreating(null)
        setPickerOpen(false)
        onOpen(message.session)
      } else if (message.type === 'error' && message.ref === creating.ref) {
        setCreating(null)
      }
    })
    createTimer.current = setTimeout(() => {
      setCreating(null)
      store.toast('O computador demorou para abrir a nova conversa.')
    }, CREATE_TIMEOUT_MS)
    return () => {
      off()
      if (createTimer.current) clearTimeout(createTimer.current)
    }
  }, [creating, onOpen, store])

  const createInFolder = useCallback(
    (folderPath: string) => {
      if (!online) {
        store.toast('Conecte ao computador para abrir uma nova conversa.')
        return
      }
      if (creating) return
      const ref = newRef('conv')
      if (store.connection.send({ type: 'conversation-create', ref, folder: folderPath })) {
        setCreating({ ref, folder: folderPath })
      } else {
        store.toast('Sem conexão com o computador.')
      }
    },
    [online, creating, store]
  )

  const toggleSection = useCallback((key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))
  }, [])

  const sections = useMemo<FolderSection[]>(() => {
    const needle = query.trim().toLowerCase()
    const folderLookup = new Map<string, RemoteFolderInfo>()
    for (const f of openFolders) folderLookup.set(normalizeFolderPath(f.path), f)

    const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
    const filtered = needle
      ? sorted.filter(
          (s) =>
            (s.title || '').toLowerCase().includes(needle) ||
            (s.folder || '').toLowerCase().includes(needle) ||
            s.agentLabel.toLowerCase().includes(needle) ||
            (s.preview || '').toLowerCase().includes(needle)
        )
      : sorted

    const groups = new Map<string, FolderSection>()
    for (const s of filtered) {
      const folderPath = s.folder ? normalizeFolderPath(s.folder) : null
      const key = folderPath ?? '__none__'
      let group = groups.get(key)
      if (!group) {
        const info = folderPath ? folderLookup.get(folderPath) : undefined
        const label = info?.label ?? (folderPath ? basename(folderPath) : 'Outras conversas')
        const pathShort = folderPath ? shortPath(folderPath) : ''
        group = {
          key,
          folderPath,
          label,
          pathLabel: pathShort !== label ? pathShort : '',
          totalCount: 0,
          data: []
        }
        groups.set(key, group)
      }
      group.totalCount += 1
      group.data.push(s)
    }

    // Inclui pastas abertas sem conversa filtrada quando não há busca ativa
    if (!needle) {
      for (const f of openFolders) {
        const key = normalizeFolderPath(f.path)
        if (!groups.has(key)) {
          const pathShort = shortPath(f.path)
          groups.set(key, {
            key,
            folderPath: key,
            label: f.label,
            pathLabel: pathShort !== f.label ? pathShort : '',
            totalCount: f.conversationCount,
            data: []
          })
        }
      }
    }

    return [...groups.values()]
      .sort((a, b) => {
        if (a.key === '__none__') return 1
        if (b.key === '__none__') return -1
        const aTime = a.data[0]?.updatedAt ?? folderLookup.get(a.key)?.updatedAt ?? 0
        const bTime = b.data[0]?.updatedAt ?? folderLookup.get(b.key)?.updatedAt ?? 0
        return bTime - aTime
      })
      .map((section) => ({
        ...section,
        data: !needle && collapsed[section.key] ? [] : section.data
      }))
  }, [sessions, openFolders, query, collapsed])

  return (
    <View style={[styles.flex, { backgroundColor: palette.bg }]}>
      <View style={[styles.toolbar, { borderBottomColor: palette.border }]}>
        <View style={[styles.searchBox, { backgroundColor: palette.panel, borderColor: palette.border }]}>
          <SearchIcon color={palette.muted} size={15} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Pesquisar conversas ou pastas…"
            placeholderTextColor={palette.muted}
            style={[styles.searchInput, { color: palette.text }]}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Limpar busca">
              <CloseIcon color={palette.muted} size={13} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={() => {
            if (!online) {
              store.toast('Conecte ao computador para abrir uma nova conversa.')
              return
            }
            setPickerOpen(true)
          }}
          style={({ pressed }) => [
            styles.newBtn,
            { backgroundColor: palette.accentDeep, opacity: !online ? 0.5 : pressed ? 0.82 : 1 }
          ]}
          accessibilityRole="button"
          accessibilityLabel="Nova conversa"
        >
          <PlusIcon color={palette.onAccent} size={14} />
          <Text style={[styles.newBtnText, { color: palette.onAccent }]}>Nova</Text>
        </Pressable>
      </View>

      <SectionList
        style={styles.flex}
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={sections.length === 0 ? styles.emptyWrap : styles.listContent}
        renderSectionHeader={({ section }) => {
          const isFolded = !query.trim() && Boolean(collapsed[section.key])
          const isCreatingHere =
            Boolean(creating && section.folderPath && normalizeFolderPath(creating.folder) === normalizeFolderPath(section.folderPath))
          return (
            <View style={styles.sectionHeader}>
              <Pressable
                onPress={() => toggleSection(section.key)}
                style={styles.sectionToggle}
                accessibilityRole="button"
                accessibilityLabel={`Pasta ${section.label}`}
              >
                <ChevronIcon color={palette.muted} size={12} direction={isFolded ? 'right' : 'down'} />
                <FolderIcon color={section.folderPath ? palette.accent : palette.muted} size={15} />
                <View style={styles.sectionTitles}>
                  <Text style={[styles.sectionTitle, { color: palette.text }]} numberOfLines={1}>
                    {section.label}
                  </Text>
                  {section.pathLabel ? (
                    <Text style={[styles.sectionPath, { color: palette.muted }]} numberOfLines={1} ellipsizeMode="middle">
                      {section.pathLabel}
                    </Text>
                  ) : null}
                </View>
                <View style={[styles.countBadge, { backgroundColor: palette.panelAlt }]}>
                  <Text style={[styles.countText, { color: palette.muted }]}>{section.totalCount}</Text>
                </View>
              </Pressable>
              {section.folderPath ? (
                <Pressable
                  onPress={() => createInFolder(section.folderPath!)}
                  disabled={!online || creating !== null}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.quickAdd,
                    {
                      backgroundColor: pressed ? palette.panelRaised2 : palette.panelAlt,
                      borderColor: palette.border,
                      opacity: !online ? 0.45 : 1
                    }
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Nova conversa em ${section.label}`}
                >
                  {isCreatingHere ? (
                    <ActivityIndicator size="small" color={palette.accent} />
                  ) : (
                    <PlusIcon color={palette.accent} size={14} />
                  )}
                </Pressable>
              ) : null}
            </View>
          )
        }}
        renderItem={({ item }) => (
          <SessionCard
            session={item}
            now={now}
            active={item.id === status?.activeConversationId}
            onPress={() => onOpen(item)}
          />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <BrandLogo size={54} />
            <Text style={[styles.emptyTitle, { color: palette.text }]}>
              {query.trim()
                ? 'Nenhuma conversa encontrada'
                : online
                  ? 'Nenhuma conversa aberta'
                  : 'Computador offline'}
            </Text>
            <Text style={[styles.emptyText, { color: palette.muted }]}>
              {query.trim()
                ? 'Tente buscar por outro título, modelo ou nome de pasta.'
                : online
                  ? 'Toque em "+ Nova" acima para abrir uma conversa em uma pasta do computador.'
                  : 'As pastas e sessões abertas aparecem aqui assim que o computador conectar.'}
            </Text>
          </View>
        }
      />

      <Modal
        visible={pickerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!creating) setPickerOpen(false)
        }}
      >
        <View style={[styles.modalOverlay, { backgroundColor: palette.scrim }]}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => {
              if (!creating) setPickerOpen(false)
            }}
          />
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: palette.popover,
                borderColor: palette.borderStrong,
                paddingBottom: Math.max(insets.bottom, 18)
              }
            ]}
          >
            <View style={[styles.sheetHandle, { backgroundColor: palette.borderStrong }]} />
            <View style={styles.sheetHeader}>
              <View style={styles.sheetTitleWrap}>
                <Text style={[styles.sheetTitle, { color: palette.text }]}>Nova conversa</Text>
                <Text style={[styles.sheetSub, { color: palette.muted }]}>
                  Escolha uma pasta aberta no computador
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  if (!creating) setPickerOpen(false)
                }}
                style={[styles.sheetClose, { backgroundColor: palette.panelAlt, borderColor: palette.border }]}
                accessibilityLabel="Fechar"
              >
                <CloseIcon color={palette.muted} size={14} />
              </Pressable>
            </View>

            <ScrollView style={styles.sheetList} contentContainerStyle={styles.sheetListContent}>
              {openFolders.length === 0 ? (
                <View style={styles.sheetEmpty}>
                  <ChatIcon color={palette.muted} size={28} />
                  <Text style={[styles.sheetEmptyTitle, { color: palette.text }]}>Nenhuma pasta aberta no PC</Text>
                  <Text style={[styles.sheetEmptyText, { color: palette.muted }]}>
                    Abra uma pasta no OsvaCode do computador para poder iniciar novas conversas nela pelo celular.
                  </Text>
                </View>
              ) : (
                openFolders.map((folder) => {
                  const isActiveFolder = activeCwdKey !== '' && normalizeFolderPath(folder.path) === activeCwdKey
                  const isBusy =
                    Boolean(creating && normalizeFolderPath(creating.folder) === normalizeFolderPath(folder.path))
                  return (
                    <Pressable
                      key={folder.path}
                      onPress={() => createInFolder(folder.path)}
                      disabled={creating !== null}
                      style={({ pressed }) => [
                        styles.folderItem,
                        {
                          backgroundColor: pressed ? palette.panelRaised2 : palette.panelAlt,
                          borderColor: isActiveFolder ? palette.accentBorder : palette.border
                        }
                      ]}
                    >
                      <View style={[styles.folderIconBox, { backgroundColor: palette.accentSoft }]}>
                        <FolderIcon color={palette.accent} size={18} />
                      </View>
                      <View style={styles.folderItemText}>
                        <View style={styles.folderItemTop}>
                          <Text style={[styles.folderItemName, { color: palette.text }]} numberOfLines={1}>
                            {folder.label}
                          </Text>
                          {isActiveFolder ? (
                            <View style={[styles.activeBadge, { backgroundColor: palette.mintSoft }]}>
                              <Text style={[styles.activeBadgeText, { color: palette.mintBright }]}>Ativa</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={[styles.folderItemPath, { color: palette.muted }]} numberOfLines={1} ellipsizeMode="middle">
                          {shortPath(folder.path)}
                        </Text>
                        <Text style={[styles.folderItemCount, { color: palette.muted }]}>
                          {folder.conversationCount === 1
                            ? '1 conversa'
                            : `${folder.conversationCount} conversas`}
                        </Text>
                      </View>
                      {isBusy ? (
                        <ActivityIndicator size="small" color={palette.accent} />
                      ) : (
                        <PlusIcon color={palette.accent} size={16} />
                      )}
                    </Pressable>
                  )
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  newBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  newBtnText: { fontSize: 14, fontWeight: '700', letterSpacing: -0.1 },
  listContent: { paddingHorizontal: 14, paddingBottom: 20, paddingTop: 6 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    marginBottom: 8
  },
  sectionToggle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0
  },
  sectionTitles: { flex: 1, minWidth: 0 },
  sectionTitle: { fontSize: 13.5, fontWeight: '700', letterSpacing: -0.1 },
  sectionPath: { fontSize: 11, fontFamily: mono, marginTop: 1 },
  countBadge: {
    minWidth: 22,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  countText: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  quickAdd: {
    width: 30,
    height: 30,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center'
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
    gap: 6
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontSize: 15.5, fontWeight: '700', letterSpacing: -0.2 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  preview: { fontSize: 13.5, lineHeight: 19 },
  previewEmpty: { fontSize: 13, fontStyle: 'italic' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  tag: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: 200
  },
  tagText: { fontSize: 11.5 },
  emptyWrap: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  emptyTitle: { fontSize: 17, fontWeight: '700', marginTop: 6 },
  emptyText: { fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 300 },
  modalOverlay: { flex: 1, justifyContent: 'flex-end' },
  modalBackdrop: { flex: 1 },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    maxHeight: '78%',
    paddingTop: 10,
    paddingHorizontal: 16
  },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 12 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  sheetTitleWrap: { flex: 1 },
  sheetTitle: { fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  sheetSub: { fontSize: 13, marginTop: 2 },
  sheetClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sheetList: { maxHeight: 420 },
  sheetListContent: { gap: 10, paddingBottom: 10 },
  sheetEmpty: { alignItems: 'center', paddingVertical: 28, paddingHorizontal: 16, gap: 8 },
  sheetEmptyTitle: { fontSize: 16, fontWeight: '700', marginTop: 4 },
  sheetEmptyText: { fontSize: 13.5, lineHeight: 20, textAlign: 'center' },
  folderItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: 14,
    borderWidth: 1
  },
  folderIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center'
  },
  folderItemText: { flex: 1, minWidth: 0, gap: 2 },
  folderItemTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  folderItemName: { fontSize: 15.5, fontWeight: '700', flexShrink: 1 },
  activeBadge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  activeBadgeText: { fontSize: 11, fontWeight: '700' },
  folderItemPath: { fontSize: 12, fontFamily: mono },
  folderItemCount: { fontSize: 11.5 }
})
