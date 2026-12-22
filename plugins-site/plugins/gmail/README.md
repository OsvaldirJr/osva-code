# Plugin do Gmail para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso ao Gmail.

## Login

Cada pessoa usa o próprio cliente OAuth do Google. Passo a passo: https://plugins.osvacode.tech/google

`GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` vêm da tela de Plugins. A ferramenta `connect` abre o
navegador e recebe a resposta em `127.0.0.1`; `disconnect` apaga o acesso deste computador. Ele fica em
`~/.osvacode/google/gmail.json`, sem criptografia e legível só pelo usuário, e só é enviado a servidores
do Google. Permissão pedida: `gmail.modify`.

## Ferramentas

- Leitura: `search_emails`, `read_email`, `read_thread`, `list_labels`. Anexos aparecem só pelo nome.
- Escrita: `create_label`, `change_labels` (arquivar, marcar como lido, estrela), `create_draft`.

Não há ferramenta para enviar, e nada vai para a lixeira ou o spam. A permissão do Google
(`gmail.modify`) permitiria enviar; quem limita isso é o plugin.

`google.js` é igual nos quatro plugins do Google: ao alterar um, copie para os outros e suba a versão de todos.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
