import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import Constants from 'expo-constants'
import { ACCENT_PRESETS, THEME_LABEL, type ThemeMode } from '../../../src/shared/appearance'
import { BrandLogo } from '../components/BrandLogo'
import { Button } from '../components/Button'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { deriveFolders, platformLabel } from '../format'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'

function Row({
  label,
  value,
  monospace,
  last
}: {
  label: string
  value: string
  monospace?: boolean
  last?: boolean
}) {
  const { palette } = useTheme()
  return (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border }]}>
      <Text style={[styles.label, { color: palette.muted }]}>{label}</Text>
      <Text style={[styles.value, { color: palette.text }, monospace && styles.mono]} numberOfLines={3} selectable>
        {value}
      </Text>
    </View>
  )
}

const CONNECTION_LABEL = {
  idle: 'Desconectado',
  connecting: 'Conectando',
  online: 'Online',
  offline: 'Offline',
  paused: 'Pausado no computador'
} as const

const THEME_OPTIONS: ThemeMode[] = ['dark', 'light', 'system']

export function SettingsScreen() {
  const store = useRemoteStore()
  const { palette, appearance, followDesktop, desktopAppearance, setFollowDesktop, setThemeMode, setAccent } = useTheme()
  const { host, status, sessions, connection, latencyMs } = useRemote()
  const appVersion = Constants.expoConfig?.version ?? '1.0.0'
  const folderCount = deriveFolders(status, sessions).length

  const forget = () => {
    Alert.alert(
      'Esquecer este computador?',
      'Você vai precisar ler o QR de novo para conectar. Para revogar o acesso de vez, remova este aparelho no computador.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Esquecer', style: 'destructive', onPress: () => void store.forgetHost() }
      ]
    )
  }

  const desktopSummary = desktopAppearance
    ? `${THEME_LABEL[desktopAppearance.theme]} · ${ACCENT_PRESETS.find((p) => p.id === desktopAppearance.accent)?.label ?? 'Índigo'}`
    : 'Sincroniza automaticamente quando conectado'

  return (
    <ScrollView style={[styles.flex, { backgroundColor: palette.bg }]} contentContainerStyle={styles.content}>
      <View style={[styles.brandCard, { backgroundColor: palette.panel, borderColor: palette.border }]}>
        <BrandLogo size={46} showWordmark wordmarkSize={19} subtitle={`OsvaCode Mobile · v${appVersion}`} />
      </View>

      <Text style={[styles.section, { color: palette.muted }]}>Aparência</Text>
      <View style={[styles.card, { backgroundColor: palette.panel, borderColor: palette.border }]}>
        <View style={[styles.switchRow, { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border }]}>
          <View style={styles.switchText}>
            <Text style={[styles.value, { color: palette.text, fontWeight: '600' }]}>Seguir aparência do computador</Text>
            <Text style={[styles.hint, { color: palette.muted }]}>{desktopSummary}</Text>
          </View>
          <Switch
            value={followDesktop}
            onValueChange={setFollowDesktop}
            trackColor={{ false: palette.panelRaised2, true: palette.accentDeep }}
            thumbColor="#ffffff"
          />
        </View>

        <View style={[styles.blockRow, { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border }]}>
          <Text style={[styles.label, { color: palette.muted }]}>Tema</Text>
          <View style={[styles.segmented, { backgroundColor: palette.panelAlt, borderColor: palette.border }]}>
            {THEME_OPTIONS.map((mode) => {
              const selected = appearance.theme === mode
              return (
                <Pressable
                  key={mode}
                  onPress={() => setThemeMode(mode)}
                  style={[
                    styles.segItem,
                    selected && { backgroundColor: palette.accentDeep }
                  ]}
                >
                  <Text
                    style={[
                      styles.segLabel,
                      { color: selected ? palette.onAccent : palette.textSoft }
                    ]}
                    numberOfLines={1}
                  >
                    {mode === 'system' ? 'Sistema' : THEME_LABEL[mode]}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </View>

        <View style={styles.blockRow}>
          <Text style={[styles.label, { color: palette.muted }]}>Cor de destaque</Text>
          <View style={styles.swatches}>
            {ACCENT_PRESETS.map((preset) => {
              const selected = appearance.accent === preset.id
              const swatchColor = palette.isDark ? preset.light : preset.deep
              return (
                <Pressable
                  key={preset.id}
                  onPress={() => setAccent(preset.id)}
                  style={styles.swatchWrap}
                  accessibilityRole="button"
                  accessibilityLabel={preset.label}
                  accessibilityState={{ selected }}
                >
                  <View
                    style={[
                      styles.swatchRing,
                      { borderColor: selected ? swatchColor : 'transparent' }
                    ]}
                  >
                    <View style={[styles.swatchDot, { backgroundColor: swatchColor }]} />
                  </View>
                  <Text style={[styles.swatchLabel, { color: selected ? palette.text : palette.muted }]}>
                    {preset.label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </View>
      </View>

      <Text style={[styles.section, { color: palette.muted }]}>Computador pareado</Text>
      <View style={[styles.card, { backgroundColor: palette.panel, borderColor: palette.border }]}>
        <Row label="Nome" value={status?.hostName || host?.hostName || '—'} />
        <Row
          label="Conexão"
          value={
            connection === 'online' && latencyMs !== null
              ? `Online · ${latencyMs} ms`
              : CONNECTION_LABEL[connection]
          }
        />
        {status ? <Row label="Sistema" value={platformLabel(status.platform)} /> : null}
        {status ? <Row label="Pastas abertas" value={String(folderCount)} /> : null}
        {status ? <Row label="OsvaCode no computador" value={`v${status.appVersion}`} /> : null}
        {host ? <Row label="Id deste aparelho" value={host.deviceId} monospace last={!host.urls.length} /> : null}
        {host && host.urls.length > 0 ? <Row label="Endereços" value={host.urls.join('\n')} monospace last /> : null}
      </View>

      <Button label="Esquecer este computador" variant="danger" onPress={forget} style={styles.forgetBtn} />
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 28 },
  brandCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14
  },
  section: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.7, marginTop: 6 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13
  },
  switchText: { flex: 1, gap: 2 },
  hint: { fontSize: 12.5 },
  blockRow: { paddingVertical: 12, gap: 8 },
  segmented: {
    flexDirection: 'row',
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 3,
    gap: 4
  },
  segItem: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center'
  },
  segLabel: { fontSize: 13, fontWeight: '600' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, paddingTop: 2 },
  swatchWrap: { alignItems: 'center', gap: 4, minWidth: 48 },
  swatchRing: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  },
  swatchDot: { width: 24, height: 24, borderRadius: 12 },
  swatchLabel: { fontSize: 11, fontWeight: '500' },
  row: {
    paddingVertical: 12,
    gap: 3
  },
  label: { fontSize: 12, fontWeight: '500' },
  value: { fontSize: 15 },
  mono: { fontFamily: mono, fontSize: 12, lineHeight: 17 },
  forgetBtn: { marginTop: 4 }
})
