import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { decodePairingLink } from '../../../src/shared/remoteCrypto'
import { useHosts, useHostsStore } from '../connection/RemoteContext'
import { BrandLogo } from '../components/BrandLogo'
import { Button } from '../components/Button'
import { colors, radius } from '../theme'

/** Lê o QR (ou o link colado) e inicia o pareamento. */
export function PairingScreen() {
  const store = useHostsStore()
  const { pairingHost, pairMessage, relayUrl, active } = useHosts()
  /** Já há computador pareado: dá para desistir e voltar. */
  const canLeave = active !== null
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [link, setLink] = useState('')
  const [relayDraft, setRelayDraft] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const lastScan = useRef<{ data: string; at: number } | null>(null)
  const relayText = relayDraft ?? relayUrl

  useEffect(() => {
    if (!canLeave) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (pairingHost) store.cancelPairing()
      else store.setAdding(false)
      return true
    })
    return () => sub.remove()
  }, [canLeave, pairingHost, store])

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
        <Text style={styles.mutedCenter}>Deixe o OsvaCode aberto no computador.</Text>
        <Button label="Cancelar" variant="secondary" onPress={() => store.cancelPairing()} style={styles.cancel} />
      </View>
    )
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 20, paddingBottom: Math.max(insets.bottom, 16) + 28 }
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <BrandLogo size={48} />
          <Text style={styles.title}>{canLeave ? 'Parear outro computador' : 'Parear com o computador'}</Text>
          <Text style={styles.muted}>
            No OsvaCode do computador, abra Configurações → Acesso remoto → Parear e aponte a câmera para o QR, ou informe o código abaixo.
          </Text>
        </View>

        {canLeave ? <Button label="Voltar" variant="secondary" onPress={() => store.setAdding(false)} /> : null}

        {error ? (
          <View style={styles.error}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <View style={styles.cameraBox}>
          {!permission ? (
            <ActivityIndicator color={colors.accent} />
          ) : permission.granted ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={onScan}
            />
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

        <View style={styles.card}>
          <Text style={styles.label}>Código de acesso ou link</Text>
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
        </View>

        <View style={styles.card}>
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
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 18, gap: 16 },
  hero: { gap: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: colors.bg, padding: 24 },
  title: { color: colors.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.3 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  mutedCenter: { color: colors.muted, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  connectingTitle: { color: colors.text, fontSize: 18, fontWeight: '600', textAlign: 'center' },
  cancel: { marginTop: 12, minWidth: 160 },
  error: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 12
  },
  errorText: { color: colors.danger, fontSize: 13.5, lineHeight: 19 },
  cameraBox: {
    aspectRatio: 1,
    width: '100%',
    borderRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderStrong
  },
  frame: { position: 'absolute', width: '62%', height: '62%', borderWidth: 2, borderColor: colors.accent, borderRadius: 18 },
  permission: { alignItems: 'center', gap: 12, padding: 20 },
  permissionText: { color: colors.text, fontSize: 15, textAlign: 'center' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 14,
    gap: 10
  },
  label: { color: colors.textSoft, fontSize: 13, fontWeight: '600' },
  input: {
    backgroundColor: colors.bg,
    color: colors.text,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14
  }
})
