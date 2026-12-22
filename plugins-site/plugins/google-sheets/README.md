# Plugin do Google Sheets para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso ao Google Sheets.

## Login

Cada pessoa usa o próprio cliente OAuth do Google. Passo a passo: https://plugins.osvacode.tech/google

`GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` vêm da tela de Plugins. A ferramenta `connect` abre o
navegador e recebe a resposta em `127.0.0.1`; `disconnect` apaga o acesso deste computador. Ele fica em
`~/.osvacode/google/google-sheets.json`, sem criptografia e legível só pelo usuário, e só é enviado a servidores
do Google. Permissão pedida: `spreadsheets`.

## Ferramentas

- Leitura: `get_spreadsheet`, `read_range`.
- Escrita: `create_spreadsheet`, `add_tab`, `append_rows`, `update_range`.

Fórmulas só entram com `formulas = true`, porque algumas mandam dados para fora (`IMPORTDATA`, `IMAGE`).
Para achar uma planilha pelo nome, use o plugin do Google Drive.

`google.js` é igual nos quatro plugins do Google: ao alterar um, copie para os outros e suba a versão de todos.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
