import { useCallback, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { decodePairingLink } from '../../../src/shared/remoteCrypto'
import { BrandLogo } from '../components/BrandLogo'
import { Button } from '../components/Button'
import { MonitorIcon } from '../components/Icons'
import { useRemote, useRemoteStore } from '../connection/RemoteContext'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'

/** Lê o QR (ou o link colado) e inicia o pareamento. */
export function PairingScreen() {
  const store = useRemoteStore()
  const { palette } = useTheme()
  const { pairingHost, pairMessage } = useRemote()
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [link, setLink] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  const lastScan = useRef<{ data: string; at: number } | null>(null)

  const submit = useCallback(
    (text: string): boolean => {
      const payload = decodePairingLink(text)
      if (!payload) {
        setLocalError('Isso não é um QR de pareamento do OsvaCode.')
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
      <View style={[styles.center, { backgroundColor: palette.bg, paddingTop: insets.top }]}>
        <BrandLogo size={68} />
        <ActivityIndicator color={palette.accent} size="large" style={styles.connectingSpinner} />
        <Text style={[styles.connectingTitle, { color: palette.text }]}>Conectando a {pairingHost}…</Text>
        <Text style={[styles.connectingSub, { color: palette.muted }]}>Mantenha o OsvaCode aberto no computador.</Text>
        <Button label="Cancelar" variant="secondary" onPress={() => store.cancelPairing()} style={styles.cancel} />
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: palette.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 28 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.hero}>
          <BrandLogo size={54} showWordmark wordmarkSize={24} subtitle="Acesso remoto criptografado" />
        </View>

        <View style={[styles.guideCard, { backgroundColor: palette.panel, borderColor: palette.border }]}>
          <View style={styles.guideHeader}>
            <MonitorIcon color={palette.accent} size={18} />
            <Text style={[styles.guideTitle, { color: palette.text }]}>Parear com o computador</Text>
          </View>
          <Text style={[styles.guideText, { color: palette.textSoft }]}>
            No OsvaCode do computador, abra <Text style={{ fontWeight: '600', color: palette.text }}>Configurações → Acesso remoto → Parear</Text> e aponte a câmera para o QR.
          </Text>
        </View>

        {error ? (
          <View style={[styles.error, { backgroundColor: palette.dangerBg, borderColor: palette.dangerBorder }]}>
            <Text style={[styles.errorText, { color: palette.danger }]}>{error}</Text>
          </View>
        ) : null}

        <View style={[styles.cameraBox, { backgroundColor: palette.panel, borderColor: palette.borderStrong }]}>
          {!permission ? (
            <ActivityIndicator color={palette.accent} />
          ) : permission.granted ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={onScan}
            />
          ) : (
            <View style={styles.permission}>
              <Text style={[styles.permissionText, { color: palette.text }]}>Precisamos da câmera para ler o QR.</Text>
              {permission.canAskAgain ? (
                <Button label="Permitir câmera" onPress={() => void requestPermission()} />
              ) : (
                <Button label="Abrir ajustes" variant="secondary" onPress={() => void Linking.openSettings()} />
              )}
            </View>
          )}
          {permission?.granted ? (
            <View pointerEvents="none" style={styles.reticle}>
              <View style={[styles.corner, styles.cornerTL, { borderColor: palette.accent }]} />
              <View style={[styles.corner, styles.cornerTR, { borderColor: palette.accent }]} />
              <View style={[styles.corner, styles.cornerBL, { borderColor: palette.accent }]} />
              <View style={[styles.corner, styles.cornerBR, { borderColor: palette.accent }]} />
            </View>
          ) : null}
        </View>

        <View style={[styles.linkCard, { backgroundColor: palette.panel, borderColor: palette.border }]}>
          <Text style={[styles.label, { color: palette.muted }]}>Ou cole o link de pareamento</Text>
          <TextInput
            value={link}
            onChangeText={setLink}
            placeholder="osvacode://pair?p=…"
            placeholderTextColor={palette.muted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.input,
              {
                backgroundColor: palette.panelAlt,
                color: palette.text,
                borderColor: palette.border
              }
            ]}
            returnKeyType="go"
            onSubmitEditing={() => {
              if (link.trim()) submit(link)
            }}
          />
          <Button label="Conectar" onPress={() => submit(link)} disabled={!link.trim()} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  hero: { paddingVertical: 4 },
  guideCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 6
  },
  guideHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  guideTitle: { fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  guideText: { fontSize: 13.5, lineHeight: 20 },
  connectingSpinner: { marginTop: 10 },
  connectingTitle: { fontSize: 19, fontWeight: '700', textAlign: 'center', letterSpacing: -0.3 },
  connectingSub: { fontSize: 14, textAlign: 'center' },
  cancel: { marginTop: 12, minWidth: 160 },
  error: { borderWidth: 1, borderRadius: 12, padding: 12 },
  errorText: { fontSize: 13.5, lineHeight: 19 },
  cameraBox: {
    aspectRatio: 1,
    width: '100%',
    borderRadius: 20,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1
  },
  reticle: { position: 'absolute', width: '62%', height: '62%' },
  corner: { position: 'absolute', width: 28, height: 28, borderWidth: 3 },
  cornerTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 12 },
  cornerTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 12 },
  cornerBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 12 },
  cornerBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 12 },
  permission: { alignItems: 'center', gap: 12, padding: 24 },
  permissionText: { fontSize: 15, textAlign: 'center', fontWeight: '500' },
  linkCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  label: { fontSize: 12.5, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  input: {
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontFamily: mono,
    fontSize: 13.5
  }
})
