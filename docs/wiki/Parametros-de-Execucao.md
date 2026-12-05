# Parâmetros de execução

Esta página explica o que controla o comportamento do modelo no OsvaCode e onde ajustar cada coisa.

## Prompt de sistema

**Configurações → Comportamento.** O texto dessa caixa acompanha **toda** conversa com um provedor
por API. É aqui que você define o tom "humanizado" das respostas. O padrão é:

> Você é um assistente prestativo que responde sempre em português claro e acessível. Prefira
> explicações simples; quando usar termos técnicos, explique-os em uma frase. Quando usar
> ferramentas, avise o usuário do que está fazendo em linguagem simples.

![Configurações → Comportamento](images/configuracoes-comportamento.png)

Exemplos de ajuste:

```
Você é um engenheiro sênior de TypeScript. Responda em português, direto ao ponto,
com trechos de código completos. Antes de alterar um arquivo, explique o plano em até 3 linhas.
```

Além do prompt de sistema, o app envia em cada conversa o que estiver na pasta `.osvacode/` do
projeto (instruções, skills e memória). Veja
[Fluxo de trabalho com IA](Fluxo-de-Trabalho-com-IA#instruções-e-memória-do-projeto).

## Temperatura e limite de tokens

O OsvaCode **não envia** `temperature` nem `max_tokens`: vale o padrão do servidor do modelo. Para
mudar, ajuste no próprio provedor:

| Provedor | Como mudar |
| --- | --- |
| Ollama | Crie uma variante com `PARAMETER temperature 0.2` e `PARAMETER num_predict 2048` no `Modelfile` e rode `ollama create`. |
| llama.cpp | Use `--temp 0.2` e `-n 2048` no `llama-server`. |
| LM Studio | Ajuste na aba de configurações do modelo carregado. |
| vLLM | Use `--generation-config` ou um `generation_config.json` no modelo. |
| APIs em nuvem | Usam o padrão de cada API. Peça respostas mais curtas no prompt de sistema. |

> Quer esses campos na interface? Abra uma issue — é uma boa primeira contribuição
> (`src/shared/types.ts` → `ProviderConfig` e `src/main/chat.ts` → `request`).

## Esforço (agentes de CLI)

Para o agente **Claude**, o campo de mensagem mostra um seletor de **esforço**: Baixo, Médio, Alto,
Muito alto e Máximo (passado ao CLI como `--effort`). Sem escolha, vale o padrão do CLI. O esforço é
guardado **por conversa**, assim como o modelo.

## Seleção de contexto

O que entra no contexto de cada mensagem:

1. Prompt de sistema.
2. Instruções, skills e memória do projeto (`.osvacode/`).
3. O histórico da conversa.
4. **Anexos** — botão **+**: imagens (só para modelos com visão), arquivos e pastas (como texto, com
   limite de tamanho). Arquivos de segredo (`.env`, chaves) entram listados **sem** o conteúdo.
5. Resultados das ferramentas MCP chamadas durante a resposta.

### Medidor de uso e compactação

A bolinha ao lado do campo de mensagem mostra a porcentagem da janela de contexto já usada
(verde até 70%, amarelo até 90%, vermelho acima). Clique nela para ver tokens de entrada, saída,
janela de contexto e o uso do plano do agente.

- **Compactar** resume a conversa e continua a partir do resumo, liberando contexto.
- **Compactar sozinho ao passar de 80%** (ligado por padrão) faz isso automaticamente.

O tamanho da janela vem do servidor: no Ollama, do `num_ctx`/`context_length` do modelo; nos agentes
de CLI, do que o próprio CLI informa. Quando o servidor não informa, a bolinha mostra `—`.

## Tempo limite

Se o modelo não mandar o primeiro pedaço da resposta em **5 minutos**, ou ficar **90 segundos** sem
mandar nada no meio da resposta, o app encerra a geração e mostra um aviso. Modelos locais grandes
carregando pela primeira vez podem chegar perto do primeiro limite.
