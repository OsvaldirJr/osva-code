# Automações

Uma automação é um pedido salvo (instruções + modelo + pasta) que roda quando você manda, num
horário ou quando chega um webhook de outra ferramenta.

**Onde fica:** menu lateral → **Bots** → aba **Automatização**.

![Lista de automações](images/automacoes.png)

## Criar

1. Clique em **Nova**.
2. Dê um nome no topo do editor.
3. Em **Instruções do agente**, escreva o pedido. Dá para usar comandos `/` do projeto.
4. Escolha o **modelo** (ou uma orquestração) no seletor abaixo das instruções. Em branco, vale o
   modelo ativo do app.
5. Em **Gatilhos**, clique em **Adicionar gatilho** e escolha:
   - **Quando eu rodar** — manual, pelo botão **Rodar**.
   - **Agendado** — a cada hora, todo dia, dias úteis, toda semana ou todo mês.
   - **Ferramenta** — GitHub, Slack, Microsoft Teams, Sentry, Linear, Webhook ou PagerDuty.
6. Volte para **Automatizações**: tudo é salvo automaticamente.

![Editor de uma automação com gatilho do Sentry](images/automacao-editor.png)

### Exemplo: resumo diário do repositório

| Campo | Valor |
| --- | --- |
| Nome | Resumo diário |
| Instruções | `Liste os commits das últimas 24 h, agrupe por assunto e aponte riscos.` |
| Modelo | Claude |
| Gatilho | Agendado → Dias úteis |

### Exemplo: triagem de erro do Sentry

1. Crie a automação com as instruções
   `Leia o evento do Sentry recebido, ache o arquivo provável e proponha uma correção.`
2. Adicione o gatilho **Ferramenta → Sentry**. O app gera uma URL como
   `http://127.0.0.1:47321/hooks/…`.
3. Copie a URL e cole nos webhooks do projeto no Sentry.

> A URL só é alcançável **deste computador**. Para receber webhooks da internet, clique em
> **Abrir túnel público** no editor da automação e use a URL que aparece. **Encerrar túnel** desliga.
> O OsvaCode precisa estar aberto; o ícone na barra de menus mantém horários e webhooks funcionando
> com a janela fechada.

## Editar, ligar e desligar

- Clique numa automação da lista para abrir o editor.
- O interruptor **Ativar/Desativar** liga ou desliga sem apagar. Desligada, ela não roda por nenhum
  gatilho.
- O ícone de lixeira (**Apagar**) remove a automação.
- A aba **Histórico** do editor mostra quando cada execução rodou; a conversa de cada execução aparece no menu lateral, na pasta da automação.
- Em **Ferramentas**, **Adicionar ferramenta ou MCP** dá à automação acesso a servidores MCP.

## Executar

- **Rodar** — executa agora (precisa estar ligada e ter instruções).
- Agendadas e por ferramenta rodam sozinhas, cada execução numa conversa nova.

## Compartilhar e importar

**Compartilhar** (no editor) oferece:

- **Copiar código** — uma linha `osvacode-automation:…` para colar num chat.
- **Copiar JSON**.
- **Salvar arquivo .json** — gera um `.osvacode.json`.

Só vão nome, instruções, tipo e gatilhos. **Chaves, tokens, pasta, URLs de webhook e histórico ficam
de fora**, e segredos ou caminhos pessoais dentro das instruções viram `<REMOVIDO>` ou `~`.

**Importar** (na lista) aceita o código, o JSON ou o arquivo. A automação chega **desligada**, com ids
e URLs de webhook novas — revise e ligue.
