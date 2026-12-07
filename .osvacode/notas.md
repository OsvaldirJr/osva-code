# Notas do projeto OsvaCode

## Arquitetura
- App Electron (electron-vite): `src/main` (processo principal), `src/preload` (ponte `window.api`), `src/renderer` (React), `src/shared` (tipos, incluindo `OsvaCodeApi` em `shared/api.ts`).
- Nova chamada de IPC: handler em `src/main/index.ts` + método no `preload/index.ts` + tipo em `shared/api.ts` (há só essa implementação da API).
- Dados do app em `%APPDATA%\osvacode` (`session.json`, `settings.json`, `conversations/`).

## Persistência das conversas
- Ficam em `<userData>/conversations/<userId>.json` (`src/main/conversationStore.ts`), com gravação atômica (.tmp → arquivo, anterior vira .bak).
- Não usar localStorage para conversas: limite de ~10 MB e gravação adiada pelo Chromium fazia o histórico sumir ao fechar. O localStorage antigo é migrado uma vez para o arquivo e depois apagado.
- O renderer grava com atraso de 800 ms e grava na hora em `beforeunload` (IPC síncrono) e ao esconder a janela.
- Modo sem conta usa o usuário `local`.

## Worktrees e menu lateral
- O app cria worktrees em `<pai>/<projeto>-worktrees/<id8>` (`src/main/workspaceActions.ts`).
- O menu lateral agrupa por `projectFolder()` (`App.tsx`): worktrees (`-worktrees/`, `.claude/worktrees/`, `.worktrees/`) caem no grupo do projeto principal e ganham um selo com o nome da worktree. A detecção é só pelo caminho, sem chamar o git.

## Desempenho do chat
- O texto do campo do chat é estado do `App` (componente enorme): cada tecla redesenha o App. Por isso `MessageView`, `ToolCallCard`, `ToolActivityGroup` e `AgentCard` são `memo`; os callbacks passados a eles precisam continuar estáveis (`useCallback`).

## Comandos
- `npm run typecheck` (tsc nos dois tsconfig), `npm run build` (electron-vite build).
