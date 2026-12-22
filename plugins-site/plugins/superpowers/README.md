# Superpowers para o OsvaCode

Entrega ao Claude CLI as skills do projeto [Superpowers](https://github.com/obra/superpowers), de
Jesse Vincent, por um servidor MCP em Node puro (18+), sem dependências, sem rede e sem login.

`skills/` é cópia sem alteração da versão 7.1.0, sob a licença MIT em `LICENSE-superpowers`.
Ficou de fora a `diagnosing-superpowers`, que lê conversas antigas para montar relatórios de erro.

## Como funciona

- As instruções do servidor mandam o Claude procurar uma skill antes de agir.
- `use_skill` carrega a skill; `read_skill_file` lê os arquivos de apoio dela.
- Cada skill também vira um comando: `/mcp__plugin-superpowers__brainstorming`, por exemplo.

Os scripts das skills rodam pelo terminal do Claude, com `bash` (no Windows, o Git Bash) e `git`.
Quem já tem o plugin original instalado no Claude Code não precisa deste.

## Atualizar a versão

Copie `skills/` e `LICENSE` da nova versão, revise os scripts, ajuste `SUPERPOWERS_VERSION` e o
resumo em `INSTRUCTIONS` (até 2048 caracteres) no `index.js` e suba a versão do pacote.
