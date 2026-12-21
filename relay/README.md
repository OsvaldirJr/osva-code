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
# copie server.js, team.js, watch.js, package.json e favicon.ico desta pasta para /opt/osvacode-relay (scp, git, etc.)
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
COPY package.json server.js favicon.ico ./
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

Só o `data/hosts.json` importa. Se for perdido, o próximo registro de cada computador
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

Atualizar uma VPS que já roda o relay: copie `server.js`, `team.js` e `watch.js` e reinicie o
serviço (`sudo systemctl restart osvacode-relay`). Não há dependência nova.
