import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native'
import Constants from 'expo-constants'
import { Button } from '../components/Button'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { colors, mono } from '../theme'

function Row({ label, value, monospace }: { label: string; value: string; monospace?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, monospace && styles.mono]} numberOfLines={2} selectable>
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

export function SettingsScreen() {
  const store = useRemoteStore()
  const { host, status, connection, latencyMs } = useRemote()
  const appVersion = Constants.expoConfig?.version ?? '—'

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

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      <Text style={styles.section}>Computador pareado</Text>
      <View style={styles.card}>
        <Row label="Nome" value={status?.hostName || host?.hostName || '—'} />
        <Row label="Conexão" value={connection === 'online' && latencyMs !== null ? `Online · ${latencyMs} ms` : CONNECTION_LABEL[connection]} />
        {status ? <Row label="Sistema" value={status.platform} /> : null}
        {status ? <Row label="OsvaCode no computador" value={status.appVersion} /> : null}
        {host ? <Row label="Id deste aparelho" value={host.deviceId} monospace /> : null}
        {host && host.urls.length > 0 ? <Row label="Endereços" value={host.urls.join('\n')} monospace /> : null}
      </View>
      <Button label="Esquecer este computador" variant="danger" onPress={forget} />

      <Text style={styles.section}>App</Text>
      <View style={styles.card}>
        <Row label="Versão" value={appVersion} />
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 12 },
  section: { color: colors.muted, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 8 },
  card: {
    backgroundColor: colors.panel,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 14
  },
  row: {
    paddingVertical: 11,
    gap: 3,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  label: { color: colors.muted, fontSize: 12 },
  value: { color: colors.text, fontSize: 15 },
  mono: { fontFamily: mono, fontSize: 12 }
})
