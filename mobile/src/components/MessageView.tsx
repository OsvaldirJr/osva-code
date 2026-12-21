import { memo, useEffect, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import type { RemoteMessage, RemotePermissionDecision } from '../../../src/shared/remote'
import { isPreviewFence, parseInfo, type FenceMeta } from '../../../src/shared/artifactView'
import { colors, mono, radius } from '../theme'
import { ArtifactPending, ArtifactView } from './ArtifactView'
import { Button } from './Button'
import { extractToolTarget, ToolActivityGroup, type MobileChatItem } from './ToolActivityGroup'

type CodeSegment =
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'preview'; meta: FenceMeta; text: string; closed: boolean }
  | { kind: 'text'; text: string }

/** Separa blocos ``` do texto comum preservando o nome da linguagem quando presente. */
function splitCodeBlocks(content: string): CodeSegment[] {
  const parts = content.split('```')
  return parts
    .map((part, index): CodeSegment => {
      if (index % 2 === 1) {
        const line = part.indexOf('\n')
        const meta = parseInfo(line < 0 ? '' : part.slice(0, line))
        const body = line < 0 ? '' : part.slice(line + 1).replace(/\s+$/, '')
        // a última parte ímpar ainda não recebeu o ``` de fechamento
        if (isPreviewFence(meta, body)) return { kind: 'preview', meta, text: body, closed: index < parts.length - 1 }
        const langMatch = /^([\w.+-]+)\n/.exec(part)
        const lang = langMatch?.[1] ?? ''
        const text = (langMatch ? part.slice(langMatch[0].length) : part.replace(/^\n/, '')).replace(/\n$/, '')
        return { kind: 'code', lang, text }
      }
      return { kind: 'text', text: part.trim() }
    })
    .filter((segment) => segment.kind === 'preview' || segment.text.length > 0)
}

/** Renderiza negrito (**texto**) e código inline (`texto`) dentro de um parágrafo. */
function InlineMarkdown({ text, color }: { text: string; color: string }) {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return (
    <Text style={[styles.text, { color }]} selectable>
      {tokens.map((token, idx) => {
        if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
          return (
            <Text key={idx} style={styles.bold}>
              {token.slice(2, -2)}
            </Text>
          )
        }
        if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
          return (
            <Text key={idx} style={styles.inlineCode}>
              {` ${token.slice(1, -1)} `}
            </Text>
          )
        }
        return token
      })}
    </Text>
  )
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  return (
    <View style={styles.codeBlock}>
      {lang ? (
        <View style={styles.codeHeader}>
          <Text style={styles.codeLang}>{lang}</Text>
        </View>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text style={styles.codeText} selectable>
          {text}
        </Text>
      </ScrollView>
    </View>
  )
}

function RichText({ content, color, streaming = false }: { content: string; color: string; streaming?: boolean }) {
  const segments = splitCodeBlocks(content)
  return (
    <View style={styles.rich}>
      {segments.map((segment, index) => {
        if (segment.kind === 'preview') {
          const { meta } = segment
          if (segment.closed && segment.text) {
            const kind = meta.language === 'svg' ? 'svg' : 'html'
            return (
              <ArtifactView
                key={index}
                kind={kind}
                title={meta.title ?? (kind === 'svg' ? 'Imagem SVG' : 'Página HTML')}
                content={segment.text}
              />
            )
          }
          if (streaming) return <ArtifactPending key={index} title={meta.title} />
          // resposta cortada no meio: mostra o código que chegou
          return <CodeBlock key={index} lang={meta.language} text={segment.text} />
        }
        if (segment.kind === 'code') {
          return <CodeBlock key={index} lang={segment.lang} text={segment.text} />
        }
        const lines = segment.text.split('\n')
        return (
          <View key={index} style={styles.textBlock}>
            {lines.map((line, lineIdx) => {
              const heading = /^(#{1,3})\s+(.+)$/.exec(line)
              if (heading) {
                return (
                  <Text key={lineIdx} style={[styles.heading, heading[1].length === 1 && styles.headingLg]} selectable>
                    {heading[2]}
                  </Text>
                )
              }
              if (!line.trim()) return <View key={lineIdx} style={styles.blankLine} />
              return <InlineMarkdown key={lineIdx} text={line} color={color} />
            })}
          </View>
        )
      })}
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

const AGENT_STATUS: Record<Extract<RemoteMessage, { kind: 'agent' }>['status'], { label: string; color: string }> = {
  running: { label: 'Trabalhando', color: colors.accent },
  ok: { label: 'Concluído', color: colors.online },
  error: { label: 'Erro', color: colors.danger }
}

interface Props {
  item: MobileChatItem
  onPermission: (permissionId: string, decision: RemotePermissionDecision) => void
  disabled: boolean
}

export const MessageView = memo(function MessageView({ item, onPermission, disabled }: Props) {
  if (item.kind === 'tool-group') {
    return <ToolActivityGroup tools={item.tools} />
  }

  switch (item.kind) {
    case 'user':
      return (
        <View style={styles.userRow}>
          <View style={styles.userBubble}>
            <RichText content={item.content} color={colors.text} />
            {item.images > 0 ? (
              <Text style={styles.imageMeta}>{item.images === 1 ? '1 imagem anexada' : `${item.images} imagens anexadas`}</Text>
            ) : null}
          </View>
        </View>
      )

    case 'assistant':
      return (
        <View style={styles.assistantRow}>
          {item.content ? <RichText content={item.content} color={colors.text} streaming={item.streaming} /> : null}
          {item.streaming ? <Cursor /> : null}
        </View>
      )

    case 'tool': {
      // Ferramentas normais são agrupadas no ToolActivityGroup; aqui entram pedidos de permissão (awaiting).
      const target = extractToolTarget(item.explanation, item.toolName)
      const { permissionId } = item
      return (
        <View style={styles.permCard}>
          <View style={styles.permHeader}>
            <View style={styles.permBadge}>
              <View style={styles.permDot} />
              <Text style={styles.permBadgeText}>Aprovação necessária</Text>
            </View>
            {item.serverName ? (
              <Text style={styles.permServer} numberOfLines={1}>
                {item.serverName}
              </Text>
            ) : null}
          </View>
          <Text style={styles.permTitle} numberOfLines={2}>
            {item.toolName}
            {target ? <Text style={styles.permTarget}> · {target}</Text> : null}
          </Text>
          {item.explanation ? <Text style={styles.permBody}>{item.explanation}</Text> : null}
          {item.summary ? (
            <View style={styles.permPreview}>
              <Text style={styles.permPreviewText} numberOfLines={8} selectable>
                {item.summary}
              </Text>
            </View>
          ) : null}
          {item.status === 'awaiting' && permissionId ? (
            <View style={styles.permActions}>
              <Button small label="Permitir" onPress={() => onPermission(permissionId, 'allow')} disabled={disabled} style={styles.permAction} />
              <Button
                small
                variant="secondary"
                label="Sempre"
                onPress={() => onPermission(permissionId, 'allow-always')}
                disabled={disabled}
                style={styles.permAction}
              />
              <Button
                small
                variant="danger"
                label="Negar"
                onPress={() => onPermission(permissionId, 'deny')}
                disabled={disabled}
                style={styles.permAction}
              />
            </View>
          ) : null}
        </View>
      )
    }

    case 'error':
      return (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>{item.content}</Text>
        </View>
      )

    case 'compact':
      return (
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerLabel}>Conversa resumida</Text>
          <View style={styles.dividerLine} />
        </View>
      )

    case 'agent': {
      const status = AGENT_STATUS[item.status]
      return (
        <View style={styles.agentRow}>
          <View style={styles.agentHeader}>
            <View style={[styles.agentDot, { backgroundColor: status.color }]} />
            <Text style={styles.agentTitle} numberOfLines={1}>
              {item.name}
              {item.role ? <Text style={styles.meta}> · {item.role}</Text> : null}
            </Text>
            <Text style={[styles.agentStatus, { color: status.color }]}>{status.label}</Text>
          </View>
          {item.summary ? (
            <Text style={styles.meta} numberOfLines={3}>
              {item.summary}
            </Text>
          ) : null}
        </View>
      )
    }
  }
})

const styles = StyleSheet.create({
  userRow: {
    alignItems: 'flex-end',
    marginTop: 10,
    marginBottom: 6
  },
  userBubble: {
    maxWidth: '86%',
    backgroundColor: colors.userBubble,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.userBubbleBorder,
    borderRadius: 18,
    borderBottomRightRadius: 5,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  imageMeta: {
    color: colors.accent,
    fontSize: 11.5,
    marginTop: 6,
    fontWeight: '500'
  },
  assistantRow: {
    alignSelf: 'stretch',
    paddingHorizontal: 2,
    paddingVertical: 6
  },
  rich: {
    gap: 8
  },
  textBlock: {
    gap: 3
  },
  blankLine: {
    height: 6
  },
  text: {
    fontSize: 15,
    lineHeight: 22.5
  },
  bold: {
    fontWeight: '700',
    color: colors.text
  },
  inlineCode: {
    fontFamily: mono,
    fontSize: 13,
    color: colors.codeText,
    backgroundColor: 'rgba(164, 179, 255, 0.12)'
  },
  heading: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 4,
    lineHeight: 22
  },
  headingLg: {
    fontSize: 17.5
  },
  codeBlock: {
    backgroundColor: colors.codeBg,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    overflow: 'hidden'
  },
  codeHeader: {
    backgroundColor: 'rgba(17, 22, 38, 0.9)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 5
  },
  codeLang: {
    color: colors.muted,
    fontFamily: mono,
    fontSize: 11,
    textTransform: 'lowercase'
  },
  codeText: {
    fontFamily: mono,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.codeText,
    padding: 12
  },
  cursor: {
    color: colors.accent,
    fontSize: 15,
    marginTop: 2
  },
  meta: {
    color: colors.muted,
    fontSize: 12.5,
    lineHeight: 17
  },
  permCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    padding: 14,
    marginVertical: 8,
    gap: 8
  },
  permHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  permBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.warningSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill
  },
  permDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.warning
  },
  permBadgeText: {
    color: colors.warning,
    fontSize: 11.5,
    fontWeight: '600'
  },
  permServer: {
    color: colors.muted,
    fontSize: 11.5,
    fontFamily: mono
  },
  permTitle: {
    color: colors.text,
    fontFamily: mono,
    fontSize: 13.5,
    fontWeight: '600'
  },
  permTarget: {
    color: colors.accent,
    fontWeight: '400'
  },
  permBody: {
    color: colors.textSoft,
    fontSize: 13.5,
    lineHeight: 19
  },
  permPreview: {
    backgroundColor: colors.codeBg,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 10
  },
  permPreviewText: {
    color: colors.muted,
    fontFamily: mono,
    fontSize: 12,
    lineHeight: 17
  },
  permActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4
  },
  permAction: {
    flex: 1
  },
  errorCard: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: 12,
    marginVertical: 6
  },
  errorText: {
    color: colors.danger,
    fontSize: 13.5,
    lineHeight: 19
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 14
  },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderStrong
  },
  dividerLabel: {
    color: colors.muted,
    fontSize: 11.5,
    fontWeight: '500'
  },
  agentRow: {
    backgroundColor: 'rgba(17, 22, 38, 0.72)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginVertical: 4,
    gap: 4
  },
  agentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  agentDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  agentTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    fontWeight: '600'
  },
  agentStatus: {
    fontSize: 11.5,
    fontWeight: '600'
  }
})
