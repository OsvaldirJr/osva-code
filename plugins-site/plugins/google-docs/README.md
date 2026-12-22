# Plugin do Google Docs para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso ao Google Docs.

## Login

Cada pessoa usa o próprio cliente OAuth do Google. Passo a passo: https://plugins.osvacode.tech/google

`GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` vêm da tela de Plugins. A ferramenta `connect` abre o
navegador e recebe a resposta em `127.0.0.1`; `disconnect` apaga o acesso deste computador. Ele fica em
`~/.osvacode/google/google-docs.json`, sem criptografia e legível só pelo usuário, e só é enviado a servidores
do Google. Permissão pedida: `documents`.

## Ferramentas

- Leitura: `get_document` (Markdown, com todas as abas).
- Escrita: `create_document`, `append_text`, `replace_text` (troca em todos os lugares onde aparece).

A escrita é em texto simples. Para criar um documento formatado a partir de Markdown, ou achar um
pelo nome, use o plugin do Google Drive.

`google.js` é igual nos quatro plugins do Google: ao alterar um, copie para os outros e suba a versão de todos.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
