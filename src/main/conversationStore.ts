// Conversas de cada usuário em <userData>/conversations/<usuário>.json.
// Antes ficavam no localStorage, que tem limite de ~10 MB por origem e adia a
// gravação em disco quando o mesmo valor grande é regravado muitas vezes: ao
// fechar o app, o que não tinha sido gravado se perdia.

import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'

function conversationsDir(): string {
  return join(app.getPath('userData'), 'conversations')
}

/** Nome de arquivo seguro para o id do usuário (vem do servidor ou é 'local'). */
function fileFor(userId: string): string {
  const safe = userId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) || 'sem-id'
  return join(conversationsDir(), `${safe}.json`)
}

/** Texto JSON das conversas do usuário, ou null se ainda não houver arquivo. */
export function loadConversations(userId: string): string | null {
  const file = fileFor(userId)
  for (const candidate of [file, `${file}.bak`]) {
    try {
      if (!existsSync(candidate)) continue
      const text = readFileSync(candidate, 'utf-8')
      JSON.parse(text) // arquivo cortado ao meio: tenta a cópia anterior
      return text
    } catch {
      // segue para a cópia de segurança
    }
  }
  return null
}

/**
 * Grava de forma atômica: escreve num temporário e troca pelo arquivo atual,
 * que vira a cópia .bak. Uma queda no meio nunca deixa o arquivo pela metade.
 */
export function saveConversations(userId: string, json: string): void {
  mkdirSync(conversationsDir(), { recursive: true })
  const file = fileFor(userId)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, json, 'utf-8')
  if (existsSync(file)) renameSync(file, `${file}.bak`)
  renameSync(tmp, file)
}
