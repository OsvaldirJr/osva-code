# Plugin da Netlify para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso à Netlify.

## Login

Crie um token em https://app.netlify.com/user/applications#personal-access-tokens e cole em
Plugins → Instalados → Netlify. Ele chega ao plugin na variável `NETLIFY_AUTH_TOKEN`, fica só na
memória do processo e só é enviado a servidores da Netlify: `api.netlify.com`,
`analytics.services.netlify.com` (logs de functions) e `socketeer.services.netlify.com` (log de build).

`NETLIFY_SITE` (opcional) é o site usado quando a chamada não informa `site`.

## Ferramentas

- Sites e deploys: `get_me`, `list_teams`, `list_sites`, `get_site`, `list_deploys`, `get_deploy`,
  `get_build_log`, `list_env_vars` (só os nomes); escrita: `trigger_build`, `cancel_deploy`,
  `publish_deploy` (serve de rollback), `set_auto_publish`, `purge_cache`.
- Functions e formulários: `list_functions`, `get_function_logs`, `list_forms`, `list_submissions`.
- Domínios: `get_certificate`, `list_dns_zones`, `list_dns_records`; escrita: `add_dns_record`.

Os dois servidores de log não fazem parte da API pública: são os que o CLI oficial da Netlify usa e
podem mudar sem aviso. Não há ferramenta para apagar nem para ler ou gravar valores de variáveis.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
