import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../theme/ThemeContext'
import { ChatIcon, SettingsIcon, TerminalIcon } from './Icons'

export type TabKey = 'sessions' | 'terminals' | 'settings'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'sessions', label: 'Conversas' },
  { key: 'terminals', label: 'Terminal' },
  { key: 'settings', label: 'Ajustes' }
]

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
  const { palette } = useTheme()

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: palette.bgFooter,
          borderTopColor: palette.border,
          paddingBottom: Math.max(insets.bottom, 8)
        }
      ]}
    >
      {TABS.map((tab) => {
        const selected = tab.key === active
        const color = selected ? palette.accent : palette.muted
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            style={styles.tab}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.label}
          >
            <View style={[styles.iconPill, selected && { backgroundColor: palette.accentSoft }]}>
              {tab.key === 'sessions' ? (
                <ChatIcon color={color} size={19} />
              ) : tab.key === 'terminals' ? (
                <TerminalIcon color={color} size={19} />
              ) : (
                <SettingsIcon color={color} size={19} />
              )}
              {badge?.[tab.key] ? <View style={[styles.badge, { backgroundColor: palette.warning }]} /> : null}
            </View>
            <Text style={[styles.label, { color }, selected && styles.labelActive]}>{tab.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8
  },
  tab: { flex: 1, alignItems: 'center', gap: 3 },
  iconPill: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center'
  },
  label: { fontSize: 11.5, fontWeight: '500' },
  labelActive: { fontWeight: '700' },
  badge: { position: 'absolute', top: 3, right: 8, width: 8, height: 8, borderRadius: 4 }
})
