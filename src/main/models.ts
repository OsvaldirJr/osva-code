// Modelos de IA locais (o Whisper da transcrição): a tela pede os arquivos por osva-models://,
// e o app entrega do disco (~/.osvacode/models) ou baixa uma vez do Hugging Face e guarda.

import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'fs'
import { dirname, join, normalize, sep } from 'path'
import { Readable } from 'stream'
import { osvaHome } from './cliProfiles'

export const MODELS_SCHEME = 'osva-models'

/** Só estes repositórios podem ser baixados por aqui. */
const ALLOWED_REPOS = /^(onnx-community|Xenova)\/whisper-[a-z0-9._-]+$/i

const CORS = { 'access-control-allow-origin': '*' }

export function modelsDir(): string {
  return join(osvaHome(), 'models')
}

/**
 * Baixa do Hugging Face entregando à tela enquanto grava no disco, para a barra de progresso
 * andar. O arquivo só vira definitivo quando chega inteiro.
 */
async function streamDownload(remote: string, target: string): Promise<Response> {
  const response = await fetch(remote, { redirect: 'follow' })
  if (!response.ok || !response.body) {
    return new Response(`HTTP ${response.status}`, { status: response.status === 404 ? 404 : 502, headers: CORS })
  }
  mkdirSync(dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.${Date.now()}.baixando`
  const [toDisk, toPage] = response.body.tee()
  const file = createWriteStream(temp)
  void (async () => {
    try {
      const reader = toDisk.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!file.write(value)) await new Promise<void>((resolve) => file.once('drain', () => resolve()))
      }
      await new Promise<void>((resolve, reject) => file.end((err?: Error | null) => (err ? reject(err) : resolve())))
      renameSync(temp, target)
    } catch {
      file.destroy()
      try {
        unlinkSync(temp)
      } catch {
        // nada para limpar
      }
    }
  })()
  const headers: Record<string, string> = { ...CORS, 'content-type': 'application/octet-stream' }
  const length = response.headers.get('content-length')
  if (length) headers['content-length'] = length
  return new Response(toPage, { status: 200, headers })
}

/** osva-models://hf/<org>/<modelo>/resolve/<revisão>/<arquivo> */
export async function handleModelRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean)
  // org, modelo, "resolve", revisão, arquivo...
  if (url.hostname !== 'hf' || parts.length < 5 || parts[2] !== 'resolve') {
    return new Response('Não encontrado', { status: 404, headers: CORS })
  }
  const repo = `${parts[0]}/${parts[1]}`
  if (!ALLOWED_REPOS.test(repo) || parts.some((part) => part === '..' || part.startsWith('.'))) {
    return new Response('Modelo não permitido', { status: 403, headers: CORS })
  }
  const file = parts.slice(4).join('/')
  const root = modelsDir()
  const target = normalize(join(root, parts[0], parts[1], parts[3], file))
  if (!target.startsWith(root + sep)) return new Response('Caminho inválido', { status: 403, headers: CORS })

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '')
  const remote = `https://huggingface.co/${repo}/resolve/${encodeURIComponent(parts[3])}/${file
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`

  if (range) {
    // a biblioteca pergunta se o arquivo existe (e o tamanho) pedindo só 1 byte
    if (existsSync(target)) {
      const total = statSync(target).size
      const start = range[1] ? Number(range[1]) : 0
      const end = Math.min(range[2] ? Number(range[2]) : total - 1, total - 1)
      if (start > end) return new Response(null, { status: 416, headers: { ...CORS, 'content-range': `bytes */${total}` } })
      const stream = Readable.toWeb(createReadStream(target, { start, end })) as ReadableStream
      return new Response(stream, {
        status: 206,
        headers: { ...CORS, 'content-range': `bytes ${start}-${end}/${total}`, 'content-length': String(end - start + 1) }
      })
    }
    try {
      const upstream = await fetch(remote, { headers: { range: range[0] }, redirect: 'follow' })
      const headers: Record<string, string> = { ...CORS }
      for (const name of ['content-range', 'content-length', 'content-type']) {
        const value = upstream.headers.get(name)
        if (value) headers[name] = value
      }
      return new Response(upstream.body, { status: upstream.status, headers })
    } catch (err) {
      return new Response(err instanceof Error ? err.message : String(err), { status: 502, headers: CORS })
    }
  }

  if (!existsSync(target)) {
    try {
      return await streamDownload(remote, target)
    } catch (err) {
      return new Response(err instanceof Error ? err.message : String(err), { status: 502, headers: CORS })
    }
  }
  const size = statSync(target).size
  const stream = Readable.toWeb(createReadStream(target)) as ReadableStream
  return new Response(stream, {
    status: 200,
    headers: { ...CORS, 'content-length': String(size), 'content-type': 'application/octet-stream' }
  })
}
