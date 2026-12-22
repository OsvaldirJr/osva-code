# Plugin do Supabase para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso ao Supabase.

## Login

Crie um token em https://supabase.com/dashboard/account/tokens e cole em Plugins → Instalados →
Supabase. Ele chega ao plugin na variável `SUPABASE_ACCESS_TOKEN`, fica só na memória do processo e
só é enviado para `api.supabase.com`. Ele vale para todos os projetos da conta.

- `SUPABASE_PROJECT_REF` (opcional): projeto usado quando a chamada não informa `project_ref`.
- `SUPABASE_ALLOW_WRITE` (opcional): com `sim`, libera `apply_migration`. Vazio = somente leitura.

## Ferramentas

- Projeto: `list_projects`, `get_project`, `get_connection_info` (só as chaves públicas),
  `list_branches`, `list_backups`.
- Banco: `list_tables`, `run_query` (somente leitura, garantido pelo próprio Supabase),
  `list_migrations`, `generate_types`; escrita: `apply_migration`.
- Diagnóstico: `get_advisors`, `get_logs`.
- Outros: `list_functions`, `list_secrets` (só os nomes), `list_buckets`.

`service_role`, chaves secretas e valores de segredos nunca são mostrados. Já `run_query` lê os
dados das tabelas, e eles passam a fazer parte da conversa com o modelo.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
