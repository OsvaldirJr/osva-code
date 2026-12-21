# Equipe + Work Items — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** WI por conversa e na presença, contrato de plugins de Work Items (Azure Boards, GitHub, ClickUp), conferência de chave e sessão compartilhada só leitura pelo canal `/watch` do relay.

**Architecture:** Funções puras em `src/shared` (workItems, teamWatch, safetyCode) com vitest; serviços no main (`workItems.ts`, `teamWatchHost.ts`, `teamWatchViewer.ts`) ligados por IPC; relay ganha `relay/watch.js` (hub sem sockets, como `team.js`).

**Tech Stack:** Electron + electron-vite, React, TypeScript strict, tweetnacl, ws, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-equipe-work-items-design.md`

## Global Constraints

- Sem `any` e sem `as` para calar o compilador; type guards para JSON de fora.
- Campos novos do aviso de presença são opcionais (apps antigos continuam abrindo o aviso).
- Nova IPC = handler em `src/main/index.ts` + `src/preload/index.ts` + tipo em `src/shared/api.ts`.
- Nada de publicar relay/pacote de plugin: só gerar os arquivos.
- `npm test` e `npx tsc --noEmit -p tsconfig.node.json` / `tsconfig.web.json` (ou `npm run typecheck`) verdes a cada commit.

## Review Focus

1. Plugin que devolve texto que não é JSON (ou JSON errado) → lista mostra erro daquele provedor, sem quebrar os outros (teste em `workItems.test.ts`).
2. Branch sem número (`main`, `develop`) → nenhum candidato, nenhuma chamada (teste em `detectBranchCandidates`).
3. Quadro de espectador com tipo desconhecido ou caixa que não abre → descartado (teste em `teamWatch.test.ts`: `openViewerUp` devolve null).
4. Snapshot com mensagens gigantes → cabe em 150 KB (teste `buildSnapshot`).
5. Chave do colega trocada depois de confirmada → volta a não confirmado (teste `isKeyConfirmed`).

---

### Task 1: Contrato de Work Items (shared) + `provides` no plugin

**Files:** Create `src/shared/workItems.ts`, `src/shared/workItems.test.ts`; Modify `src/shared/types.ts` (`PluginItem.provides?: 'workItems'[]`), `src/main/plugins.ts` (`normalizePlugin` lê `provides`; ClickUp embutido com `provides: ['workItems']`).

**Produces:**
- `interface WorkItem { provider; id; title; state; assignee: string | null; url }`
- `interface WorkItemRef { provider; id; title; url; detected?: true }`
- `WORK_ITEMS_ACTIVE_TOOL = 'workitems_ativos'`, `WORK_ITEM_BY_ID_TOOL = 'workitem_por_id'`
- `parseWorkItemsResult(text: string, provider: string): WorkItem[] | null` (aceita `{items}` ou `{item}`)
- `detectBranchCandidates(branch: string): string[]`
- `toWorkItemRef(item: WorkItem, detected?: boolean): WorkItemRef`, `isWorkItemRef(v: unknown): v is WorkItemRef`

Testes: `{items:[…]}` válido → itens com provider; item sem `title` descartado; texto não JSON → null; `{item:null}` → `[]`; `feature/1234-login` → `['1234']`; `AB#77-x` → `['77']`; `CU-86abc12` → `['CU-86abc12']`; `PROJ-123-x` → `['PROJ-123', '123']`; `main` → `[]`; `45-fix` → `['45']`.

### Task 2: Serviço de WIs no main + IPC

**Files:** Create `src/main/workItems.ts`; Modify `src/main/index.ts`, `src/preload/index.ts`, `src/shared/api.ts`.

**Consumes:** Task 1; `mcp.listNamespacedTools()` (servidor do plugin = `plugin-<id>`), `mcp.callTool(fullName, args)`.
**Produces:**
- `interface WorkItemProviderResult { provider: string; name: string; items: WorkItem[]; error: string | null }`
- `listActiveWorkItems(deps): Promise<WorkItemProviderResult[]>` (10 s por provedor)
- `getWorkItemById(deps, id, repo?): Promise<WorkItem | null>`
- `detectWorkItem(deps, branch, repo): Promise<WorkItem | null>`
- IPC `work-items:list` / `work-items:get` / `work-items:detect(folder)` → `window.api.workItemsList()`, `workItemsGet(id, repo?)`, `workItemsDetect(folder)`.

`deps = { providers(): {id,name}[]; call(provider, tool, args): Promise<string> }` para testar sem Electron (teste `src/main/workItems.test.ts`: provedor que lança → `error` preenchido e outros seguem; detecção tenta candidatos em ordem).

### Task 3: Plugin Azure Boards

**Files:** Create `plugins-site/plugins/azure-boards/{index.js,plugin.json,package.json,README.md,logo.svg}`; gera `public/pacotes/osvacode-plugin-azure-boards-1.0.0.tgz` com `npm pack`.

MCP stdio no mesmo molde do GitHub (sem dependências). Configurações `AZURE_DEVOPS_ORG_URL` (obrigatória), `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_PAT` (secreta, obrigatória). WIQL `[System.AssignedTo] = @Me` (ou `'<pessoa>'`) `AND [System.State] NOT IN ('Closed','Done','Removed','Resolved','Completed')` `ORDER BY [System.ChangedDate] DESC`, top 50, depois `GET _apis/wit/workitems?ids=…&fields=…`. `"provides": ["workItems"]`. Verificação: `node -e` chamando `tools/list` mostra as duas ferramentas.

### Task 4: WI na conversa (chip + lista + detecção) e na presença

**Files:** Create `src/renderer/src/components/WorkItemChip.tsx`; Modify `src/renderer/src/App.tsx` (`Conversation.workItem?: WorkItemRef | null`, chip ao lado de `GitBranchBadge`, foco manda WI), `src/shared/teamPresence.ts` (`workItem?` em `PresenceNote`/`TeamPeer`, validado), `src/main/teamPresence.ts` (`setFocus(folder, workItem)` + `allPeers()`), `src/main/teamSyncService.ts` (`focus(folder, workItem)`; estado ganha `team: TeamPeer[]` com todos os colegas online), `src/shared/teamSync.ts`, `TeamChatStrip.tsx`, `PeopleTeamPanel.tsx` (WI de cada colega online), IPC `team-sync:focus` com 2º argumento.

Testes: `teamPresence.test.ts` — nota com `workItem` válido passa; `workItem` malformado reprova; nota antiga sem campo passa.

### Task 5: GitHub e ClickUp com as ferramentas de WI

**Files:** Modify `plugins-site/plugins/github/{index.js,plugin.json,package.json}` (1.1.0, tgz novo), `src/main/clickupMcp.ts`.

GitHub: `workitems_ativos` → `search/issues?q=is:open is:issue assignee:<pessoa|@me>`; id `dono/repo#n` (do `repository_url`). `workitem_por_id` aceita `dono/repo#n`, `#n`/`n` + `repo` (`github.com/dono/repo` → `dono/repo`). ClickUp: `/user` → id; para cada `/team`: `/team/{id}/task?assignees[]=<id>&include_closed=false&subtasks=true`; `por_id`: `/task/{id}` (ids `CU-`/`PROJ-12` → `custom_task_ids=true&team_id=`).

### Task 6: Conferência de chave

**Files:** Modify `src/shared/team.ts` (`confirmedKey?`, `safetyCode(a,b)`, `isKeyConfirmed(m)`, `TeamState.publicKey: string | null`), `src/shared/team.test.ts`, `src/main/team.ts` (`confirmTeamKey(session, code, confirmed)`), IPC `team:confirm-key`, `PeopleTeamPanel.tsx` (selo + diálogo).

`safetyCode`: SHA-512 de `min(a,b) + '\n' + max(a,b)` (strings base64), primeiros 100 bits em Crockford base32, `XXXXX-XXXXX-XXXXX-XXXXX`. Testes: simétrico; muda se uma chave muda; formato regex `^([0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$`; `normalizeTeamMembers` preserva `confirmedKey`; confirmado com chave trocada → false.

### Task 7: Relay `/watch`

**Files:** Create `relay/watch.js`, `relay/watch.test.ts`; Modify `relay/server.js`, `relay/README.md`.

Mensagens e limites exatamente os da spec (8 espectadores, 1 sala por conexão, 5 salas por IP, 256 KB, host 40/s, espectador 5/s, códigos 4404/4409/4403/4410/4429/4408). Testes: join em sala inexistente → close 4404; segunda sala com mesmo id → 4409; `to` entrega `frame` só ao vid certo; `kick` fecha 4403 e avisa `gone`; host sai → espectadores 4410; 9º espectador recusado; `up` > 1 KB descartado; estouro de taxa → 4429.

### Task 8: Sessão compartilhada (shared + host + espectador + UI)

**Files:** Create `src/shared/teamWatch.ts` + teste, `src/main/teamWatchHost.ts`, `src/main/teamWatchViewer.ts`, `src/renderer/src/teamWatchStore.ts`, `src/renderer/src/components/TeamWatchBar.tsx`, `TeamWatchView.tsx`, `TeamShareDialog.tsx`; Modify `teamPresence` (convite `watch?` por destinatário), `teamSyncService`/`index.ts` (IPC `team-watch:*`), `remoteMirror.ts` (exporta `toRemoteMessage`), `App.tsx`.

**Produces (shared):** tipos `WatchHostFrame` (`snapshot`/`patch`/`end`), `WatchViewerFrame` (`resync`/`bye`), `diffMessages(prev, next): WatchOp[]`, `applyOps(messages, ops): RemoteMessage[]`, `buildSnapshot(input): WatchSnapshot` (≤150 KB, texto ≤20 000), `sealFrame/openHostFrame/openViewerUp` (nacl.box; `openViewerUp` só aceita `resync`/`bye`), `stripPermission(m)`.
Testes: diff append/upsert/remove e `applyOps(prev, diff(prev,next)) == next`; snapshot com 150 mensagens de 50 KB cabe em 150 KB; `openViewerUp` com `{t:'send'}` → null; caixa de outra chave → null.

Host: uma sessão; aceita viewer só se na lista + confirmado + não vencido; cifra com `member.publicKey`; publica a cada 250 ms pelo renderer; vence sozinho. Espectador: abre só com chave confirmada do colega; `seq` fora de ordem → `resync`.

### Task 9: Notas, verificação final e PR

`npm test`, typecheck, build; atualizar `.osvacode/notas.md`; push e PR para `main`.
