# Equipe + Work Items — desenho

Data: 2026-12-21 · Base: `main` (equipe de pessoas, presença pelo relay `/team`, plugins MCP).

## Intenção

Hoje a Equipe mostra **em que projeto** cada colega está. O objetivo é saber **em que Work Item
(WI)** cada um está, poder **mostrar uma sessão ao vivo** a colegas sem que eles possam mexer em
nada, e trazer os WIs de qualquer ferramenta (Azure Boards, GitHub, ClickUp, depois Jira) por
plugins com um formato único.

## Objetivos

1. O aviso de presença leva o WI da conversa aberta (ferramenta, id, título, link), cifrado como
   hoje. Cada conversa tem um campo "WI", escolhido numa lista ou detectado pela branch.
2. Compartilhar uma sessão em modo só leitura com membros da Equipe de **chave confirmada**, pelo
   relay. Mostrar quem assiste, revogar, e o acesso vence sozinho.
3. Contrato de plugin de Work Items (formato padrão + duas ferramentas MCP de nome fixo). Primeiro
   o Azure Boards; depois GitHub e ClickUp ganham as mesmas ferramentas.
4. Conferência explícita de chave entre colegas (código curto comparado pelas duas pessoas).

## Fora do escopo

- Jira (entra depois, já pelo contrato).
- Arquivos, diffs, terminal, imagens ou anexos na sessão compartilhada: só mensagens e resumos
  das ferramentas.
- Espectador escrever, aprovar ferramenta ou abrir terminal: nunca.
- Mudar estado do WI pelo app (só leitura dos WIs).

## Anti-objetivos (falhar mesmo "funcionando")

- Qualquer quadro vindo de um espectador chegar ao chat, às aprovações ou ao terminal.
- O relay (ou quem o controle) conseguir ler a sessão ou se passar por um colega confirmado.
- A transmissão ao vivo apagar ou atrasar o aviso de presença.
- Publicar o relay na VPS ou o pacote de plugin no site sem autorização do usuário.

## Restrições

- TypeScript strict, sem `any`/`as` para calar o compilador; React com hooks (skills do projeto).
- Funções puras em `src/shared` com testes vitest (`npm test`); o relay segue o padrão de
  `relay/team.js` (hub sem sockets, testável).
- Avisos de presença continuam compatíveis com versões antigas: campos novos são **opcionais**.
- Nova chamada de IPC: handler em `src/main/index.ts` + `preload/index.ts` + tipo em
  `shared/api.ts`.

## Abordagens consideradas (transmissão ao vivo)

Achado que decidiu: o `/team` não serve. Recado ≤ 16 KB (`MAX_BOX`), o relay guarda só o
**último** recado por par remetente→destinatário (transmitir por ali apagaria a presença de quem
chega depois), recado perdido corrompe o texto e não há limite de recados por segundo.

1. **Escolhida — canal `/watch` com cifra por espectador.** Sala aberta por quem compartilha;
   convite vai dentro do aviso de presença (já cifrado só para cada colega); cada quadro é
   cifrado com `nacl.box` para a chave **guardada e confirmada** daquele colega. Revogar é
   imediato. Custo: uma cópia por espectador (≤ 8, ~4 envios/s): aceitável.
2. Chave única da sala para todos: mais barato, mas revogar exige trocar a chave dos demais.
3. Reaproveitar `/host`/`/connect` do acesso remoto: descartado, mistura com o caminho que dá
   shell e conversas.

## Parte A — Contrato de Work Items por plugin

### Formato padrão (`src/shared/workItems.ts`)

```ts
interface WorkItem {
  provider: string   // id do plugin (preenchido pelo app, não pelo plugin)
  id: string         // Azure "1234"; GitHub "dono/repo#45"; ClickUp id da tarefa
  title: string
  state: string      // texto do estado na ferramenta ("Active", "Em andamento")
  assignee: string | null
  url: string
}
interface WorkItemRef { provider: string; id: string; title: string; url: string; detected?: true }
```

Mais: type guard `isWorkItem`, `parseWorkItemsResult(text): WorkItem[] | null`,
`detectBranchCandidates(branch, repo): string[]` — todas puras e testadas.

### Manifesto

`plugin.json` ganha `"provides": ["workItems"]`. `PluginItem.provides?: 'workItems'[]`,
normalizado em `plugins.ts` (valores desconhecidos descartados). O ClickUp embutido ganha o campo
em `BUILTIN_PLUGINS`.

### Ferramentas MCP de nome fixo

| Ferramenta | Entrada | Saída (um bloco de texto com JSON) |
|---|---|---|
| `workitems_ativos` | `{ pessoa?: string }` — ausente = dono do token | `{ "items": WorkItem[] }` sem `provider` |
| `workitem_por_id` | `{ id: string, repo?: string }` — `repo` = origin normalizado (ex.: `github.com/ana/loja`), quem não precisa ignora | `{ "item": WorkItem \| null }` |

"Ativo" = não concluído nem removido. Máximo de 50 itens, mais recentes primeiro. Erro de
autenticação/rede: resultado MCP com `isError: true` e mensagem em português.

### Serviço no app (`src/main/workItems.ts`)

- Provedores = plugins instalados e ativos com `provides` contendo `workItems` e servidor MCP no
  ar; chama as ferramentas por `mcp.callTool` (como `artifacts.ts`), sem passar pelo agente.
- `listActive()`: chama todos em paralelo, tempo-limite de 10 s cada; devolve itens por provedor
  e erros por provedor (a lista mostra "Azure Boards: token inválido" sem esconder os outros).
- `getById(id, repo?)`: tenta os provedores na ordem da lista de plugins; primeiro acerto vence.
- IPC: `workItems.listActive()`, `workItems.getById(id, repo?)`, `workItems.detect(folder)`.

### Plugins

- **Azure Boards** (novo, `plugins-site/plugins/azure-boards/`, mesmo formato do GitHub: `index.js`
  MCP stdio, `plugin.json`, `package.json`, logo, README, pacote `.tgz` em `public/pacotes/`).
  Configurações: `AZURE_DEVOPS_ORG_URL` (ex.: `https://dev.azure.com/org`), `AZURE_DEVOPS_PROJECT`
  (opcional, filtra), `AZURE_DEVOPS_PAT` (secreto, escopo Work Items: Read). `workitems_ativos` por
  WIQL com `[System.AssignedTo] = @Me` (ou `= '<pessoa>'`) excluindo estados concluídos/removidos,
  depois busca em lote dos campos. Link `…/_workitems/edit/<id>`. Só estas duas ferramentas.
- **GitHub** (1.1.0): `workitems_ativos` = issues abertas com `assignee:@me` (ou `<pessoa>`), id
  `dono/repo#n`. `workitem_por_id` aceita `dono/repo#n`, ou `n`/`#n` com `repo`.
- **ClickUp** (embutido): `workitems_ativos` = tarefas não fechadas atribuídas ao usuário do token
  (ou `<pessoa>` por e-mail/id) nos workspaces do token; `workitem_por_id` aceita id da tarefa e
  id customizado (`CU-…`/`PROJ-12`).

## Parte B — WI da conversa e na presença

### Campo na conversa

`Conversation.workItem?: WorkItemRef | null` — ausente = deixa detectar; `null` = a pessoa
escolheu "sem WI" (não detecta mais); com `detected: true` = veio da branch.

### Escolha

Um chip ao lado do seletor de branch embaixo do chat: `WI 1234 · Corrigir login` (ou `+ WI`).
Clique abre uma lista com "Meus itens ativos" agrupados por ferramenta, campo "buscar por id",
"Sem WI" e o link para abrir o item. Sem plugin de WI instalado: o chip some.

### Detecção pela branch

`detectBranchCandidates` extrai candidatos do nome: número de 1–7 dígitos como palavra inteira
(`feature/1234-login`, `wi-1234`, `AB#1234`, `45-fix`), `CU-xxxx`, `PROJ-123`. Cada candidato vai a
`getById(candidato, repo)`; o primeiro acerto vira o WI com `detected: true` e selo "detectado".
Roda ao abrir a conversa e ao trocar de branch, **só** se o campo estiver ausente ou detectado
(escolha manual e "Sem WI" nunca são sobrescritos). Resultado guardado por branch durante a sessão
para não chamar a API a cada troca de conversa.

### Presença

- `PresenceNote.workItem?: WorkItemRef | null` (opcional; `isPresenceNote` valida se presente).
- `TeamPresence.setFocus(folder, workItem)`; o renderer manda o WI da conversa ativa junto com a
  pasta. `TeamPeer.workItem` chega à tela.
- `TeamChatStrip`: "Ana está no WI 1234 · Corrigir login" (vários: uma linha por pessoa no título
  ao passar o mouse). Painel da Equipe: para cada colega online, projeto, branch e WI com link.
- O WI vai a todos os membros com chave guardada (como a presença hoje); só a sessão ao vivo exige
  chave confirmada.

## Parte C — Conferência de chave

- `TeamMember.confirmedKey?: string` — a chave pública que foi confirmada. Confirmado ⇔
  `confirmedKey === publicKey`. Chave trocada ⇒ volta a "não confirmado" automaticamente (o fluxo
  de chave trocada de hoje continua).
- Código de segurança: `safetyCode(pubA, pubB)` = SHA-512 das duas chaves **em ordem**, 100 bits
  em Crockford base32, mostrado como `4F2A9-1C0KD-7MPQR-3XZTB`. As duas pessoas veem o mesmo.
  Decisão: mais longo que o exemplo `4F2A-91C0` porque 32 bits permitem a quem controla o relay
  gerar chaves até colidir o código; 100 bits tornam isso inviável.
- Painel da Equipe: selo "confirmado ✓" / "não confirmado" por colega e botão "Conferir chave"
  (desativado com "aparece quando Ana ficar online" se a chave nunca foi vista). O diálogo mostra
  o código e explica: "Compare com o código no app de Ana, por chamada ou pessoalmente. São iguais?"
  → **Confirmar** / **São diferentes** (diferentes: avisa para não confirmar e remover/adicionar).
  "Desfazer confirmação" disponível.
- Cada lado confirma no seu app; não há troca automática de confirmação.

## Parte D — Sessão compartilhada só leitura

### Relay: `/watch` (`relay/watch.js` + rota em `server.js`)

Hub sem sockets, como `team.js`, com testes. Mensagens (JSON, fora da cifra):

| De → para | Mensagem |
|---|---|
| host → relay | `{t:'open', v:1, room}` — `room` = 16 bytes aleatórios em base64url; sala ocupada → fecha 4409 |
| espectador → relay | `{t:'join', v:1, room, code}` — sala inexistente → fecha 4404 |
| relay → host | `{t:'viewer', vid, code}` / `{t:'gone', vid}` |
| host → relay → espectador | `{t:'to', vid, nonce, box}` → `{t:'frame', nonce, box}` |
| host → relay | `{t:'kick', vid}` → relay fecha o espectador com 4403 |
| espectador → relay → host | `{t:'up', nonce, box}` (≤ 1 KB) → `{t:'up', vid, nonce, box}` |

Host fecha → todos os espectadores fechados com 4410. Limites: 8 espectadores por sala, 1 sala por
conexão, salas por IP (ex.: 5), quadro máx. 256 KB, até 40 quadros/s do host e 5/s do espectador
(estourou: fecha 4429), espectador com `bufferedAmount` > 1 MB é fechado (4408, lento). Conexões
`/watch` por IP por minuto como o `/team`. Heartbeat junto do existente. Contagem no painel de saúde.

### Convite

`PresenceNote.watch?: { room: string; title: string; expiresAt: string } | null`, incluído **só**
nos avisos selados para membros escolhidos **e** confirmados (o aviso passa a ser montado por
destinatário em `postTo`). Encerrar/revogar: o próximo aviso daquele colega vai sem `watch`.

### Quem compartilha (`src/main/teamWatchHost.ts`)

- Uma sessão compartilhada por vez neste app. Botão "Compartilhar com a equipe" na conversa:
  membros confirmados todos marcados (não confirmados aparecem desativados com "confirme a chave
  primeiro"), prazo 30 min / **1 h (padrão)** / 4 h.
- Ao receber `viewer`: aceita só se `code` está na lista escolhida, o membro está confirmado e a
  sessão não venceu; senão `kick`. A cifra usa **a chave guardada do membro**, nunca algo dito
  pelo relay — um impostor recebe caixas que não consegue abrir.
- Dos quadros `up`, só entende `{t:'resync'}` e `{t:'bye'}` (abertos com a chave guardada daquele
  membro); qualquer outra coisa, ou caixa que não abre, é descartada. O módulo não tem referência
  ao chat, às aprovações nem ao terminal: recebe a conversa por uma função de publicação e só
  envia.
- Barra no topo da conversa: "Compartilhando · Assistindo: Ana, Bia · vence 15:40", ✕ por nome
  (revoga: `kick` + tira da lista + aviso sem `watch`) e "Parar". Ao vencer: quadro `end`
  (`expired`), fecha a sala, limpa o convite.

### Conteúdo (`src/shared/teamWatch.ts`, puro e testado)

Usa o formato `RemoteMessage` do espelho do celular, sem `permissionId` (campo removido antes de
cifrar). Quadros dentro da caixa:

- `{t:'snapshot', seq, title, workItem, expiresAt, running, messages}` — últimas 150 mensagens,
  cada texto cortado em 20 000 caracteres; se o JSON passar de 150 KB, reduz a quantidade
  (cifra + base64 aumentam ~1/3 e o quadro do relay vai até 256 KB).
- `{t:'patch', seq, running, ops}` com `upsert` (mensagem nova/alterada), `append` (texto que só
  cresceu) e `remove`. `diffMessages(prev, next)` gera os ops.
- `{t:'end', reason: 'revoked' | 'expired' | 'stopped'}`.

O renderer publica a conversa compartilhada no máximo a cada 250 ms (mesma ideia do
`remoteMirror.ts`, reaproveitando `toRemoteMessage`). Espectador que perde um `seq` manda
`resync` e recebe novo `snapshot`; recém-chegado recebe `snapshot` na hora.

### Espectador (`src/main/teamWatchViewer.ts` + aba no renderer)

- Painel da Equipe/faixa do chat: "Ana está compartilhando · WI 1234" → **Assistir** (só se Ana
  estiver confirmada).
- Abre uma aba só leitura "Assistindo Ana" com as mensagens e resumos das ferramentas, texto ao
  vivo, prazo restante e sem campo de mensagem. Abre caixas só com a chave confirmada de Ana.
- `end`/fechamento do relay/prazo vencido: aba mostra "A sessão terminou" e para.

## O que fica para quem implementa

- Nome exato dos componentes e arquivos de UI, textos finos, ícones.
- Campo WIQL exato para "concluído/removido" no Azure e paginação das APIs.
- Como o serviço acha o `fullName` das ferramentas do plugin no `McpManager`.
- Onde guardar o cache de detecção por branch.

## Ordem de entrega (cada etapa funciona sozinha)

1. Contrato de WI (`shared/workItems.ts`, `provides`, serviço) + plugin Azure Boards.
2. Campo WI na conversa, chip/lista, detecção e WI na presença.
3. Ferramentas de WI nos plugins GitHub e ClickUp.
4. Conferência de chave.
5. `/watch` no relay + compartilhamento + espectador.

Publicar o relay na VPS e o pacote `.tgz` no site de plugins: **só com autorização do usuário**.
