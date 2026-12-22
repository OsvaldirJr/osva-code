# Plugin do Google Drive para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso ao Google Drive.

## Login

Cada pessoa usa o próprio cliente OAuth do Google. Passo a passo: https://plugins.osvacode.tech/google

`GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` vêm da tela de Plugins. A ferramenta `connect` abre o
navegador e recebe a resposta em `127.0.0.1`; `disconnect` apaga o acesso deste computador. Ele fica em
`~/.osvacode/google/google-drive.json`, sem criptografia e legível só pelo usuário, e só é enviado a servidores
do Google. Permissão pedida: `drive`.

## Ferramentas

- Leitura: `search_files`, `get_file`, `read_file` (Documentos em Markdown, Planilhas em CSV; não lê
  PDF nem arquivos do Office).
- Escrita: `create_folder`, `create_file` (com `convert`, Markdown vira Documento formatado),
  `upload_file` (até 20 MB), `copy_file`, `rename_file`, `move_file`.

Não há ferramenta para apagar nem para compartilhar. Mas mover ou criar algo dentro de uma pasta
compartilhada deixa as outras pessoas verem.

`google.js` é igual nos quatro plugins do Google: ao alterar um, copie para os outros e suba a versão de todos.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
