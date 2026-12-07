import { memo, useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { RemoteMessage, RemotePermissionDecision } from '../../../src/shared/remote'
import { colors, mono } from '../theme'
import { Button } from './Button'

type Segment = { code: boolean; text: string }

/** Separa blocos ``` do texto comum (sem markdown completo). */
function splitCode(content: string): Segment[] {
  const parts = content.split('```')
  return parts
    .map((part, index) => {
      const code = index % 2 === 1
      // A primeira linha do bloco costuma ser a linguagem (```ts).
      const text = code ? part.replace(/^[\w+-]*\n/, '').replace(/\n$/, '') : part.trim()
      return { code, text }
    })
    .filter((segment) => segment.text.length > 0)
}

function RichText({ content, color }: { content: string; color: string }) {
  const segments = splitCode(content)
  return (
    <View style={styles.rich}>
      {segments.map((segment, index) =>
        segment.code ? (
          <View key={index} style={styles.code}>
            <Text style={styles.codeText} selectable>
              {segment.text}
            </Text>
          </View>
        ) : (
          <Text key={index} style={[styles.text, { color }]} selectable>
            {segment.text}
          </Text>
        )
      )}
    </View>
  )
}

function Cursor() {
  const [on, setOn] = useState(true)
  useEffect(() => {
    const timer = setInterval(() => setOn((v) => !v), 500)
    return () => clearInterval(timer)
  }, [])
  return <Text style={[styles.cursor, { opacity: on ? 1 : 0 }]}>▍</Text>
}

const TOOL_STATUS: Record<Extract<RemoteMessage, { kind: 'tool' }>['status'], { label: string; color: string }> = {
  awaiting: { label: 'Aguardando aprovação', color: colors.warning },
  running: { label: 'Executando', color: colors.accent },
  ok: { label: 'Concluída', color: colors.online },
  error: { label: 'Erro', color: colors.danger },
  denied: { label: 'Negada', color: colors.muted }
}

const AGENT_STATUS: Record<Extract<RemoteMessage, { kind: 'agent' }>['status'], { label: string; color: string }> = {
  running: { label: 'Trabalhando', color: colors.accent },
  ok: { label: 'Concluído', color: colors.online },
  error: { label: 'Erro', color: colors.danger }
}

interface Props {
  message: RemoteMessage
  onPermission: (permissionId: string, decision: RemotePermissionDecision) => void
  disabled: boolean
}

export const MessageView = memo(function MessageView({ message, onPermission, disabled }: Props) {
  switch (message.kind) {
    case 'user':
      return (
        <View style={[styles.bubble, styles.user]}>
          <RichText content={message.content} color={colors.text} />
          {message.images > 0 ? (
            <Text style={styles.meta}>{message.images === 1 ? '1 imagem' : `${message.images} imagens`}</Text>
          ) : null}
        </View>
      )
    case 'assistant':
      return (
        <View style={[styles.bubble, styles.assistant]}>
          {message.content ? <RichText content={message.content} color={colors.text} /> : null}
          {message.streaming ? <Cursor /> : null}
        </View>
      )
    case 'tool': {
      const status = TOOL_STATUS[message.status]
      const { permissionId } = message
      return (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {message.toolName}
              {message.serverName ? <Text style={styles.meta}> · {message.serverName}</Text> : null}
            </Text>
            <Text style={[styles.status, { color: status.color }]}>{status.label}</Text>
          </View>
          {message.explanation ? <Text style={styles.cardBody}>{message.explanation}</Text> : null}
          {message.summary ? (
            <Text style={styles.summary} numberOfLines={8}>
              {message.summary}
            </Text>
          ) : null}
          {message.status === 'awaiting' && permissionId ? (
            <View style={styles.actions}>
              <Button small label="Permitir" onPress={() => onPermission(permissionId, 'allow')} disabled={disabled} style={styles.action} />
              <Button small variant="secondary" label="Sempre" onPress={() => onPermission(permissionId, 'allow-always')} disabled={disabled} style={styles.action} />
              <Button small variant="danger" label="Negar" onPress={() => onPermission(permissionId, 'deny')} disabled={disabled} style={styles.action} />
            </View>
          ) : null}
        </View>
      )
    }
    case 'error':
      return (
        <View style={[styles.card, styles.errorCard]}>
          <Text style={styles.errorText}>{message.content}</Text>
        </View>
      )
    case 'compact':
      return (
        <View style={styles.row}>
          <Text style={styles.rowTitle}>Conversa resumida</Text>
          {message.summary ? (
            <Text style={styles.meta} numberOfLines={4}>
              {message.summary}
            </Text>
          ) : null}
        </View>
      )
    case 'agent': {
      const status = AGENT_STATUS[message.status]
      return (
        <View style={styles.row}>
          <View style={styles.cardHeader}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {message.name}
              {message.role ? <Text style={styles.meta}> · {message.role}</Text> : null}
            </Text>
            <Text style={[styles.status, { color: status.color }]}>{status.label}</Text>
          </View>
          {message.summary ? (
            <Text style={styles.meta} numberOfLines={4}>
              {message.summary}
            </Text>
          ) : null}
        </View>
      )
    }
  }
})

const styles = StyleSheet.create({
  bubble: { maxWidth: '88%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9, marginVertical: 4 },
  user: { alignSelf: 'flex-end', backgroundColor: colors.userBubble, borderBottomRightRadius: 4 },
  assistant: {
    alignSelf: 'flex-start',
    backgroundColor: colors.panel,
    borderBottomLeftRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border
  },
  rich: { gap: 6 },
  text: { fontSize: 15, lineHeight: 21 },
  code: { backgroundColor: '#05070b', borderRadius: 8, padding: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  codeText: { fontFamily: mono, fontSize: 12, lineHeight: 17, color: colors.text },
  cursor: { color: colors.accent, fontSize: 15 },
  meta: { color: colors.muted, fontSize: 12, fontWeight: '400' },
  card: {
    backgroundColor: colors.panel,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 10,
    marginVertical: 4,
    gap: 6
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, color: colors.text, fontFamily: mono, fontSize: 13 },
  status: { fontSize: 12, fontWeight: '600' },
  cardBody: { color: colors.text, fontSize: 14, lineHeight: 19 },
  summary: { color: colors.muted, fontFamily: mono, fontSize: 12, lineHeight: 16 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  action: { flex: 1 },
  errorCard: { borderColor: 'rgba(248,113,113,0.5)', backgroundColor: '#1c1013' },
  errorText: { color: colors.danger, fontSize: 14 },
  row: { paddingHorizontal: 10, paddingVertical: 6, marginVertical: 2, gap: 3, borderLeftWidth: 2, borderLeftColor: colors.border },
  rowTitle: { flex: 1, color: colors.text, fontSize: 13, fontWeight: '600' }
})
