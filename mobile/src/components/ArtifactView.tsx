import { memo, useMemo, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { chatDocument, isFullPage, SERIES } from '../../../src/shared/artifactView'
import { colors, mono, radius } from '../theme'
import { ScreenHeader } from './ScreenHeader'

const MIN_HEIGHT = 48
const START_HEIGHT = 200
const MAX_HEIGHT = 2400
/** Página completa: amostra de altura fixa; a navegação é na tela cheia. */
const PAGE_HEIGHT = 300
const MAX_REMEMBERED = 60

/** Altura já medida: a lista desmonta mensagens fora da tela, e sem isso o cartão pularia ao voltar. */
const heights = new Map<string, number>()

function rememberHeight(content: string, height: number): void {
  heights.delete(content)
  heights.set(content, height)
  if (heights.size > MAX_REMEMBERED) heights.delete(heights.keys().next().value as string)
}

const THEME = `:root{color-scheme:dark;${[
  `--bg:${colors.bg}`,
  `--bg-raised:${colors.surface}`,
  `--bg-raised-2:${colors.surfaceElevated}`,
  `--border:${colors.border}`,
  `--border-strong:${colors.borderStrong}`,
  `--text:${colors.text}`,
  `--text-soft:${colors.textSoft}`,
  `--text-dim:${colors.muted}`,
  `--accent:${colors.accent}`,
  `--accent-soft:${colors.accentSoft}`,
  `--ok:${colors.online}`,
  `--warn:${colors.warning}`,
  `--err:${colors.danger}`,
  ...SERIES.dark.map((color, index) => `--s${index + 1}:${color}`)
].join(';')}}`

/** Repassa ao app só a altura que o quadro de dentro informa. */
const HOST_SCRIPT = `addEventListener('message',function(e){
  if(e.source===window.frames[0]&&e.data&&e.data.__osvaView==='height'&&window.ReactNativeWebView)
    window.ReactNativeWebView.postMessage(String(e.data.height));
});`

interface Props {
  kind: 'html' | 'svg'
  title: string
  content: string
}

/** Página isolada e sem rede (ver chatDocument). */
function Frame({ kind, content, onHeight }: Omit<Props, 'title'> & { onHeight?: (height: number) => void }) {
  const [broken, setBroken] = useState(false)
  // objeto estável: a conversa chega de novo várias vezes por segundo e a página não pode recarregar
  const source = useMemo(
    () => ({ html: chatDocument(kind, content, THEME, 'dark', HOST_SCRIPT), baseUrl: '' }),
    [kind, content]
  )
  if (broken) return <Text style={styles.broken}>Não deu para desenhar esta visualização.</Text>
  return (
    <WebView<object>
      source={source}
      // '*' evita que o WebView entregue um endereço recusado ao navegador do sistema
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={(request) => request.url.startsWith('about:')}
      onMessage={(event: WebViewMessageEvent) => {
        const height = Number(event.nativeEvent.data)
        if (Number.isFinite(height)) onHeight?.(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height)))
      }}
      onRenderProcessGone={() => setBroken(true)}
      onContentProcessDidTerminate={() => setBroken(true)}
      scrollEnabled={!onHeight}
      bounces={false}
      overScrollMode="never"
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      setSupportMultipleWindows={false}
      domStorageEnabled={false}
      textZoom={100}
      style={styles.webview}
    />
  )
}

/** HTML ou SVG da resposta, desenhado dentro da conversa. */
export const ArtifactView = memo(function ArtifactView({ kind, title, content }: Props) {
  const page = kind === 'html' && isFullPage(content)
  const [height, setHeight] = useState(() => heights.get(content) ?? START_HEIGHT)
  const [showCode, setShowCode] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const onHeight = (value: number): void => {
    if (page) return
    rememberHeight(content, value)
    setHeight(value)
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <HeaderButton label={showCode ? 'Prévia' : 'Código'} onPress={() => setShowCode((value) => !value)} />
        <HeaderButton label="Ampliar" onPress={() => setExpanded(true)} />
      </View>
      {showCode ? (
        <ScrollView style={styles.code} nestedScrollEnabled>
          <Text style={styles.codeText} selectable>
            {content}
          </Text>
        </ScrollView>
      ) : (
        <View style={{ height: page ? PAGE_HEIGHT : height }} pointerEvents={page ? 'none' : 'auto'}>
          <Frame kind={kind} content={content} onHeight={onHeight} />
        </View>
      )}
      <Modal
        visible={expanded}
        animationType="slide"
        onRequestClose={() => setExpanded(false)}
        supportedOrientations={['portrait', 'landscape']}
      >
        <SafeAreaProvider>
          <Expanded kind={kind} title={title} content={content} onClose={() => setExpanded(false)} />
        </SafeAreaProvider>
      </Modal>
    </View>
  )
})

function Expanded({ kind, title, content, onClose }: Props & { onClose: () => void }) {
  const insets = useSafeAreaInsets()
  return (
    <View
      style={[
        styles.expanded,
        { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }
      ]}
    >
      <ScreenHeader title={title} onBack={onClose} />
      <View style={styles.flex}>
        <Frame kind={kind} content={content} />
      </View>
    </View>
  )
}

function HeaderButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  )
}

/** Lugar da prévia enquanto o modelo ainda escreve o HTML. */
export function ArtifactPending({ title }: { title?: string }) {
  return (
    <View style={[styles.card, styles.pending]}>
      <ActivityIndicator size="small" color={colors.accent} />
      <Text style={styles.pendingText} numberOfLines={1}>
        Montando a visualização{title ? `: ${title}` : ''}…
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    overflow: 'hidden'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 13,
    paddingRight: 6,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border
  },
  title: { flex: 1, color: colors.text, fontSize: 13.5, fontWeight: '600' },
  button: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.sm },
  buttonPressed: { backgroundColor: colors.surfaceElevated },
  buttonText: { color: colors.accent, fontSize: 12.5, fontWeight: '600' },
  webview: { flex: 1, backgroundColor: colors.surface },
  broken: { color: colors.muted, fontSize: 13, padding: 14 },
  code: { maxHeight: 320, backgroundColor: colors.codeBg },
  codeText: { fontFamily: mono, fontSize: 12, lineHeight: 17, color: colors.codeText, padding: 12 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 13, paddingVertical: 11 },
  pendingText: { flex: 1, color: colors.muted, fontSize: 13 },
  expanded: { flex: 1, backgroundColor: colors.bg }
})
