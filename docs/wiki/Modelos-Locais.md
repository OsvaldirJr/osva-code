# Modelos locais

O OsvaCode fala com **qualquer servidor compatível com a API da OpenAI** (`/v1/models` e
`/v1/chat/completions`). Todo provedor local é cadastrado do mesmo jeito: nome, URL base e modelo.

![Configurações → Modelos](images/configuracoes-modelos.png)

## Cadastrar um provedor

1. Abra **Configurações → Modelos**.
2. Clique em **Adicionar provedor**.
3. Preencha:
   - **Nome** — como ele aparece no seletor (ex.: `Qwen local`).
   - **URL base** — o endereço do servidor **terminando em `/v1`**.
   - **Chave de API** — deixe em branco para servidores locais.
   - **Modelo** — o nome do modelo no servidor.
4. Clique em **Buscar modelos disponíveis** para listar os modelos que o servidor oferece e escolha um.
5. Marque **Usar este modelo** e salve.

Se a busca disser *Nenhum modelo encontrado*, o servidor não está respondendo naquela URL — veja
[Solução de problemas](Solucao-de-Problemas#o-servidor-do-modelo-não-está-rodando).

## Ollama

É o provedor padrão do app.

```bash
brew install ollama
```

```bash
ollama serve
```

```bash
ollama pull qwen2.5:7b
```

| Campo | Valor |
| --- | --- |
| URL base | `http://localhost:11434/v1` |
| Chave de API | (vazio) |
| Modelo | `qwen2.5:7b` |

### Importar os seus próprios pesos

- **GGUF** — crie um `Modelfile` com `FROM ./meu-modelo.gguf` e rode
  `ollama create meu-modelo -f Modelfile`.
- **HuggingFace/PyTorch** — converta para GGUF com o `convert_hf_to_gguf.py` do
  [llama.cpp](https://github.com/ggerganov/llama.cpp) e importe como acima.

### Janela de contexto no Ollama

O OsvaCode lê o tamanho do contexto do Ollama (`num_ctx` ou o `context_length` do modelo) para mostrar
a porcentagem de uso. Para aumentar o contexto, crie uma variante do modelo:

```
FROM qwen2.5:7b
PARAMETER num_ctx 32768
```

```bash
ollama create qwen2.5-32k -f Modelfile
```

## llama.cpp (`llama-server`)

```bash
llama-server -m ./modelo.gguf --port 8080 -c 16384 --jinja
```

| Campo | Valor |
| --- | --- |
| URL base | `http://localhost:8080/v1` |
| Modelo | qualquer texto (o `llama-server` serve um modelo só) |

`--jinja` liga o template de chat do modelo, necessário para *function calling* (ferramentas MCP).

## LM Studio

Na aba **Developer**, carregue o modelo e clique em **Start Server**.

| Campo | Valor |
| --- | --- |
| URL base | `http://localhost:1234/v1` |
| Modelo | o identificador mostrado no LM Studio |

## vLLM

```bash
vllm serve Qwen/Qwen2.5-7B-Instruct --port 8000 --enable-auto-tool-choice --tool-call-parser hermes
```

| Campo | Valor |
| --- | --- |
| URL base | `http://localhost:8000/v1` (ou o IP da máquina com GPU) |
| Chave de API | o valor de `--api-key`, se você usou |
| Modelo | `Qwen/Qwen2.5-7B-Instruct` |

## Servidor em outra máquina da rede

Troque `localhost` pelo IP da máquina (ex.: `http://192.168.0.20:11434/v1`) e faça o servidor
escutar na rede — no Ollama, `OLLAMA_HOST=0.0.0.0 ollama serve`.

## Ferramentas (MCP) com modelos locais

Para o modelo **usar** ferramentas, ele precisa suportar *function calling*. No Ollama, `llama3.1`,
`qwen2.5`, `qwen3` e derivados suportam. Com um modelo que não suporta, o chat funciona, mas as
ferramentas são ignoradas.

Próximo passo: [Modelos em nuvem](Modelos-em-Nuvem).
