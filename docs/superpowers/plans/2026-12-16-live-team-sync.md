# Live Team Sync — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sessão em equipe ao vivo: o Host roda o projeto numa worktree de integração e recebe, já validados, os arquivos alterados pelos participantes, com presença, prévia compartilhada e "Reverter último sync".

**Architecture:** Funções puras do protocolo em `src/shared/teamSync.ts`; no main, um servidor WS próprio (`teamSyncHost.ts`) e um cliente (`teamSyncClient.ts`) que reaproveitam `createRemoteCrypto` (canal NaCl com sequência) e `createTunnel`; aplicação dos arquivos e histórico em `teamSyncApply.ts`; coleta de alterações e checagem em `teamSyncLocal.ts`. A tela fica em `TeamSyncPanel.tsx`, dentro da aba Equipe.

**Tech Stack:** Electron + electron-vite, TypeScript strict, React, `ws`, `tweetnacl`, `localtunnel`. Testes: **vitest** (novo devDependency — o projeto não tem framework de teste; escolha minha).

**Spec:** `docs/superpowers/specs/2026-12-16-live-team-sync-design.md`

## Global Constraints

- TypeScript strict; proibido `any` e `as` para calar o compilador (use type guards `is`).
- Nenhum código da sessão roda `git commit`, `push`, `checkout`, `reset`, `config` nem troca branch. Só leitura do git (`rev-parse`, `diff`, `ls-files`, `status`) e `git worktree add --detach`.
- Os arquivos recebidos são gravados **só** na worktree de integração, nunca na pasta em que o Host programa.
- Todo caminho recebido passa por `resolveInside(worktree, rel)` (`workspaceActions.ts`); fora da pasta ou dentro de `.git/` → envio inteiro recusado.
- Envio que toca `package.json`, qualquer lockfile (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lockb`), `.npmrc`, `*.config.{js,ts,mjs,cjs}`, `vite.config.*`, `electron.vite.config.*`, `tsconfig*.json` ou arquivos em `scripts/` fica **pendente** até o Host aprovar.
- Commit base diferente entre participante e Host → entrada recusada com a mensagem "Seu commit é diferente do Host. Atualize a branch (git pull) e entre de novo."
- Textos de tela em português; componentes de função; IPC = handler em `src/main/index.ts` + método no `preload/index.ts` + tipo em `shared/api.ts`.
- Limite por envio: 200 arquivos e 8 MB somados de conteúdo; acima disso o envio é recusado no participante com a mensagem do limite.

## Review Focus

1. Caminho malicioso ou estranho no envio (`../`, absoluto, `.git/config`) → recusa sem gravar nada (Task 3).
2. Arquivo apagado pelo participante e arquivo binário (imagem) → apagado/gravado byte a byte no Host, e "Reverter" restaura (Task 3).
3. Dois participantes alteram o mesmo arquivo → o segundo envio é recusado como conflito, o primeiro fica intacto (Task 3).
4. Host cai no meio da sessão → participante mostra "Desconectado", tenta reconectar a cada 5 s, e o envio pendente sai quando volta (Task 6).
5. Arquivos ignorados pelo git (`node_modules`, `.env`) nunca são enviados (Task 2).

---

### Task 1: Protocolo e funções puras

**Files:**
- Create: `src/shared/teamSync.ts`, `src/shared/teamSync.test.ts`, `vitest.config.ts`
- Modify: `package.json` (devDependency `vitest`, script `"test": "vitest run"`)

**Interfaces — Produces:**
```ts
export type MemberStatus = 'coding' | 'validating' | 'synced' | 'blocked' | 'offline'
export interface SyncFile { path: string; baseHash: string | null; content: string | null; encoding: 'utf8' | 'base64' } // content null = apagado; baseHash null = arquivo novo
export interface SyncBatch { id: string; author: { code: string; name: string }; baseCommit: string; files: SyncFile[]; createdAt: string }
export interface PresenceEntry { code: string; name: string; status: MemberStatus; files: string[]; lastSyncAt: string | null }
export interface TeamSyncInvite { v: 1; sessionId: string; urls: string[]; key: string; baseCommit: string; branch: string } // key = 32 bytes base64url
export type TeamSyncClientMsg =
  | { t: 'hello'; code: string; name: string; baseCommit: string }
  | { t: 'presence'; status: MemberStatus; files: string[] }
  | { t: 'batch'; batch: SyncBatch }
export type TeamSyncHostMsg =
  | { t: 'welcome'; previewUrl: string | null; presence: PresenceEntry[] }
  | { t: 'denied'; reason: string }
  | { t: 'presence'; presence: PresenceEntry[] }
  | { t: 'preview'; url: string | null }
  | { t: 'batch-result'; id: string; result: 'applied' | 'pending' | 'conflict' | 'rejected'; message: string }
export function encodeInvite(invite: TeamSyncInvite): string       // "osvacode-team:" + base64url(JSON)
export function decodeInvite(text: string): TeamSyncInvite | null
export function needsHostApproval(paths: string[]): boolean        // lista das Global Constraints
export function overlappingFiles(presence: PresenceEntry[]): Map<string, string[]> // arquivo → nomes (só com 2+)
export function isTeamSyncClientMsg(v: unknown): v is TeamSyncClientMsg
export function isTeamSyncHostMsg(v: unknown): v is TeamSyncHostMsg
export const TEAM_SYNC_MAX_FILES = 200
export const TEAM_SYNC_MAX_BYTES = 8 * 1024 * 1024
export const TEAM_SYNC_WS_PATH = '/team-sync'
```

- [ ] **Step 1: Instalar vitest** — `npm i -D vitest`; criar `vitest.config.ts` com `test.include: ['src/**/*.test.ts']`, `environment: 'node'`.
- [ ] **Step 2: Testes que falham** em `src/shared/teamSync.test.ts`:
  - `decodeInvite(encodeInvite(inv))` deep-equal `inv`; `decodeInvite('lixo')`, `decodeInvite('osvacode-team:e30')` (`{}`) → `null`.
  - `needsHostApproval(['src/a.ts'])` → `false`; `['package.json']`, `['web/pnpm-lock.yaml']`, `['vite.config.ts']`, `['tsconfig.web.json']`, `['scripts/x.sh']`, `['.npmrc']` → `true` cada.
  - `overlappingFiles` com Ana `['a.ts','b.ts']` e Bia `['b.ts']` → `Map { 'b.ts' => ['Ana','Bia'] }`.
  - `isTeamSyncClientMsg({t:'batch', batch:{...válido}})` → true; com `files` sem `encoding` → false.
- [ ] **Step 3:** `npm test` → FAIL (módulo não existe).
- [ ] **Step 4:** Implementar `src/shared/teamSync.ts` sem imports do Node (o renderer também importa este arquivo; base64url com `toBase64Url`/`fromBase64` de `remoteCrypto.ts`). Os tipos de estado das Tasks 3, 5 e 6 (`SyncHistoryEntry`, `TeamSyncHostState`, `TeamSyncClientState`) também moram aqui; cada task os acrescenta quando chegar nela.
- [ ] **Step 5:** `npm test` → PASS; `npm run typecheck` → sem erros.
- [ ] **Step 6: Commit** `git add -- package.json package-lock.json vitest.config.ts src/shared/teamSync.ts src/shared/teamSync.test.ts`.

### Task 2: Coleta de alterações e checagem (participante)

**Files:**
- Create: `src/main/teamSyncLocal.ts`, `src/main/teamSyncLocal.test.ts`

**Interfaces:**
- Consumes: `SyncFile`, `TEAM_SYNC_MAX_FILES`, `TEAM_SYNC_MAX_BYTES` (Task 1).
- Produces:
```ts
export function hashContent(bytes: Uint8Array): string
export function headCommit(folder: string): string | null           // git rev-parse HEAD
export function collectChanges(folder: string, baseCommit: string, lastSent: Map<string, string | null>): SyncFile[]
  // lastSent: path → hash do último conteúdo aceito pelo Host (null = apagado). Pula arquivos iguais ao lastSent.
export interface GateCommand { label: string; command: string }
export function detectGateCommands(packageJsonText: string | null): GateCommand[] // scripts existentes em ordem: typecheck, lint, test → `npm run <nome>`
export function runGate(folder: string, commands: GateCommand[], signal?: AbortSignal): Promise<{ ok: boolean; failed: string | null; output: string }>
```
Notas: `collectChanges` usa `git diff --name-status -z <base>` + `git ls-files --others --exclude-standard -z` (assim arquivos ignorados nunca entram); `baseHash` = hash do blob em `git show <base>:<path>` (null se não existe na base); binário (tem byte 0 nos primeiros 8000) → `encoding: 'base64'`. Lança `Error` com "Envio grande demais (limite de 200 arquivos e 8 MB)." acima dos limites. `runGate` não usa `runInFolder` (que mata em 30 s): `spawn` com `shell: true`, tempo limite de 10 min por comando, para no primeiro que falhar, saída cortada em 20 000 caracteres.

- [ ] **Step 1: Testes que falham** (repo temporário com `git init`, commit de `a.txt`, `.gitignore` com `node_modules/`):
  - `hashContent(Buffer.from('abc'))` = `'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'` (sha256 hex).
  - editar `a.txt`, criar `b.txt`, criar `node_modules/x.js`, apagar nada → `collectChanges` devolve `a.txt` (baseHash = hash do conteúdo original) e `b.txt` (baseHash null), e **não** `node_modules/x.js`.
  - apagar `a.txt` → item com `content: null`.
  - gravar `img.png` com bytes `[0x89,0x50,0x00,0x01]` → `encoding: 'base64'`.
  - `lastSent` com o hash atual de `b.txt` → `b.txt` fora do resultado.
  - `detectGateCommands('{"scripts":{"test":"x","typecheck":"y"}}')` → `[{label:'typecheck',command:'npm run typecheck'},{label:'test',command:'npm run test'}]`; `detectGateCommands(null)` → `[]`.
  - `runGate(dir, [{label:'ok',command:'node -e "0"'},{label:'ruim',command:'node -e "process.exit(2)"'},{label:'nunca',command:'node -e "0"'}])` → `{ ok:false, failed:'ruim' }`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit.**

### Task 3: Aplicação no Host, histórico e reverter

**Files:**
- Create: `src/main/teamSyncApply.ts`, `src/main/teamSyncApply.test.ts`

**Interfaces:**
- Consumes: `SyncBatch`, `needsHostApproval` (Task 1); `hashContent` (Task 2); `resolveInside` (`workspaceActions.ts`).
- Produces:
```ts
export interface SyncHistoryEntry { batchId: string; author: { code: string; name: string }; appliedAt: string; files: { path: string; previous: string | null; encoding: 'utf8' | 'base64' }[]; reverted: boolean }
export type ApplyResult = { result: 'applied' | 'pending' | 'conflict' | 'rejected'; message: string }
export class SyncApplier {
  constructor(worktree: string)
  // expectedHash(path) por autor: último hash que ESSE autor gravou; senão o baseHash do arquivo
  submit(batch: SyncBatch): ApplyResult      // pending se needsHostApproval; senão apply
  approve(batchId: string): ApplyResult      // aplica um pendente
  discard(batchId: string): void
  pending(): SyncBatch[]
  history(): SyncHistoryEntry[]              // mais recente primeiro, máx. 50
  revertLast(): ApplyResult                  // desfaz o último não revertido; conflict se algum arquivo mudou depois
}
```
Regra de conflito: para cada arquivo, hash atual na worktree (null se não existe) deve ser igual ao esperado; qualquer divergência → nada é gravado, `conflict` com a lista dos arquivos. Caminho inválido → `rejected`. Gravação: tudo validado antes; depois grava cada arquivo (criando pastas) ou apaga.

- [ ] **Step 1: Testes que falham** (pasta temporária com `a.txt` = "1"):
  - lote de Ana `a.txt` base=hash("1") → "2": `applied`, arquivo vira "2", `history()[0].files[0].previous` = "1".
  - depois lote de Bia `a.txt` base=hash("1") → "3": `conflict`, arquivo continua "2".
  - segundo lote de Ana `a.txt` (base=hash("1"), pois é o base dela) → "4": `applied` (esperado = último que Ana gravou).
  - `revertLast()` → `a.txt` volta a "2"; de novo → volta a "1".
  - caminhos `../fora.txt`, `C:/x.txt`, `/etc/x`, `.git/config` → `rejected` e nenhum arquivo criado.
  - apagar `a.txt` (`content:null`) aplica e `revertLast` recria com "1".
  - binário base64 grava os bytes exatos.
  - lote com `package.json` → `pending`; `pending().length` = 1; `approve(id)` → `applied`.
- [ ] **Step 2:** `npm test` → FAIL. **Step 3:** implementar. **Step 4:** PASS. **Step 5: Commit.**

### Task 4: Worktree de integração e servidor de desenvolvimento

**Files:**
- Modify: `src/main/workspaceActions.ts`
- Create: `src/main/teamSyncDevServer.ts`, `src/main/teamSyncDevServer.test.ts`

**Interfaces — Produces:**
```ts
// workspaceActions.ts
export function createIntegrationWorktree(folder: string, sessionId: string): { path: string; baseCommit: string; branch: string | null }
  // `git worktree add --detach <dest> HEAD` em osvaWorktreesRoot()/<projeto>-<hash>/team-<sessionId8>; branch = branch atual da pasta
export function removeIntegrationWorktree(folder: string, path: string): void // git worktree remove --force
// teamSyncDevServer.ts
export function detectDevServerUrl(line: string): string | null   // primeiro http://(localhost|127.0.0.1|0.0.0.0|[::1]):PORTA; 0.0.0.0 vira localhost; tira códigos ANSI
export class DevServer {
  constructor(cwd: string, command: string, onLog: (line: string) => void, onUrl: (url: string) => void)
  start(): void; stop(): void; url(): string | null
}
```
Notas: a worktree nova não tem `node_modules`; `DevServer.start` roda `npm install` antes quando `package.json` existe e `node_modules` não (log na tela). A prévia: túnel de `createTunnel()` na porta da URL detectada (ou na porta que o Host digitar).

- [ ] **Step 1: Testes que falham:** `detectDevServerUrl('  ➜  Local:   http://localhost:5173/')` → `'http://localhost:5173/'`; `'\u001b[32mhttp://0.0.0.0:3000\u001b[0m'` → `'http://localhost:3000'`; `'nada'` → null. Repo temporário: `createIntegrationWorktree` cria a pasta, `git -C <path> rev-parse HEAD` = HEAD da origem, `git -C <path> branch --show-current` = vazio (detached), e o `git status` da origem continua limpo.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit.**

### Task 5: Servidor da sessão (Host)

**Files:**
- Create: `src/main/teamSyncHost.ts`, `src/main/teamSyncNet.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4; `createRemoteCrypto` e `createTunnel`.
- Produces:
```ts
export interface TeamSyncHostState { running: boolean; sessionId: string | null; invite: string | null; lanUrls: string[]; tunnelUrl: string | null; previewUrl: string | null; worktree: string | null; presence: PresenceEntry[]; history: SyncHistoryEntry[]; pending: SyncBatch[]; devLog: string[] }
export class TeamSyncHost {
  constructor(onChange: (state: TeamSyncHostState) => void, self: { code: string; name: string })
  start(opts: { folder: string; devCommand: string; port?: number; useTunnel: boolean }): Promise<TeamSyncHostState>
  stop(opts: { removeWorktree: boolean }): void
  approve(batchId: string): void; discard(batchId: string): void; revertLast(): void
  setPreviewUrl(url: string | null): void
  state(): TeamSyncHostState
}
```
Handshake (decisão minha, mesmo padrão de `remoteHost.ts`): chave da sala `key` (32 bytes aleatórios) vai no convite. Host envia `{t:'challenge', c}` em claro; cliente responde `{t:'hello-enc', nonce: cn, ...sealJson(key, hello)}`; ambos derivam `sessionKey(key, c, cn)` e passam a usar `channel()`. Hello com `baseCommit` ≠ do Host → `denied` com a mensagem das Global Constraints e fecha. Porta padrão 47821 (0 nos testes). O Host aparece na própria presença. Frames > `TEAM_SYNC_MAX_BYTES * 1.4` são descartados.

- [ ] **Step 1: Testes que falham** (em `teamSyncNet.test.ts`, com o cliente da Task 6 — escreva aqui só os do Host com um cliente `ws` cru que faz o handshake):
  - hello com commit diferente → recebe `denied` e a conexão fecha.
  - hello correto → `welcome`; `presence` com `files:['a.ts']` faz `state().presence` conter o participante.
  - `batch` válido → arquivo aparece na worktree e chega `batch-result` `applied`.
  - frame cifrado com chave errada → conexão fechada, sem crash.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit.**

### Task 6: Cliente da sessão (participante)

**Files:**
- Create: `src/main/teamSyncClient.ts`
- Modify: `src/main/teamSyncNet.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 5.
- Produces:
```ts
export interface TeamSyncClientState { connected: boolean; status: 'connecting' | 'connected' | 'offline' | 'denied'; message: string | null; previewUrl: string | null; presence: PresenceEntry[]; myStatus: MemberStatus; gate: { running: boolean; failed: string | null; output: string } | null; lastResult: { result: string; message: string } | null; autoSync: boolean }
export class TeamSyncClient {
  constructor(onChange: (state: TeamSyncClientState) => void, self: { code: string; name: string })
  join(inviteText: string, folder: string): Promise<TeamSyncClientState>  // tenta cada url do convite em ordem
  leave(): void
  sync(opts: { auto: boolean }): Promise<TeamSyncClientState>  // checagem → collectChanges → batch
  setAutoSync(on: boolean): void
  refreshPresence(): void                                        // git status da pasta → presence
  state(): TeamSyncClientState
}
```
Regras: `sync` com checagem falhando → status `blocked`, nada enviado. Sem comandos de checagem e `auto: true` → não envia (manual pede confirmação na tela). Sem alterações → mensagem "Nada novo para enviar." Queda → `offline`, reconexão a cada 5 s; um `sync` pedido enquanto offline fica guardado e sai ao reconectar. `lastSent` atualiza só com `applied`. `refreshPresence` a cada 10 s enquanto conectado.

- [ ] **Step 1: Testes que falham:** Host + cliente reais em repos temporários (origem clonada → mesmo commit):
  - participante edita `a.txt`, `sync({auto:false})` com checagem `node -e "0"` → arquivo aparece na worktree do Host, `lastResult.result` = `applied`.
  - checagem `node -e "process.exit(1)"` → `myStatus` = `blocked`, worktree do Host inalterada.
  - `host.stop()` → cliente `offline`; novo Host na mesma porta e chave → cliente volta a `connected` em ≤ 6 s.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit.**

### Task 7: IPC, preload e tipos

**Files:**
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/shared/api.ts`

**Interfaces — Produces** (em `OsvaCodeApi`):
```ts
teamSyncHostStart: (opts: { folder: string; devCommand: string; port?: number; useTunnel: boolean }) => Promise<TeamSyncHostState>
teamSyncHostStop: (removeWorktree: boolean) => Promise<void>
teamSyncHostApprove: (batchId: string) => Promise<void>
teamSyncHostDiscard: (batchId: string) => Promise<void>
teamSyncHostRevert: () => Promise<void>
teamSyncHostSetPreview: (url: string | null) => Promise<void>
teamSyncJoin: (invite: string, folder: string) => Promise<TeamSyncClientState>
teamSyncLeave: () => Promise<void>
teamSyncSync: (auto: boolean) => Promise<TeamSyncClientState>
teamSyncSetAuto: (on: boolean) => Promise<void>
teamSyncGetState: () => Promise<{ host: TeamSyncHostState | null; client: TeamSyncClientState | null }>
onTeamSyncState: (cb: (s: { host: TeamSyncHostState | null; client: TeamSyncClientState | null }) => void) => () => void // evento 'team-sync:state'
```
Nomes de canal: `team-sync:<ação>`. `self` vem de `getTeam(session)` (`code`) e do nome da conta. Um computador não pode ser Host e participante ao mesmo tempo (erro "Saia da sessão atual antes."). Fechar o app chama `stop({removeWorktree:false})` / `leave()`.

- [ ] **Step 1:** Implementar. **Step 2:** `npm run typecheck` → sem erros; `npm test` → PASS. **Step 3: Commit.**

### Task 8: Telas

**Files:**
- Create: `src/renderer/src/components/TeamSyncPanel.tsx`
- Modify: `src/renderer/src/components/PeopleTeamPanel.tsx` (renderiza `<TeamSyncPanel />` acima da lista de pessoas, seção "Sessão ao vivo"), `src/renderer/src/App.tsx`, `src/renderer/src/styles.css`

Conteúdo:
- **Sem sessão:** dois botões — "Iniciar sessão (Host)" (pasta = projeto aberto; campo do comando, padrão `npm run dev`; caixa "Acessível pela internet (túnel)") e "Entrar em sessão" (campo do convite).
- **Host:** convite com botão Copiar; link da prévia (Copiar / Abrir no navegador interno); lista de presença com estado e arquivos, e aviso "⚠ editado por Ana e Bia" via `overlappingFiles`; envios pendentes com Aprovar/Descartar e a lista de arquivos; histórico (autor, hora, arquivos) com "Reverter último sync"; log do servidor recolhível; "Encerrar sessão" pergunta se remove a worktree.
- **Participante:** estado da conexão; link da prévia; presença; botão "Sincronizar com Host"; chave "Enviar sozinho ao terminar uma tarefa"; resultado da checagem com a saída do erro quando bloqueado.
- **Envio automático:** em `App.tsx`, no tratamento de `event.type === 'done'` da conversa cuja pasta é a pasta da sessão, se `client.autoSync` e houve alteração de arquivo na resposta, chamar `window.api.teamSyncSync(true)`.
- Estado lido por `onTeamSyncState` com `useSyncExternalStore` ou `useEffect` de inscrição (efeito externo, permitido pela skill react).

- [ ] **Step 1:** Implementar. **Step 2:** `npm run typecheck` → sem erros. **Step 3:** Teste manual com dois perfis/computadores na rede local: iniciar Host neste projeto, entrar pelo convite, editar um arquivo, sincronizar, ver hot reload na prévia, reverter. **Step 4: Commit.**

### Task 9: Notas do projeto

- [ ] Atualizar `.osvacode/notas.md` com a seção "Sessão ao vivo (Live Team Sync)": arquivos, worktree de integração detached, regra de conflito por autor, lista de aprovação, sem operações de escrita no git. Rodar `npm test` e `npm run typecheck` uma última vez. Commit.
