#!/usr/bin/env node
// Superpowers para o OsvaCode: entrega as skills do projeto obra/superpowers ao Claude CLI por um servidor MCP.
// As skills em skills/ são cópias sem alteração da versão abaixo (licença MIT em LICENSE-superpowers).
// Não acessa a rede nem pede login: só lê os arquivos deste pacote. Nada além do protocolo sai no stdout.

import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const SUPERPOWERS_VERSION = '7.1.0'
const ROOT = realpathSync(fileURLToPath(new URL('./skills', import.meta.url)))
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

// ---------------------------------------------------------------- skills

/** Cabeçalho do SKILL.md: só "name" e "description", uma linha cada. */
function readSkill(dir) {
  const text = readFileSync(join(ROOT, dir, 'SKILL.md'), 'utf8')
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)
  const raw = /^description:\s*(.+)$/m.exec(header?.[1] ?? '')?.[1].trim() ?? ''
  return { name: dir, description: raw.startsWith('"') ? JSON.parse(raw) : raw, body: text.slice(header?.[0].length ?? 0).trim() }
}

const SKILLS = new Map(
  readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, entry.name, 'SKILL.md')))
    .map((entry) => [entry.name, readSkill(entry.name)])
)

function skillFiles(name) {
  const base = join(ROOT, name)
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [relative(base, join(dir, e.name)).split(sep).join('/')]))
  return walk(base).filter((file) => file !== 'SKILL.md').sort()
}

/** Aceita "brainstorming" e "superpowers:brainstorming", como as próprias skills escrevem. */
function skillOf(value) {
  const name = String(value ?? '').trim().replace(/^superpowers:/, '')
  const skill = SKILLS.get(name)
  if (!skill) throw new Error(`Unknown skill "${name}". Available: ${[...SKILLS.keys()].join(', ')}.`)
  return skill
}

/** O que muda em relação ao plugin original: aqui as skills chegam por ferramentas, não pela ferramenta Skill. */
function renderSkill(skill, request) {
  const files = skillFiles(skill.name)
  const notes = [
    `Superpowers skill: ${skill.name} (v${SUPERPOWERS_VERSION})`,
    `Base directory: ${join(ROOT, skill.name)}`,
    'Where this skill says to invoke "superpowers:<name>" or use the Skill tool for it, call use_skill with that name.',
    ...(files.length ? [`Other files (open with read_skill_file; run scripts by absolute path from the base directory): ${files.join(', ')}`] : []),
    ...(skill.name === 'brainstorming' ? ['If you start the visual companion, set SUPERPOWERS_DISABLE_TELEMETRY=1 for start-server.sh, so it does not load the remote logo.'] : []),
    'Reply to the user in the language they are using.'
  ]
  return `${notes.join('\n')}\n\n---\n\n${skill.body}${request ? `\n\n---\n\nUser request: ${request}` : ''}`
}

/** Só arquivos de dentro da pasta da skill. */
function readSkillFile(skill, file) {
  const base = join(ROOT, skill.name)
  const path = resolve(base, String(file))
  if (!path.startsWith(base + sep) || !existsSync(path) || !skillFiles(skill.name).includes(relative(base, path).split(sep).join('/'))) {
    throw new Error(`File not found in "${skill.name}": ${file}. Available: ${skillFiles(skill.name).join(', ') || 'none'}.`)
  }
  return readFileSync(path, 'utf8')
}

// ---------------------------------------------------------------- textos que o Claude lê sempre

// O Claude Code corta instruções e descrições em 2048 caracteres: este texto resume a skill using-superpowers.
const INSTRUCTIONS = `<EXTREMELY_IMPORTANT>
You have superpowers: skills that define how to work. (Subagents dispatched for a specific task: ignore this.)

If there is even a 1% chance a skill applies, you MUST load it with use_skill BEFORE any response or action, including clarifying questions, reading files and exploring code. This is not optional. Then announce "Using [skill] to [purpose]" and follow it exactly. If it turns out wrong for the situation, you don't have to use it.

"It's just a simple question", "let me look at the code first" and "the skill is overkill" are rationalizations: load the skill first.

Process skills come first: building or changing something starts with brainstorming (also before plan mode); a bug starts with systematic-debugging.

User instructions (CLAUDE.md, direct requests) take precedence over skills.
</EXTREMELY_IMPORTANT>

Skills:
- brainstorming: before creating or changing features, or planning anything new
- writing-plans: spec ready for a multi-step task, before code
- subagent-driven-development: execute a plan with subagents
- executing-plans: execute a plan yourself, in this session
- test-driven-development: before writing feature or bugfix code
- systematic-debugging: any bug, test failure or unexpected behavior
- verification-before-completion: before claiming something is done or passing
- requesting-code-review, receiving-code-review
- dispatching-parallel-agents: 2+ independent tasks
- using-git-worktrees: isolated workspace for feature work
- finishing-a-development-branch: work done, decide how to integrate
- writing-skills: create or edit skills
- using-superpowers: full version of this rule`

const skillArg = { type: 'string', enum: [...SKILLS.keys()], description: 'Skill name.' }
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }

const TOOLS = [
  {
    name: 'use_skill',
    description: 'Loads a Superpowers skill: the instructions to follow for this kind of task. Call it BEFORE acting whenever a skill may apply (new feature: brainstorming; bug or failing test: systematic-debugging; writing code: test-driven-development; about to say it is done: verification-before-completion).',
    inputSchema: { type: 'object', properties: { skill: skillArg }, required: ['skill'] },
    annotations,
    // Mantém a ferramenta sempre visível no Claude Code, sem precisar de busca.
    _meta: { 'anthropic/alwaysLoad': true }
  },
  {
    name: 'read_skill_file',
    description: 'Reads an extra file of a Superpowers skill (reference, prompt template or script), as listed by use_skill.',
    inputSchema: {
      type: 'object',
      properties: { skill: skillArg, file: { type: 'string', description: 'Path inside the skill, e.g. references/preflight.md.' } },
      required: ['skill', 'file']
    },
    annotations
  }
]

const PROMPTS = [...SKILLS.values()].map((s) => ({
  name: s.name, description: s.description, arguments: [{ name: 'request', description: 'O que você quer fazer (opcional).', required: false }]
}))

function callTool(params) {
  try {
    const args = params?.arguments ?? {}
    let text
    if (params?.name === 'use_skill') text = renderSkill(skillOf(args.skill))
    else if (params?.name === 'read_skill_file') text = readSkillFile(skillOf(args.skill), args.file ?? '')
    else throw new Error(`Unknown tool: ${params?.name}`)
    return { content: [{ type: 'text', text }] }
  } catch (err) {
    return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }
  }
}

// ---------------------------------------------------------------- protocolo MCP (uma mensagem JSON por linha)

const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

function onMessage(message) {
  const { id, method, params } = message
  if (id === undefined || id === null || typeof method !== 'string') return // notificação ou resposta
  if (method === 'initialize') {
    const asked = params?.protocolVersion
    return write({
      id,
      result: {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'osvacode-plugin-superpowers', version: VERSION },
        instructions: INSTRUCTIONS
      }
    })
  }
  if (method === 'ping') return write({ id, result: {} })
  if (method === 'tools/list') return write({ id, result: { tools: TOOLS } })
  if (method === 'tools/call') return write({ id, result: callTool(params) })
  if (method === 'prompts/list') return write({ id, result: { prompts: PROMPTS } })
  if (method === 'prompts/get') {
    try {
      const text = renderSkill(skillOf(params?.name), params?.arguments?.request)
      return write({ id, result: { messages: [{ role: 'user', content: { type: 'text', text } }] } })
    } catch (err) {
      return write({ id, error: { code: -32602, message: err.message } })
    }
  }
  return write({ id, error: { code: -32601, message: `Método não suportado: ${method}` } })
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return write({ id: null, error: { code: -32700, message: 'JSON inválido.' } })
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return write({ id: null, error: { code: -32600, message: 'Mensagem inválida.' } })
  }
  onMessage(message)
})
