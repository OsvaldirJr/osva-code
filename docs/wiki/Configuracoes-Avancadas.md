# Configurações avançadas

## Variáveis de ambiente

Defina antes de abrir o app (no terminal, antes de `npm run dev`, ou no perfil do shell).

| Variável | Para que serve | Padrão |
| --- | --- | --- |
| `OSVACODE_HOME` | Pasta base dos Mini Apps e dos dados deles | `~/.osvacode` |
| `OSVACODE_OPENWEBUI_URL` | Servidor Open WebUI padrão da tela de entrada | servidor do projeto |
| `OSVACODE_PLUGINS_URL` | Servidor do catálogo de plugins | (vazio) |
| `ANDROID_HOME` / `ANDROID_SDK_ROOT` | Onde procurar o Android SDK (emuladores) | locais padrão do SDK |
| `DEVELOPER_DIR` | Qual Xcode usar para os simuladores iOS | o do `xcode-select` |
| `PATH` | Onde o app procura `claude`, `cursor-agent`, `copilot`, `gemini`, `opencode`, `npx`, `uvx` | — |

Exemplo:

```bash
OSVACODE_HOME=~/dados/osvacode npm run dev
```

> **macOS:** apps abertos pelo Finder ou pelo Dock não herdam o `PATH` do seu shell. O OsvaCode
> procura os CLIs nos locais mais comuns, mas se um agente aparecer como **não instalado** mesmo
> instalado, informe o caminho completo em **Configurações → Terminal**.

## Onde ficam os dados

| O quê | Onde |
| --- | --- |
| Configurações (provedores, chaves, MCP, automações…) | `settings.json` na pasta de dados do app |
| Sessão de login | `session.json` na pasta de dados |
| Aparelhos pareados (acesso remoto) | `remote.json` na pasta de dados |
| Conversas | armazenamento local da interface (*Local Storage*) na pasta de dados |
| Mini Apps | `~/.osvacode/mini-apps/<id>/` e `~/.osvacode/mini-apps-data/<id>.json` |
| Instruções, skills e memória de um projeto | `<pasta do projeto>/.osvacode/` |

Pasta de dados do app:

| Sistema | Caminho |
| --- | --- |
| macOS | `~/Library/Application Support/osvacode/` |
| Windows | `%APPDATA%\osvacode\` |
| Linux | `~/.config/osvacode/` |

**Backup:** copie a pasta de dados inteira com o app fechado. **Começar do zero:** feche o app e
apague (ou renomeie) `settings.json`; os padrões voltam na próxima abertura.

## Diretório de projetos

Não há um diretório de projetos fixo: **cada conversa escolhe a sua pasta** ao ser criada, e as
conversas da mesma pasta ficam agrupadas no menu. O agente, o terminal e o painel Documentos
trabalham dentro dessa pasta.

Na primeira mensagem, o app cria `.osvacode/` na pasta (sem sobrescrever nada que já exista):

```
.osvacode/
├── instructions.md   # instruções do projeto, enviadas em toda conversa
├── estrutura.md      # mapa das pastas, regenerado pelo app
├── notas.md          # memória que o próprio modelo mantém
├── skills/           # blocos de instruções reutilizáveis
└── actions/          # comandos / do projeto (ex.: /revisar)
```

Adicione `.osvacode/notas.md` ao `.gitignore` se não quiser versionar a memória do modelo.

## Permissões de execução

### Ferramentas MCP

Quando o modelo quer usar uma ferramenta, o chat mostra um pedido de permissão com o que vai ser
feito, com os botões **✔ Permitir** (só desta vez), **✔✔ Sempre permitir** e **✕ Negar**. As
permissões permanentes aparecem em **Configurações → MCP e plugins → Permissões sempre concedidas**;
clique em **Revogar** para voltar a pedir confirmação. Elas ficam gravadas em `settings.json`, em
`toolPermissions`.

### Agentes de CLI

Claude, Cursor e os outros pedem permissão no chat do mesmo jeito, mas as regras ficam no próprio
CLI (por exemplo, `.claude/settings.json` do projeto). O OsvaCode só mostra o pedido e repassa a
sua resposta.

### Servidores MCP

Em **Configurações → MCP e plugins**, cada servidor tem **Nome**, **Comando**, **Argumentos
(separados por espaço)** e o interruptor **Habilitado**; o app conecta ao salvar e mostra as
ferramentas encontradas. Variáveis de ambiente do servidor podem ser postas em `env` no
`settings.json`. Um servidor MCP é um programa rodando com as **suas** permissões de
usuário: só adicione servidores em que você confia.

| Servidor | Comando | Argumentos |
| --- | --- | --- |
| Sistema de arquivos | `npx` | `-y @modelcontextprotocol/server-filesystem /Users/voce/projetos` |
| Fetch (web) | `uvx` | `mcp-server-fetch` |
| Memória | `npx` | `-y @modelcontextprotocol/server-memory` |

**Conectar Canva** adiciona o servidor oficial do Canva; o login abre no navegador.

### Webhooks e acesso remoto

- Os webhooks das automações escutam só em `127.0.0.1` (porta `47321`, ou a próxima livre até
  `47331`). Ninguém de fora alcança, a menos que você abra o **túnel público** na automação.
- O acesso remoto usa um QR de uso único (vale 2 minutos), tráfego cifrado por aparelho e um
  interruptor que pausa tudo. **Revogar** remove um aparelho na hora.
