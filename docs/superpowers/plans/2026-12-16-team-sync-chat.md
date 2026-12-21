# Sessão ao vivo pelo chat — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O chat acha sozinho os colegas no mesmo projeto (pelo relay, com recados cifrados) e, ao perceber um servidor local, pergunta na conversa se o usuário quer usar o do time ou disponibilizar o dele.

**Architecture:** Relay ganha `/team` (hub puro em `relay/team.js`). No app, `shared/teamPresence.ts` (formato e cifra dos recados, id do projeto), `main/teamPresence.ts` (cliente do `/team`, projeto da conversa em foco, colegas), detecção de servidor local no terminal e nas ferramentas do agente, e um feed de eventos da sessão no estado. Na tela, `TeamChatStrip` (topo do chat) e `TeamChatCards` (acima do campo). O motor da 0.13.9 (envio, checagem, worktree, reverter) não muda.

**Tech Stack:** Electron, TypeScript strict, React, `ws`, `tweetnacl` (`nacl.box`), vitest 2.

**Spec:** `docs/superpowers/specs/2026-12-16-team-sync-chat-design.md` (e o da 0.13.9: `2026-12-16-live-team-sync-design.md`)

## Global Constraints

- O relay nunca vê projeto, branch, convite nem prévia: só código de quem fala com quem e caixas `nacl.box`.
- Cartões não entram em `Conversation.messages` nem vão ao modelo.
- O navegador interno só abre por clique.
- Só aparecem e só recebem recados os membros da lista da Equipe (`team.json`).
- Chave do colega guardada na primeira vez (TOFU); chave diferente depois → recado ignorado + evento "A chave de <nome> mudou".
- Sem `origin` no git → não anuncia o projeto.
- Única escrita no git: `git pull --ff-only`, só por clique em [Atualizar].
- Nada de `spawnSync`/`execFileSync` em caminho periódico do main (notas do projeto).
- TypeScript sem `any` e sem `as` para calar o compilador.
- Publicar o relay na VPS não faz parte do plano (pede autorização do usuário).

## Review Focus

1. Relay recebe `hello` de um código já conectado por outra conexão → a antiga é derrubada e os recados guardados continuam valendo (Task 1).
2. Colega reinstalou o app (chave nova) → nada aparece dele e o chat avisa a troca; remover e adicionar de novo o colega libera (Task 3).
3. `origin` em formatos diferentes (`git@github.com:a/b.git`, `https://github.com/a/b`, maiúsculas) → mesmo projeto (Task 2).
4. Servidor local percebido duas vezes (reinício do vite na mesma porta) → um cartão só (Task 5).
5. Relay fora do ar → app funciona normal, sem colegas, tenta de novo a cada 30 s, sem cartões de erro repetidos (Task 4).

---

### Task 0: Remover a equipe de agentes (pedido do usuário)

**Files:** Delete `src/main/agents.ts`, `src/renderer/src/components/AgentTeamsPanel.tsx`; Modify `src/main/index.ts` (ramo `useTeam`/`runTeam`, `teams: []`), `src/main/config.ts` (para de ler/gravar `teams`), `src/shared/types.ts` (`AgentStep`, `AgentTeam`, `AppSettings.teams`, `ChatSendOptions.teamId`), `src/renderer/src/App.tsx` (seletor de equipe, `teamId` da conversa, `activeTeam`), `SettingsModal.tsx` (aba "Equipe" sem o bloco de agentes).
- [ ] **Step 1:** Remover. Conversas antigas com `teamId` continuam abrindo (campo ignorado).
- [ ] **Step 2:** `npm run typecheck`, `npm test`, `npm run build`. **Step 3: Commit.**

### Task 1: Hub `/team` no relay

**Files:** Create `relay/team.js`, `relay/team.test.ts`; Modify `relay/server.js` (rota `/team`), `relay/README.md` (seção curta), `vitest.config.ts` (include `relay/**/*.test.ts`).

**Interfaces — Produces** (`relay/team.js`, ESM, sem sockets):
```js
export function createTeamHub({ now = Date.now } = {}) → {
  connect(send: (msg) => void): Conn          // Conn = id opaco
  message(conn, raw: unknown): void           // valida e processa
  close(conn): void
}
```
Protocolo (JSON): cliente → `{t:'hello',v:1,code,pub}` · `{t:'watch',codes:string[]}` (≤64) · `{t:'post',to,nonce,box}` (box ≤16 KB base64). Relay → `{t:'joined',code,pub}` (a quem vigia `code`, e na hora do `watch` para os já online) · `{t:'post',from,pub,nonce,box}` · `{t:'left',from}`. O último `post` de cada par (from→to) fica guardado enquanto `from` está conectado e é entregue quando `to` faz `hello`. Mensagem antes do `hello` ou inválida → ignorada. `hello` repetido do mesmo código em outra conexão → a antiga recebe `close` (send `{t:'replaced'}`).

- [ ] **Step 1: Testes que falham** (`relay/team.test.ts`, conexões falsas juntando mensagens):
  - A e B fazem `hello`; A `watch:['B']` → A recebe `joined B` com a pub de B.
  - B `watch:['A']` depois de A já online → B recebe `joined A` na hora.
  - A posta para B (B offline) → B faz `hello` e recebe o `post` guardado com `from:'A'` e a pub de A.
  - A fecha → B (que vigia A) recebe `left A`; B reconecta e não recebe mais o post de A.
  - `post` antes do `hello`, box > 16 KB, `watch` com 65 códigos → ignorados.
  - Segundo `hello` de A em outra conexão → a primeira recebe `{t:'replaced'}`; posts de A continuam entregues.
- [ ] **Step 2–4:** FAIL → implementar → PASS. Ligar em `server.js`: rota `/team` usa o hub; limite de 20 conexões `/team` por IP por minuto.
- [ ] **Step 5: Commit.**

### Task 2: Formato e cifra dos recados

**Files:** Create `src/shared/teamPresence.ts`, `src/shared/teamPresence.test.ts`.

**Interfaces — Produces:**
```ts
export interface PresenceNote { v: 1; name: string; project: string; repo: string; branch: string | null; head: string; serving: { invite: string; previewUrl: string | null } | null; at: string }
export function normalizeRemote(url: string): string | null   // 'github.com/a/b' (sem esquema, usuário, .git, barra final; minúsculas)
export function projectId(remoteUrl: string): string | null      // hex de nacl.hash(normalizeRemote) truncado a 32
export function sealNote(note: PresenceNote, theirPub: Uint8Array, mySecret: Uint8Array): { nonce: string; box: string }
export function openNote(nonce: string, box: string, theirPub: Uint8Array, mySecret: Uint8Array): PresenceNote | null
export function isPresenceNote(v: unknown): v is PresenceNote
```
- [ ] **Step 1: Testes que falham:** `normalizeRemote` dá `'github.com/osvaldirjr/osva-code'` para `git@github.com:OsvaldirJr/osva-code.git`, `https://github.com/OsvaldirJr/osva-code`, `https://user@github.com/OsvaldirJr/osva-code.git/` e `ssh://git@github.com/OsvaldirJr/osva-code.git`; `normalizeRemote('')` → null. `projectId` igual para os quatro. `openNote(sealNote(n, pubB, secA), pubA, secB)` = `n`; com chave errada → null; `isPresenceNote` recusa `serving` sem `invite`.
- [ ] **Step 2–4:** FAIL → implementar (só `tweetnacl` e `remoteCrypto`, sem Node) → PASS. **Step 5: Commit.**

### Task 3: Chaves e confiança na primeira vez

**Files:** Modify `src/shared/team.ts` (+ testes em `src/shared/team.test.ts`), `src/main/team.ts`.

**Interfaces — Produces:**
```ts
// shared/team.ts — TeamMember ganha publicKey?: string
export function pinMemberKey(members: TeamMember[], code: string, pub: string): { members: TeamMember[]; verdict: 'pinned' | 'match' | 'mismatch' | 'unknown' }
// main/team.ts
export function teamKeyPair(session: AuthSession | null): { publicKey: Uint8Array; secretKey: Uint8Array } // gera e grava em team.json na 1ª vez (secretKey em base64 no arquivo, como remote.json)
export function teamMembers(session: AuthSession | null): TeamMember[]
export function pinTeamKey(session: AuthSession | null, code: string, pub: string): 'pinned' | 'match' | 'mismatch' | 'unknown'
```
Remover o colega apaga a chave guardada (re-adicionar libera chave nova).

**Relay da equipe (pedido do usuário):** `team.json` guarda por usuário `relay: { enabled: boolean; url: string }` (padrão desligado, `REMOTE_DEFAULT_RELAY_URL`), separado do acesso remoto por código. `TeamState` ganha `relay`; API `teamSetRelay(enabled: boolean, url?: string): Promise<TeamState>`. `addTeamMember` com relay desligado lança "Ligue o relay da equipe para adicionar pessoas.". Na tela (`PeopleTeamPanel`), adicionar com relay desligado abre a pergunta "A equipe usa o relay para achar seus colegas, na mesma rede ou de qualquer lugar. Ligar agora?" [Ligar e adicionar] [Cancelar]; o cartão "Meu código" mostra o estado do relay com [Ligar]/[Desligar]. A presença (Task 4) só conecta com relay ligado.
- [ ] **Step 1: Testes que falham** (puros): `normalizeTeamRelay(undefined)` → `{enabled:false,url:REMOTE_DEFAULT_RELAY_URL}`; membro sem chave → `pinned` e a chave aparece; mesma chave → `match`; outra → `mismatch` e lista inalterada; código fora da lista → `unknown`.
- [ ] **Step 2–4:** FAIL → implementar → PASS; `npm run typecheck`. **Step 5: Commit.**

### Task 4: Presença no main

**Files:** Create `src/main/teamPresence.ts`, `src/main/teamPresence.test.ts`.

**Interfaces:**
- Consumes: Tasks 1–3; `REMOTE_DEFAULT_RELAY_URL`.
- Produces:
```ts
export interface TeamPeer { code: string; name: string; project: string; repo: string; branch: string | null; head: string; serving: PresenceNote['serving']; at: string }
export interface ProjectInfo { project: string; repo: string; branch: string | null; head: string }
export function readProjectInfo(folder: string): Promise<ProjectInfo | null>   // git async: remote get-url origin, branch --show-current, rev-parse HEAD
export class TeamPresence {
  constructor(deps: { relayUrl: () => string; me: () => { code: string; name: string }; keys: () => { publicKey: Uint8Array; secretKey: Uint8Array }; members: () => TeamMember[]; pin: (code: string, pub: string) => 'pinned' | 'match' | 'mismatch' | 'unknown'; onChange: () => void; onWarn: (text: string) => void })
  start(): void; stop(): void
  setFocus(folder: string | null): Promise<void>          // projeto da conversa aberta; re-anuncia
  setServing(serving: PresenceNote['serving']): void      // re-anuncia
  peers(): TeamPeer[]                                     // colegas online, mais recente primeiro
  peersOn(project: string): TeamPeer[]
}
```
Regras: conecta só se houver membros; `watch` com os códigos da Equipe; ao receber `joined` → `pin` e posta o recado atual cifrado; reanuncia a cada 60 s e ao mudar foco/serving; recado sem foco = não posta; `left` remove o colega; queda → tenta de novo a cada 30 s, sem `onWarn` repetido.
- [ ] **Step 1: Testes que falham** (hub da Task 1 num `ws` de verdade em porta 0; duas instâncias A e B que se têm na Equipe; repos git temporários com o mesmo `origin`): B foca o projeto → A vê B em `peersOn(projectId)` com branch e head; B `setServing({invite:'x',previewUrl:null})` → A vê `serving.invite = 'x'`; B `stop()` → A deixa de ver B; C fora da lista de A nunca aparece; B com chave trocada → A chama `onWarn` com "A chave de B mudou" e não mostra B; `readProjectInfo` de pasta sem `origin` → null.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit.**

### Task 5: Servidor local percebido

**Files:** Modify `src/main/index.ts` (no `terminal:event`), `src/main/cliAgents.ts` (`ToolTracker.end`), `src/shared/types.ts` (evento de chat `{type:'dev-server', url}`); Create `src/main/devServerSeen.ts` + teste.

**Interfaces — Produces:**
```ts
export class DevServerSeen {
  constructor(onSeen: (seen: { folder: string; url: string }) => void)
  feed(folder: string, chunk: string): void   // junta linhas por pasta, usa detectDevServerUrl; mesma pasta+url dentro de 10 min → ignora
}
```
Terminal: `folder` = `cwd` da sessão do terminal. Agente: `ToolTracker.end` procura URL no `text` cru e emite `{type:'dev-server', url}` na conversa; o `App.tsx` repassa ao main com a pasta da conversa (`teamSyncDevSeen(folder, url)`).
- [ ] **Step 1: Testes que falham:** URL dividida entre dois chunks é achada; mesma pasta+url duas vezes → um aviso; outra porta → novo aviso; texto sem URL → nada.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit.**

### Task 6: Feed de eventos, ações e IPC

**Files:** Modify `src/shared/teamSync.ts` (tipos), `src/main/teamSyncService.ts`, `teamSyncHost.ts`, `teamSyncClient.ts`, `index.ts`, `preload/index.ts`, `shared/api.ts`; Create `src/shared/teamSyncFeed.ts` + teste.

**Interfaces — Produces:**
```ts
export type TeamChatEvent =
  | { id: string; at: string; kind: 'peers'; folder: string; peers: { code: string; name: string; branch: string | null }[] }
  | { id: string; at: string; kind: 'dev-seen'; folder: string; url: string; servingPeer: { code: string; name: string; sameHead: boolean } | null }
  | { id: string; at: string; kind: 'peer-serving'; folder: string; peer: { code: string; name: string; sameHead: boolean } }
  | { id: string; at: string; kind: 'sent'; text: string; ok: boolean; gateOutput?: string }
  | { id: string; at: string; kind: 'received'; author: string; files: string[] }
  | { id: string; at: string; kind: 'pending'; batchId: string; author: string; files: string[] }
  | { id: string; at: string; kind: 'warn'; text: string }
export function pushEvent(list: TeamChatEvent[], ev: TeamChatEvent, max = 30): TeamChatEvent[] // dev-seen/peer-serving da mesma pasta+chave substituem o anterior
// TeamSyncState ganha: peers: TeamPeer[]; events: TeamChatEvent[]
// OsvaCodeApi ganha:
teamSyncFocus(folder: string | null): Promise<void>
teamSyncDevSeen(folder: string, url: string): Promise<void>
teamSyncDismiss(eventId: string): Promise<void>
teamSyncServe(folder: string, devCommand?: string): Promise<TeamSyncState>   // hostStart com useTunnel true; publica serving
teamSyncUsePeer(folder: string, peerCode: string): Promise<TeamSyncState>    // join com o convite do recado
teamSyncPull(folder: string): Promise<{ ok: boolean; output: string }>       // git pull --ff-only (async)
```
Gera eventos: Host recebe lote → `received`; pendente → `pending`; participante `sync` → `sent` (ok/gate); colega passa a servir no projeto em foco → `peer-serving`; `onWarn` → `warn`.
- [ ] **Step 1: Testes que falham** (`teamSyncFeed.test.ts`): `pushEvent` mantém 30; segundo `dev-seen` da mesma pasta substitui o primeiro; `sent` não substitui.
- [ ] **Step 2–4:** FAIL → implementar → PASS; `npm run typecheck`; `npm test`. **Step 5: Commit.**

### Task 7: Telas no chat

**Files:** Create `src/renderer/src/components/TeamChatStrip.tsx`, `TeamChatCards.tsx`; Modify `App.tsx` (foco da conversa ativa → `teamSyncFocus`; evento `dev-server` → `teamSyncDevSeen`; trocar `TeamSyncBar` por strip + cards da conversa ativa), `styles.css`.

Textos fixos:
- strip: "Ana e Bia estão neste projeto agora · branch feature/x" (um nome: "Ana está…"; branch só se for a mesma de todos).
- dev-seen sem colega: "Seu servidor está no ar em {url}. Quer deixar disponível para o time?" [Disponibilizar] [Agora não].
- dev-seen com colega: "A {nome} já está com o projeto rodando. Usar o dela?" [Usar o da {nome}] [Rodar o meu]; se `!sameHead`: "Você está em outro commit." [Atualizar (git pull)] antes.
- peer-serving: "A {nome} disponibilizou o projeto para o time." [Usar].
- sent ok: "Enviei {n} arquivos para a {host} ✓"; falha de checagem: "Não enviei: o {script} falhou." [Ver erro].
- pending (Host): "{autor} quer mudar {arquivos}." [Aprovar] [Ver] [Recusar]; received: "{autor} enviou {n} arquivos." [Reverter] (só no mais recente).
- Durante a sessão, a linha da barra (presença + [Sincronizar] + [Prévia]) fica no topo do chat.
- [ ] **Step 1:** Implementar. **Step 2:** `npm run typecheck`, `npm run build`. **Step 3:** Abrir o app (dev) e conferir que sem equipe nada aparece. **Step 4: Commit.**

### Task 8: Notas

- [ ] Atualizar `.osvacode/notas.md` (relay `/team`, chaves TOFU, cartões efêmeros, detecção só para cartão); `npm test`, `npm run typecheck`, `npm run build`; commit.
