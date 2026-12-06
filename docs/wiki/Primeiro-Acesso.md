# Primeiro acesso

## Tela de entrada

Ao abrir o OsvaCode pela primeira vez, aparece a tela de entrada. Você tem duas opções:

- **Entrar sem conta (modo anônimo)** — usa o app só neste computador. É o caminho mais simples.
- **Entrar** / **Criar cadastro** — usa uma conta de um servidor [Open WebUI](https://openwebui.com).
  Clique em **trocar servidor** para informar o endereço do seu servidor. Com conta, as conversas
  podem ser sincronizadas (Configurações → Sincronizar).

![Tela de entrada](images/login.png)

## Tour pela interface

![Tela principal: menu lateral, conversa com cartão de ferramenta e campo de mensagem](images/tela-principal.png)

| Área | O que tem |
| --- | --- |
| **Menu lateral** (esquerda) | **Nova conversa**, **Design**, **Mini Apps**, **Plugins**, **Bots** (com a aba **Automatização**), o campo *Pesquisar conversas…* e a lista de conversas agrupadas por pasta. No rodapé, o seu nome e o botão de **Configurações** (engrenagem). O menu pode ser minimizado para uma faixa de ícones. |
| **Chat** (centro) | As mensagens da conversa. Cada chamada de ferramenta aparece como um cartão explicando o que o modelo fez. |
| **Campo de mensagem** | Botão **+** para anexos, seletor de modelo, microfone e, abaixo, **Enviar para**, a pasta da conversa, o modo de edição de arquivos, o esforço (para agentes que aceitam) e a bolinha de uso de tokens. |
| **Barra superior** | Botão **Painel**, as abas das conversas abertas (**+** abre outra), modo dividido, emuladores e **Projeto**. |
| **Painel** | Aberto pelo botão **Painel**, com as abas **Documentos**, **Alterações**, **Artefatos**, **Navegador**, **Jogo** e **Terminal**. A borda entre o painel e o chat pode ser arrastada, e a largura fica gravada. |
| **Rodapé** | Estado de cada agente de CLI (**em uso**, **sem uso** ou **não instalado**) e, para o Claude com login, o uso do plano. |

## Sua primeira conversa

1. Abra **Configurações** (ícone de engrenagem no rodapé do menu) → **Modelos** e confira o provedor.
   O padrão aponta para o Ollama local (`http://localhost:11434/v1`). Se você ainda não tem um modelo,
   siga [Modelos locais](Modelos-Locais) ou [Modelos em nuvem](Modelos-em-Nuvem).
2. Clique em **Nova conversa** e escolha uma pasta. Pode ser a pasta de um projeto ou uma pasta vazia.
3. Escreva uma pergunta e tecle **Enter**.

Na primeira mensagem, o app cria a pasta `.osvacode/` dentro da pasta escolhida, com instruções e
skills do projeto. Veja [Fluxo de trabalho com IA](Fluxo-de-Trabalho-com-IA#instruções-e-memória-do-projeto).

Próximo passo: [Modelos locais](Modelos-Locais).
