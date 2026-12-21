# Sessão ao vivo pelo chat — desenho

Data: 2026-12-16 · Estado: aprovado · Complementa `2026-12-16-live-team-sync-design.md`

## Intenção

A sessão ao vivo (0.13.9) funciona, mas exige ir às Configurações, copiar e colar convite.
O usuário quer que o chat perceba sozinho quem da equipe está no mesmo projeto e pergunte, na
própria conversa, na hora certa: ao abrir a conversa e ao subir o servidor local. Mais pessoal,
sem tela de configuração.

## Metas

- Ao abrir uma conversa num projeto git, uma linha no topo do chat mostra os colegas que estão
  no mesmo repositório agora (nome e branch).
- Quando o usuário sobe um servidor local (terminal integrado ou comando do agente), um cartão
  no chat pergunta:
  - ninguém do time servindo → "Quer deixar disponível para o time?" [Disponibilizar] [Agora não];
  - colega já servindo → "A Ana já está com o projeto rodando. Usar o dela?" [Usar o da Ana] [Rodar o meu].
- Colega disponibiliza o projeto enquanto você está na conversa → linha no chat com [Usar].
- Commit diferente ao tentar usar → o cartão oferece [Atualizar (git pull)] antes de entrar.
- Durante a sessão, os acontecimentos viram linhas no chat: "Enviei 3 arquivos para a Ana ✓",
  "Não enviei: o typecheck falhou · Ver erro", e no Host "Bia quer mudar o package.json ·
  Aprovar / Ver / Recusar" e "Bia enviou 2 arquivos · Reverter".
- A seção da aba Equipe continua como alternativa (convite manual).

## Fora do escopo / anti-metas

- Os cartões não entram no histórico da conversa nem vão para o modelo (são da tela, efêmeros).
- O navegador interno nunca abre sozinho (decisão de 2026-12-14): só por clique.
- O relay não pode saber em que projeto alguém está nem ler convites.
- Nenhuma mudança no mecanismo de envio, checagem, worktree e reverter da 0.13.9.

## Descoberta dos colegas (decisão minha: relay)

O usuário não disse se a equipe trabalha na mesma rede. Escolhido o relay da VPS
(`REMOTE_DEFAULT_RELAY_URL`), que funciona nos dois casos. Custo: publicar o relay novo na VPS
(só com autorização do usuário). Alternativa descartada por agora: descoberta por UDP na rede
local (não serve para quem trabalha de casa).

- Novo caminho `/team` no relay. O cliente se apresenta com o código pessoal e manda recados
  `{to: código, box}` para cada colega. O relay guarda o último recado de cada par
  (remetente → destinatário) enquanto o remetente estiver conectado, entrega na hora a quem
  estiver online e entrega os guardados quando o destinatário chega. Quando o remetente cai,
  avisa `left` aos destinatários. Limites por IP, tamanho e quantidade, como os de `/host`.
- O recado é cifrado com `nacl.box` (chave pública do colega + chave secreta própria): o relay
  vê só quem fala com quem. Conteúdo: nome, projeto (hash do `origin` normalizado), rótulo do
  repositório, branch, commit e, se estiver servindo, o convite da sessão e o link da prévia.
- Cada computador tem um par de chaves (gerado uma vez, em `<userData>/team.json`). A chave
  pública vai junto no `hello`; a do colega é guardada na primeira vez (TOFU) no membro da
  equipe e, se mudar depois, o recado é ignorado e o chat avisa "a chave da Ana mudou".
- Só conta quem está na lista da Equipe: eu só cifro recados para quem eu adicionei e só mostro
  quem eu adicionei, então os dois precisam ter se adicionado.
- Projeto sem `origin` não é anunciado (não dá para saber se é o mesmo projeto).

## Servidor local percebido

- Volta a detecção de endereço local (`detectDevServerUrl`) na saída do terminal integrado e
  nos comandos do agente, só para mostrar o cartão; não abre nada. Um cartão por conversa até
  ela ser fechada ou o servidor mudar de porta; "Agora não" vale até reiniciar o app.
- [Disponibilizar] inicia a sessão como Host (worktree de integração + servidor nela, como na
  0.13.9) com o comando detectado (do agente) ou `npm run dev`, com túnel ligado para colegas de
  fora da rede. O servidor do usuário continua rodando na pasta dele (porta diferente). O convite
  vai cifrado para os colegas no próximo recado.
- [Usar o da Ana] entra na sessão dela com a pasta da conversa; o link da prévia aparece no
  cartão com [Abrir prévia].

## Telas

- `TeamChatStrip`: linha no topo do chat (colegas no mesmo projeto).
- `TeamChatCards`: cartões acima do campo de mensagem, com os eventos da sessão e as perguntas.
  Substitui a `TeamSyncBar` dentro do chat.

## Deixado para quem implementar

- Formato exato das mensagens do `/team` e limites numéricos.
- Normalização do `origin` (ssh/https, `.git` no fim, maiúsculas).
- Quanto tempo um cartão de evento fica visível.
