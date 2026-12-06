# Solução de problemas

O OsvaCode traduz os erros mais comuns para mensagens em português. Procure abaixo a mensagem que
apareceu no chat.

## Conexão com servidores locais

### "O servidor do modelo não está rodando"

Mensagem completa: *Não consegui me conectar ao provedor "…" (…). Verifique se o servidor do modelo
está rodando.* Por trás, é um `ECONNREFUSED` ou `fetch failed`.

1. Confira se o servidor está de pé:

```bash
curl http://localhost:11434/v1/models
```

2. Se não responder, inicie o servidor (`ollama serve`, **Start Server** no LM Studio,
   `llama-server …`).
3. Confira a **URL base** em Configurações → Modelos: precisa do protocolo (`http://`), da porta
   certa e terminar em `/v1`.
4. Servidor em outra máquina: ele precisa escutar na rede (`OLLAMA_HOST=0.0.0.0`) e o firewall
   precisa liberar a porta.

### "O modelo … não foi encontrado"

O servidor respondeu, mas não tem um modelo com aquele nome (erro 404 / *model not found*).

- Use **Buscar modelos disponíveis** e escolha da lista em vez de digitar.
- No Ollama, veja os instalados com `ollama list` e baixe com `ollama pull <nome>`.
- O nome precisa bater exatamente, incluindo a tag (`qwen2.5:7b`, não `qwen2.5`).

### "A chave de API … parece inválida ou está faltando"

Erro 401. Cole a chave de novo (sem espaços no começo ou no fim) e confira se ela é do mesmo
provedor da URL. Para servidores locais, deixe o campo em branco.

### CORS

O OsvaCode faz as requisições pelo processo principal (Node), não pelo navegador, então **o CORS não
bloqueia** o chat com o modelo. Se você vir erro de CORS:

- **Num artefato, Mini App ou jogo** — eles rodam isolados, como uma página web. O servidor chamado
  precisa liberar a origem (no Ollama: `OLLAMA_ORIGINS="*" ollama serve`). Mini Apps também precisam
  da permissão `network` no `manifest.json`.
- **Num proxy na frente do modelo** — o problema está no proxy; teste com `curl` direto no servidor.

### Porta ocupada

| Recurso | Porta | O que acontece |
| --- | --- | --- |
| Webhooks das automações | `47321` | Se estiver ocupada, o app tenta as próximas (até `47331`). A URL do gatilho mostra a porta em uso. |
| Acesso remoto | `47400` | Tenta as próximas 10; se todas estiverem ocupadas, mostra *Não foi possível abrir a porta do acesso remoto*. |
| Ollama | `11434` | `ollama serve` falha com *address already in use* se já houver um Ollama rodando (o app da barra de menus, por exemplo). Use o que já está rodando. |
| `npm run dev` | `5173` | O Vite escolhe outra porta sozinho. |

Para descobrir quem usa uma porta:

```bash
lsof -i :47321
```

No Windows: `netstat -ano | findstr :47321`.

### Agente aparece como "não instalado"

O app não achou o CLI no `PATH`. Rode `which claude` (ou o nome do agente) no terminal e cole o
caminho em **Configurações → Terminal**, ou abra o OsvaCode a partir do terminal para herdar o seu
`PATH`. Veja [Configurações avançadas](Configuracoes-Avancadas#variáveis-de-ambiente).

### "O … precisa de login neste computador"

Clique em **Fazer login** na mensagem de erro ou rode o login do agente num terminal (`claude auth
login`, `cursor-agent login`, `opencode auth login`…) e envie a mensagem de novo.

### O modelo ignora as ferramentas MCP

O modelo não suporta *function calling*. Troque por um que suporte (`qwen2.5`, `llama3.1`, `qwen3`
no Ollama) ou, no llama.cpp, inicie o `llama-server` com `--jinja`.

## Limites de contexto e performance em hardware local

### Quanto de memória um modelo precisa

Regra prática para modelos quantizados em Q4: **~0,6 GB por bilhão de parâmetros**, mais o contexto.

| Modelo | Memória aproximada (Q4) | Hardware típico |
| --- | --- | --- |
| 3–4B | 3 GB | Notebook com 8 GB |
| 7–8B | 5–6 GB | 16 GB de RAM ou GPU de 8 GB |
| 14B | 9–10 GB | 32 GB / Apple Silicon com 24 GB+ |
| 32B | 20 GB | 48 GB+ ou GPU de 24 GB |
| 70B | 40 GB+ | 64 GB+ unificada ou várias GPUs |

### A resposta demora para começar

- A primeira mensagem carrega o modelo na memória; as seguintes são mais rápidas. No Ollama,
  `OLLAMA_KEEP_ALIVE=1h` mantém o modelo carregado por mais tempo.
- Prompts longos (muitos anexos, `.osvacode/` grande) demoram para ser processados em CPU.
- Se passar de 5 minutos sem a primeira palavra, o app desiste. Use um modelo menor ou uma
  quantização mais leve.

### A resposta corta ou o modelo "esquece" o começo

A janela de contexto encheu. Olhe a bolinha de uso e use **Compactar**. No Ollama, o contexto padrão
é pequeno; aumente com `PARAMETER num_ctx` (veja [Modelos locais](Modelos-Locais#janela-de-contexto-no-ollama)).
Cada dobra de contexto aumenta o uso de memória.

### O computador fica lento

- Feche outros modelos (`ollama ps` mostra os carregados; `ollama stop <nome>` descarrega).
- Reduza `num_ctx`.
- Use uma quantização menor (Q4_K_M em vez de Q8).
- Evite rodar duas sessões com modelos locais diferentes ao mesmo tempo no modo dividido.

## Onde encontrar os logs

O OsvaCode escreve os logs do processo principal na **saída padrão**. Para vê-los:

| Como você roda | Onde ver |
| --- | --- |
| `npm run dev` | No próprio terminal |
| App instalado no macOS | Abra pelo terminal: `/Applications/OsvaCode.app/Contents/MacOS/OsvaCode` |
| App instalado no Windows | Abra pelo PowerShell: `& "$env:LOCALAPPDATA\Programs\OsvaCode\OsvaCode.exe"` |
| AppImage no Linux | Rode o `.AppImage` pelo terminal |

Os erros da interface ficam nas **ferramentas de desenvolvedor**: menu **View → Toggle Developer
Tools** (⌥⌘I no macOS, Ctrl+Shift+I no Windows/Linux), aba *Console*.

Outras fontes úteis:

- O console do painel **Jogo** e a faixa de erro dos **Mini Apps** mostram os erros de cada um.
- Os agentes de CLI têm logs próprios (por exemplo, `~/.claude/` para o Claude Code).
- `settings.json` na pasta de dados mostra a configuração em uso — **apague as chaves de API antes de
  anexar a uma issue**.

## Reportar um bug

Abra uma [issue](https://github.com/OsvaldirJr/osva-code/issues/new) com:

1. Versão do OsvaCode (Sobre o OsvaCode, ou `version` no `package.json`) e sistema operacional.
2. Provedor e modelo usados (Ollama `qwen2.5:7b`, Claude CLI…).
3. Passos para reproduzir.
4. A mensagem de erro do chat e o trecho relevante dos logs.
5. Print ou GIF, se for visual.

Não cole chaves de API, tokens nem o conteúdo de `.env`.
