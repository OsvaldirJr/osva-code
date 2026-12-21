# Plugin do Azure Boards para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que fornece **Work Items** ao OsvaCode no
formato padrão (`id`, `title`, `state`, `assignee`, `url`).

## Configuração

- `AZURE_DEVOPS_ORG_URL`: endereço da organização (ex.: `https://dev.azure.com/minha-org`).
- `AZURE_DEVOPS_PROJECT` (opcional): filtra por projeto.
- `AZURE_DEVOPS_PAT`: token de acesso pessoal com o escopo **Work Items: Read**.

O token fica só na memória e só vai para a organização configurada.

## Ferramentas (contrato de Work Items do OsvaCode)

- `workitems_ativos { pessoa? }`: itens não concluídos nem removidos atribuídos à pessoa (sem
  `pessoa`, ao dono do token), mais recentes primeiro, até 50. Devolve `{ "items": [...] }`.
- `workitem_por_id { id, repo? }`: um item pelo número (`1234`, `#1234` ou `AB#1234`). Ids de
  outro formato devolvem `{ "item": null }` na hora, sem chamar a API.

Não há ferramenta de escrita.
