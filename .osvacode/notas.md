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
- O "+" das abas (`newAgentTab` em `App.tsx`) tem dois modos, lembrados em localStorage: "Nova worktree" (conversa vazia numa worktree nova) e "Handoff" (mesma pasta/branch, com cópia das mensagens via `handoffMessages`). Sem `cliSessions`, o CLI da conversa nova recebe o histórico inteiro na primeira mensagem.

## Contas dos CLIs
- Contas extras ficam em `settings.terminal.profiles` (pasta isolada em `~/.osvacode/cli-profiles/<agente>/<id>`, `src/main/cliProfiles.ts`); "Padrão" é a conta do sistema. `activeProfiles` é a conta ativa global.
- Cada conversa pode fixar a sua em `Conversation.cliProfileId` (ausente = global; null = Padrão), escolhida no "+" das abas. Vai em `ChatSendOptions.cliProfileId` e o main aplica com `withConversationProfile()` antes do `runCliAgent`. O terminal integrado e os indicadores de uso continuam na conta global.

## Acesso remoto
- Protocolo e criptografia em `src/shared/remote.ts` e `remoteCrypto.ts` (NaCl secretbox, pareamento por link/QR de uso único, chave por dispositivo).
- Host (este PC acessado pelo celular ou por outro desktop): `src/main/remoteHost.ts`; dispositivos em `<userData>/remote.json`; a janela publica o espelho das conversas por `remoteMirror.ts`.
- Desktop como cliente (seção "Computadores" do menu): `src/main/remoteClient.ts` (adaptação de `mobile/src/connection/RemoteConnection.ts` com o `ws` do Node), computadores pareados em `<userData>/remote-hosts.json` com a chave cifrada pelo safeStorage; tela em `components/RemoteComputersPanel.tsx`; IPC `remote-client:*`. A chave nunca vai à janela.
- Pareamento entre desktops: no outro PC, Acesso remoto → parear → "Copiar link"; colar em Computadores.
- Acesso por código (relay): servidor em `relay/` (Node + ws, README com deploy na VPS). O host mantém `/host` aberto (`src/main/remoteRelay.ts`) com ID fixo de 9 dígitos + segredo; o cliente abre `/connect?id=`, o host abre `/accept`. Código = ID + token de 16 chars (Crockford base32); pareamento pelo frame 'pair' com `offerId='token'` e chave `tokenKey(token)`. Relay só repassa quadros cifrados. ID/segredo/token em `remote.json` (`StoredRelay`). Endereço do relay no cliente: desktop em `remote-hosts.json`, celular no SecureStore (`osvacode.relay.v1`). `REMOTE_DEFAULT_RELAY_URL` em `shared/remote.ts` embute um padrão.
- Com qualquer túnel aberto (ou relay ligado) (Acesso remoto ou webhooks), `src/main/keepAwake.ts` segura o `powerSaveBlocker('prevent-display-sleep')`: monitor ligado e tela sem bloquear por inatividade. Ligado pelo `onState` do RemoteHost e pelo `refreshTray()` (todo caminho do túnel das automações passa por ele).
- `mobile/` não tem node_modules instalado aqui: mudanças nele não dão para checar. Teste de ponta a ponta possível empacotando host+cliente com o esbuild do projeto e rodando no `electron.exe` com userData temporário.

## Plugins e MCP
- Plugins em `settings.plugins.installed` (`src/main/plugins.ts`). `BUILTIN_PLUGINS` aparecem no catálogo mesmo sem servidor; `mcp.command = 'builtin:<nome>'` vira `process.execPath` + `out/main/<arquivo>.js` com `ELECTRON_RUN_AS_NODE=1` e `OSVACODE_DATA_DIR=userData`. Cada servidor embutido é uma entrada extra do `main` em `electron.vite.config.ts`.
- `PluginItem.settings` declara campos (token etc.); os valores ficam em `PluginItem.config` (texto puro no settings.json) e viram variáveis de ambiente do MCP. Formulário no "Instalados" do `PluginsPanel`.
- `McpManager.sync` reinicia o servidor quando comando/args/env mudam.
- Os MCPs dos plugins chegam ao Claude CLI por `--mcp-config` (arquivo temporário 0600 em `runClaude`); os outros CLIs (ACP) ainda não recebem.
- Plugin ClickUp: `src/main/clickupMcp.ts` (ferramentas `conversas_do_dia`, `clickup_listar_locais`, `clickup_buscar_cards`, `clickup_criar_card`; cards levam a tag `osvacode`) + ação embutida `/clickup-dia` em `slashCommands.ts`. As mensagens não têm data: o trecho do dia é estimado pelos `startedAt` das ferramentas.

## Desempenho do chat
- O texto do campo do chat é estado do `App` (componente enorme): cada tecla redesenha o App. Por isso `MessageView`, `ToolCallCard`, `ToolActivityGroup` e `AgentCard` são `memo`; os callbacks passados a eles precisam continuar estáveis (`useCallback`).

## Comandos
- `npm run typecheck` (tsc nos dois tsconfig), `npm run build` (electron-vite build).
