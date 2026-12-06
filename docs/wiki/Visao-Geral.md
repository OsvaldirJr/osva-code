# Visão geral

O OsvaCode junta, numa só janela, o chat com modelos de IA, a pasta do seu projeto, um terminal e
ferramentas extras (automações, design, artefatos, Mini Apps). Ele foi pensado para quem quer usar
**o próprio modelo** (rodando na máquina ou num servidor) sem abrir mão dos modelos comerciais e dos
agentes de linha de comando.

## Principais recursos

- **Qualquer provedor compatível com a API da OpenAI** — Ollama, LM Studio, vLLM, llama.cpp
  (`llama-server`), OpenRouter, OpenAI, Google Gemini e outros. Veja [Modelos locais](Modelos-Locais)
  e [Modelos em nuvem](Modelos-em-Nuvem).
- **Agentes de CLI no chat** — Claude, Cursor, Copilot, Gemini e OpenCode aparecem na lista de
  modelos e respondem no próprio chat, com streaming, cartões de ferramenta e pedidos de permissão.
- **Conversas por pasta** — toda conversa nova pede uma pasta de trabalho; as conversas da mesma
  pasta ficam agrupadas e o modelo recebe o contexto daquele projeto.
- **Painel lateral** — Documentos (editor Monaco), VS Code, a pasta de trabalho, Terminal,
  Artefatos e Jogo.
- **Modo dividido** — duas sessões lado a lado, cada uma com o seu modelo e a sua geração.
- **Servidores MCP** — ferramentas extras para o modelo (sistema de arquivos, web, memória, Canva…).
- **Automações** — tarefas com gatilho manual, agendado ou por webhook (GitHub, Slack, Sentry…).
- **Orquestrações e equipes** — vários modelos colaborando ou escolhidos conforme o pedido.
- **Acesso remoto** — app de celular que acompanha as conversas e abre um shell no computador, com
  tráfego cifrado de ponta a ponta.
- **Retorno humanizado** — cada chamada de ferramenta vira um cartão explicado em linguagem simples,
  erros técnicos viram mensagens claras e o botão **💡 Simplificar** reescreve a resposta para quem
  não é técnico.

## Arquitetura básica

```
┌───────────────────────── OsvaCode (Electron) ─────────────────────────┐
│                                                                       │
│  renderer (React)          preload               main (Node)          │
│  chat, painel,   ◄──IPC──► contextBridge ◄──IPC──► chat.ts ─────────► provedor OpenAI-compatível
│  configurações                                    cliAgents.ts ─────► claude / cursor / copilot / gemini / opencode
│                                                   mcp.ts ───────────► servidores MCP (stdio)
│                                                   terminal.ts ──────► shell (node-pty / ponte Python)
│                                                   automationHooks.ts ◄ webhooks em 127.0.0.1:47321
│                                                   remoteHost.ts ◄───► app do celular (cifrado)
└───────────────────────────────────────────────────────────────────────┘
```

- **`src/main/`** — processo principal (Node): janela, IPC, loop do agente, MCP, terminal,
  automações, acesso remoto e leitura/gravação de configurações.
- **`src/preload/`** — ponte segura entre o processo principal e a interface.
- **`src/renderer/`** — a interface em React.
- **`src/shared/`** — tipos e utilitários usados pelos dois lados.
- **`mobile/`** — app do celular (React Native/Expo) do acesso remoto.

O mapa completo dos arquivos está na seção *Arquitetura* do
[README](https://github.com/OsvaldirJr/osva-code#arquitetura).

## Como uma mensagem é respondida

1. Você escreve no campo de mensagem e envia.
2. O app monta o histórico com o **prompt de sistema**, as instruções do projeto
   (`.osvacode/instructions.md`), as skills e a memória do projeto.
3. A requisição vai para o provedor escolhido (`/chat/completions`, com streaming) junto com a lista
   de ferramentas dos servidores MCP habilitados.
4. Se o modelo pedir uma ferramenta, o app pede a sua permissão (ou usa a permissão permanente), roda
   a ferramenta e devolve o resultado ao modelo.
5. A resposta aparece palavra por palavra; o uso de tokens fica na bolinha ao lado do campo.

Com um agente de CLI (Claude, Cursor…), o passo 3 é trocado pelo próprio CLI rodando na pasta da
conversa; o app só mostra o que ele faz.
