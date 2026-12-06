# Fluxo de trabalho com IA

Um roteiro do dia a dia: abrir um projeto, dar contexto ao modelo, pedir mudanças e conferir o
resultado sem sair do app.

## 1. Abrir um projeto

1. Clique em **Nova conversa** e escolha a pasta do projeto.
2. Escolha o modelo no seletor do campo de mensagem — um provedor por API ou um agente de CLI
   (Claude, Cursor, Copilot, Gemini, OpenCode).
3. Abra o **Painel** para ver a pasta ao lado do chat.

As conversas da mesma pasta ficam agrupadas no menu lateral. Uma conversa com agente de CLI guarda a
sessão do agente e continua de onde parou; uma conversa do Shell reabre o terminal dela.

![Painel com Documentos aberto ao lado do chat](images/painel-documentos.png)

## 2. Referenciar arquivos

| Jeito | Quando usar |
| --- | --- |
| **Anexar** pelo botão **+** (imagem, arquivo ou pasta) | Mandar o conteúdo junto com a pergunta. Imagens vão só para modelos com visão. |
| **Citar o caminho** na mensagem (`src/main/chat.ts`) | Com agentes de CLI ou com um servidor MCP de sistema de arquivos: o modelo abre o arquivo sozinho. |
| **Abrir em Documentos** | Ler e editar o arquivo no editor Monaco (Ctrl/⌘+S salva) enquanto conversa. |

Exemplo de pedido:

```
Leia src/main/config.ts e explique de onde vem o prompt de sistema padrão.
Depois sugira como permitir um prompt por pasta.
```

## Instruções e memória do projeto

Na primeira mensagem, o app cria `.osvacode/` na pasta. Edite estes arquivos para o modelo "conhecer"
o projeto em **todas** as conversas daquela pasta:

- **`instructions.md`** — stack, convenções, o que nunca fazer, comandos de build e teste.
- **`skills/*.md`** — blocos reutilizáveis (padrão de revisão, como escrever testes…).
- **`actions/*.md`** — viram comandos `/` no campo de mensagem.
- **`notas.md`** — memória que o próprio modelo atualiza entre conversas.

```markdown
# Instruções do projeto
- Electron 33 + React 18 + TypeScript estrito.
- Textos da interface em português.
- Rode `npm run typecheck` antes de dar a tarefa como pronta.
```

## 3. Comandos `/`

Digite `/` no campo de mensagem para abrir a lista de ações e skills do projeto (por exemplo
`/revisar` e `/explicar`). Use **↑/↓** para escolher e **Tab** ou **Enter** para completar.

## 4. Testar prompts e código de forma visual

- **Artefatos** — peça uma página, protótipo ou SVG; o painel abre com **Preview**, **Código** e
  **Dividido**. Cada mudança vira uma versão (v1, v2…). Com **Pelo chat** ligado, a próxima mensagem
  altera o artefato aberto; **Visual** permite mudar texto, cor e tamanho direto na página.
- **Modo dividido** — abra uma segunda sessão (`⌘\`) e mande **o mesmo prompt para dois modelos**
  para comparar as respostas lado a lado.
- **Jogo** — a aba Jogo do painel roda jogos web da pasta ou de um servidor de dev, com console que
  manda os erros para a IA corrigir.
- **Design** — o modelo desenha telas e apresentações num canvas, exportável em PNG.
- **Terminal** — Painel → Terminal roda comandos na pasta da conversa sem sair do app.

## 5. Acompanhar o que o modelo faz

- Cada chamada de ferramenta vira um **cartão** com a explicação em linguagem simples e o resultado.
- Ações sensíveis pedem permissão (**Permitir**, **Sempre permitir**, **Negar**).
- **💡 Simplificar** reescreve uma resposta técnica para quem não é da área.
- A bolinha de uso mostra quanto do contexto já foi consumido — veja
  [Parâmetros de execução](Parametros-de-Execucao#medidor-de-uso-e-compactação).

## Exemplo completo

1. **Nova conversa** → pasta `~/projetos/loja`.
2. Modelo: **Claude**, esforço **Alto**.
3. Anexe o print do erro com **+ → Imagem** e escreva:
   `O checkout quebra com este erro. Ache a causa, corrija e rode os testes.`
4. Aprove as ferramentas conforme elas aparecem.
5. Abra **Painel → Documentos** para revisar os arquivos alterados.
6. Abra um **modo dividido** com um modelo local e peça uma revisão do diff.
