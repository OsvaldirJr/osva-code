---
nome: react
descricao: Boas práticas de React neste projeto
---

Ao escrever ou revisar código React neste projeto:

- Use componentes de função com hooks; nunca componentes de classe.
- Derive estado em vez de sincronizar com useEffect. useEffect é só para
  efeitos externos (eventos, subscriptions, integração com libs imperativas).
- Dados de servidor: use React Query/SWR (cache, retry, loading) em vez de
  fetch dentro de useEffect. Sempre trate loading e erro.
- useMemo/useCallback apenas quando houver problema medido de performance.
- Componha componentes pequenos; evite prop drilling com composição
  (children/render props) antes de recorrer a contexto.
- Listas: key estável (id do dado), nunca o índice quando a ordem muda.
- Formulários: react-hook-form + zod para validação.
- Nunca mutar estado diretamente; sempre criar novos objetos/arrays.
