import { memo, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import type { RemoteMessage } from '../../../src/shared/remote'
import { colors, mono, radius } from '../theme'
import { ChevronIcon } from './Icons'

export type RemoteToolMessage = Extract<RemoteMessage, { kind: 'tool' }>

export type MobileChatItem =
  | RemoteMessage
  | { kind: 'tool-group'; id: string; tools: RemoteToolMessage[] }

const FILE_READ_TOOLS = new Set(['ler arquivo', 'read', 'read_file', 'read_text_file', 'read_multiple_files'])
const COMMAND_TOOLS = new Set(['rodar comando', 'bash', 'execute', 'run_command', 'shell'])
const FILE_CREATE_TOOLS = new Set(['criar arquivo', 'write', 'write_file', 'create_directory'])
const FILE_EDIT_TOOLS = new Set([
  'editar arquivo',
  'editar notebook',
  'edit',
  'multiedit',
  'notebookedit',
  'edit_file',
  'apagar arquivo',
  'delete',
  'mover arquivo',
  'move',
  'move_file'
])
const WEB_SEARCH_TOOLS = new Set(['pesquisar na web', 'websearch'])
const WEB_FETCH_TOOLS = new Set(['abrir página', 'webfetch'])
const LIST_TOOLS = new Set(['list_directory', 'list_directory_with_sizes', 'directory_tree', 'list_files', 'get_file_info'])
const SEARCH_TOOLS = new Set([
  'procurar arquivos',
  'buscar no código',
  'pesquisar na web',
  'abrir página',
  'glob',
  'grep',
  'search_files',
  'search_in_files',
  'list_directory',
  'list_directory_with_sizes',
  'directory_tree',
  'list_files',
  'get_file_info',
  'websearch',
  'webfetch'
])

function normalizeToolName(toolName: string): string {
  const lower = toolName.trim().toLowerCase()
  const idx = lower.indexOf('__')
  return idx >= 0 ? lower.slice(idx + 2) : lower
}

function isFileReadTool(name: string): boolean {
  return FILE_READ_TOOLS.has(normalizeToolName(name))
}
function isCommandTool(name: string): boolean {
  return COMMAND_TOOLS.has(normalizeToolName(name))
}
function isFileCreateTool(name: string): boolean {
  return FILE_CREATE_TOOLS.has(normalizeToolName(name))
}
function isFileEditTool(name: string): boolean {
  return FILE_EDIT_TOOLS.has(normalizeToolName(name))
}
function isSearchTool(name: string): boolean {
  return SEARCH_TOOLS.has(normalizeToolName(name))
}

function formatShortPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/^["'`]|["'`]$/g, '').replace(/\/+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split(/[\\/]/).filter(Boolean)
  if (parts.length === 0) return cleaned.slice(0, 36)
  const base = parts[parts.length - 1]
  if (parts.length >= 2) {
    const pair = `${parts[parts.length - 2]}/${base}`
    if (pair.length <= 32) return pair
  }
  return base.length <= 36 ? base : `${base.slice(0, 35)}…`
}

function clipTarget(value: string): string {
  const clean = value.trim()
  return clean.length <= 42 ? clean : `${clean.slice(0, 41)}…`
}

function isBoilerplateLine(line: string): boolean {
  return (
    line.startsWith('Estou usando a ferramenta') ||
    line.startsWith('Vou rodar este comando') ||
    line.startsWith('Vou buscar')
  )
}

export function extractToolTarget(explanation: string, toolName?: string): string {
  const raw = explanation.trim()
  if (!raw) return ''

  const searchQuote = /Vou buscar\s+[“"']([^”"']+)[”"']/i.exec(raw)
  if (searchQuote?.[1]) {
    const candidate = clipTarget(searchQuote[1])
    if (candidate && candidate !== toolName) return candidate
  }

  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  for (const line of lines) {
    const match = /\b(?:file_path|path|command|pattern|query|url)\s*:\s*([^·\n]+)/i.exec(line)
    if (match?.[1]) {
      const key = line.slice(0, match.index + match[0].indexOf(':')).toLowerCase()
      const value = /\b(?:file_path|path)\b/.test(key) ? formatShortPath(match[1]) : clipTarget(match[1])
      if (value && value !== toolName) return value
    }
  }

  for (const line of lines) {
    if (isBoilerplateLine(line)) continue
    if (line.startsWith('/') || /^~\/|^\.\.?\//.test(line) || /\/[^\s/]+\.[a-z0-9]+$/i.test(line)) {
      const short = formatShortPath(line)
      if (short && short !== toolName) return short
    }
  }

  const meaningful = lines.filter((line) => !isBoilerplateLine(line))
  const candidate = (meaningful[0] ?? '').replace(/^Detalhes:\s*/i, '').trim()
  if (!candidate || candidate === toolName) return ''
  return clipTarget(candidate)
}

function describeToolAction(tool: RemoteToolMessage, target: string): string {
  const norm = normalizeToolName(tool.toolName)
  const running = tool.status === 'running'
  const failed = tool.status === 'error' || tool.status === 'denied'

  if (isFileReadTool(tool.toolName)) {
    if (running) return target ? 'Lendo' : 'Lendo arquivo…'
    if (failed) return target ? 'Falha ao ler' : 'Falha ao ler arquivo'
    return target ? 'Leu' : 'Leu arquivo'
  }
  if (isCommandTool(tool.toolName)) {
    if (running) return 'Executando comando…'
    if (failed) return 'Falha no comando'
    return 'Executou comando'
  }
  if (norm === 'create_directory') {
    if (running) return 'Criando pasta…'
    if (failed) return 'Falha ao criar pasta'
    return 'Criou pasta'
  }
  if (isFileCreateTool(tool.toolName)) {
    if (running) return target ? 'Criando' : 'Criando arquivo…'
    if (failed) return target ? 'Falha ao criar' : 'Falha ao criar arquivo'
    return target ? 'Criou' : 'Criou arquivo'
  }
  if (isFileEditTool(tool.toolName)) {
    if (norm === 'apagar arquivo' || norm === 'delete') {
      if (running) return target ? 'Apagando' : 'Apagando arquivo…'
      if (failed) return target ? 'Falha ao apagar' : 'Falha ao apagar arquivo'
      return target ? 'Apagou' : 'Apagou arquivo'
    }
    if (norm === 'mover arquivo' || norm === 'move' || norm === 'move_file') {
      if (running) return target ? 'Movendo' : 'Movendo arquivo…'
      if (failed) return target ? 'Falha ao mover' : 'Falha ao mover arquivo'
      return target ? 'Moveu' : 'Moveu arquivo'
    }
    if (running) return target ? 'Editando' : 'Editando arquivo…'
    if (failed) return target ? 'Falha ao editar' : 'Falha ao editar arquivo'
    return target ? 'Editou' : 'Editou arquivo'
  }
  if (WEB_SEARCH_TOOLS.has(norm)) {
    if (running) return 'Pesquisando na web…'
    if (failed) return 'Falha na busca web'
    return 'Pesquisou na web'
  }
  if (WEB_FETCH_TOOLS.has(norm)) {
    if (running) return 'Abrindo página…'
    if (failed) return 'Falha ao abrir página'
    return 'Abriu página'
  }
  if (LIST_TOOLS.has(norm)) {
    if (running) return 'Listando arquivos…'
    if (failed) return 'Falha ao listar arquivos'
    return 'Listou arquivos'
  }
  if (norm === 'buscar no código' || norm === 'grep' || norm === 'search_in_files') {
    if (running) return 'Buscando no código…'
    if (failed) return 'Falha na busca'
    return 'Buscou no código'
  }
  if (isSearchTool(tool.toolName)) {
    if (running) return 'Procurando arquivos…'
    if (failed) return 'Falha ao procurar arquivos'
    return 'Procurou arquivos'
  }
  if (running) return `Executando ${tool.toolName}…`
  if (failed) return `Falha em ${tool.toolName}`
  return tool.toolName
}

/**
 * Agrupa ferramentas consecutivas (que não aguardam permissão) numa única linha recolhida,
 * exatamente como na melhoria do OsvaCode desktop.
 */
export function groupMobileChatItems(messages: RemoteMessage[]): MobileChatItem[] {
  const out: MobileChatItem[] = []
  for (const msg of messages) {
    if (msg.kind === 'assistant' && !msg.content.trim() && !msg.streaming) {
      continue
    }
    if (msg.kind === 'tool' && msg.status !== 'awaiting') {
      const prev = out[out.length - 1]
      if (prev && prev.kind === 'tool-group') {
        prev.tools.push(msg)
      } else {
        out.push({ kind: 'tool-group', id: `group-${msg.id}`, tools: [msg] })
      }
      continue
    }
    out.push(msg)
  }
  return out
}

/** True quando o modelo está gerando mas ainda não começou a escrever ou rodar ferramenta. */
export function isWaitingForModel(messages: RemoteMessage[], running: boolean): boolean {
  if (!running) return false
  const last = messages[messages.length - 1]
  if (!last) return true
  if (last.kind === 'assistant') return last.streaming ? !last.content.trim() : true
  if (last.kind === 'tool') return last.status !== 'running' && last.status !== 'awaiting'
  if (last.kind === 'agent') return last.status !== 'running'
  return true
}

/** Indicador discreto de "Pensando…" enquanto o modelo prepara a resposta. */
export function ThinkingRow() {
  const [step, setStep] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setStep((s) => (s + 1) % 3), 420)
    return () => clearInterval(timer)
  }, [])
  return (
    <View style={styles.thinking}>
      <View style={styles.thinkingDots}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={[styles.thinkingDot, step === i && styles.thinkingDotActive]} />
        ))}
      </View>
      <Text style={styles.thinkingText}>Pensando…</Text>
    </View>
  )
}

function StatusDot({ status }: { status: RemoteToolMessage['status'] }) {
  if (status === 'running') {
    return <ActivityIndicator size="small" color={colors.accent} style={styles.miniSpinner} />
  }
  const color =
    status === 'ok'
      ? colors.online
      : status === 'error'
        ? colors.danger
        : status === 'denied'
          ? colors.muted
          : colors.warning
  return <View style={[styles.dot, { backgroundColor: color }]} />
}

function ToolGroupItemRow({
  tool,
  expanded,
  onToggle
}: {
  tool: RemoteToolMessage
  expanded: boolean
  onToggle: () => void
}) {
  const target = extractToolTarget(tool.explanation, tool.toolName)
  const label = describeToolAction(tool, target)
  const hasDetails = Boolean(tool.explanation || tool.summary)
  const isError = tool.status === 'error' || tool.status === 'denied'

  return (
    <View style={styles.itemWrap}>
      <Pressable
        onPress={hasDetails ? onToggle : undefined}
        style={({ pressed }) => [styles.itemBtn, pressed && hasDetails && styles.itemPressed]}
      >
        <StatusDot status={tool.status} />
        <Text style={[styles.itemLabel, isError && styles.itemLabelError]} numberOfLines={1}>
          {label}
          {target ? <Text style={styles.itemTarget}> {target}</Text> : null}
        </Text>
        {hasDetails ? <ChevronIcon size={12} color={colors.muted} direction={expanded ? 'down' : 'right'} /> : null}
      </Pressable>
      {expanded && hasDetails ? (
        <View style={[styles.detailBox, isError && styles.detailBoxError]}>
          {tool.explanation ? <Text style={styles.detailText}>{tool.explanation}</Text> : null}
          {tool.summary ? (
            <Text style={styles.detailSummary} numberOfLines={10} selectable>
              {tool.summary}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

function sameTools(a: { tools: RemoteToolMessage[] }, b: { tools: RemoteToolMessage[] }): boolean {
  return a.tools.length === b.tools.length && a.tools.every((tool, idx) => tool === b.tools[idx])
}

/** Linha discreta e recolhida por padrão que resume as ferramentas executadas pelo agente. */
export const ToolActivityGroup = memo(function ToolActivityGroup({ tools }: { tools: RemoteToolMessage[] }) {
  const [open, setOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const running = tools.filter((t) => t.status === 'running')
  const failed = tools.filter((t) => t.status === 'error' || t.status === 'denied')
  const isRunning = running.length > 0
  const hasError = failed.length > 0
  const doneCount = tools.length - running.length

  const allReads = tools.every((t) => isFileReadTool(t.toolName))
  const allCommands = tools.every((t) => isCommandTool(t.toolName))
  const allCreates = tools.every((t) => isFileCreateTool(t.toolName))
  const allWrites = tools.every((t) => isFileCreateTool(t.toolName) || isFileEditTool(t.toolName))
  const allSearches = tools.every((t) => isSearchTool(t.toolName))

  let summaryLabel = ''
  let inlineTarget = ''

  if (tools.length === 1) {
    const only = tools[0]
    const target = extractToolTarget(only.explanation, only.toolName)
    summaryLabel = describeToolAction(only, target)
    inlineTarget = target
  } else {
    const n = tools.length
    if (allReads) summaryLabel = isRunning ? `Lendo ${n} arquivos…` : `Leu ${n} arquivos`
    else if (allCommands) summaryLabel = isRunning ? `Executando ${n} comandos…` : `Executou ${n} comandos`
    else if (allCreates) summaryLabel = isRunning ? `Criando ${n} arquivos…` : `Criou ${n} arquivos`
    else if (allWrites) summaryLabel = isRunning ? `Editando ${n} arquivos…` : `Editou ${n} arquivos`
    else if (allSearches) summaryLabel = isRunning ? `Fazendo ${n} buscas…` : `Fez ${n} buscas`
    else summaryLabel = isRunning ? `Executando ${n} tarefas…` : `${n} tarefas concluídas`

    if (isRunning) {
      const active = running[running.length - 1]
      inlineTarget = extractToolTarget(active.explanation, active.toolName) || active.toolName
    }
  }

  const groupStatus: RemoteToolMessage['status'] = isRunning ? 'running' : hasError ? 'error' : 'ok'

  return (
    <View style={[styles.group, open && styles.groupOpen]}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => [styles.toggle, pressed && styles.togglePressed]}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <ChevronIcon size={12} color={colors.muted} direction={open ? 'down' : 'right'} />
        <StatusDot status={groupStatus} />
        <Text style={[styles.summaryLabel, hasError && !isRunning && styles.summaryError]} numberOfLines={1}>
          {summaryLabel}
          {inlineTarget ? <Text style={styles.inlineTarget}> {inlineTarget}</Text> : null}
        </Text>
        {isRunning && tools.length > 1 ? (
          <Text style={styles.progress}>
            {doneCount}/{tools.length}
          </Text>
        ) : null}
        {failed.length > 0 ? (
          <Text style={styles.failBadge}>{failed.length === 1 ? '1 falhou' : `${failed.length} falharam`}</Text>
        ) : null}
      </Pressable>

      {open && tools.length === 1 ? (
        <View style={[styles.detailBox, styles.singleDetail, hasError && styles.detailBoxError]}>
          {tools[0].explanation ? <Text style={styles.detailText}>{tools[0].explanation}</Text> : null}
          {tools[0].summary ? (
            <Text style={styles.detailSummary} numberOfLines={10} selectable>
              {tools[0].summary}
            </Text>
          ) : null}
          {!tools[0].explanation && !tools[0].summary ? (
            <Text style={styles.detailEmpty}>Sem detalhes adicionais.</Text>
          ) : null}
        </View>
      ) : null}

      {open && tools.length > 1 ? (
        <View style={styles.list}>
          {tools.map((tool) => (
            <ToolGroupItemRow
              key={tool.id}
              tool={tool}
              expanded={expandedId === tool.id}
              onToggle={() => setExpandedId((cur) => (cur === tool.id ? null : tool.id))}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
}, sameTools)

const styles = StyleSheet.create({
  group: {
    marginVertical: 3,
    alignSelf: 'flex-start',
    maxWidth: '100%'
  },
  groupOpen: {
    alignSelf: 'stretch',
    backgroundColor: 'rgba(17, 22, 38, 0.72)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingBottom: 6
  },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(23, 29, 50, 0.62)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border
  },
  togglePressed: {
    backgroundColor: colors.surfaceElevated
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3
  },
  miniSpinner: {
    transform: [{ scale: 0.65 }],
    width: 12,
    height: 12
  },
  summaryLabel: {
    flexShrink: 1,
    color: colors.muted,
    fontSize: 12.5,
    fontWeight: '500'
  },
  summaryError: {
    color: colors.danger
  },
  inlineTarget: {
    color: colors.textSoft,
    fontFamily: mono,
    fontSize: 11.5,
    fontWeight: '400'
  },
  progress: {
    color: colors.accent,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    fontWeight: '600'
  },
  failBadge: {
    color: colors.danger,
    fontSize: 11,
    fontWeight: '600'
  },
  list: {
    marginTop: 4,
    paddingHorizontal: 8,
    gap: 2
  },
  itemWrap: {
    gap: 4
  },
  itemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: radius.sm
  },
  itemPressed: {
    backgroundColor: 'rgba(164, 179, 255, 0.06)'
  },
  itemLabel: {
    flex: 1,
    color: colors.textSoft,
    fontSize: 12.5
  },
  itemLabelError: {
    color: colors.danger
  },
  itemTarget: {
    color: colors.muted,
    fontFamily: mono,
    fontSize: 11.5
  },
  singleDetail: {
    marginHorizontal: 8,
    marginTop: 6
  },
  detailBox: {
    backgroundColor: colors.codeBg,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 10,
    gap: 6
  },
  detailBoxError: {
    borderColor: colors.dangerBorder
  },
  detailText: {
    color: colors.textSoft,
    fontSize: 12.5,
    lineHeight: 18
  },
  detailSummary: {
    color: colors.muted,
    fontFamily: mono,
    fontSize: 11.5,
    lineHeight: 16
  },
  detailEmpty: {
    color: colors.muted,
    fontSize: 12
  },
  thinking: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4
  },
  thinkingDots: {
    flexDirection: 'row',
    gap: 4
  },
  thinkingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.muted,
    opacity: 0.35
  },
  thinkingDotActive: {
    backgroundColor: colors.accent,
    opacity: 1
  },
  thinkingText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '500'
  }
})
