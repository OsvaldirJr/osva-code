# Plugin da Hostinger para o OsvaCode

Servidor MCP em Node puro (18+), sem dependências, que dá aos agentes acesso à conta da Hostinger.

## Login

Gere um token em https://hpanel.hostinger.com/profile/api e cole em Plugins → Instalados →
Hostinger. Ele chega ao plugin na variável `HOSTINGER_API_TOKEN`, fica só na memória do processo
e só é enviado para `developers.hostinger.com`. O token dá acesso à conta inteira: prefira um
com data de validade.

## Ferramentas

- VPS: `list_vps`, `get_vps`, `get_vps_metrics`, `list_vps_actions`, `list_vps_backups`,
  `get_vps_snapshot`, `list_firewalls`; escrita: `start_vps`, `stop_vps`, `restart_vps`,
  `create_vps_snapshot`, `add_firewall_rule`, `sync_firewall`.
- Domínios e DNS: `list_domains`, `get_domain`, `check_domain_availability`, `list_dns_records`,
  `check_dns_propagation`; escrita: `add_dns_record`, `update_dns_record`.
- Hospedagem: `list_websites`, `get_website_ssl`, `get_website_error_logs`, `list_node_builds`,
  `get_node_build_logs`, `get_node_runtime_logs`; escrita: `restart_node_app`, `clear_website_cache`.
- Conta: `list_subscriptions`.

Não há ferramenta para comprar, cancelar, apagar, restaurar backup, recriar VPS nem trocar senha.
O OsvaCode pede permissão antes de cada chamada, menos no modo automático.
