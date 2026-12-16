// Precisa vir antes de tudo: configura o gerador aleatório do tweetnacl.
import './src/crypto'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, AppState, BackHandler, StyleSheet, Text, View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import * as Linking from 'expo-linking'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import type { RemoteSessionSummary } from '../src/shared/remote'
import { REMOTE_PAIR_URL_PREFIX } from '../src/shared/remote'
import { decodePairingLink } from '../src/shared/remoteCrypto'
import { HostsStore } from './src/connection/HostsStore'
import { HostsProvider, RemoteProvider, useHosts, useHostsStore, useRemote } from './src/connection/RemoteContext'
import { StatusHeader } from './src/components/StatusHeader'
import { TabBar, type TabKey } from './src/components/TabBar'
import { Toasts } from './src/components/Toasts'
import { ConversationScreen } from './src/screens/ConversationScreen'
import { NewConversationScreen } from './src/screens/NewConversationScreen'
import { PairingScreen } from './src/screens/PairingScreen'
import { SessionsScreen } from './src/screens/SessionsScreen'
import { SettingsScreen } from './src/screens/SettingsScreen'
import { TerminalScreen } from './src/screens/TerminalScreen'
import { TerminalsScreen } from './src/screens/TerminalsScreen'
import { colors } from './src/theme'

const store = new HostsStore()

type Route =
  | { name: 'conversation'; session: RemoteSessionSummary; firstMessage?: string }
  | { name: 'new' }
  | { name: 'terminal'; sessionId: string }

/** Liga a conexão ao ciclo de vida do app e aos links osvacode://pair. */
function useAppLifecycle() {
  const remote = useHostsStore()
  const url = Linking.useURL()
  const handled = useRef<string | null>(null)

  useEffect(() => {
    void remote.init()
    const sub = AppState.addEventListener('change', (state) => {
      remote.setForeground(state === 'active')
    })
    return () => sub.remove()
  }, [remote])

  useEffect(() => {
    if (!url || handled.current === url) return
    handled.current = url
    // Aceita osvacode://pair?p=... (câmera do sistema) e variações com barra extra.
    const match = /[?&]p=([^&#]+)/.exec(url)
    if (!url.startsWith('osvacode:') || !match) return
    const payload = decodePairingLink(REMOTE_PAIR_URL_PREFIX + decodeURIComponent(match[1]))
    if (payload) remote.startPairing(payload)
    else remote.toast('Link de pareamento inválido.')
  }, [url, remote])
}

function MainTabs() {
  const insets = useSafeAreaInsets()
  const sessions = useRemote((s) => s.sessions)
  const [tab, setTab] = useState<TabKey>('sessions')
  const [route, setRoute] = useState<Route | null>(null)
  const back = useCallback(() => setRoute(null), [])
  const openTerminal = useCallback((sessionId: string) => setRoute({ name: 'terminal', sessionId }), [])
  const openStarted = useCallback(
    (session: RemoteSessionSummary, firstMessage: string) => setRoute({ name: 'conversation', session, firstMessage }),
    []
  )

  useEffect(() => {
    if (!route) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setRoute(null)
      return true
    })
    return () => sub.remove()
  }, [route])

  if (route) {
    return (
      <View style={[styles.flex, { paddingTop: insets.top }]}>
        {route.name === 'conversation' ? (
          <ConversationScreen key={route.session.id} session={route.session} firstMessage={route.firstMessage} onBack={back} />
        ) : route.name === 'new' ? (
          <NewConversationScreen onBack={back} onStarted={openStarted} />
        ) : (
          <TerminalScreen key={route.sessionId} sessionId={route.sessionId} onBack={back} />
        )}
      </View>
    )
  }

  return (
    <View style={[styles.flex, { paddingTop: insets.top }]}>
      <StatusHeader />
      <View style={styles.flex}>
        {tab === 'sessions' ? (
          <SessionsScreen
            onOpen={(session) => setRoute({ name: 'conversation', session })}
            onNew={() => setRoute({ name: 'new' })}
          />
        ) : null}
        {tab === 'terminals' ? <TerminalsScreen onOpen={openTerminal} /> : null}
        {tab === 'settings' ? <SettingsScreen /> : null}
      </View>
      <TabBar active={tab} onChange={setTab} badge={{ sessions: sessions.some((s) => s.awaitingPermission) }} />
    </View>
  )
}

function Root() {
  useAppLifecycle()
  const { loading, active, adding, pairingHost } = useHosts()

  let content
  if (loading) {
    content = (
      <View style={[styles.flex, styles.center]}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.loading}>OsvaCode</Text>
      </View>
    )
  } else if (!active || adding || pairingHost) {
    content = <PairingScreen />
  } else {
    // a chave refaz as telas ao trocar: nada do computador anterior fica aberto
    content = (
      <RemoteProvider key={active.id} store={active}>
        <MainTabs />
      </RemoteProvider>
    )
  }

  return (
    <View style={styles.flex}>
      {content}
      <Toasts />
    </View>
  )
}

export default function App() {
  return (
    <SafeAreaProvider>
      <HostsProvider store={store}>
        <StatusBar style="light" />
        <Root />
      </HostsProvider>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  loading: { color: colors.muted, fontSize: 14 }
})
