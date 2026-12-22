# Site de plugins do OsvaCode

Página pública onde as pessoas **encontram e publicam plugins** e o endereço que o
OsvaCode usa como "Servidor de plugins".

- **Node puro, sem dependências**: não precisa de `npm install`.
- `GET /plugins` devolve o catálogo no formato que o app já lê (`src/main/plugins.ts`):
  `{ plugins: [{ id, name, description, version, author, category, mcp: { command, args } }] }`.
- **Todo envio passa por moderação** em `/admin` antes de aparecer. Um plugin roda um
  comando no computador de quem instala, então nada é publicado automaticamente.
- Quem publica recebe uma **chave de edição** (mostrada uma única vez). Só com ela dá para
  enviar uma versão nova do mesmo `id`, e a versão nova também passa pela moderação.
- Dados num único arquivo, `data/store.json`, com gravação atômica.
- O botão **Instalar no OsvaCode** abre `osvacode://plugin/install?manifest=<site>/plugins/<id>.json`.
  O app baixa o manifesto e pede confirmação mostrando o comando (`src/main/deepLinks.ts` e
  `PluginInstallDialog.tsx`). O link só funciona no app **instalado** (o instalador registra o
  `osvacode://`); o app só aceita manifesto em `https://` ou em `http://` no próprio computador.

## Rodar no computador

```bash
cd plugins-site
ADMIN_TOKEN=uma-senha-forte node server.js        # Linux/macOS/Git Bash
$env:ADMIN_TOKEN='uma-senha-forte'; node server.js # PowerShell
```

Abra http://127.0.0.1:8788. A moderação fica em http://127.0.0.1:8788/admin.

Para testar no app: Plugins → Servidor de plugins → `http://127.0.0.1:8788`.

## Rotas

| Método | Rota | Para que serve |
| --- | --- | --- |
| GET | `/` | Catálogo, como instalar e formulário de envio. |
| GET | `/plugins` (ou `/plugins.json`) | Catálogo aprovado no formato do app (CORS aberto). |
| GET | `/plugins/<id>.json` | Baixa o manifesto de um plugin (conta download). |
| GET | `/pacotes/<nome>-<versão>.tgz` | Pacote npm de um plugin do próprio OsvaCode, usado pelo `npx`. |
| GET | `/api/catalog` | Catálogo com downloads e datas, para a página. |
| POST | `/api/submissions` | Novo envio (fica pendente). Limite de 5 por IP por hora. |
| GET | `/admin` | Página de moderação. |
| GET | `/api/admin/submissions` | Pendentes, publicados e decisões recentes (Bearer `ADMIN_TOKEN`). |
| POST | `/api/admin/submissions/<sid>/approve` | Aprova e publica. |
| POST | `/api/admin/submissions/<sid>/reject` | Recusa (`{ "reason": "…" }` opcional). |
| DELETE | `/api/admin/plugins/<id>` | Tira do catálogo. |
| GET | `/health` | Verificação de vida. |

### Exemplo de envio

```json
{
  "id": "github-issues",
  "name": "GitHub Issues",
  "description": "Lista, cria e comenta issues do GitHub pelos agentes.",
  "version": "1.0.0",
  "author": "Sua Org",
  "category": "Integrações",
  "homepage": "https://github.com/sua-org/github-issues-mcp",
  "logo": "data:image/png;base64,iVBORw0KGgo…",
  "contact": "voce@exemplo.com",
  "mcp": { "command": "npx", "args": ["-y", "@sua-org/github-issues-mcp"] }
}
```

Regras: `id` com letras minúsculas, números e hífen (2 a 40); versão `1.2.3`; categoria
da lista (`Desenvolvimento`, `Dados`, `Produtividade`, `Design`, `Integrações`, `Outros`);
comando sem espaços nem símbolos de shell; até 20 argumentos. Variáveis de ambiente
(`env`) **não** são aceitas, para ninguém publicar segredos. O e-mail de contato só aparece
para a moderação.

`logo` é opcional: a imagem do aplicativo que o plugin conecta, embutida como data URI (PNG, JPG,
WebP ou SVG, até 32 KB). O formulário converte o arquivo sozinho. Ela aparece no site e no app,
sobre fundo branco. Uma versão nova enviada sem `logo` fica sem logo.

`provides` é opcional: `["workItems"]` diz ao app que o plugin fornece Work Items. Outros valores
são ignorados.

## Plugins do próprio OsvaCode

O código fica em `plugins/<id>/` e o pacote pronto em `public/pacotes/`, servido pelo site: o
`npx` baixa pela URL, sem precisar do npm. Para uma versão nova (ex.: GitHub):

1. Suba a versão em `plugins/github/package.json` e em `plugin.json` (`version` e a URL do
   `.tgz`). Nunca troque um `.tgz` já publicado: o `npx` e o navegador guardam cada URL em cache.
2. `cd plugins/github && npm pack --pack-destination ../../public/pacotes`
3. Copie o `.tgz` para `/opt/osvacode-plugins/public/pacotes/` (não precisa reiniciar).
4. Envie o `plugin.json` com a `editKey` (na VPS, em `/root/osvacode-plugin-github.chave`) e
   aprove em `/admin`.

Plugins atuais: `github`, `hostinger`, `clickup-tarefas`, `vercel`, `mercadopago`,
`figma`, `supabase`, `notion`, `superpowers`, `netlify`, `azure-boards`,
`google-drive`, `google-docs`, `google-sheets` e `gmail` (login em `/google`). O id não pode ser o de um plugin
embutido no app (`clickup`), que teria prioridade. No primeiro envio não há `editKey`: o site
devolve uma, que deve ser guardada na VPS em `/root/osvacode-plugin-<id>.chave` (`chmod 600`).

## Instalação na VPS (igual ao relay)

```bash
sudo useradd --system --home /opt/osvacode-plugins --shell /usr/sbin/nologin osvaplugins
sudo mkdir -p /opt/osvacode-plugins
# copie server.js, package.json e a pasta public/ para /opt/osvacode-plugins
sudo chown -R osvaplugins:osvaplugins /opt/osvacode-plugins
```

`/etc/systemd/system/osvacode-plugins.service`:

```ini
[Unit]
Description=Site de plugins do OsvaCode
After=network.target

[Service]
User=osvaplugins
WorkingDirectory=/opt/osvacode-plugins
ExecStart=/usr/bin/node server.js
Environment=PORT=8788
Environment=HOST=127.0.0.1
Environment=DATA_DIR=/opt/osvacode-plugins/data
EnvironmentFile=/etc/osvacode-plugins.env
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

`/etc/osvacode-plugins.env` (com `sudo chmod 600`, o token não vai para o arquivo do serviço):

```
ADMIN_TOKEN=gere-com-openssl-rand-base64-32
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now osvacode-plugins
curl http://127.0.0.1:8788/health
```

Caddy (`/etc/caddy/Caddyfile`):

```
plugins.seudominio.com {
    reverse_proxy 127.0.0.1:8788
}
```

## Variáveis de ambiente

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `PORT` | `8788` | Porta HTTP. |
| `HOST` | `127.0.0.1` | Interface de escuta (atrás do proxy). |
| `DATA_DIR` | `./data` | Onde fica `store.json`. |
| `ADMIN_TOKEN` | vazio | Senha da moderação. Vazio = `/admin` desligado. |
| `TRUST_PROXY` | ligado | Lê o IP real do `X-Forwarded-For` (limite de envios). Use `0` sem proxy. |

## Backup

Só o `data/store.json` importa: plugins publicados, fila de envios e hashes das chaves de edição.
