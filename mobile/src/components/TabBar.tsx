import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { colors } from '../theme'

export type TabKey = 'sessions' | 'terminals' | 'settings'

const TABS: { key: TabKey; label: string; glyph: string }[] = [
  { key: 'sessions', label: 'Sessões', glyph: '💬' },
  { key: 'terminals', label: 'Terminal', glyph: '⌨︎' },
  { key: 'settings', label: 'Ajustes', glyph: '⚙︎' }
]

export function TabBar({ active, onChange, badge }: { active: TabKey; onChange: (tab: TabKey) => void; badge?: Partial<Record<TabKey, boolean>> }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {TABS.map((tab) => {
        const selected = tab.key === active
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            style={styles.tab}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.label}
          >
            <View>
              <Text style={[styles.glyph, selected && styles.selected]}>{tab.glyph}</Text>
              {badge?.[tab.key] ? <View style={styles.badge} /> : null}
            </View>
            <Text style={[styles.label, selected && styles.selected]}>{tab.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.panel,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: 8
  },
  tab: { flex: 1, alignItems: 'center', gap: 2 },
  glyph: { fontSize: 18, color: colors.muted, textAlign: 'center' },
  label: { fontSize: 11, color: colors.muted },
  selected: { color: colors.accent },
  badge: { position: 'absolute', top: 0, right: -6, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.warning }
})
