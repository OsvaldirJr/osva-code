import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import type { RemoteSessionSummary } from '../../../src/shared/remote'
import { ChevronIcon, CloseIcon, FolderIcon, PlusIcon, SearchIcon } from '../components/Icons'
import { useRemote } from '../connection/RemoteContext'
import { basename, folderKey, projectFolder, relativeTime, shortPath, worktreeInfo } from '../format'
import { colors, mono, radius } from '../theme'

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

interface SessionGroup {
  key: string
  label: string
  path: string
  items: RemoteSessionSummary[]
}

/**
 * Agrupa conversas por pasta de projeto (worktrees entram no grupo do projeto principal),
 * espelhando a organização do menu lateral do OsvaCode desktop.
 */
function groupSessions(list: RemoteSessionSummary[]): SessionGroup[] {
  const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt)
  if (sorted.length === 0) return []

  const groups = new Map<string, SessionGroup>()
  for (const session of sorted) {
    const project = session.folder ? projectFolder(session.folder) : ''
    const mapKey = project.toLowerCase()
    let group = groups.get(mapKey)
    if (!group) {
      const label = project ? basename(project) || project : 'Sem pasta'
      const shortened = project ? shortPath(project) : ''
      group = {
        key: project ? folderKey(project) : '__none__',
        label,
        path: shortened !== label ? shortened : '',
        items: []
      }
      groups.set(mapKey, group)
    }
    group.items.push(session)
  }

  // Desambigua pastas com o mesmo nome usando pai/pasta.
  const counts = new Map<string, number>()
  for (const group of groups.values()) counts.set(group.label, (counts.get(group.label) ?? 0) + 1)

  return [...groups.values()]
    .map((group) => {
      if (group.key === '__none__' || (counts.get(group.label) ?? 0) < 2) return group
      const parts = group.key.split(/[/\\]+/).filter(Boolean)
      const parent = parts.length >= 2 ? parts[parts.length - 2] : ''
      return parent ? { ...group, label: `${parent}/${group.label}` } : group
    })
    .sort((a, b) => {
      if (a.key === '__none__') return 1
      if (b.key === '__none__') return -1
      return (b.items[0]?.updatedAt ?? 0) - (a.items[0]?.updatedAt ?? 0)
    })
}

function SessionRow({
  session,
  now,
  active,
  isLast,
  onPress
}: {
  session: RemoteSessionSummary
  now: number
  active: boolean
  isLast: boolean
  onPress: () => void
}) {
  const wt = session.folder ? worktreeInfo(session.folder) : null

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, !isLast && styles.rowBorder, pressed && styles.rowPressed]}>
      <View style={styles.rowTop}>
        {active ? (
          <View style={styles.activeDot} />
        ) : session.awaitingPermission ? (
          <View style={styles.warnDot} />
        ) : null}
        <Text style={styles.title} numberOfLines={1}>
          {session.title || 'Sem título'}
        </Text>
        {session.running ? <ActivityIndicator size="small" color={colors.accent} style={styles.rowSpinner} /> : null}
        <Text style={styles.time}>{relativeTime(session.updatedAt, now)}</Text>
      </View>

      {session.preview ? (
        <Text style={styles.preview} numberOfLines={2}>
          {session.preview}
        </Text>
      ) : null}

      <View style={styles.tags}>
        {session.agentLabel ? (
          <View style={styles.pill}>
            <Text style={styles.pillText} numberOfLines={1}>
              {session.agentLabel}
            </Text>
          </View>
        ) : null}
        {wt ? (
          <View style={styles.pill}>
            <Text style={[styles.pillText, styles.pillMono]} numberOfLines={1}>
              {wt.name}
            </Text>
          </View>
        ) : null}
        {active ? (
          <View style={[styles.pill, styles.pillAccent]}>
            <Text style={[styles.pillText, styles.pillAccentText]}>Aberta no PC</Text>
          </View>
        ) : null}
        {session.awaitingPermission ? (
          <View style={[styles.pill, styles.pillWarn]}>
            <Text style={[styles.pillText, styles.pillWarnText]}>Aguardando aprovação</Text>
          </View>
        ) : null}
      </View>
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
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const needle = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!needle) return sessions
    return sessions.filter((s) => {
      const hay = `${s.title} ${s.preview} ${s.agentLabel} ${s.folder ?? ''}`.toLowerCase()
      return hay.includes(needle)
    })
  }, [sessions, needle])

  const groups = useMemo(() => groupSessions(filtered), [filtered])

  const toggleGroup = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <View style={styles.flex}>
      <View style={styles.toolbar}>
        <View style={styles.searchWrap}>
          <SearchIcon size={15} color={colors.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar conversas ou pastas…"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Limpar busca">
              <CloseIcon size={14} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={onNew}
          accessibilityRole="button"
          accessibilityLabel="Nova conversa"
          style={({ pressed }) => [styles.newBtn, pressed && styles.newBtnPressed]}
        >
          <PlusIcon size={15} color={colors.accentText} />
          <Text style={styles.newBtnText}>Nova</Text>
        </Pressable>
      </View>

      {groups.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <FolderIcon size={26} color={colors.accent} />
          </View>
          <Text style={styles.emptyTitle}>
            {needle
              ? 'Nenhuma conversa encontrada'
              : connection === 'online'
                ? 'Nenhuma sessão aberta'
                : 'Aguardando o computador'}
          </Text>
          <Text style={styles.emptyText}>
            {needle
              ? 'Tente buscar por outro termo ou limpe o filtro.'
              : connection === 'online'
                ? 'Toque em "Nova" para iniciar uma conversa com seu agente.'
                : 'As sessões agrupadas por pasta aparecem assim que o computador ficar online.'}
          </Text>
        </View>
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {groups.map((group) => {
            const isCollapsed = !needle && Boolean(collapsed[group.key])
            const hasRunning = group.items.some((s) => s.running)
            const hasPending = group.items.some((s) => s.awaitingPermission)

            return (
              <View key={group.key} style={styles.section}>
                <Pressable
                  onPress={() => toggleGroup(group.key)}
                  style={({ pressed }) => [styles.sectionHeader, pressed && styles.sectionHeaderPressed]}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !isCollapsed }}
                >
                  <ChevronIcon size={13} color={colors.muted} direction={isCollapsed ? 'right' : 'down'} />
                  <FolderIcon size={15} color={group.key === '__none__' ? colors.muted : colors.accent} />
                  <View style={styles.sectionTitles}>
                    <Text style={styles.sectionTitle} numberOfLines={1}>
                      {group.label}
                    </Text>
                    {group.path ? (
                      <Text style={styles.sectionPath} numberOfLines={1} ellipsizeMode="head">
                        {group.path}
                      </Text>
                    ) : null}
                  </View>
                  {isCollapsed && hasRunning ? <ActivityIndicator size="small" color={colors.accent} style={styles.rowSpinner} /> : null}
                  {isCollapsed && hasPending ? <View style={styles.warnDot} /> : null}
                  <View style={styles.countBadge}>
                    <Text style={styles.countText}>{group.items.length}</Text>
                  </View>
                </Pressable>

                {!isCollapsed ? (
                  <View style={styles.groupCard}>
                    {group.items.map((session, idx) => (
                      <SessionRow
                        key={session.id}
                        session={session}
                        now={now}
                        active={session.id === status?.activeConversationId}
                        isLast={idx === group.items.length - 1}
                        onPress={() => onOpen(session)}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            )
          })}
        </ScrollView>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10
  },
  searchWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: 12
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    paddingVertical: 0
  },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    backgroundColor: colors.accentDeep
  },
  newBtnPressed: { opacity: 0.82 },
  newBtnText: { color: colors.accentText, fontSize: 14, fontWeight: '600' },
  scrollContent: {
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 24,
    gap: 16
  },
  section: {
    gap: 8
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: radius.sm
  },
  sectionHeaderPressed: {
    opacity: 0.72
  },
  sectionTitles: {
    flex: 1,
    gap: 1
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: 0.1
  },
  sectionPath: {
    color: colors.muted,
    fontSize: 11,
    fontFamily: mono
  },
  countBadge: {
    minWidth: 22,
    height: 20,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 7
  },
  countText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden'
  },
  row: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 6
  },
  rowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  rowPressed: {
    backgroundColor: colors.surfaceAlt
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7
  },
  activeDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.accent
  },
  warnDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.warning
  },
  title: {
    flex: 1,
    color: colors.text,
    fontSize: 15,
    fontWeight: '600'
  },
  rowSpinner: {
    transform: [{ scale: 0.7 }],
    width: 14,
    height: 14
  },
  time: {
    color: colors.muted,
    fontSize: 11.5,
    fontVariant: ['tabular-nums']
  },
  preview: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18.5
  },
  tags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2
  },
  pill: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: 180
  },
  pillText: {
    color: colors.textSoft,
    fontSize: 11,
    fontWeight: '500'
  },
  pillMono: {
    fontFamily: mono,
    fontSize: 10.5
  },
  pillAccent: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder
  },
  pillAccentText: {
    color: colors.accent,
    fontWeight: '600'
  },
  pillWarn: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder
  },
  pillWarnText: {
    color: colors.warning,
    fontWeight: '600'
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 10
  },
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
  emptyTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center'
  },
  emptyText: {
    color: colors.muted,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 280
  }
})
