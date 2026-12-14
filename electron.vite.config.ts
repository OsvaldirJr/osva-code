import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          // servidor MCP do plugin ClickUp, iniciado à parte com ELECTRON_RUN_AS_NODE
          'clickup-mcp': resolve(__dirname, 'src/main/clickupMcp.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          // preload da view do jogo (roda com sandbox, só injeta o script do painel)
          game: resolve(__dirname, 'src/preload/game.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react()],
    worker: {
      format: 'es'
    }
  }
})
