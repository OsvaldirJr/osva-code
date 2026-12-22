# Relay do OsvaCode

Servidor pequeno (Node + `ws`) que dá um **endereço fixo** para acessar o OsvaCode de
qualquer lugar, com um **código curto** em vez de QR ou túnel:

```
482 915 337 · K7MQ-3XZP-9TRA-B2WD
└─ ID fixo ─┘ └────── token ──────┘
```

- O computador (host) mantém uma conexão de saída com o relay (`/host`) e se registra com
  o ID de 9 dígitos e um segredo. O primeiro registro de um ID fica com ele.
- O celular ou outro desktop abre `/connect?id=<ID>`; o relay chama o host, que abre
  `/accept`, e daí em diante só repassa os quadros.
- Tudo é **cifrado de ponta a ponta** (NaCl) entre o app e o computador. O relay não vê o
  token, as chaves nem as conversas: se a VPS for invadida, o pior é derrubar o serviço.
- Não precisa abrir porta no roteador de casa nem do escritório.

## Instalação na VPS (Ubuntu/Debian)

### 1. Node 18 ou mais novo

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt-get install -y nodejs
```

### 2. Copiar e instalar

```bash
sudo useradd --system --home /opt/osvacode-relay --shell /usr/sbin/nologin osvarelay
sudo mkdir -p /opt/osvacode-relay
# copie server.js, billing.js, team.js, watch.js, package.json e favicon.ico desta pasta para /opt/osvacode-relay (scp, git, etc.)
cd /opt/osvacode-relay
sudo npm install --omit=dev
sudo chown -R osvarelay:osvarelay /opt/osvacode-relay
```

### 3. Serviço systemd

`/etc/systemd/system/osvacode-relay.service`:

```ini
[Unit]
Description=Relay do OsvaCode
After=network.target

[Service]
User=osvarelay
WorkingDirectory=/opt/osvacode-relay
ExecStart=/usr/bin/node server.js
Environment=PORT=8787
Environment=HOST=127.0.0.1
Environment=DATA_DIR=/opt/osvacode-relay/data
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now osvacode-relay
curl http://127.0.0.1:8787/health   # deve responder {"ok":true,...}
```

### 4. HTTPS com Caddy (recomendado)

Aponte um subdomínio (ex.: `relay.seudominio.com`) para o IP da VPS (registro A) e:

```bash
sudo apt-get install -y caddy
```

`/etc/caddy/Caddyfile`:

```
relay.seudominio.com {
    reverse_proxy 127.0.0.1:8787
}
```

```bash
sudo systemctl reload caddy
```

O Caddy emite o certificado sozinho e já repassa WebSocket. Libere as portas 80 e 443 no
firewall (`sudo ufw allow 80,443/tcp`). A porta 8787 **não** precisa ficar aberta.

Com Nginx, o essencial é repassar o upgrade:

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 120s;
}
```

### Docker (alternativa)

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package.json server.js billing.js team.js watch.js favicon.ico ./
RUN npm install --omit=dev
ENV HOST=0.0.0.0 DATA_DIR=/data
VOLUME /data
EXPOSE 8787
CMD ["node", "server.js"]
```

## Variáveis de ambiente

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `PORT` | `8787` | Porta HTTP/WebSocket. |
| `HOST` | `127.0.0.1` | Interface de escuta. Só local, atrás do proxy. |
| `DATA_DIR` | `./data` | Onde fica `hosts.json` (ID → hash do segredo). |
| `TRUST_PROXY` | ligado | Lê o IP real do `X-Forwarded-For`. Use `0` sem proxy na frente. |
| `FORGET_AFTER_DAYS` | `365` | IDs sem aparecer por esse tempo são liberados. |

As variáveis da cobrança estão na próxima seção.

## Relay pago (assinatura pelo Mercado Pago)

É assim que o `relay.osvacode.tech` funciona. No **seu** relay você não precisa de nada disto:
sem `BILLING=1` ele é livre e não pede código.

Com `BILLING=1`, só entra computador com o código de uma assinatura **paga em dia** no fim do
endereço: `relay.osvacode.tech/OSVA-XXXXX-XXXXX-XXXXX-XXXXX`. Se faltar alguma variável
obrigatória, o relay não sobe: ele nunca roda de graça por engano.

| Variável | Padrão | Para que serve |
| --- | --- | --- |
| `BILLING` | desligado | `1` liga a cobrança. |
| `MP_ACCESS_TOKEN` | obrigatória | Access token da aplicação no Mercado Pago. |
| `MP_WEBHOOK_SECRET` | obrigatória | Assinatura secreta dos webhooks da aplicação. |
| `SITE_URL` | obrigatória | Site com a página `/relay/`: `https://osvacode.tech`. Só ele pode chamar a API pelo navegador. |
| `SUBSCRIPTION_PRICE` | `20` | Reais por mês, só para assinaturas novas. Mude também no site. |
| `MAX_COMPUTERS` | `3` | Computadores conectados ao mesmo tempo com o mesmo código. Mude também no site. |
| `GRACE_DAYS` | `3` | Dias de folga na renovação, enquanto o Mercado Pago tenta cobrar. |
| `FREE_CODES` | vazio | Códigos liberados sem pagar, separados por vírgula. Crie um `OSVA-…` longo e aleatório para você. |

### Como funciona

1. Em `osvacode.tech/relay`, a pessoa informa o e-mail e recebe o código, que só funciona depois
   do pagamento. O cartão é digitado na página do Mercado Pago.
2. O Mercado Pago avisa o relay em `/mp/webhook`. O relay confere a assinatura do aviso e relê
   o estado na API: o conteúdo do aviso, sozinho, não libera nada.
3. Só **cobrança aprovada** libera, por um mês a partir do vencimento dela. A primeira pode
   levar até uma hora. Estorno ou contestação corta o acesso na hora.
4. Para cancelar, a página pede o código e o e-mail. O código funciona até o fim do mês pago, e
   assinar de novo mantém o mesmo código.
5. Quem perder o código encontra na descrição da assinatura, na conta do Mercado Pago.

O código vai só no computador que será acessado. Quem acessa (`/connect`) não precisa dele.

### Ligar

1. Em [Suas integrações](https://www.mercadopago.com.br/developers/panel/app), crie a aplicação
   com o produto **Assinaturas**.
2. Em **Webhooks**, cadastre `https://relay.osvacode.tech/mp/webhook` com os eventos de
   **pagamentos** e de **planos e assinaturas**, e copie a assinatura secreta.
3. Guarde as credenciais fora do arquivo do serviço, em `/etc/osvacode-relay.env`, só para o
   root (`sudo chmod 600 /etc/osvacode-relay.env`):

   ```ini
   BILLING=1
   MP_ACCESS_TOKEN=
   MP_WEBHOOK_SECRET=
   SITE_URL=https://osvacode.tech
   FREE_CODES=
   ```

4. No serviço systemd, em `[Service]`, acrescente `EnvironmentFile=/etc/osvacode-relay.env` e rode
   `sudo systemctl daemon-reload && sudo systemctl restart osvacode-relay`.
5. `curl http://127.0.0.1:8787/health` deve mostrar `"billing":true`.

Publique a página do site antes. Faça uma assinatura completa com as credenciais e o comprador
**de teste** antes de usar as de produção.

As versões do app a partir da 0.12 aceitam o endereço com código. A 0.14 também volta sozinha
quando uma assinatura vencida é paga; nas anteriores, é preciso desligar e ligar o relay.

Testes (Mercado Pago simulado): `npm install && npm test`.

## Usando no OsvaCode

1. **No computador que será acessado:** Configurações → Acesso remoto → "Acesso por
   código (relay)". Informe `relay.seudominio.com`, salve e ligue. Aparece o código.
2. **No celular:** tela de pareamento → "Servidor relay" com o mesmo endereço → digite o
   código e toque em Conectar.
3. **Em outro OsvaCode desktop:** seção Computadores → "Servidor relay" → digite o código
   em "Adicionar computador".

O pareamento só acontece uma vez; depois o aparelho reconecta sozinho pelo relay.
"Gerar outro token" invalida o código para novos pareamentos; para cortar quem já pareou,
remova o aparelho na lista do Acesso remoto.

Para não precisar digitar o endereço em cada aparelho, preencha
`REMOTE_DEFAULT_RELAY_URL` em `src/shared/remote.ts` (ex.: `'wss://relay.seudominio.com'`)
e gere novas versões do app e do mobile.

## Backup

Com o relay pago, faça backup de `data/subscriptions.json`: é onde estão os códigos,
e sem ele quem pagou fica sem acesso.

O outro é o `data/hosts.json`. Se for perdido, o próximo registro de cada computador
recria a entrada (os códigos continuam os mesmos).

## Equipe (`/team`)

O mesmo relay também serve para a **sessão ao vivo em equipe**: cada OsvaCode abre `/team`, se
apresenta com o código pessoal e a chave pública, diz de quais colegas quer saber (`watch`) e
manda a cada um um recado cifrado (`nacl.box`) dizendo em que projeto está e se está servindo o
projeto para o time. O relay só entrega: não abre os recados, não sabe o projeto de ninguém e
não guarda nada em disco (os recados somem quando o remetente desconecta). Código em `team.js`.

## Sessão compartilhada só leitura (`/watch`)

Um colega pode **assistir** a uma conversa de outro, sem poder mexer em nada. Quem compartilha
abre uma sala (`open`); o id dela vai só no aviso de presença cifrado para os colegas escolhidos.
O espectador entra (`join`) e o relay avisa o host, que manda um quadro cifrado (`nacl.box` com a
chave guardada e confirmada daquele colega) para cada espectador (`to` → `frame`). O espectador só
pode mandar recados pequenos (`up`, até 1 KB); o host pode derrubar um espectador (`kick`).

Limites: 8 espectadores por sala, 5 salas por IP, quadro de até 256 KB, 40 quadros/s do host e
5/s do espectador, espectador com mais de 1 MB na fila é desconectado. O relay não abre nada nem
guarda nada em disco. Código em `watch.js`.

Atualizar uma VPS que já roda o relay: copie `server.js`, `billing.js`, `team.js` e `watch.js` e reinicie o
serviço (`sudo systemctl restart osvacode-relay`). Não há dependência nova.
