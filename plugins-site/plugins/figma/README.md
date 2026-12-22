# Plugin do Figma para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso aos arquivos do Figma.

## Login

No Figma: Settings → Security → Personal access tokens → Generate new token. Cole em Plugins →
Instalados → Figma. Ele chega ao plugin na variável `FIGMA_TOKEN`, fica só na memória do processo
e só é enviado para `api.figma.com`.

Escopos usados (marque só o que for usar): `current_user:read`, `file_content:read`,
`file_comments:read`, `file_comments:write`, `file_versions:read`, `library_content:read`,
`file_dev_resources:read`, `folders:read` e, em contas Enterprise, `file_variables:read`.

## Ferramentas

- Design: `get_file`, `get_design` (hierarquia, layout, cores e textos, resumidos para virar
  código), `export_images`, `get_image_fills`, `list_components`, `list_styles`, `get_variables`.
- Organização: `get_me`, `list_team_folders`, `list_folder`, `list_versions`, `list_dev_resources`,
  `list_comments`; escrita: `add_comment`.

As ferramentas aceitam o link copiado do Figma, inclusive com `node-id`. A API do Figma não permite
alterar o desenho. O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
