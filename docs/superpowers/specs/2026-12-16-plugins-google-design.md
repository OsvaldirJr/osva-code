# Plugins do Google (Drive, Docs, Sheets e Gmail)

Aprovado em 16/12/2026. Trabalho pequeno: segue o padrão dos plugins em `plugins-site/plugins`.

## Para quê

Os agentes do OsvaCode leem e editam arquivos, documentos, planilhas e e-mails de quem instala.

## Abordagens

- **A (escolhida): cada pessoa usa o próprio cliente OAuth do Google Cloud.** Sem custo nem
  verificação para o OsvaCode; em troca, uns 10 minutos de configuração e o aviso de app não verificado.
- **B: um cliente do OsvaCode.** Basta clicar em "Permitir", mas Gmail e Drive completo são acessos
  restritos: verificação, possível auditoria anual paga e limite de 100 usuários sem ela.
  Dá para migrar depois.

## O que será feito

- Quatro plugins separados: `google-drive`, `google-docs`, `google-sheets`, `gmail`.
  Cada um pede só a permissão de que precisa.
- Login: ID e chave do cliente na tela de Plugins; a ferramenta `connect` abre o navegador e recebe a
  resposta em `127.0.0.1` (PKCE e `state`). O acesso fica em arquivo só do usuário, neste computador.
- Drive: busca, lê, cria pastas, envia, copia, move e renomeia.
- Docs: lê, cria, acrescenta e troca trechos.
- Sheets: lê, cria planilhas e abas, acrescenta linhas e altera células.
- Gmail: busca, lê, organiza marcadores e cria rascunhos.

## O que não pode acontecer

- Apagar ou compartilhar arquivos; enviar e-mails; mostrar chave ou token no chat.
- Um e-mail ou documento mal-intencionado fazer o agente mandar mensagens em nome da pessoa.

## Fora

Tela de login no app, Agenda, Slides, Chat, contas de serviço e delegação de domínio.

## Como será feito

- `google.js`: login e chamadas, igual nos quatro pacotes (a cópia mestra é a de `google-drive`).
  `connect` espera até 45 s por chamada, porque o cliente MCP corta em 60 s; chamar de novo continua o mesmo login.
- Acesso guardado em `~/.osvacode/google/<plugin>.json` (modo 600), preso ao ID do cliente.
- Permissões: `drive`, `documents`, `spreadsheets` e `gmail.modify`. Esta última também permitiria enviar;
  quem impede é o plugin, que não tem essa ferramenta nem deixa mover para a lixeira.
- Testes: Google simulado para o login (recusa, `state` errado, permissão desmarcada, acesso vencido) e
  os contratos oficiais das quatro APIs para as ferramentas.
