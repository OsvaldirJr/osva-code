import { useCallback, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { decodePairingLink } from '../../../src/shared/remoteCrypto'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { Button } from '../components/Button'
import { colors } from '../theme'

/** Lê o QR (ou o link colado) e inicia o pareamento. */
export function PairingScreen() {
  const store = useRemoteStore()
  const { pairingHost, pairMessage, relayUrl } = useRemote()
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [link, setLink] = useState('')
  const [relayDraft, setRelayDraft] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const lastScan = useRef<{ data: string; at: number } | null>(null)
  const relayText = relayDraft ?? relayUrl

  const saveRelay = (): void => {
    if (relayDraft === null) return
    if (store.setRelayUrl(relayDraft)) {
      setRelayDraft(null)
      setLocalError(null)
    } else {
      setLocalError('Endereço de relay inválido. Exemplo: relay.seudominio.com')
    }
  }

  const submit = useCallback(
    (text: string): boolean => {
      const payload = decodePairingLink(text)
      if (!payload) {
        const result = store.pairWithCode(text)
        if (result === 'ok') {
          setLocalError(null)
          return true
        }
        setLocalError(
          result === 'no-relay'
            ? 'Para usar o código, informe o endereço do relay abaixo.'
            : 'Isso não é um QR, link ou código de acesso do OsvaCode.'
        )
        return false
      }
      setLocalError(null)
      store.startPairing(payload)
      return true
    },
    [store]
  )

  const onScan = useCallback(
    (result: BarcodeScanningResult) => {
      if (pairingHost) return
      const now = Date.now()
      // A câmera dispara várias vezes por segundo: ignora o mesmo código por 3 s.
      if (lastScan.current && lastScan.current.data === result.data && now - lastScan.current.at < 3_000) return
      lastScan.current = { data: result.data, at: now }
      submit(result.data)
    },
    [pairingHost, submit]
  )

  const error = localError ?? pairMessage

  if (pairingHost) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.connectingTitle}>Conectando a {pairingHost}…</Text>
        <Text style={styles.muted}>Deixe o OsvaCode aberto no computador.</Text>
        <Button label="Cancelar" variant="secondary" onPress={() => store.cancelPairing()} style={styles.cancel} />
      </View>
    )
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>Parear com o computador</Text>
        <Text style={styles.muted}>No OsvaCode do computador, abra Configurações → Acesso remoto → Parear e aponte a câmera para o QR. Com o acesso por código ligado, basta digitar o código lá de baixo.</Text>

        {error ? (
          <View style={styles.error}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <View style={styles.cameraBox}>
          {!permission ? (
            <ActivityIndicator color={colors.accent} />
          ) : permission.granted ? (
            <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScan} />
          ) : (
            <View style={styles.permission}>
              <Text style={styles.permissionText}>Precisamos da câmera para ler o QR.</Text>
              {permission.canAskAgain ? (
                <Button label="Permitir câmera" onPress={() => void requestPermission()} />
              ) : (
                <Button label="Abrir ajustes" variant="secondary" onPress={() => void Linking.openSettings()} />
              )}
            </View>
          )}
          {permission?.granted ? <View pointerEvents="none" style={styles.frame} /> : null}
        </View>

        <Text style={styles.label}>Ou digite o código de acesso / cole o link</Text>
        <TextInput
          value={link}
          onChangeText={setLink}
          placeholder="482 915 337 · K7MQ-3XZP-9TRA-B2WD"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          style={styles.input}
          returnKeyType="go"
          onSubmitEditing={() => {
            if (link.trim()) submit(link)
          }}
        />
        <Button label="Conectar" onPress={() => submit(link)} disabled={!link.trim()} />

        <Text style={styles.label}>Servidor relay (para o código de acesso)</Text>
        <TextInput
          value={relayText}
          onChangeText={setRelayDraft}
          placeholder="relay.osvacode.tech (padrão)"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={styles.input}
          returnKeyType="done"
          onSubmitEditing={saveRelay}
        />
        {relayDraft !== null && relayDraft.trim() !== relayUrl ? (
          <Button label="Salvar relay" variant="secondary" onPress={saveRelay} />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 20, gap: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: colors.bg, padding: 24 },
  title: { color: colors.text, fontSize: 24, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20, textAlign: 'left' },
  connectingTitle: { color: colors.text, fontSize: 18, fontWeight: '600', textAlign: 'center' },
  cancel: { marginTop: 12, minWidth: 160 },
  error: { backgroundColor: '#1c1013', borderColor: 'rgba(248,113,113,0.5)', borderWidth: 1, borderRadius: 10, padding: 12 },
  errorText: { color: colors.danger, fontSize: 14 },
  cameraBox: {
    aspectRatio: 1,
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.panel,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border
  },
  frame: { position: 'absolute', width: '62%', height: '62%', borderWidth: 2, borderColor: colors.accent, borderRadius: 14 },
  permission: { alignItems: 'center', gap: 12, padding: 20 },
  permissionText: { color: colors.text, fontSize: 15, textAlign: 'center' },
  label: { color: colors.muted, fontSize: 13, marginTop: 6 },
  input: {
    backgroundColor: colors.panel,
    color: colors.text,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 14
  }
})
