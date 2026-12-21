# Plugin do GitHub para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso ao GitHub.

## Login

O plugin usa, nesta ordem:

1. a variável de ambiente `GITHUB_TOKEN` (ou `GH_TOKEN`);
2. o login do [GitHub CLI](https://cli.github.com): `gh auth login`.

O token fica só na memória e só é enviado para `api.github.com`. Os agentes podem fazer o que
esse token permite; para limitar, use um token com menos permissões em `GITHUB_TOKEN`.

## Ferramentas

- Leitura: `get_me`, `list_repos`, `get_repo`, `get_file`, `search_code`, `search_issues`,
  `list_issues`, `get_issue`, `list_pull_requests`, `get_pull_request`, `get_pull_request_diff`,
  `list_branches`, `list_commits`, `list_workflow_runs`.
- Work Items do OsvaCode: `workitems_ativos` (issues abertas atribuídas a você ou a `pessoa`)
  e `workitem_por_id` (`dono/repo#45`, ou `45` com `repo`), no formato padrão
  `{ id, title, state, assignee, url }`.
- Escrita: `create_issue`, `update_issue`, `add_comment`, `create_pull_request`.

Não há ferramenta para apagar nada, fazer merge ou enviar commits. O OsvaCode pede permissão
antes de cada chamada, menos no modo automático.
