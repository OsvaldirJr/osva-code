# Plugin do Mercado Pago para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso à conta do Mercado Pago.

## Login

Copie o Access Token em https://www.mercadopago.com.br/developers/panel/app (aplicação →
Credenciais) e cole em Plugins → Instalados → Mercado Pago. Ele chega ao plugin na variável
`MERCADOPAGO_ACCESS_TOKEN`, fica só na memória do processo e só é enviado para
`api.mercadopago.com`. Com as credenciais de teste, só aparecem os dados de teste.

**O token de produção dá acesso total à conta, inclusive para mover dinheiro.** O plugin não tem
ferramenta para isso, mas o token fica salvo nas configurações do OsvaCode neste computador.

## Ferramentas

- Pagamentos: `get_me`, `search_payments`, `get_payment`, `sales_summary`, `list_payment_methods`.
- Links de pagamento (Checkout Pro): `list_payment_links`, `get_payment_link`; escrita:
  `create_payment_link`.
- Pedidos, assinaturas e reclamações: `search_orders`, `get_order`, `search_subscriptions`,
  `get_subscription`, `list_subscription_plans`, `search_claims`, `get_claim`.

Não há ferramenta para estornar, cancelar, capturar, cobrar cartão nem transferir. CPF/CNPJ, telefone
e dados de cartão dos compradores não são mostrados; o e-mail, sim. O OsvaCode pede permissão antes
de cada chamada, menos no modo automático.
