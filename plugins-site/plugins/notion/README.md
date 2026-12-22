# Plugin do Notion para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso ao Notion.

## Login

1. Crie uma integração em https://www.notion.so/profile/integrations e copie o token.
2. Cole em Plugins → Instalados → Notion. Ele chega ao plugin na variável `NOTION_TOKEN`, fica só na
   memória do processo e só é enviado para `api.notion.com`.
3. Em cada página ou base que o agente pode usar: ••• → Conexões → escolher a integração. As
   subpáginas entram junto. Sem isso, o Notion responde que a página não existe.

## Ferramentas

- Leitura: `get_me`, `list_users`, `search` (só títulos), `get_page`, `get_database`,
  `query_database`, `list_comments`.
- Escrita: `create_page`, `update_properties`, `append_content`, `replace_text`, `add_comment`.

`database` aceita o link ou o ID da base ou de uma fonte de dados dela. As colunas usam valores
simples, como `{"Status": "Feito", "Prazo": "2026-12-20"}`; o plugin converte para o formato da API.

Não há ferramenta para apagar páginas, e `replace_text` nunca apaga subpáginas.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
