# Live Team Sync — desenho

Data: 2026-12-16 · Estado: aprovado

## Intenção

Uma equipe trabalhando na mesma branch quer ver o resultado integrado na hora, sem perder
a autoria dos commits. Uma pessoa (Host) mantém o projeto rodando; o que cada participante
termina e passa na checagem cai automaticamente no ambiente do Host, e o hot reload do
servidor de desenvolvimento atualiza a prévia, que todos abrem pelo mesmo link. Cada pessoa
continua commitando e fazendo push da própria pasta, com o próprio nome.

## Metas

- Host inicia uma sessão e gera um convite (rede local, túnel ou relay).
- Participantes entram pelo convite, identificados pelo código pessoal da Equipe.
- Painel de presença: pessoas, estado (Codificando, Validando, Sincronizado) e arquivos em edição, com aviso quando duas pessoas mexem no mesmo arquivo.
- Checagem (quality gate) antes de enviar; envio barrado se falhar.
- Envio manual ("Sincronizar com Host") ou automático ao fim de uma tarefa da IA validada.
- Só o diff viaja; o Host aplica, guarda histórico e permite "Reverter último sync".
- Link da prévia do Host compartilhado com todos.

## Fora do escopo

- Edição simultânea caractere a caractere (estilo Google Docs).
- Merge automático de conflitos: diff que não encaixa é recusado.
- Validar o resultado integrado no Host antes de aplicar (a checagem roda em quem envia).

## Anti-metas (falha mesmo que funcione)

- A sessão fazer commit, push, mudar branch ou mexer em credenciais/autor do git de alguém.
- Mudanças de um colega aparecerem no `git status` da pasta em que o Host programa.
- Um envio rodar código na máquina do Host sem ele permitir.

## Abordagem escolhida

**Worktree de integração no Host.** Ao iniciar a sessão, o OsvaCode cria uma worktree da
branch atual (`workspaceActions.ts`, mesmo padrão `<pai>/<projeto>-worktrees/<id8>`), roda
nela o comando do servidor (ex.: `npm run dev`) e aplica ali os diffs recebidos. A pasta
em que o Host programa fica limpa; se o Host também programa, ele é um participante como os
outros e envia para a própria worktree de integração pelo mesmo caminho.

Alternativas consideradas:
- **Aplicar direto na pasta do Host:** mais simples, mas mistura as mudanças alheias no
  `git status` do Host e convida um `git add .` com autoria errada. Descartada pela anti-meta.
- **Servidor central (VPS) com o projeto:** tira a carga do Host, mas exige infraestrutura,
  segredos do projeto fora das máquinas da equipe e não é o fluxo pedido. Descartada.

## Como funciona

### Conexão e identidade
- Reaproveita a base do acesso remoto: WebSocket, rede local, túnel (`tunnel.ts`), relay
  (`remoteRelay.ts`) e criptografia NaCl (`remoteCrypto.ts`). A sessão é um serviço próprio
  (`src/main/teamSync*.ts`), com caminho WS separado do acesso remoto, para não misturar
  permissões de celular (shell, conversas) com as da sessão (só arquivos do projeto).
- Convite = código/link de uso único por participante ou código da sala com validade,
  carregando a chave da sessão. Participante se apresenta com o código pessoal da Equipe
  (`team.ts`) e nome.
- Ao entrar, o participante informa branch e commit base (`HEAD`). Se for diferente do
  Host, a entrada é bloqueada com a instrução de atualizar (pull) antes.

### Presença
- Cada participante publica estado e a lista de arquivos alterados (`git status` da própria
  pasta, atualizado ao salvar/editar). O Host repassa a todos.
- Arquivo presente na lista de duas ou mais pessoas ganha aviso de conflito no painel.

### Checagem (quality gate)
- Comandos configuráveis por projeto (ex.: `typecheck`, `lint`, `test`). Padrão: detectar
  no `package.json` os scripts `typecheck`, `lint` e `test` existentes; se não houver nenhum,
  avisar que o envio vai sem checagem e exigir confirmação.
- Roda na pasta do participante, com tempo limite; falhou → não envia, mostra a saída.

### Envio
- Diff = arquivos alterados (incluindo novos e apagados) em relação ao commit base,
  enviados como conteúdo completo de cada arquivo junto com o hash da versão base, para o
  Host detectar conflito sem depender do `git apply`.
- Automático: ao fim de uma resposta do agente que alterou arquivos, roda a checagem e, se
  passar, envia. Pode ser desligado.
- Envia só o que mudou desde o último envio aceito.

### No Host
- Para cada arquivo: se o conteúdo atual na worktree de integração difere do esperado
  (base do participante ou último conteúdo que ele mesmo enviou), recusa o envio inteiro
  e avisa o autor. Senão grava.
- Envio que toca `package.json`, lockfiles ou arquivos de configuração de build/scripts
  fica pendente até o Host aprovar.
- Histórico: autor, horário, arquivos e o conteúdo anterior de cada um, para "Reverter".
  Reverter só o último envio (ou o último de cada autor, se não houver conflito).
- A prévia: o Host informa a porta do servidor (ou o OsvaCode detecta na saída
  "Local: http://localhost:NNNN"); o link vai por túnel separado e é enviado a todos.

### Git
- A sessão não roda `commit`, `push`, `checkout`, `reset` nem altera config do git.
- A worktree de integração é descartável: ao encerrar, o Host escolhe manter ou remover.

## Telas
- Aba Equipe ganha a seção "Sessão ao vivo": iniciar (Host) ou entrar (participante).
- Painel lateral de presença com membros, estados, arquivos, link da prévia, botão
  "Sincronizar com Host" e, no Host, histórico com "Reverter" e envios pendentes.

## Decisões deixadas para quem implementar
- Formato exato das mensagens do protocolo e limites de tamanho por envio.
- Como detectar a porta do servidor de desenvolvimento.
- Comportamento quando o Host cai (participantes tentam reconectar; envios ficam na fila).
