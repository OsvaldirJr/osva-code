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
- O menu lateral agrupa por `projectFolder()` (`App.tsx`): worktrees (`-worktrees/`, `.claude/worktrees/`, `.worktrees/`) caem no grupo do projeto principal e ganham um selo com o nome da worktree. A detecção é só pelo caminho, sem chamar o git. O "+" do título do grupo (`onNewInFolder` → `createConversation`) abre conversa nova na pasta principal do projeto, sem o seletor de pasta.
- O "+" das abas (`newAgentTab` em `App.tsx`) tem dois modos, lembrados em localStorage: "Nova worktree" (conversa vazia numa worktree nova) e "Handoff" (mesma pasta/branch, com cópia das mensagens via `handoffMessages`). Sem `cliSessions`, o CLI da conversa nova recebe o histórico inteiro na primeira mensagem.

## Contas dos CLIs
- Contas extras ficam em `settings.terminal.profiles` (pasta isolada em `~/.osvacode/cli-profiles/<agente>/<id>`, `src/main/cliProfiles.ts`); "Padrão" é a conta do sistema. `activeProfiles` é a conta ativa global.
- Cada conversa pode fixar a sua em `Conversation.cliProfileId` (ausente = global; null = Padrão), escolhida no "+" das abas ou trocada na bolinha de uso (`UsageOrb` → `changeConversationProfile`, que apaga a `cliSessions` do agente: a sessão é da conta antiga). Vai em `ChatSendOptions.cliProfileId` e o main aplica com `withConversationProfile()` antes do `runCliAgent`. O terminal integrado e os indicadores de uso continuam na conta global.

## Automatizações
- `Automation` escolhe UM executor: `cliAgent`/`cliModel` (CLI deste computador) > `flowId` > `providerId`. Escolher um limpa os outros (`AutomationsPanel.tsx`). `runAutomation` (`App.tsx`) manda `cliAgent`/`cliModel` no `sendChat`; sem pasta, o main roda o CLI em `<userData>/cli-chat` (`cliCwd`).
- Agendamento com horário: `shared/automationSchedule.ts` (funções puras). `AutomationTrigger.time` ("HH:MM", hora local) + `weekday` (semanal) / `monthDay` (mensal; mês curto usa o último dia). Roda quando `lastFiredAt ?? createdAt` < último horário marcado (`lastScheduledSlot`): app fechado na hora → roda uma vez ao abrir. Editar o horário zera a contagem (`editScheduleTrigger`: createdAt = agora). Gatilho sem `time` (antigos) e "A cada hora" seguem por intervalo. Só "A cada hora" é único; os outros podem repetir (09:00 e 18:00). O agendador é o `setInterval` de 30 s no `App.tsx`.
- Compartilhamento (`shared/automationShare.ts`) leva o CLI no campo `cli` (ex.: `cli:claude:opus`), que não é segredo.

## Acesso remoto
- Protocolo e criptografia em `src/shared/remote.ts` e `remoteCrypto.ts` (NaCl secretbox, pareamento por link/QR de uso único, chave por dispositivo).
- Host (este PC acessado pelo celular ou por outro desktop): `src/main/remoteHost.ts`; dispositivos em `<userData>/remote.json`; a janela publica o espelho das conversas por `remoteMirror.ts`.
- Desktop como cliente (seção "Computadores" do menu): `src/main/remoteClient.ts` (adaptação de `mobile/src/connection/RemoteConnection.ts` com o `ws` do Node), computadores pareados em `<userData>/remote-hosts.json` com a chave cifrada pelo safeStorage; tela em `components/RemoteComputersPanel.tsx`; IPC `remote-client:*`. A chave nunca vai à janela.
- Túnel (`src/main/tunnel.ts`, acesso remoto e webhooks): biblioteca `localtunnel` dentro do processo; nunca `npx localtunnel` (app aberto pelo Finder não tem o Node do nvm no PATH). O celular manda o cabeçalho `bypass-tunnel-reminder` (`REMOTE_TUNNEL_BYPASS_HEADER`) para pular o aviso do loca.lt.
- Pareamento entre desktops: no outro PC, Acesso remoto → parear → "Copiar link"; colar em Computadores.
- Acesso por código (relay): servidor em `relay/` (Node + ws, README com deploy na VPS). O host mantém `/host` aberto (`src/main/remoteRelay.ts`) com ID fixo de 9 dígitos + segredo; o cliente abre `/connect?id=`, o host abre `/accept`. Código = ID + token de 16 chars (Crockford base32); pareamento pelo frame 'pair' com `offerId='token'` e chave `tokenKey(token)`. Relay só repassa quadros cifrados. ID/segredo/token em `remote.json` (`StoredRelay`). Endereço do relay no cliente: desktop em `remote-hosts.json`, celular no SecureStore (`osvacode.relay.v1`). `REMOTE_DEFAULT_RELAY_URL` em `shared/remote.ts` = `wss://relay.osvacode.tech` (VPS Hostinger 2.25.124.90, Caddy na frente); campo vazio usa esse padrão no host, no cliente desktop e no celular.
- Relay pago (`relay/billing.js`, ligado por `BILLING=1`; sem isso é livre, caso de quem tem servidor próprio): assinatura mensal do Mercado Pago sem plano e com meio pendente, feita no site (`osvacode.tech/relay/`, repositório `osvacode-terminal-assistant`), nunca no app. O código `OSVA-…` vai no fim do endereço do relay (`/<código>/host`) e identifica o pagante; `/connect` não precisa, e `relayConnectUrl` tira o código antes de passar o endereço aos pareados. Só cobrança aprovada libera; o webhook é só aviso e o estado é relido na API. Dados em `data/subscriptions.json`. Sem pagamento, o app recebe o erro `payment` e tenta de novo a cada minuto; app antigo recebe `version`. Testes: `npm test` em `relay/`.
- Com qualquer túnel aberto (ou relay ligado) (Acesso remoto ou webhooks), `src/main/keepAwake.ts` segura o `powerSaveBlocker('prevent-display-sleep')`: monitor ligado e tela sem bloquear por inatividade. Ligado pelo `onState` do RemoteHost e pelo `refreshTray()` (todo caminho do túnel das automações passa por ele).
- Segundo plano: o X só esconde a janela (bandeja; "Sair" encerra) e avisa uma vez por execução. A janela escondida é quem roda os pedidos do celular, por isso `backgroundThrottling: false`. "Iniciar com o sistema" (cartão em `RemoteAccessPanel.tsx`, IPC `app:background-state`/`app:set-open-at-login`) usa `app.setLoginItemSettings` com o argumento `--hidden` (a janela é criada com `show:false`); só no app empacotado. O próprio Windows guarda o estado, não o settings.json.
- Conversa nova pelo celular ("+ Nova conversa", `mobile/src/screens/NewConversationScreen.tsx`): rascunho local, um único frame `start {ref, text, folder}`; host (`startConversation` em `remoteHost.ts`) aceita só pastas já usadas em conversas, deduplica por ref (reenvio ao reconectar) e dá 60 s; janela cria a aba com o agente da conversa mais recente da pasta (`startRemoteConversation` em `App.tsx`) e responde por IPC `remote:start-result` → `started`/`error` com ref. Fila no `RemoteStore.starts` (só em memória; sai ao ficar online).
- `mobile/` sem node_modules na worktree: junction `mobile/node_modules` → `projetos/osva-code/mobile/node_modules` e `npx tsc --noEmit` dentro de `mobile/` (o erro de `xtermAssets.generated` é esperado: arquivo gerado por `scripts/embed-xterm.js`). Teste de ponta a ponta possível empacotando host+cliente com o esbuild do projeto e rodando no `electron.exe` com userData temporário.

- Fotos e áudio do celular: o `prompt` leva `images` (JPEG base64 ≤1600 px, até 4) e `audio` (m4a base64, até 5 min); limites `REMOTE_MAX_*` em `shared/remote.ts` (quadro do host até 24 MB). O host valida, grava o áudio em `%TEMP%/osvacode-remote-audio` (apagado em 15 min), abre com `openMedia` e manda o `MediaInfo` à janela; `remoteMirror.ts` (`deliverPrompt`) transcreve com o Whisper local (`transcribeMedia`) e envia texto + imagens. `media:open` continua restrito aos recortes do editor (não abrir para caminhos livres).
- Celular: `mobile/src/media/attachments.ts` (expo-image-picker, expo-image-manipulator, expo-audio, expo-file-system). Bibliotecas nativas: mudanças nelas exigem novo build do app (APK/IPA), não só atualização de JS. O `app.json` não pode bloquear `RECORD_AUDIO` no plugin da câmera.
- Conversa no celular usa `FlatList` invertida (dados ao contrário; header = embaixo): `scrollToEnd` com alturas estimadas parava no meio.

## Sessão ao vivo em equipe (Live Team Sync)
- Desenho e plano: `docs/superpowers/specs/2026-12-16-live-team-sync-design.md` e `docs/superpowers/plans/2026-12-16-live-team-sync.md`.
- Host roda o projeto numa **worktree de integração destacada** (`createIntegrationWorktree`, `git worktree add --detach`, pasta `team-<id8>`); a pasta em que o Host programa nunca recebe arquivos de colegas. A sessão só lê o git (nunca commit/push/checkout).
- Arquivos: `shared/teamSync.ts` (protocolo, convite `osvacode-team:<base64url>`, regras puras); `main/teamSyncLocal.ts` (coleta via `git diff <base>` + não rastreados sem ignorados, `git cat-file --batch`; checagem = scripts typecheck/lint/test do package.json); `teamSyncApply.ts` (`SyncApplier`: conflito por autor, aprovação, histórico de 50, reverter); `teamSyncWire.ts` (desafio + hello cifrado com a chave da sala → canal NaCl do acesso remoto); `teamSyncHost.ts` (WS próprio, porta 47821, caminho `/team-sync`, túnel opcional para WS e prévia); `teamSyncClient.ts` (reconecta a cada 5 s, envio guardado enquanto offline); `teamSyncSender.ts` (usado pelo participante e pelo Host para as próprias alterações); `teamSyncService.ts` (IPC `team-sync:*`). Tela: `TeamSyncPanel.tsx` (aba Equipe) e `TeamSyncBar.tsx` (barra acima da conversa); estado em `renderer/src/teamSyncStore.ts`.
- Conflito: o Host aceita o arquivo se o conteúdo atual = último que ESSE autor gravou, senão o `baseHash`. Hash normaliza CRLF→LF em texto (autocrlf diferente não é conflito). Caminho absoluto, `..` ou `.git` recusa o envio inteiro. `package.json`, lockfiles, `*.config.*`, `tsconfig*`, `.npmrc` e `scripts/` esperam aprovação do Host.
- Commit base diferente do Host → entrada recusada. Autor do envio = identidade da conexão. Envio automático (participante) no `done` da conversa cuja pasta é a da sessão.
- Testes: `npm test` (vitest 2 — o vitest mais novo exige vite ≥6; inclui `relay/**/*.test.ts`). Os testes de rede sobem Host e participante reais com repositórios git temporários (~75 s no total).

## Equipe no chat (presença pelo relay)
- Desenho e plano: `docs/superpowers/specs/2026-12-16-team-sync-chat-design.md` e `docs/superpowers/plans/2026-12-16-team-sync-chat.md`. A antiga "equipe de agentes" foi removida.
- Relay da equipe: rota `/team` do relay (`relay/team.js`, `createTeamHub`), desligado por padrão em `TeamEntry.relay`; adicionar pessoa exige relay ligado (`TEAM_RELAY_REQUIRED`, pergunta "Ligar e adicionar" no `PeopleTeamPanel`). O relay só repassa recados `nacl.box` (não vê o projeto).
- Chaves: par por usuário em `main/team.ts` (`teamKeyPair`); a do colega é guardada na 1ª vez (TOFU, `pinTeamKey`); chave trocada → aviso e o colega some até remover e adicionar de novo.
- Projeto = hash do `origin` normalizado (`shared/teamPresence.ts`, igual em ssh/https). `main/teamPresence.ts` (`TeamPresence`) anuncia a pasta em foco (`teamSyncFocus`, efeito no `App.tsx`) e, enquanto Host, o projeto servido com o convite. Reconecta a cada 30 s, anuncia a cada 60 s.
- Servidor local percebido (`main/devServerSeen.ts`) na saída do terminal (pasta pelo evento `status`) e nas ferramentas do agente (StreamEvent `dev-server`, consumido no main, não vai à janela). Só gera cartão; nunca abre nada.
- `TeamSyncService` deriva os cartões (`shared/teamSyncFeed.ts`, máx. 30) do estado: `dev-seen`, `peer-serving`, `sent`, `received`, `pending`, `warn`. Cartões são efêmeros: não entram em `Conversation.messages` nem vão ao modelo. Tela: `TeamChatStrip.tsx` (topo: colegas no projeto ou a barra da sessão) e `TeamChatCards.tsx` (acima do campo, 4 mais novos). "Disponibilizar" = Host com túnel e `npm run dev` na worktree.
- Publicar o relay novo na VPS (copiar `server.js`, `billing.js`, `team.js` e `watch.js`, reiniciar) só com autorização do usuário.

## Equipe + Work Items (2026-12-21)
- Desenho e plano: `docs/superpowers/specs/2026-12-21-equipe-work-items-design.md` e `docs/superpowers/plans/2026-12-21-equipe-work-items.md`.
- Contrato de WI: `shared/workItems.ts` (formato `{provider,id,title,state,assignee,url}`, ferramentas MCP de nome fixo `workitems_ativos {pessoa?}` e `workitem_por_id {id, repo?}` devolvendo JSON `{items}`/`{item}`, `detectBranchCandidates`). `plugin.json` declara `"provides": ["workItems"]` (informativo): provedor = servidor `plugin-<id>` no ar expondo as duas ferramentas (`workItemDeps` em `index.ts`; serviço `main/workItems.ts`, 10 s por plugin, IPC `work-items:*`, detecção com cache por pasta|branch).
- Plugins: `plugins-site/plugins/azure-boards/` (novo, PAT + WIQL), GitHub 1.1.0 (id `dono/repo#n`), ClickUp embutido (`clickupMcp.ts`). Pacotes `.tgz` gerados em `plugins-site/public/pacotes/`; publicar no site só com autorização.
- Conversa: `Conversation.workItem` (ausente = detectar pela branch; null = "Sem WI"; `detected: true` = veio da branch). Botão `WorkItemChip` ao lado da branch. O WI vai no aviso de presença (`PresenceNote.workItem`, opcional) e aparece no `TeamChatStrip` e no `PeopleTeamPanel` (`TeamSyncState.team` = todos os colegas online, via `TeamPresence.allPeers()`; `peers()` continua só quem tem projeto).
- Conferência de chave: `TeamMember.confirmedKey`; confirmado ⇔ `confirmedKey === publicKey` (`isKeyConfirmed`). Código `safetyCode` de 20 caracteres (100 bits; 8 caracteres permitiriam colisão forjada pelo relay). IPC `team:confirm-key`.
- Sessão compartilhada só leitura: canal `/watch` do relay (`relay/watch.js`, porque o `/team` guarda só o último recado por par e corta em 16 KB). Convite `PresenceNote.watch` montado por destinatário (só escolhidos e confirmados). `main/teamWatchHost.ts` cifra cada quadro com a chave guardada do colega e só entende `resync`/`bye` do espectador; `main/teamWatchViewer.ts` abre só com a chave confirmada. Formato em `shared/teamWatch.ts` (snapshot ≤150 KB, patch com append/upsert/remove). Tela: `TeamShareButton`, `TeamWatchBar`, `TeamWatchView` (janela sobreposta), `teamWatchStore.ts` (publica a cada 250 ms). IPC `team-watch:*`.

## Plugins
- O app lê o catálogo em `GET <servidor>/plugins` (`src/main/plugins.ts`), formato `{ plugins: PluginItem[] }`; plugin = servidor MCP (`mcp.command` + `args`). Servidor configurado no painel Plugins.
- Site de plugins em `plugins-site/` (Node puro, sem dependências, porta 8788, README com deploy igual ao relay): página pública com busca e envio, `/admin` com moderação (`ADMIN_TOKEN`), dados em `data/store.json`. Todo envio fica pendente; versão nova do mesmo id exige a chave de edição (só o hash é guardado). JS/CSS em arquivos separados por causa da CSP `script-src 'self'`; dados de usuário só via `textContent`.
- Plugins próprios em `plugins-site/plugins/<id>/` (o do GitHub é MCP sem dependências, login pelo `gh auth token` ou `GITHUB_TOKEN`); o `.tgz` versionado sai de `/pacotes/` do site e nunca é trocado. Servidores MCP iniciam com o PATH de `resolveShellPath()` (`src/main/mcp.ts`), senão o app aberto pelo Finder não acha o `npx`.
- Link `osvacode://plugin/install?manifest=<url>` (botão do site): `src/main/deepLinks.ts` valida (manifesto só https ou http local) e baixa; o main guarda em `pendingPluginInstall` e avisa `plugins:install-ready`; a janela busca com `takePluginInstallRequest` e mostra `PluginInstallDialog` (nunca instala sem clique). Registro do esquema em `electron-builder.yml` (`protocols`) e `setAsDefaultProtocolClient`.
- Instância única e links só com `app.isPackaged`: o dev usa a mesma pasta de dados do app instalado e não pode ser fechado por ele. Para testar o link, use o app empacotado.
- Para rodar `tsc` numa worktree sem dependências: junction `node_modules` → `node_modules` do `projetos/osva-code` (`../../osva-code/...` ou `../../../osva-code/...` se a worktree estiver aninhada) e depois `cmd /c rmdir node_modules` (nunca Remove-Item, que pode apagar o conteúdo).

## Painel de documentos (Workbench.tsx, aba files)
- Arquivos alterados coloridos: laranja `--warn` = modificado (M), verde `--ok` = novo (N); pastas com algo alterado dentro ganham a cor e um ponto. Fonte: `workspaceGitStatus` (IPC `workspace:git-status`, `git status --porcelain -z` com o prefixo da subpasta removido); sem git, usa os `FileChange` da conversa. Relê ao abrir a aba, ao salvar, quando o agente muda arquivos e no foco da janela.

## Orquestrações (ModelFlowsPanel.tsx, aba fluxos das Configurações)
- Fundo de pontinhos fica no `.flow-canvas` (área visível), com `backgroundSize = 22·zoom` e `backgroundPosition = pan` no style; nunca no `.flow-world` (2400×1600 fixo, ficava preto fora dele).
- Fechar com orquestração não salva pergunta: "Continuar editando", "Sair sem salvar" (descarta e apaga o rascunho) ou "Salvar e sair". O rascunho em localStorage (`FLOW_DRAFT_KEY`) só serve para o app fechar no meio da edição.

## Design (DesignPanel.tsx / DesignCanvas.tsx)
- `DesignCanvas` mede a caixa (`.design-canvas-host`) e põe largura/altura fixas em px no canvas. Em miniaturas, a caixa precisa ter tamanho próprio (host `position: absolute` dentro do preview) e os itens da grade `min-width: 0`; senão o canvas empurra o cartão para cima do vizinho e os dois crescem juntos.

## Composer
- Selo da branch git embaixo do chat (`components/GitBranchBadge.tsx`, IPC `workspace:git-branch` → `currentGitBranch`); relê ao trocar pasta, ao fim de cada resposta e no foco da janela.
- Rolagem do chat (App e `SplitPane`): `renderer/src/stickToBottom.ts` (`useStickToBottom`) segue o fim com ResizeObserver no conteúdo, porque alturas mudam depois do render (imagens, código, cartões). Só larga o fim quando o usuário rola para cima. Para seguir a resposta após enviar: `stickRef.current = true`.
- Ditado (microfone do campo): `renderer/src/media/dictation.ts` grava com MediaRecorder e transcreve com o Whisper local (`whisper-base`, baixado na 1ª vez). `webkitSpeechRecognition` não funciona no Electron — não voltar a usar. macOS precisa de `NSMicrophoneUsageDescription` (`electron-builder.yml`).
- Imagens: botão "+", colar (Ctrl+V) e arrastar para o campo (`attachImageFiles` em `App.tsx`).
- Sugestões de resposta (chips acima do campo): `renderer/src/replySuggestions.ts` devolve `{ label, message }` tirados do fim da última resposta (lista de alternativas → títulos; "Quer que eu X?" → "Sim, X" no infinitivo; "A ou B?" → duas opções; "Continuar" só como fallback). Clique envia `message` na hora (`sendText` em `App.tsx`); Shift+clique e Tab só preenchem o campo.

## Claude CLI (runClaude em src/main/cliAgents.ts)
- Cada mensagem abre um `claude -p --resume` novo e o processo é morto no fim; tarefas em segundo plano do Claude morrem junto. Na mensagem seguinte o CLI põe antes um `<task-notification>` ("não é mensagem do usuário") e o modelo pode responder só "No response requested." (resposta "vazia").
- Correção: o começo da resposta fica guardado; se for só essa frase (ou vazia) e sem ferramentas, a mensagem é reenviada uma vez no mesmo processo (stream-json aceita vários turnos; testado). Histórico das sessões fica no perfil do CLI em `projects/<pasta>/<sessão>.jsonl`, útil para diagnosticar.

## Plugins e MCP
- Plugins em `settings.plugins.installed` (`src/main/plugins.ts`). `BUILTIN_PLUGINS` aparecem no catálogo mesmo sem servidor; `mcp.command = 'builtin:<nome>'` vira `process.execPath` + `out/main/<arquivo>.js` com `ELECTRON_RUN_AS_NODE=1` e `OSVACODE_DATA_DIR=userData`. Cada servidor embutido é uma entrada extra do `main` em `electron.vite.config.ts`.
- `PluginItem.settings` declara campos (token etc.); os valores ficam em `PluginItem.config` (texto puro no settings.json) e viram variáveis de ambiente do MCP. Formulário no "Instalados" do `PluginsPanel`. `required: true` (validado por `missingPluginSettings` em `shared/types.ts`): o MCP não sobe enquanto faltar, a tela marca "falta configurar" e não salva vazio. A tela usa os `settings` do catálogo atual (gravados no item ao salvar), para plugins instalados antes de pedirem campos. O site (`validateSettings` em `plugins-site/server.js`) aceita e repassa `settings` no manifesto.
- `McpManager.sync` reinicia o servidor quando comando/args/env mudam.
- Plugin com `mcp` = exatamente `npx -y https://….tgz` (sem dependências) roda de cópia local: `preparePluginPackages` (chamado no início e em todo `settings:save`, em segundo plano) baixa e extrai para `<userData>/plugin-packages/<id>/<hash da URL>/` (marca `.osvacode-ready.json` gravada por último; leitor de tar próprio, ignora links e caminhos fora da pasta) e apaga versões/plugins que saíram; quando fica pronto, chama `mcp.sync`. `pluginMcpServers` troca o comando por `process.execPath <bin>` + `ELECTRON_RUN_AS_NODE=1` (vale também para o Claude CLI). Sem cópia (falha, rede, com dependências) segue pelo npx; falha só tenta de novo após 10 min. Medido: npx ~4,1 s → local ~0,5 s.
- Os MCPs dos plugins chegam ao Claude CLI por `--mcp-config` (arquivo temporário 0600 em `runClaude`); os outros CLIs (ACP) ainda não recebem.
- Plugin ClickUp: `src/main/clickupMcp.ts` (ferramentas `conversas_do_dia`, `clickup_listar_locais`, `clickup_buscar_cards`, `clickup_criar_card`; cards levam a tag `osvacode`) + ação embutida `/clickup-dia` em `slashCommands.ts`. As mensagens não têm data: o trecho do dia é estimado pelos `startedAt` das ferramentas.

## Navegador interno
- É uma `WebContentsView` nativa (`src/main/browser.ts`) posicionada pelo `Workbench.tsx` via `setBrowserBounds`: fica sempre por cima do HTML, z-index não adianta. Modais de tela cheia o escondem pela prop `covered`; cartões/menus flutuantes que possam cair sobre o painel chamam `useCoverBrowser(aberto)` (`renderer/src/browserCover.ts`). Já usam: cartões do rodapé de uso (`UsageFooter`).
- A posição é seguida quadro a quadro por ~0,5 s após mudanças de layout (o menu lateral anima a largura e move o painel sem mudar o tamanho). Só transições de tamanho/posição disparam isso (`LAYOUT_PROPERTY`), vai um `setBrowserBounds` por vez (o resto é coalescido) e o main ignora posição repetida: no Windows mover a view roda na thread que entrega teclado/mouse, e o excesso travava a janela.
- Nunca abre sozinho (decisão de 2026-12-14): removidos o "primeiro link da resposta" e o detector de servidor de dev (terminal e comandos do agente). Abre só por clique num link, pelo menu do link ou pelas ferramentas `osva_browser_*` (o prompt pede ao agente que só navegue quando o usuário pedir).
- Painel fechado pelo usuário fica fechado (2026-12-21): `workbenchDismissedRef` (`App.tsx`) bloqueia a reabertura automática por `file-change`/`command-output` até o painel ser aberto de novo. O `browser:reveal` (link ou ferramenta do agente) continua abrindo.

## Desempenho do chat
- O texto do campo do chat fica num store fora do estado do `App` (`renderer/src/composerText.ts` + `components/ComposerTextarea.tsx`): cada tecla redesenha só o campo. O App lê apenas derivados com `useTextSelector` (`inputEmpty`, `inputBlank`, `slashText`) e, em eventos, o texto atual com `composerText.get()` — nunca guarde o texto numa variável de render do App (ficaria desatualizada).
- `MessageView`, `ToolCallCard`, `ToolActivityGroup` e `AgentCard` são `memo`; os callbacks passados a eles precisam continuar estáveis (`useCallback`).
- Evitar `backdrop-filter` em elementos grandes e sempre visíveis (custo de GPU alto no Windows).
- Tokens do streaming são juntados no `onChatEvent` do `App.tsx` e aplicados a cada `TOKEN_FLUSH_MS` (40 ms); evento que não é token aplica antes os pendentes (ordem preservada).
- Leituras periódicas (`cliUsage` 15 s, `cliLimits` 60 s) usam `keepIfSame` para não trocar o estado quando nada mudou.
- Processo principal: NUNCA `execFileSync`/`spawnSync` em caminho periódico ou de IPC frequente — trava a janela inteira. `listCliUsage` (`terminal.ts`) lê os processos com um `tasklist` assíncrono (cache 10 s) e os CLIs instalados com cache de 60 s. Um `tasklist` leva ~0,8–2 s no Windows.
- Toda gravação de configurações (até ligar uma automação) chama `mcp.sync` no `settings:save`. `McpManager.sync` (`src/main/mcp.ts`) enfileira as chamadas (evita servidor em dobro), sobe os servidores em paralelo e não relança um que falhou com a mesma configuração antes de `FAILED_RETRY_MS` (60 s).
- Telas com leitura periódica (ex.: `BotsPanel`, a cada 1,5 s) só trocam o estado se a lista mudou; senão redesenham e rolam a conversa para o fim à toa.

## Ações das mensagens do usuário
- Embaixo do balão (`UserMessage` em `MessageView.tsx`): fork (`forkFrom`), reexecutar (`rerunFrom`), editar (`editAndResend`) e copiar. Reexecutar/editar usam `retryConversation(id, { messageId, content? })` em `App.tsx`.
- `MessageView` também é usado pelo `SplitPane.tsx`; lá só aparece o copiar (as ações são props opcionais).
- Ao voltar a um ponto anterior, editar ou fazer fork, `cliSessions` é limpo para o CLI recomeçar com o histórico que ficou.

## Comandos
- `npm run typecheck` (tsc nos dois tsconfig), `npm run build` (electron-vite build), `npm test` (vitest, `src/**/*.test.ts`).
- Celular: `npx tsc --noEmit` dentro de `mobile/`. No Mac o Node vem do nvm (`~/.nvm`), não de /opt/homebrew nem /usr/local.
- Cores do celular (`mobile/src/theme.ts`, `colors`) são fixas e usadas em `StyleSheet.create` no nível do módulo (~330 usos em 20 arquivos): tema dinâmico exige trocar por estilos montados a partir do tema. Versão antiga com tema que segue o desktop (ThemeContext, appearanceStore, `buildPalette`) está no commit `b4af22d`.

## Mostrar no Finder / Abrir pasta
- Botão direito em arquivo/pasta abre menu nativo (`src/main/revealItem.ts`, IPC `workspace:item-menu`): Mostrar no Finder (Explorador no Windows), Abrir pasta (do arquivo) e Copiar caminho. Nunca abre o arquivo em si (um .app/script citado no chat rodaria). `workspace:reveal-item` faz o mesmo direto pelos botões.
- Onde funciona: linhas do painel de documentos, lista e detalhe da aba Alterações, título do documento aberto (+ botão de lupa), tela de arquivo que não abre no app (ex.: .apk) e, no chat, código inline ou link que pareça caminho (`chatPathContextMenu` em `revealPath.ts`, por delegação no `.chat-thread`). Caminho aceita absoluto, `~/`, `file://`, relativo à pasta da conversa e sufixo `:linha`.
- O painel de documentos não lista `build/`, `dist/`, `out/` (SKIP em `workspaceActions.ts`) nem passa de 5 níveis: um .apk em `android/app/build/...` só aparece pelo caminho citado no chat.
