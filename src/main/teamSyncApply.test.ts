import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import type { SyncBatch, SyncFile } from '../shared/teamSync'
import { SyncApplier } from './teamSyncApply'
import { hashContent } from './teamSyncLocal'
import { tempDir, writeFile } from './teamSyncTestUtils'

const h = (text: string): string => hashContent(Buffer.from(text))
let counter = 0

function batch(name: string, files: SyncFile[]): SyncBatch {
  counter += 1
  return { id: `l${counter}`, author: { code: name.toUpperCase(), name }, baseCommit: 'base', files, createdAt: new Date().toISOString() }
}

const text = (path: string, base: string | null, content: string | null): SyncFile => ({
  path,
  baseHash: base === null ? null : h(base),
  content,
  encoding: 'utf8'
})

function setup(): { dir: string; applier: SyncApplier; read: (rel: string) => string } {
  const dir = tempDir('host')
  writeFile(dir, 'a.txt', '1')
  return { dir, applier: new SyncApplier(dir), read: (rel) => readFileSync(join(dir, rel), 'utf8') }
}

describe('SyncApplier', () => {
  it('aplica e guarda o conteúdo anterior', () => {
    const { applier, read } = setup()
    expect(applier.submit(batch('Ana', [text('a.txt', '1', '2')])).result).toBe('applied')
    expect(read('a.txt')).toBe('2')
    expect(applier.history()[0].files[0]).toEqual({ path: 'a.txt', previous: '1', encoding: 'utf8' })
  })

  it('outra pessoa com base antiga dá conflito e nada muda', () => {
    const { applier, read } = setup()
    applier.submit(batch('Ana', [text('a.txt', '1', '2')]))
    const result = applier.submit(batch('Bia', [text('a.txt', '1', '3'), text('novo.txt', null, 'x')]))
    expect(result.result).toBe('conflict')
    expect(result.message).toContain('a.txt')
    expect(read('a.txt')).toBe('2')
    expect(existsSync(join(applier.worktree, 'novo.txt'))).toBe(false)
  })

  it('a mesma pessoa pode reenviar sobre o que ela mesma gravou', () => {
    const { applier, read } = setup()
    applier.submit(batch('Ana', [text('a.txt', '1', '2')]))
    expect(applier.submit(batch('Ana', [text('a.txt', '1', '4')])).result).toBe('applied')
    expect(read('a.txt')).toBe('4')
  })

  it('reverter desfaz um envio por vez', () => {
    const { applier, read } = setup()
    applier.submit(batch('Ana', [text('a.txt', '1', '2')]))
    applier.submit(batch('Ana', [text('a.txt', '1', '4')]))
    expect(applier.revertLast().result).toBe('applied')
    expect(read('a.txt')).toBe('2')
    expect(applier.revertLast().result).toBe('applied')
    expect(read('a.txt')).toBe('1')
    expect(applier.revertLast().result).toBe('rejected')
  })

  it('depois de reverter, a pessoa volta a esperar o conteúdo restaurado', () => {
    const { applier, read } = setup()
    applier.submit(batch('Ana', [text('a.txt', '1', '2')]))
    applier.revertLast()
    expect(applier.submit(batch('Ana', [text('a.txt', '1', '5')])).result).toBe('applied')
    expect(read('a.txt')).toBe('5')
  })

  it('reverter dá conflito se o arquivo mudou depois', () => {
    const { applier, dir, read } = setup()
    applier.submit(batch('Ana', [text('a.txt', '1', '2')]))
    writeFile(dir, 'a.txt', 'mexido à mão')
    expect(applier.revertLast().result).toBe('conflict')
    expect(read('a.txt')).toBe('mexido à mão')
  })

  it.each([['../fora.txt'], ['C:/x.txt'], ['/etc/x'], ['.git/config'], ['src/../../x'], ['sub/.git/HEAD'], [''], ['a\0b']])(
    'caminho %j é recusado sem gravar nada',
    (bad) => {
      const { applier, dir } = setup()
      const result = applier.submit(batch('Ana', [text('ok.txt', null, 'x'), text(bad, null, 'mal')]))
      expect(result.result).toBe('rejected')
      expect(existsSync(join(dir, 'ok.txt'))).toBe(false)
      expect(existsSync(join(dir, '..', 'fora.txt'))).toBe(false)
    }
  )

  it('apaga arquivo e reverter recria', () => {
    const { applier, dir, read } = setup()
    expect(applier.submit(batch('Ana', [text('a.txt', '1', null)])).result).toBe('applied')
    expect(existsSync(join(dir, 'a.txt'))).toBe(false)
    applier.revertLast()
    expect(read('a.txt')).toBe('1')
  })

  it('novo arquivo em subpasta e reverter apaga', () => {
    const { applier, dir, read } = setup()
    applier.submit(batch('Ana', [text('src/x/y.ts', null, 'y')]))
    expect(read('src/x/y.ts')).toBe('y')
    applier.revertLast()
    expect(existsSync(join(dir, 'src/x/y.ts'))).toBe(false)
  })

  it('binário grava os bytes exatos', () => {
    const { applier, dir } = setup()
    const bytes = Buffer.from([0x89, 0x50, 0x00, 0xff])
    const file: SyncFile = { path: 'img.png', baseHash: null, content: bytes.toString('base64'), encoding: 'base64' }
    expect(applier.submit(batch('Ana', [file])).result).toBe('applied')
    expect(readFileSync(join(dir, 'img.png'))).toEqual(bytes)
  })

  it('CRLF no Host e LF no participante não é conflito', () => {
    const { applier, dir, read } = setup()
    writeFile(dir, 'b.txt', 'x\r\ny\r\n')
    expect(applier.submit(batch('Ana', [text('b.txt', 'x\ny\n', 'z\n')])).result).toBe('applied')
    expect(read('b.txt')).toBe('z\n')
  })

  it('package.json espera aprovação', () => {
    const { applier, dir } = setup()
    const pending = batch('Ana', [text('package.json', null, '{}')])
    expect(applier.submit(pending).result).toBe('pending')
    expect(existsSync(join(dir, 'package.json'))).toBe(false)
    expect(applier.pending().map((item) => item.id)).toEqual([pending.id])
    expect(applier.approve(pending.id).result).toBe('applied')
    expect(existsSync(join(dir, 'package.json'))).toBe(true)
    expect(applier.pending()).toEqual([])
  })

  it('descartar tira da lista sem gravar', () => {
    const { applier, dir } = setup()
    const pending = batch('Ana', [text('package.json', null, '{}')])
    applier.submit(pending)
    applier.discard(pending.id)
    expect(applier.pending()).toEqual([])
    expect(existsSync(join(dir, 'package.json'))).toBe(false)
    expect(applier.approve(pending.id).result).toBe('rejected')
  })

  it('histórico guarda no máximo 50, mais recente primeiro', () => {
    const { applier } = setup()
    for (let i = 0; i < 55; i += 1) applier.submit(batch('Ana', [text(`f${i}.txt`, null, String(i))]))
    const history = applier.history()
    expect(history).toHaveLength(50)
    expect(history[0].files[0].path).toBe('f54.txt')
  })
})
