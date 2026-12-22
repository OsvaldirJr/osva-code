# Plugin da Vercel para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso à Vercel.

## Login

Crie um token em https://vercel.com/account/settings/tokens e cole em Plugins → Instalados →
Vercel. Ele chega ao plugin na variável `VERCEL_TOKEN`, fica só na memória do processo e só é
enviado para `api.vercel.com`. Para limitar o acesso, crie o token só para um time e com validade.

`VERCEL_TEAM` (opcional) é o slug ou o ID do time usado quando a chamada não informa `team`.

## Ferramentas

- Projetos e deploys: `get_me`, `list_teams`, `list_projects`, `get_project`, `list_deployments`,
  `get_deployment`, `get_build_logs`, `get_runtime_logs`, `list_env_vars` (só os nomes); escrita:
  `redeploy`, `cancel_deployment`, `promote_deployment`, `rollback`.
- Domínios e DNS: `list_project_domains`, `check_domain_config`, `list_domains`,
  `list_dns_records`; escrita: `add_project_domain`, `add_dns_record`.

Não há ferramenta para apagar, comprar domínio, nem ler ou gravar valores de variáveis de ambiente.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
