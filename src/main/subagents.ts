import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import type { CliSubagent, SubagentCli, TerminalCliConfig } from '../shared/types'
import { cliProfileDataDir } from './cliProfiles'

/**
 * Agentes do Claude Code e do Cursor: arquivos .md com frontmatter
 * (name, description) em ~/.claude/agents, ~/.cursor/agents (ou do perfil ativo) e nas mesmas
 * pastas dentro do projeto. O corpo do arquivo é o prompt do agente.
 */

const DIR: Record<SubagentCli, string> = { claude: '.claude', cursor: '.cursor' }

function agentsDir(agent: SubagentCli, base: string): string {
  return join(base, DIR[agent], 'agents')
}

interface Parsed {
  meta: Record<string, string>
  body: string
}

function parse(text: string): Parsed {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!match) return { meta: {}, body: text.trim() }
  const meta: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([\w-]+)\s*:\s*(.*)$/.exec(line)
    if (!pair) continue
    const raw = pair[2].trim()
    let value = raw.replace(/^'|'$/g, '')
    if (raw.startsWith('"')) {
      try {
        value = JSON.parse(raw) as string
      } catch {
        value = raw.replace(/^"|"$/g, '')
      }
    }
    meta[pair[1].toLowerCase()] = value
  }
  return { meta, body: match[2].trim() }
}

function readDir(agent: SubagentCli, dir: string, scope: CliSubagent['scope']): CliSubagent[] {
  if (!existsSync(dir)) return []
  const found: CliSubagent[] = []
  for (const file of readdirSync(dir)) {
    if (!file.toLowerCase().endsWith('.md')) continue
    const path = join(dir, file)
    try {
      if (!statSync(path).isFile()) continue
      const { meta } = parse(readFileSync(path, 'utf8'))
      found.push({
        agent,
        name: meta.name || file.replace(/\.md$/i, ''),
        description: meta.description ?? '',
        scope,
        path
      })
    } catch {
      // arquivo ilegível: fica de fora da lista
    }
  }
  return found
}

/** Agentes do projeto vêm primeiro: com o mesmo nome, eles valem no lugar dos pessoais. */
export function listSubagents(folder: string | null, config?: TerminalCliConfig): CliSubagent[] {
  const result: CliSubagent[] = []
  for (const agent of ['claude', 'cursor'] as SubagentCli[]) {
    const seen = new Set<string>()
    const add = (items: CliSubagent[]): void => {
      for (const item of items) {
        if (seen.has(item.name)) continue
        seen.add(item.name)
        result.push(item)
      }
    }
    if (folder) add(readDir(agent, agentsDir(agent, folder), 'project'))
    add(readDir(agent, join(cliProfileDataDir(agent, config), 'agents'), 'user'))
    add(readDir(agent, join(cliProfileDataDir(agent, undefined, null), 'agents'), 'user'))
  }
  return result.sort((a, b) => a.agent.localeCompare(b.agent) || a.name.localeCompare(b.name))
}

/** Prompt do agente (corpo do .md), para os CLIs que não aceitam o agente por argumento. */
export function subagentPrompt(
  agent: SubagentCli,
  name: string,
  folder: string | null,
  config?: TerminalCliConfig
): string | null {
  const item = listSubagents(folder, config).find((entry) => entry.agent === agent && entry.name === name)
  if (!item) return null
  try {
    return parse(readFileSync(item.path, 'utf8')).body
  } catch {
    return null
  }
}
