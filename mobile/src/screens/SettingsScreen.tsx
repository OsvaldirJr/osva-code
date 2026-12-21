import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native'
import Constants from 'expo-constants'
import { Button } from '../components/Button'
import { CONNECTION_LABEL } from '../components/connectionStatus'
import { useHostsStore, useRemote, useRemoteStore } from '../connection/RemoteContext'
import { colors, mono, radius } from '../theme'

function Row({ label, value, monospace, last }: { label: string; value: string; monospace?: boolean; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowBorder]}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, monospace && styles.mono]} numberOfLines={3} selectable>
        {value}
      </Text>
    </View>
  )
}

export function SettingsScreen() {
  const hosts = useHostsStore()
  const store = useRemoteStore()
  const { host, status, connection, latencyMs } = useRemote()
  const appVersion = Constants.expoConfig?.version ?? '—'

  const forget = () => {
    Alert.alert(
      `Esquecer ${store.name}?`,
      'Você vai precisar ler o QR de novo para conectar. Para revogar o acesso de vez, remova este aparelho no computador.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Esquecer', style: 'destructive', onPress: () => void hosts.forget(store) }
      ]
    )
  }

  const hostRows: { label: string; value: string; monospace?: boolean }[] = [
    { label: 'Nome', value: status?.hostName || host?.hostName || '—' },
    {
      label: 'Conexão',
      value: connection === 'online' && latencyMs !== null ? `Online · ${latencyMs} ms` : CONNECTION_LABEL[connection]
    }
  ]
  if (status) {
    hostRows.push({ label: 'Sistema', value: status.platform })
    hostRows.push({ label: 'OsvaCode no computador', value: status.appVersion })
  }
  if (host) {
    hostRows.push({ label: 'Id deste aparelho', value: host.deviceId, monospace: true })
    if (host.urls.length > 0) {
      hostRows.push({ label: 'Endereços', value: host.urls.join('\n'), monospace: true })
    }
  }

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Text style={styles.section}>Computador na tela</Text>
      <View style={styles.card}>
        {hostRows.map((item, idx) => (
          <Row key={item.label} label={item.label} value={item.value} monospace={item.monospace} last={idx === hostRows.length - 1} />
        ))}
      </View>

      <Button label="Parear outro computador" variant="secondary" onPress={() => hosts.setAdding(true)} />
      <Button label="Esquecer este computador" variant="danger" onPress={forget} />

      <Text style={styles.section}>Aplicativo</Text>
      <View style={styles.card}>
        <Row label="Versão" value={appVersion} last />
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 28, gap: 12 },
  section: {
    color: colors.muted,
    fontSize: 11.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginTop: 6,
    marginLeft: 4
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 14
  },
  row: {
    paddingVertical: 12,
    gap: 3
  },
  rowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  label: { color: colors.muted, fontSize: 12 },
  value: { color: colors.text, fontSize: 14.5, lineHeight: 20 },
  mono: { fontFamily: mono, fontSize: 12, color: colors.textSoft }
})
