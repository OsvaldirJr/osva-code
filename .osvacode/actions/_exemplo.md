---
nome: _exemplo
descricao: Modelo de ação — duplique este arquivo para criar as suas
---

Uma ação é um prompt pronto, disparado no chat digitando /nome-da-acao.
Exemplo: o arquivo "documentar.md" vira o comando /documentar.

Tudo o que o usuário digitar depois do comando entra no lugar de $ARGUMENTOS.
Ex.: "/documentar src/api.ts" → o modelo recebe este texto com "src/api.ts".

Arquivos que começam com "_" (como este) são ignorados.
