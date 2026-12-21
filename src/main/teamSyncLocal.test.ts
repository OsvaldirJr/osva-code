import { describe, expect, it } from 'vitest'
import { rmSync } from 'fs'
import { join } from 'path'
import { changedPathsAsync, collectChanges, detectGateCommands, hashContent, headCommit, runGate } from './teamSyncLocal'
import { tempDir, tempRepo, writeFile } from './teamSyncTestUtils'

const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

describe('hashContent', () => {
  it('é o sha256 em hex', () => {
    expect(hashContent(Buffer.from('abc'))).toBe(ABC_SHA256)
  })
})

describe('collectChanges', () => {
  const setup = (): { dir: string; base: string } => {
    const dir = tempRepo({ 'a.txt': 'abc', '.gitignore': 'node_modules/\n.env\n' })
    const base = headCommit(dir)
    if (!base) throw new Error('sem HEAD')
    return { dir, base }
  }

  it('traz alterados e novos, sem os ignorados', () => {
    const { dir, base } = setup()
    writeFile(dir, 'a.txt', 'abc2')
    writeFile(dir, 'src/b.txt', 'novo')
    writeFile(dir, 'node_modules/x.js', 'ignorado')
    writeFile(dir, '.env', 'SEGREDO=1')
    const files = collectChanges(dir, base, new Map())
    const byPath = new Map(files.map((file) => [file.path, file]))
    expect([...byPath.keys()].sort()).toEqual(['a.txt', 'src/b.txt'])
    expect(byPath.get('a.txt')).toEqual({ path: 'a.txt', baseHash: ABC_SHA256, content: 'abc2', encoding: 'utf8' })
    expect(byPath.get('src/b.txt')).toEqual({ path: 'src/b.txt', baseHash: null, content: 'novo', encoding: 'utf8' })
  })

  it('arquivo apagado vai com content null', () => {
    const { dir, base } = setup()
    rmSync(join(dir, 'a.txt'))
    expect(collectChanges(dir, base, new Map())).toEqual([
      { path: 'a.txt', baseHash: ABC_SHA256, content: null, encoding: 'utf8' }
    ])
  })

  it('binário vai em base64', () => {
    const { dir, base } = setup()
    writeFile(dir, 'img.png', new Uint8Array([0x89, 0x50, 0x00, 0x01]))
    const [file] = collectChanges(dir, base, new Map())
    expect(file).toEqual({
      path: 'img.png',
      baseHash: null,
      content: Buffer.from([0x89, 0x50, 0x00, 0x01]).toString('base64'),
      encoding: 'base64'
    })
  })

  it('pula o que já foi enviado igual', () => {
    const { dir, base } = setup()
    writeFile(dir, 'b.txt', 'novo')
    writeFile(dir, 'a.txt', 'abc2')
    const sent = new Map<string, string | null>([['b.txt', hashContent(Buffer.from('novo'))]])
    expect(collectChanges(dir, base, sent).map((file) => file.path)).toEqual(['a.txt'])
  })

  it('arquivo apagado já enviado como apagado é pulado', () => {
    const { dir, base } = setup()
    rmSync(join(dir, 'a.txt'))
    expect(collectChanges(dir, base, new Map([['a.txt', null]]))).toEqual([])
  })

  it('arquivo de volta ao original depois de enviado vai de novo', () => {
    const { dir, base } = setup()
    const sent = new Map<string, string | null>([['a.txt', hashContent(Buffer.from('abc2'))]])
    expect(collectChanges(dir, base, sent)).toEqual([
      { path: 'a.txt', baseHash: ABC_SHA256, content: 'abc', encoding: 'utf8' }
    ])
  })

  it('recusa envio acima de 200 arquivos', () => {
    const { dir, base } = setup()
    for (let i = 0; i < 201; i += 1) writeFile(dir, `f/${i}.txt`, String(i))
    expect(() => collectChanges(dir, base, new Map())).toThrow('Envio grande demais (limite de 200 arquivos e 8 MB).')
  })
})

describe('detectGateCommands', () => {
  it('usa typecheck, lint e test existentes, nessa ordem', () => {
    expect(detectGateCommands('{"scripts":{"test":"x","typecheck":"y","dev":"z"}}')).toEqual([
      { label: 'typecheck', command: 'npm run typecheck' },
      { label: 'test', command: 'npm run test' }
    ])
  })

  it('sem package.json não há checagem', () => {
    expect(detectGateCommands(null)).toEqual([])
    expect(detectGateCommands('não é json')).toEqual([])
  })
})

describe('runGate', () => {
  it('para no primeiro comando que falha', async () => {
    const dir = tempDir('gate')
    const result = await runGate(dir, [
      { label: 'ok', command: 'node -e "0"' },
      { label: 'ruim', command: 'node -e "console.log(\'quebrou\');process.exit(2)"' },
      { label: 'nunca', command: 'node -e "console.log(\'nao-rodou\')"' }
    ])
    expect(result.ok).toBe(false)
    expect(result.failed).toBe('ruim')
    expect(result.output).toContain('quebrou')
    expect(result.output).not.toContain('nao-rodou')
  })

  it('tudo passando', async () => {
    const result = await runGate(tempDir('gate'), [{ label: 'ok', command: 'node -e "0"' }])
    expect(result).toMatchObject({ ok: true, failed: null })
  })
})

describe('changedPathsAsync', () => {
  it('dá o mesmo que a versão síncrona, sem travar o processo', async () => {
    const dir = tempRepo({ 'a.txt': 'abc', '.gitignore': 'node_modules/\n' })
    const base = headCommit(dir)
    if (!base) throw new Error('sem HEAD')
    writeFile(dir, 'a.txt', 'mudou')
    writeFile(dir, 'novo/b.txt', 'b')
    writeFile(dir, 'node_modules/x.js', 'x')
    expect(await changedPathsAsync(dir, base)).toEqual(['a.txt', 'novo/b.txt'])
  })

  it('pasta sem git devolve lista vazia', async () => {
    expect(await changedPathsAsync(tempDir('nogit'), 'HEAD')).toEqual([])
  })
})
