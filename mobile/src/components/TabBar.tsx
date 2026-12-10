import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { colors, radius } from '../theme'
import { ChatIcon, SlidersIcon, TerminalIcon } from './Icons'

export type TabKey = 'sessions' | 'terminals' | 'settings'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'sessions', label: 'Conversas' },
  { key: 'terminals', label: 'Terminal' },
  { key: 'settings', label: 'Ajustes' }
]

function TabIcon({ tab, selected }: { tab: TabKey; selected: boolean }) {
  const color = selected ? colors.accent : colors.muted
  if (tab === 'sessions') return <ChatIcon size={20} color={color} filled={selected} />
  if (tab === 'terminals') return <TerminalIcon size={20} color={color} filled={selected} />
  return <SlidersIcon size={19} color={color} />
}

export function TabBar({
  active,
  onChange,
  badge
}: {
  active: TabKey
  onChange: (tab: TabKey) => void
  badge?: Partial<Record<TabKey, boolean>>
}) {
  const insets = useSafeAreaInsets()
  const bottomPad = (Platform.OS === 'android' ? Math.max(insets.bottom, 12) : insets.bottom) + 8

  return (
    <View style={[styles.bar, { paddingBottom: bottomPad }]}>
      {TABS.map((tab) => {
        const selected = tab.key === active
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.label}
          >
            <View style={[styles.iconPill, selected && styles.iconPillActive]}>
              <TabIcon tab={tab.key} selected={selected} />
              {badge?.[tab.key] ? <View style={styles.badge} /> : null}
            </View>
            <Text style={[styles.label, selected && styles.labelActive]}>{tab.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderStrong,
    paddingTop: 8,
    paddingHorizontal: 8
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    gap: 4
  },
  tabPressed: { opacity: 0.75 },
  iconPill: {
    width: 52,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center'
  },
  iconPillActive: {
    backgroundColor: colors.accentSoft
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.muted
  },
  labelActive: {
    color: colors.accent,
    fontWeight: '600'
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 11,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.warning,
    borderWidth: 1.5,
    borderColor: colors.surface
  }
})
