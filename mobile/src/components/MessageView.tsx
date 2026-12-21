import { memo, useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import type { RemoteMessage, RemotePermissionDecision } from '../../../src/shared/remote'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'
import { Button } from './Button'
import { MarkdownText } from './MarkdownText'

function Cursor() {
  const { palette } = useTheme()
  const [on, setOn] = useState(true)
  useEffect(() => {
    const timer = setInterval(() => setOn((v) => !v), 500)
    return () => clearInterval(timer)
  }, [])
  return <Text style={[styles.cursor, { color: palette.accent, opacity: on ? 1 : 0 }]}>▍</Text>
}

interface Props {
  message: RemoteMessage
  onPermission: (permissionId: string, decision: RemotePermissionDecision) => void
  disabled: boolean
}

function cleanUserContent(content: string): { spoken: string; hasAttachment: boolean } {
  const attachmentAt = content.search(/(?:^|\n)--- (Arquivo anexado|Pasta anexada|Artefato ativo)/)
  const raw = attachmentAt >= 0 ? content.slice(0, attachmentAt) : content
  const spoken = raw.replace(/^\[Imagem anexada:.*\]$/gm, '').trim()
  return { spoken, hasAttachment: attachmentAt >= 0 }
}

export const MessageView = memo(function MessageView({ message, onPermission, disabled }: Props) {
  const { palette } = useTheme()

  switch (message.kind) {
    case 'user': {
      const { spoken, hasAttachment } = cleanUserContent(message.content)
      return (
        <View style={styles.userRow}>
          <View
            style={[
              styles.userBubble,
              {
                backgroundColor: palette.userBubbleBg,
                borderColor: palette.userBubbleBorder
              }
            ]}
          >
            {spoken ? (
              <Text style={[styles.userText, { color: palette.text }]} selectable>
                {spoken}
              </Text>
            ) : null}
            {(message.images > 0 || hasAttachment) ? (
              <View style={styles.attachments}>
                {message.images > 0 ? (
                  <View style={[styles.attachChip, { backgroundColor: palette.panel, borderColor: palette.border }]}>
                    <Text style={[styles.attachText, { color: palette.muted }]}>
                      {message.images === 1 ? '1 imagem anexada' : `${message.images} imagens anexadas`}
                    </Text>
                  </View>
                ) : null}
                {hasAttachment ? (
                  <View style={[styles.attachChip, { backgroundColor: palette.panel, borderColor: palette.border }]}>
                    <Text style={[styles.attachText, { color: palette.muted }]}>Arquivo anexado</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      )
    }

    case 'assistant':
      return (
        <View style={styles.assistantRow}>
          {message.content ? <MarkdownText content={message.content} color={palette.text} /> : null}
          {message.streaming ? <Cursor /> : null}
        </View>
      )

    case 'tool': {
      const statusMeta = {
        awaiting: { label: 'Aguardando aprovação', color: palette.warning, bg: palette.warningBg, border: palette.warningBorder },
        running: { label: 'Executando', color: palette.accent, bg: palette.accentSoft, border: palette.accentBorder },
        ok: { label: 'Concluída', color: palette.online, bg: palette.mintSoft, border: palette.border },
        error: { label: 'Erro', color: palette.danger, bg: palette.dangerBg, border: palette.dangerBorder },
        denied: { label: 'Negada', color: palette.muted, bg: palette.panelAlt, border: palette.border }
      }[message.status]

      const { permissionId } = message
      return (
        <View
          style={[
            styles.card,
            {
              backgroundColor: message.status === 'awaiting' ? palette.warningBg : palette.panel,
              borderColor: statusMeta.border
            }
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: palette.text }]} numberOfLines={1}>
              {message.toolName}
              {message.serverName ? <Text style={[styles.meta, { color: palette.muted }]}> · {message.serverName}</Text> : null}
            </Text>
            <View style={[styles.statusPill, { backgroundColor: statusMeta.bg }]}>
              {message.status === 'running' ? <ActivityIndicator size="small" color={statusMeta.color} /> : null}
              <Text style={[styles.statusText, { color: statusMeta.color }]}>{statusMeta.label}</Text>
            </View>
          </View>
          {message.explanation ? (
            <Text style={[styles.cardBody, { color: palette.textSoft }]}>{message.explanation}</Text>
          ) : null}
          {message.summary ? (
            <View style={[styles.summaryBox, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
              <Text style={[styles.summary, { color: palette.muted }]} numberOfLines={8} selectable>
                {message.summary}
              </Text>
            </View>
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
        <View style={[styles.card, { backgroundColor: palette.dangerBg, borderColor: palette.dangerBorder }]}>
          <Text style={[styles.errorText, { color: palette.danger }]} selectable>
            {message.content}
          </Text>
        </View>
      )

    case 'compact':
      return (
        <View style={[styles.noteRow, { borderLeftColor: palette.borderStrong }]}>
          <Text style={[styles.noteTitle, { color: palette.muted }]}>Conversa resumida</Text>
          {message.summary ? (
            <Text style={[styles.meta, { color: palette.muted }]} numberOfLines={4}>
              {message.summary}
            </Text>
          ) : null}
        </View>
      )

    case 'agent': {
      const agentColor =
        message.status === 'running' ? palette.accent : message.status === 'ok' ? palette.online : palette.danger
      const agentLabel = message.status === 'running' ? 'Trabalhando' : message.status === 'ok' ? 'Concluído' : 'Erro'
      return (
        <View style={[styles.card, { backgroundColor: palette.panel, borderColor: palette.border }]}>
          <View style={styles.cardHeader}>
            <Text style={[styles.agentTitle, { color: palette.text }]} numberOfLines={1}>
              {message.name}
              {message.role ? <Text style={[styles.meta, { color: palette.muted }]}> · {message.role}</Text> : null}
            </Text>
            <Text style={[styles.statusText, { color: agentColor }]}>{agentLabel}</Text>
          </View>
          {message.summary ? (
            <Text style={[styles.meta, { color: palette.textSoft }]} numberOfLines={4}>
              {message.summary}
            </Text>
          ) : null}
        </View>
      )
    }
  }
})

const styles = StyleSheet.create({
  userRow: { alignItems: 'flex-end', marginVertical: 6 },
  userBubble: {
    maxWidth: '85%',
    borderRadius: 18,
    borderBottomRightRadius: 5,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8
  },
  userText: { fontSize: 15.5, lineHeight: 22.5 },
  attachments: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  attachChip: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  attachText: { fontSize: 12 },
  assistantRow: {
    width: '100%',
    paddingVertical: 8,
    marginVertical: 2
  },
  cursor: { fontSize: 16, marginTop: 4 },
  meta: { fontSize: 12.5, lineHeight: 18, fontWeight: '400' },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginVertical: 6,
    gap: 8
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontFamily: mono, fontSize: 13, fontWeight: '600' },
  agentTitle: { flex: 1, fontSize: 14, fontWeight: '600' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999
  },
  statusText: { fontSize: 11.5, fontWeight: '600' },
  cardBody: { fontSize: 14, lineHeight: 20 },
  summaryBox: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10
  },
  summary: { fontFamily: mono, fontSize: 12, lineHeight: 17 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  action: { flex: 1 },
  errorText: { fontSize: 14, lineHeight: 20 },
  noteRow: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginVertical: 4,
    gap: 3,
    borderLeftWidth: 2
  },
  noteTitle: { fontSize: 12.5, fontWeight: '600' }
})
