import { describe, expect, it } from 'vitest'
import { existsSync } from 'fs'
import { DevServer, detectDevServerUrl } from './teamSyncDevServer'
import { createIntegrationWorktree, removeIntegrationWorktree } from './workspaceActions'
import { git, tempDir, tempRepo, writeFile } from './teamSyncTestUtils'

describe('detectDevServerUrl', () => {
  it('acha o endereço do vite', () => {
    expect(detectDevServerUrl('  ➜  Local:   http://localhost:5173/')).toBe('http://localhost:5173/')
  })

  it('tira cores e troca 0.0.0.0 por localhost', () => {
    expect(detectDevServerUrl('\u001b[32mhttp://0.0.0.0:3000\u001b[0m')).toBe('http://localhost:3000')
  })

  it('aceita 127.0.0.1', () => {
    expect(detectDevServerUrl('ready on http://127.0.0.1:8080/app')).toBe('http://127.0.0.1:8080/app')
  })

  it('linha sem endereço local', () => {
    expect(detectDevServerUrl('nada')).toBeNull()
    expect(detectDevServerUrl('veja https://example.com:443')).toBeNull()
  })
})

describe('createIntegrationWorktree', () => {
  it('cria worktree destacada no mesmo commit sem sujar a origem', () => {
    const repo = tempRepo({ 'a.txt': '1' })
    git(repo, 'checkout', '-q', '-b', 'feature/x')
    const root = tempDir('wt')
    const created = createIntegrationWorktree(repo, 'abcdef1234', root)
    expect(existsSync(created.path)).toBe(true)
    expect(created.baseCommit).toBe(git(repo, 'rev-parse', 'HEAD'))
    expect(created.branch).toBe('feature/x')
    expect(git(created.path, 'rev-parse', 'HEAD')).toBe(created.baseCommit)
    expect(git(created.path, 'branch', '--show-current')).toBe('')
    writeFile(created.path, 'a.txt', 'mudado no host')
    expect(git(repo, 'status', '--porcelain')).toBe('')
    removeIntegrationWorktree(repo, created.path)
    expect(existsSync(created.path)).toBe(false)
  })

  it('pasta sem git dá erro claro', () => {
    expect(() => createIntegrationWorktree(tempDir('nogit'), 'abc', tempDir('wt'))).toThrow(/não é um repositório git/)
  })
})

describe('DevServer', () => {
  it('avisa o endereço que aparece na saída', async () => {
    const dir = tempDir('dev')
    const logs: string[] = []
    const url = await new Promise<string>((resolvePromise, reject) => {
      const server = new DevServer(
        dir,
        'node -e "console.log(\'Local: http://localhost:4321/\'); setTimeout(() => {}, 60000)"',
        (line) => logs.push(line),
        (found) => {
          server.stop()
          resolvePromise(found)
        }
      )
      server.start()
      setTimeout(() => reject(new Error('sem endereço')), 15_000)
    })
    expect(url).toBe('http://localhost:4321/')
    expect(logs.join('\n')).toContain('Local: http://localhost:4321/')
  })
})
