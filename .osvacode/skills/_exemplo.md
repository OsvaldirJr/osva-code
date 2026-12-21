---
nome: _exemplo
descricao: Modelo de skill — duplique este arquivo para criar as suas
---

Uma skill é um bloco de instruções reutilizável, enviado ao modelo junto
com as instruções do projeto. Bons usos:

- Padrões de revisão de código do time
- Como escrever testes neste projeto
- Template de commit e de pull request

Arquivos que começam com "_" (como este) são ignorados. Para criar uma skill,
copie este arquivo com outro nome (ex.: testes.md) e escreva as instruções.

Toda skill também pode ser chamada no chat com /nome-da-skill. Para que ela
NÃO seja enviada sempre, só quando chamada por /nome, adicione no cabeçalho:
ativacao: manual
