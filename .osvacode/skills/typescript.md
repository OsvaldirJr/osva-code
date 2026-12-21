---
nome: typescript
descricao: Boas práticas de TypeScript neste projeto
---

Ao escrever ou revisar TypeScript neste projeto:

- strict sempre; proibido any — use unknown + narrowing quando necessário.
- Prefira union types e literais a enums; interfaces para objetos públicos.
- Generics quando eliminam repetição real; não sobre-engenheire tipos.
- Funções pequenas com tipos de retorno explícitos nas exportadas.
- null/undefined: trate na borda; use optional chaining e nullish coalescing.
- Nunca use "as" para calar o compilador — corrija o tipo de verdade;
  type guards (is) para narrowing reutilizável.
