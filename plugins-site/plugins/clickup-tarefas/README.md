# Plugin ClickUp Tarefas para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso às tarefas do ClickUp.

Complementa o plugin **ClickUp** que já vem no app (id `clickup`, comando `/clickup-dia`), que
resume as conversas do dia em cards. O id é outro porque o app ignora um plugin do catálogo com o
mesmo id de um embutido. Os dois podem ficar ligados juntos.

## Login

No ClickUp: avatar → Configurações → Apps → API Token. Cole em Plugins → Instalados → ClickUp
Tarefas. Ele chega ao plugin na variável `CLICKUP_API_TOKEN`, fica só na memória do processo e só é
enviado para `api.clickup.com`. Os agentes podem ver e alterar o que a sua conta pode.

## Ferramentas

- Leitura: `get_me`, `list_workspaces`, `list_members`, `list_locations`, `get_list`, `list_tasks`,
  `get_task`, `list_time_entries`.
- Escrita: `create_task`, `update_task`, `add_comment`, `add_time_entry`.

As tarefas aceitam o ID normal (`86abc123`) e o personalizado (`DEV-42`). Não há ferramenta para
apagar nada. O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
