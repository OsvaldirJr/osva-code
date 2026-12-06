# OsvaCode

Aplicativo desktop (macOS e Windows) para conversar com o **seu modelo de IA próprio** e com outros modelos,
com suporte a **servidores MCP** (ferramentas/plugins), **terminal integrado** e **respostas humanizadas**.

📚 **[Documentação completa na Wiki](https://github.com/OsvaldirJr/osva-code/wiki)** — instalação,
configuração de modelos locais e em nuvem, guias de uso, atalhos e solução de problemas. As páginas
ficam versionadas em [`docs/wiki/`](docs/wiki/Home.md).

## Funcionalidades

- 🧠 **Múltiplos modelos** — qualquer provedor compatível com a API da OpenAI: Ollama, LM Studio,
  vLLM, OpenRouter, OpenAI, etc. Troque de modelo pelo seletor do campo de mensagem ou pelo
  rodapé do menu. A bolinha ao lado do campo mostra o uso de tokens da conversa.
- 🗂️ **Menu lateral** — Nova conversa, Pesquisa, Automatização e Design. O menu pode ser
  minimizado para uma faixa de ícones. Não há mais abas: toda conversa nova pede uma pasta
  e as conversas da mesma pasta ficam juntas. Uma conversa com Claude, Cursor, Copilot,
  Gemini ou OpenCode guarda a sessão do agente e continua de onde parou. Uma conversa do Shell reabre
  o terminal dela.
- 🪟 **Modo dividido** — o botão ao lado do campo de mensagem (ou `⌘\`) abre outra sessão à
  direita, com o próprio histórico, modelo, esforço e geração: as duas rodam ao mesmo tempo. Cada
  painel mostra um selo (Pronto, Rodando, Aguardando aprovação, Concluído, Erro); `⌘⇧\` troca os
  lados. Em painéis estreitos as abas e o campo de mensagem se ajustam.
- 📁 **Painel** — o botão **Painel** abre o card na esquerda e recolhe o menu de conversas.
  A primeira aba é **Documentos**. A borda entre o painel e o chat pode ser arrastada, e a
  largura fica gravada. Dentro do card ficam Documentos, VS Code, a pasta de trabalho e o
  Terminal.
- 📝 **Documentos** — a árvore da pasta expande e recolhe no lugar. O arquivo abre dentro do
  aplicativo, no editor do VS Code (Monaco), com o tema escuro e as cores da linguagem.
  Dá para editar e gravar com **Salvar** ou Ctrl+S. Imagem continua imagem. Arquivo maior
  que 2 MB abre só o começo, somente para leitura.
- 🤝 **Agentes no chat** — Claude, Cursor, Copilot, Gemini e OpenCode aparecem na lista de modelos e
  respondem no próprio chat, com streaming, cartões de ferramenta e pedidos de permissão.
  O CLI precisa estar instalado. No modo anônimo, se faltar o login,
  o app abre primeiro no terminal do agente; depois é só clicar em **Ir para o chat**.
- 🖥️ **Terminal integrado** — o Shell roda no lugar do chat; Claude Code e Copilot continuam
  disponíveis como terminal em Painel → Terminal. No Windows
  o processo sobe por ConPTY (`node-pty`); no macOS e no Linux, pelo ponte Python. A sessão
  fica presa à conversa.
- 📊 **Rodapé** — faixa na largura da janela. À esquerda, o estado dos modelos de terminal:
  Claude, Cursor, Copilot, Gemini e OpenCode. Cada um mostra **em uso**, **sem uso** ou **não instalado**.
  Com login, o Claude mostra o uso do plano (sessão e semana), atualizado a cada minuto e
  depois de cada resposta. Os outros CLIs não informam esse número.
- 📎 **Anexos** — o botão **+** envia imagem, arquivo ou pasta. Imagens vão para modelos que
  enxergam; arquivos e pastas entram como texto, com limite de tamanho. Segredos (`.env`, chaves)
  são listados sem o conteúdo.
- ⚡ **Automatização** — lista de automações com interruptor de ativa/inativa. Gatilhos manuais,
  agendados (a cada hora, todo dia, dias úteis, toda semana, todo mês) e por ferramenta
  (GitHub, Slack, Microsoft Teams, Sentry, Linear, Webhook e PagerDuty). Cada ferramenta ganha
  uma URL local (`http://127.0.0.1:47321/hooks/…`) para colar no webhook. O OsvaCode precisa
  estar aberto, e a ferramenta só alcança o endereço se conseguir chegar neste computador.
  **Compartilhar** no editor copia um código (`osvacode-automation:…`), o JSON ou salva um
  `.osvacode.json`; só vão nome, instruções, tipo e gatilhos, e chaves, tokens e caminhos pessoais
  nas instruções viram `<REMOVIDO>` ou `~`. **Importar** na lista aceita código, JSON ou arquivo e
  cria a automatização desligada, com ids e URLs de webhook novas.
- 🎨 **Design** — área de canvas abaixo de Automatização. O modelo desenha apresentação, tela,
  interface a partir do código, sistema de design ou motion com a ferramenta `design_canvas`.
  Dá para baixar o quadro em PNG.
- 🧩 **Artefatos** — quando o modelo entrega uma página, protótipo ou SVG (bloco
  ` ```html artifact id="…" `), o painel lateral abre sozinho com **Preview**, **Código** e
  **Dividido**. O HTML roda num `iframe` com sandbox, sem acesso ao app. Cada alteração vira uma
  versão (v1, v2, …) e dá para voltar ou restaurar uma anterior. Com **Pelo chat** ligado, a
  próxima mensagem altera o artefato aberto. Dá para editar o código ou clicar em **Visual** para
  mudar texto, cor e tamanho direto na página. Copiar, baixar o `.html` ou salvar numa pasta do
  projeto ficam na barra do painel.
- 🖌️ **Canva** — em Configurações → MCP, **Conectar Canva** adiciona o servidor oficial
  (`npx -y mcp-remote@latest https://mcp.canva.com/mcp`); o login abre no navegador. O modelo
  cria e edita apresentações, documentos e posts no Canva, e o design aparece no painel de
  Artefatos com miniatura, link para abrir no Canva e exportação em PDF, PNG, JPG ou PPTX.
  Vale para os modelos do app; Claude, Cursor e os outros CLIs usam os MCPs deles.
- 📱 **Acesso remoto (app do celular)** — em Configurações → Acesso remoto, **Parear celular**
  mostra um QR de uso único (vale 2 minutos). O app OsvaCode do celular (pasta `mobile/`, em
  React Native/Expo) lê o QR e passa a mostrar as conversas abertas neste computador ao vivo:
  dá para mandar mensagem, parar a geração e aprovar ou negar ferramentas. A aba Terminal abre um
  shell **neste computador** (ou se anexa aos terminais já abertos aqui), com Ctrl+C, Tab, setas e
  Clear. Funciona na mesma Wi‑Fi ou, com o túnel ligado, de fora. Todo o tráfego vai cifrado de
  ponta a ponta (NaCl secretbox, chave por dispositivo); o interruptor pausa tudo com um clique e
  **Revogar** remove um aparelho na hora. Veja `mobile/README.md` para rodar o app.
- 🧰 **Mini Apps** — ferramentas pequenas (conversores, geradores de mock, visualizadores de log…) que
  rodam dentro do app, 100% locais. Peça "crie um mini app de …" no chat e clique em **Mini App** no
  painel do artefato para salvar na galeria. Cada app roda isolado e pode ser exportado como `.osvaapp`
  e importado em outro OsvaCode. Veja [Mini Apps](#mini-apps).
- 🎮 **Jogos** — a aba **Jogo** do painel lateral roda jogos web numa view isolada, com WebGL e
  WebAudio acelerados. Ela acha servidores de dev no `localhost` e arquivos HTML da pasta, serve os
  arquivos por um servidor local que recarrega ao salvar e traz recarregar (F5), pausar, mudo,
  proporções, tela cheia no painel, contador de FPS e um mini-console que manda os erros para a IA
  corrigir.
- 📲 **Emuladores e simuladores** — se a máquina tiver o Android SDK ou o Xcode com dispositivos
  criados, aparece um botão de celular na barra do chat. Ele lista os emuladores Android e os
  simuladores iOS, liga com um clique (mostra **Iniciando…** e depois **Ativo**) e copia o comando
  para rodar o projeto naquele dispositivo. Os dispositivos sobem soltos: fechar o OsvaCode não os
  derruba. Sem SDK nem Xcode, o botão não aparece.
- ⌘ **Comandos /** — no campo de mensagem, `/` abre ações e skills do projeto (por exemplo
  `/revisar` e `/explicar`).
- 🔌 **MCP e plugins** — adicione servidores MCP nas Configurações; as ferramentas deles ficam
  disponíveis para o modelo automaticamente.
- 💬 **Retorno humanizado**:
  - streaming palavra a palavra;
  - cada chamada de ferramenta aparece como um cartão explicando, em linguagem simples,
    o que o modelo está fazendo e o resultado;
  - botão **💡 Simplificar** em cada resposta, que a reescreve para leitores não técnicos;
  - erros traduzidos para mensagens claras ("o servidor do modelo não está rodando" em vez de
    `ECONNREFUSED`).

## Como rodar

```bash
npm install
npm run dev        # desenvolvimento (recarrega ao salvar)
npm run build      # build de produção
npm run package    # gera o app .dmg/.app para macOS
```

No Windows, `npm run dev` usa o terminal do sistema para o Claude e o Copilot. O instalador
gerado por `npm run package` continua sendo o do macOS.

O CI empacota os instaladores (`.dmg` do macOS, `.exe` do Windows e `.AppImage` do Linux) em todo
push na `main` e os deixa como artefato da execução; em tag `vX.Y.Z` eles vão para um release.

## Mini Apps

Ficam em `~/.osvacode/mini-apps/<id>/` (a variável `OSVACODE_HOME` troca a pasta base). Os dados que
cada app grava ficam à parte, em `~/.osvacode/mini-apps-data/<id>.json`, e **não** vão no pacote
exportado.

```
meu-app/
├── manifest.json
├── index.html        # entrada; JS, CSS e imagens podem ficar em outros arquivos da pasta
└── icon.png          # opcional
```

```json
{
  "manifestVersion": 1,
  "id": "conversor-json-yaml",
  "name": "Conversor JSON → YAML",
  "description": "Cola um JSON e copia o YAML.",
  "version": "1.0.0",
  "author": "Seu nome",
  "icon": "🔁",
  "entry": "index.html",
  "permissions": ["storage", "clipboard"]
}
```

- `id`: minúsculas, números e hífen. É o nome da pasta e o endereço do app (`osva-app://<id>/`).
- `icon`: um emoji ou o caminho de uma imagem do pacote.
- `permissions`: `storage` (dados locais, sempre liberado), `clipboard` (área de transferência),
  `project` (lê a pasta da conversa aberta) e `network` (internet). Sem `network`, a política de
  conteúdo bloqueia qualquer requisição para fora.

**Execução.** O app abre num `iframe` com sandbox e origem própria: não enxerga o DOM, os estilos nem
a API do OsvaCode. Erros aparecem numa faixa acima do app, e se ele travar (um loop infinito, por
exemplo) o OsvaCode avisa e oferece recarregar, sem travar o resto da janela.

**API (`window.osva`).** O `localStorage` funciona como num site comum e os dados sobrevivem ao
reiniciar (até 5 MB por app). Além disso:

| Função | Permissão |
| ------ | --------- |
| `osva.storage.get(chave, padrão)` / `set(chave, valor)` / `remove` / `keys` / `clear` (JSON) | `storage` |
| `await osva.clipboard.readText()` / `writeText(texto)` (também `navigator.clipboard`) | `clipboard` |
| `await osva.project.info()` → `{ name, path }` ou `null` | `project` |
| `await osva.project.list()` / `readFile(caminho)` | `project` |
| `osva.manifest` | — |

IndexedDB e cookies não ficam disponíveis no sandbox; use `localStorage` ou `osva.storage`.

**Compartilhar.** Na galeria, o botão de download exporta um `.osvaapp` (um zip da pasta do app).
Para instalar em outro computador use **Importar arquivo** (`.osvaapp` ou `.zip`), **Importar de URL**
(link https direto para o pacote; um zip do GitHub com uma pasta na raiz também serve) ou
**Registrar pasta** (uma pasta local com `manifest.json`). Antes de instalar, o OsvaCode mostra o
nome, a versão e as permissões pedidas. Reimportar um app com o mesmo `id` substitui os arquivos e
mantém os dados.

## Servindo o seu modelo próprio

O caminho mais simples é o [Ollama](https://ollama.com):

1. Instale o Ollama (`brew install ollama`) e deixe-o rodando (`ollama serve`).
2. Importe seus pesos:
   - **GGUF**: crie um arquivo `Modelfile` com `FROM ./meu-modelo.gguf` e rode
     `ollama create meu-modelo -f Modelfile`.
   - **Pesos HuggingFace/PyTorch**: converta para GGUF com o script `convert_hf_to_gguf.py`
     do [llama.cpp](https://github.com/ggerganov/llama.cpp) e importe como acima.
3. No OsvaCode, abra **Configurações → Modelos**: o provedor padrão já aponta para
   `http://localhost:11434/v1`. Clique em **Buscar modelos disponíveis** e selecione o seu.

> Alternativas: LM Studio (interface gráfica) ou vLLM (produção/GPU) — ambos expõem a mesma
> API compatível com OpenAI; basta cadastrar a URL deles como um novo provedor.

## Usando o OpenCode

O OpenCode entra como os outros agentes: escolha **OpenCode** na lista de modelos. O app
roda `opencode acp` na pasta da conversa e mostra a resposta no chat, com cartões de
ferramenta e pedidos de permissão.

1. Instale o CLI (`npm i -g opencode-ai`). O app também acha o binário em `~/.opencode/bin`.
2. Faça o login de um provedor com `opencode auth login`. Se faltar, o app abre o terminal
   do OpenCode com esse comando.

## Adicionando servidores MCP

Em **Configurações → MCP e plugins**, informe o comando que inicia o servidor. Exemplos:

| Servidor        | Comando | Argumentos |
| --------------- | ------- | ---------- |
| Sistema de arquivos | `npx`   | `-y @modelcontextprotocol/server-filesystem /Users/voce` |
| Fetch (web)     | `uvx`   | `mcp-server-fetch` |
| Memória         | `npx`   | `-y @modelcontextprotocol/server-memory` |

Marque **Habilitado** e salve — o app conecta na hora e mostra as ferramentas encontradas.

> ⚠️ Para o modelo conseguir *usar* as ferramentas, ele precisa suportar *function calling*
> (tool use). No Ollama, modelos como `llama3.1`, `qwen2.5` e derivados suportam.

## Diário de bordo

### 29/11/2026 — dez sessões num domingo

Dois commits na branch `feat/agentes-no-chat` e o resto ainda em andamento:

- **Tudo vira conversa com pasta** — saem as abas Chat, DevMode e OpenCode. Toda conversa nova
  pede uma pasta e a lista fica agrupada por pasta. O OpenCode passa a rodar como os outros
  agentes, via `opencode acp`, e o antigo `opencode serve` foi removido (cerca de 1.400 linhas a menos).
- **Fluxos viram orquestrações** — o nome muda em todo o app.
- **Orquestrações mais espertas** — blocos de **decisão** ligados a uma API de decisões
  (TypeSafe/Jev e Gemini Decisions), com perguntas de sim/não, escolha ou nota. O card avisa
  quando falta API, chave ou rota antes de rodar.
- **Bots do OpenBot** — integração com o servidor do OpenBot (local ou remoto): lista de Bots,
  conversas e mensagens pela API v2, com aba própria nas Configurações.
- **Subagentes** — o app lê os agentes do Claude Code e do Cursor (`.claude/agents`,
  `.cursor/agents`) da máquina e do projeto.
- **Modelo e esforço por conversa** — dá para escolher o modelo e o nível de esforço do CLI
  (Claude, Cursor…) em cada conversa.
- **Uso mais visível** — a bolinha de uso abre um painel com tokens de entrada, saída, janela
  de contexto e o uso do plano do agente, com botão para compactar a conversa.
- **Pesquisa de conversas** — campo "Pesquisar conversas…" acima da lista.
- **Configurações com abas laterais**, indicador de conversão nos cards e limpeza das seleções
  antigas do chat.

### 03/12 à noite e 04/12/2026 — da versão 0.1.0 à 0.6.0

- **Automatizações compartilháveis** — exportar como código, JSON ou `.osvacode.json` (sem
  segredos nem caminhos pessoais) e importar em outro OsvaCode.
- **Instaladores no CI** — todo push na `main` gera `.dmg`, `.exe` e `.AppImage` como artefato.
- **Artefatos** — painel com Preview, Código e Dividido, versões, edição pelo chat, pelo código ou
  visual, e integração com o Canva pelo MCP oficial.
- **Modo dividido** — duas sessões lado a lado, cada uma com a própria geração; ajustes para
  painéis estreitos.
- **Correção do chat com o Claude** — usa o binário mais novo do `PATH` e só passa
  `--append-system-prompt-file` quando o CLI aceita a opção.
- **Mini Apps** — ferramentas pequenas que rodam isoladas, guardam os próprios dados e viajam num
  `.osvaapp`.
- **Acesso remoto** — app do celular (`mobile/`) acompanha as sessões, aprova ferramentas e abre
  shells no computador, com tráfego cifrado de ponta a ponta.
- **Painel de jogos** — roda e depura jogos web com pausa, FPS e console.
- **Emuladores e simuladores** — Android e iOS ligam direto pela barra do chat (versão 0.6.0). De
  quebra, uma regra CSS sem `}` que escondia os estilos de Mini Apps e do painel de jogos foi corrigida.

## Arquitetura

```
src/
├── main/            # processo principal do Electron (Node)
│   ├── index.ts     # janela, IPC, ciclo de vida
│   ├── chat.ts      # loop de agente: streaming, ferramentas e design_canvas
│   ├── mcp.ts       # conexão com servidores MCP (SDK oficial, stdio)
│   ├── automationHooks.ts # webhooks locais das automações
│   ├── cliAgents.ts # agentes de CLI no chat (Claude, Cursor, Copilot, Gemini, OpenCode)
│   ├── artifacts.ts # salvar artefatos no projeto e designs do Canva
│   ├── miniApps.ts  # instalação, importação e exportação dos Mini Apps
│   ├── miniAppSdk.ts # API window.osva injetada nos Mini Apps
│   ├── remoteHost.ts # servidor do acesso remoto (pareamento, espelho das conversas, shells)
│   ├── remoteStore.ts # aparelhos pareados e o interruptor do acesso remoto
│   ├── gamePreview.ts # servidor local e view isolada do painel de jogos
│   ├── devices.ts   # emuladores Android e simuladores iOS
│   ├── flows.ts     # execução das orquestrações
│   ├── decisions.ts # cliente das APIs de decisão
│   ├── openbot.ts   # cliente do servidor do OpenBot
│   ├── subagents.ts # leitura dos subagentes do Claude Code e do Cursor
│   ├── terminal.ts  # terminal integrado (Claude, Copilot, Shell) e estado do rodapé
│   ├── workspaceActions.ts # lista, leitura e gravação dos documentos da pasta
│   ├── attach.ts    # leitura de imagem, arquivo e pasta anexados
│   ├── slashCommands.ts # expansão dos comandos /
│   ├── humanizer.ts # traduz eventos técnicos para linguagem simples
│   └── config.ts    # settings.json em userData
├── preload/         # ponte segura (contextBridge) entre main e renderer
├── renderer/        # interface React (chat, painel, documentos, automações, design)
└── shared/          # tipos compartilhados, inclusive o documento do canvas
mobile/              # app do celular (React Native/Expo) do acesso remoto
```

As configurações ficam em `settings.json` na pasta de dados do Electron: no macOS,
`~/Library/Application Support/osvacode/`; no Windows, `%APPDATA%\osvacode\`.
