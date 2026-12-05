# Modelos em nuvem

Há dois jeitos de usar modelos comerciais no OsvaCode:

1. **Provedor por API** — você cadastra a URL e a chave em **Configurações → Modelos**, como um
   provedor local. O app conversa direto com a API.
2. **Agente de CLI** — o app usa o CLI oficial (Claude Code, Cursor, Copilot, Gemini CLI, OpenCode)
   já instalado e logado no seu computador. A conta e a cobrança são as do CLI.

## Provedores por API

Em **Configurações → Modelos → Adicionar provedor**, preencha:

| Provedor | URL base | Modelo (exemplo) | Onde pegar a chave |
| --- | --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o` | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| Anthropic | `https://api.anthropic.com/v1/` | `claude-sonnet-4-5` | [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | `gemini-2.5-flash` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| OpenRouter | `https://openrouter.ai/api/v1` | `anthropic/claude-sonnet-4.5` | [openrouter.ai/keys](https://openrouter.ai/keys) |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | [console.groq.com/keys](https://console.groq.com/keys) |

- Depois de colar a chave, use **Buscar modelos disponíveis** para listar o que a sua conta libera.
- Para o Google há um atalho: **Adicionar Gemini Pro + Flash (Google)** cria os dois provedores de
  uma vez; só falta colar a chave.
- A Anthropic é usada pela [camada de compatibilidade com a OpenAI](https://docs.anthropic.com/en/api/openai-sdk)
  dela. Para usar todos os recursos do Claude, prefira o agente de CLI **Claude** (abaixo).

### Gerenciar vários provedores (perfis)

Cada provedor é um cartão na aba **Modelos**. Você pode ter quantos quiser — por exemplo, o mesmo
OpenRouter com dois modelos diferentes, ou um provedor "trabalho" e outro "pessoal" com chaves
diferentes.

- **Usar este modelo** define o modelo padrão das conversas novas.
- O **seletor de modelo** no campo de mensagem troca o modelo **só daquela conversa**.
- **Remover** apaga o cartão.
- As orquestrações (aba **Orquestração**) aparecem na mesma lista: dá para escolher uma orquestração
  inteira no lugar de um modelo.

> 🔐 As chaves ficam em `settings.json`, na pasta de dados do app, em texto puro. Não compartilhe esse
> arquivo. Veja [Configurações avançadas](Configuracoes-Avancadas#onde-ficam-os-dados).

## Agentes de CLI

Claude, Cursor, Copilot, Gemini e OpenCode aparecem na lista de modelos assim que o CLI está
instalado. Eles respondem no chat, com streaming, cartões de ferramenta e pedidos de permissão, e
continuam a sessão de onde pararam quando você reabre a conversa.

| Agente | Instalação | Login |
| --- | --- | --- |
| Claude | `npm i -g @anthropic-ai/claude-code` | `claude auth login` |
| Cursor | [cursor.com/cli](https://cursor.com/cli) | `cursor-agent login` |
| Copilot | `npm i -g @github/copilot` (ou `gh copilot`) | `copilot` e depois `/login` |
| Gemini | `npm i -g @google/gemini-cli` | `gemini` e faça o login |
| OpenCode | `npm i -g opencode-ai` | `opencode auth login` |

Se faltar o login, o app avisa e oferece **Fazer login**, que abre o terminal do agente. Depois de
logar, clique em **Ir para o chat**.

O rodapé mostra o estado de cada agente: **em uso**, **sem uso** ou **não instalado**.

### OpenCode

O OpenCode roda via `opencode acp` na pasta da conversa. O app também acha o binário em
`~/.opencode/bin`. O OpenCode tem os próprios provedores: configure-os com `opencode auth login`.

### Comandos personalizados

Em **Configurações → Terminal** dá para trocar o comando do Claude e do Copilot (por exemplo, um
caminho absoluto ou um wrapper) e o shell padrão. Em branco, o app detecta sozinho.

Próximo passo: [Parâmetros de execução](Parametros-de-Execucao).
