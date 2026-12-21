// Sessão ao vivo, lado do Host: grava os envios na worktree de integração, recusa conflitos e
// caminhos perigosos, guarda o histórico e reverte. Nunca toca no git.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { dirname, isAbsolute } from 'path'
import {
  needsHostApproval,
  type BatchResultKind,
  type SyncBatch,
  type SyncEncoding,
  type SyncHistoryEntry
} from '../shared/teamSync'
import { hashContent, isBinary } from './teamSyncLocal'
import { resolveInside } from './workspaceActions'

const HISTORY_LIMIT = 50

export interface ApplyResult {
  result: BatchResultKind
  message: string
}

interface StoredEntry extends SyncHistoryEntry {
  /** Hash do que o envio gravou em cada arquivo (null = apagou), para saber se dá para reverter. */
  written: Map<string, string | null>
}

function pathProblem(path: string): string | null {
  if (!path || path.includes('\0')) return 'caminho vazio ou inválido'
  if (isAbsolute(path) || /^[a-zA-Z]:/.test(path) || /^[\\/]/.test(path)) return `caminho absoluto (${path})`
  const segments = path.split(/[\\/]/)
  if (segments.some((segment) => segment === '..')) return `caminho fora da pasta (${path})`
  if (segments.some((segment) => segment.toLowerCase() === '.git')) return `caminho dentro do .git (${path})`
  return null
}

function readDisk(full: string): Buffer | null {
  if (!existsSync(full) || !statSync(full).isFile()) return null
  return readFileSync(full)
}

function toBuffer(content: string, encoding: SyncEncoding): Buffer {
  return Buffer.from(content, encoding === 'base64' ? 'base64' : 'utf8')
}

function writeDisk(full: string, content: Buffer | null): void {
  if (content === null) {
    if (existsSync(full)) rmSync(full, { force: true })
    return
  }
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}

export class SyncApplier {
  private readonly entries: StoredEntry[] = []
  private readonly waiting: SyncBatch[] = []
  /** Por autor: caminho → hash do último conteúdo que esse autor gravou (ou restaurado no reverter). */
  private readonly lastWritten = new Map<string, Map<string, string | null>>()

  constructor(readonly worktree: string) {}

  /** Envio novo: espera aprovação se mexe em dependências/build; senão aplica. */
  submit(batch: SyncBatch): ApplyResult {
    const invalid = this.validate(batch)
    if (invalid) return invalid
    if (needsHostApproval(batch.files.map((file) => file.path))) {
      this.waiting.push(batch)
      return { result: 'pending', message: 'O envio mexe em dependências ou build e espera a aprovação do Host.' }
    }
    return this.apply(batch)
  }

  approve(batchId: string): ApplyResult {
    const index = this.waiting.findIndex((item) => item.id === batchId)
    if (index < 0) return { result: 'rejected', message: 'Esse envio não está mais pendente.' }
    const [batch] = this.waiting.splice(index, 1)
    return this.apply(batch)
  }

  discard(batchId: string): void {
    const index = this.waiting.findIndex((item) => item.id === batchId)
    if (index >= 0) this.waiting.splice(index, 1)
  }

  pending(): SyncBatch[] {
    return [...this.waiting]
  }

  history(): SyncHistoryEntry[] {
    return this.entries.map(({ written: _written, ...entry }) => ({ ...entry, files: [...entry.files] }))
  }

  /** Desfaz o último envio ainda não revertido. */
  revertLast(): ApplyResult {
    const entry = this.entries.find((item) => !item.reverted)
    if (!entry) return { result: 'rejected', message: 'Nada para reverter.' }
    const changed: string[] = []
    for (const file of entry.files) {
      const full = this.resolve(file.path)
      const current = full ? readDisk(full) : null
      const currentHash = current ? hashContent(current) : null
      if (currentHash !== (entry.written.get(file.path) ?? null)) changed.push(file.path)
    }
    if (changed.length > 0) {
      return { result: 'conflict', message: `Não dá para reverter: mudou depois do envio: ${changed.join(', ')}.` }
    }
    const authorMap = this.authorMap(entry.author.code)
    for (const file of entry.files) {
      const full = this.resolve(file.path)
      if (!full) continue
      const previous = file.previous === null ? null : toBuffer(file.previous, file.encoding)
      writeDisk(full, previous)
      authorMap.set(file.path, previous ? hashContent(previous) : null)
    }
    entry.reverted = true
    return { result: 'applied', message: `Envio de ${entry.author.name} revertido.` }
  }

  private resolve(path: string): string | null {
    return resolveInside(this.worktree, path)
  }

  private authorMap(code: string): Map<string, string | null> {
    let map = this.lastWritten.get(code)
    if (!map) {
      map = new Map()
      this.lastWritten.set(code, map)
    }
    return map
  }

  private validate(batch: SyncBatch): ApplyResult | null {
    if (batch.files.length === 0) return { result: 'rejected', message: 'Envio vazio.' }
    const seen = new Set<string>()
    for (const file of batch.files) {
      const problem = pathProblem(file.path) ?? (this.resolve(file.path) ? null : `caminho fora da pasta (${file.path})`)
      if (problem) return { result: 'rejected', message: `Envio recusado: ${problem}.` }
      if (seen.has(file.path)) return { result: 'rejected', message: `Envio recusado: ${file.path} repetido.` }
      seen.add(file.path)
    }
    return null
  }

  private apply(batch: SyncBatch): ApplyResult {
    const authorMap = this.authorMap(batch.author.code)
    const plan: { full: string; path: string; previous: Buffer | null; next: Buffer | null }[] = []
    const conflicts: string[] = []
    for (const file of batch.files) {
      const full = this.resolve(file.path)
      if (!full) return { result: 'rejected', message: `Envio recusado: caminho fora da pasta (${file.path}).` }
      const previous = readDisk(full)
      const currentHash = previous ? hashContent(previous) : null
      const expected = authorMap.has(file.path) ? (authorMap.get(file.path) ?? null) : file.baseHash
      if (currentHash !== expected) conflicts.push(file.path)
      plan.push({
        full,
        path: file.path,
        previous,
        next: file.content === null ? null : toBuffer(file.content, file.encoding)
      })
    }
    if (conflicts.length > 0) {
      return {
        result: 'conflict',
        message: `Conflito: ${conflicts.join(', ')} mudou no Host desde a sua base. Atualize e envie de novo.`
      }
    }
    const written = new Map<string, string | null>()
    for (const item of plan) {
      writeDisk(item.full, item.next)
      const hash = item.next ? hashContent(item.next) : null
      written.set(item.path, hash)
      authorMap.set(item.path, hash)
    }
    this.entries.unshift({
      batchId: batch.id,
      author: batch.author,
      appliedAt: new Date().toISOString(),
      files: plan.map((item) => {
        const binary = item.previous ? isBinary(item.previous) : false
        return {
          path: item.path,
          previous: item.previous ? item.previous.toString(binary ? 'base64' : 'utf8') : null,
          encoding: binary ? 'base64' : 'utf8'
        }
      }),
      reverted: false,
      written
    })
    if (this.entries.length > HISTORY_LIMIT) this.entries.length = HISTORY_LIMIT
    const count = plan.length
    return { result: 'applied', message: `${count} arquivo${count === 1 ? '' : 's'} aplicado${count === 1 ? '' : 's'} no Host.` }
  }
}
