import { Fragment, type ReactNode } from 'react'
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native'
import { mono } from '../theme'
import { useTheme } from '../theme/ThemeContext'

type Block =
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { kind: 'hr' }
  | { kind: 'quote'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'paragraph'; text: string }

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)
}

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Bloco de código cercado (suporta bloco ainda aberto durante streaming)
    const fence = /^```([^\s`]*)/.exec(trimmed)
    if (fence) {
      const lang = fence[1] ?? ''
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length && /^```\s*$/.test(lines[i].trim())) i += 1
      blocks.push({ kind: 'code', lang, text: codeLines.join('\n') })
      continue
    }

    // Linha horizontal
    if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
      blocks.push({ kind: 'hr' })
      i += 1
      continue
    }

    // Cabeçalho
    const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length as 1 | 2 | 3 | 4, text: heading[2].trim() })
      i += 1
      continue
    }

    // Citação
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      blocks.push({ kind: 'quote', text: quoteLines.join('\n') })
      continue
    }

    // Tabela GFM
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableRow(trimmed)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().includes('|') && !/^\s*```/.test(lines[i])) {
        rows.push(parseTableRow(lines[i]))
        i += 1
      }
      blocks.push({ kind: 'table', headers, rows })
      continue
    }

    // Lista não ordenada
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const itemLines = [lines[i].replace(/^\s*[-*•]\s+/, '')]
        i += 1
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i]) &&
          !/^\s*[-*•]\s+/.test(lines[i]) &&
          !/^\s*\d+\.\s+/.test(lines[i])
        ) {
          itemLines.push(lines[i].trim())
          i += 1
        }
        items.push(itemLines.join(' '))
      }
      blocks.push({ kind: 'list', ordered: false, items })
      continue
    }

    // Lista ordenada
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemLines = [lines[i].replace(/^\s*\d+\.\s+/, '')]
        i += 1
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i]) &&
          !/^\s*\d+\.\s+/.test(lines[i]) &&
          !/^\s*[-*•]\s+/.test(lines[i])
        ) {
          itemLines.push(lines[i].trim())
          i += 1
        }
        items.push(itemLines.join(' '))
      }
      blocks.push({ kind: 'list', ordered: true, items })
      continue
    }

    // Parágrafo comum
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i]
      const curTrim = cur.trim()
      if (
        !curTrim ||
        /^```/.test(curTrim) ||
        /^#{1,4}\s+/.test(curTrim) ||
        /^>\s?/.test(curTrim) ||
        /^([-*_])\1{2,}\s*$/.test(curTrim) ||
        /^\s*[-*•]\s+/.test(cur) ||
        /^\s*\d+\.\s+/.test(cur) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break
      }
      paraLines.push(cur)
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', text: paraLines.join('\n') })
    } else {
      i += 1
    }
  }

  return blocks
}

const INLINE_PATTERN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g

function openSafeUrl(url: string) {
  if (!/^https?:\/\//i.test(url)) return
  void Linking.openURL(url).catch(() => {})
}

function InlineText({ text, baseColor, fontSize = 15.5, lineHeight = 23.5, fontWeight }: {
  text: string
  baseColor: string
  fontSize?: number
  lineHeight?: number
  fontWeight?: '400' | '500' | '600' | '700'
}) {
  const { palette } = useTheme()
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let key = 0

  INLINE_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<Fragment key={key++}>{text.slice(lastIndex, match.index)}</Fragment>)
    }
    const token = match[0]
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <Text
          key={key++}
          style={{
            fontFamily: mono,
            fontSize: Math.max(12, fontSize - 2),
            color: palette.codeText,
            backgroundColor: palette.inlineCodeBg
          }}
        >
          {` ${token.slice(1, -1)} `}
        </Text>
      )
    } else if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      nodes.push(
        <Text key={key++} style={{ fontWeight: '700', color: palette.text }}>
          {token.slice(2, -2)}
        </Text>
      )
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <Text key={key++} style={{ textDecorationLine: 'line-through', color: palette.muted }}>
          {token.slice(2, -2)}
        </Text>
      )
    } else if ((token.startsWith('*') && token.endsWith('*')) || (token.startsWith('_') && token.endsWith('_'))) {
      nodes.push(
        <Text key={key++} style={{ fontStyle: 'italic' }}>
          {token.slice(1, -1)}
        </Text>
      )
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(token)
      if (linkMatch) {
        const label = linkMatch[1]
        const url = linkMatch[2]
        nodes.push(
          <Text
            key={key++}
            onPress={() => openSafeUrl(url)}
            style={{ color: palette.mintBright, textDecorationLine: 'underline' }}
          >
            {label}
          </Text>
        )
      } else {
        nodes.push(<Fragment key={key++}>{token}</Fragment>)
      }
    }
    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={key++}>{text.slice(lastIndex)}</Fragment>)
  }

  return (
    <Text style={{ color: baseColor, fontSize, lineHeight, fontWeight }} selectable>
      {nodes}
    </Text>
  )
}

export function MarkdownText({ content, color }: { content: string; color?: string }) {
  const { palette } = useTheme()
  const baseColor = color ?? palette.text
  const blocks = parseBlocks(content)

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'code':
            return (
              <View
                key={index}
                style={[styles.codeBlock, { backgroundColor: palette.codeBg, borderColor: palette.borderStrong }]}
              >
                <View style={[styles.codeHeader, { backgroundColor: palette.codeHeaderBg, borderBottomColor: palette.border }]}>
                  <Text style={[styles.codeLang, { color: palette.muted }]}>
                    {block.lang ? block.lang.toLowerCase() : 'código'}
                  </Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.codeScroll}>
                  <Text style={styles.codeText} selectable>
                    {block.text}
                  </Text>
                </ScrollView>
              </View>
            )
          case 'heading': {
            const size = block.level === 1 ? 20 : block.level === 2 ? 18 : block.level === 3 ? 16.5 : 15.5
            const lh = Math.round(size * 1.35)
            return (
              <View key={index} style={index > 0 ? styles.headingGap : undefined}>
                <InlineText
                  text={block.text}
                  baseColor={palette.text}
                  fontSize={size}
                  lineHeight={lh}
                  fontWeight={block.level <= 2 ? '700' : '600'}
                />
              </View>
            )
          }
          case 'hr':
            return <View key={index} style={[styles.hr, { backgroundColor: palette.border }]} />
          case 'quote':
            return (
              <View
                key={index}
                style={[
                  styles.quote,
                  {
                    borderLeftColor: palette.accent,
                    backgroundColor: palette.accentSoft
                  }
                ]}
              >
                <InlineText text={block.text} baseColor={palette.textSoft} fontSize={14.5} lineHeight={21.5} />
              </View>
            )
          case 'list':
            return (
              <View key={index} style={styles.list}>
                {block.items.map((item, itemIdx) => (
                  <View key={itemIdx} style={styles.listRow}>
                    <View style={styles.markerBox}>
                      {block.ordered ? (
                        <Text style={[styles.orderedMarker, { color: palette.muted }]}>{itemIdx + 1}.</Text>
                      ) : (
                        <View style={[styles.bulletDot, { backgroundColor: palette.accent }]} />
                      )}
                    </View>
                    <View style={styles.listContent}>
                      <InlineText text={item} baseColor={baseColor} />
                    </View>
                  </View>
                ))}
              </View>
            )
          case 'table':
            return (
              <ScrollView
                key={index}
                horizontal
                showsHorizontalScrollIndicator={false}
                style={[styles.tableWrap, { borderColor: palette.border, backgroundColor: palette.panel }]}
              >
                <View>
                  <View style={[styles.tableRow, { backgroundColor: palette.panelAlt, borderBottomColor: palette.borderStrong }]}>
                    {block.headers.map((h, ci) => (
                      <View key={ci} style={styles.tableCell}>
                        <Text style={[styles.tableHead, { color: palette.text }]} selectable>
                          {h}
                        </Text>
                      </View>
                    ))}
                  </View>
                  {block.rows.map((row, ri) => (
                    <View
                      key={ri}
                      style={[
                        styles.tableRow,
                        ri < block.rows.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border }
                      ]}
                    >
                      {block.headers.map((_, ci) => (
                        <View key={ci} style={styles.tableCell}>
                          <Text style={[styles.tableText, { color: palette.textSoft }]} selectable>
                            {row[ci] ?? ''}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            )
          case 'paragraph':
            return <InlineText key={index} text={block.text} baseColor={baseColor} />
        }
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { gap: 10 },
  headingGap: { marginTop: 4 },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  quote: {
    borderLeftWidth: 3,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    borderTopRightRadius: 8,
    borderBottomRightRadius: 8
  },
  list: { gap: 6 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  markerBox: { width: 20, paddingTop: 2, alignItems: 'flex-end' },
  bulletDot: { width: 5, height: 5, borderRadius: 2.5, marginTop: 8, marginRight: 4 },
  orderedMarker: { fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'], fontWeight: '600' },
  listContent: { flex: 1 },
  codeBlock: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden'
  },
  codeHeader: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  codeLang: { fontFamily: mono, fontSize: 11.5, fontWeight: '500' },
  codeScroll: { paddingHorizontal: 12, paddingVertical: 11 },
  codeText: { fontFamily: mono, fontSize: 13, lineHeight: 19, color: '#e6ebf7' },
  tableWrap: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth
  },
  tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tableCell: { minWidth: 110, maxWidth: 220, paddingHorizontal: 10, paddingVertical: 8 },
  tableHead: { fontSize: 13, fontWeight: '600' },
  tableText: { fontSize: 13, lineHeight: 18 }
})
