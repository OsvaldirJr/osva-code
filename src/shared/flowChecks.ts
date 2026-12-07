// Regras da orquestração usadas na tela (aviso no card) e na execução.
import type { DecisionProviderConfig, FlowEdge, FlowNode } from './types'

/** Por que a decisão não pode rodar, ou null. */
export function decisionProblem(
  node: FlowNode,
  edges: FlowEdge[],
  apis: DecisionProviderConfig[]
): string | null {
  const label = node.name || 'Decisão'
  if (apis.length === 0) return `A decisão “${label}” precisa de uma API de decisão. Cadastre uma em Configurações → API de decisões.`
  const api = apis.find((item) => item.id === node.providerId)
  if (!api) return `Escolha a API de decisão do bloco “${label}”.`
  if (!api.apiKey.trim()) return `A API de decisão “${api.name}” está sem chave. Preencha em Configurações → API de decisões.`
  const routes = edges.filter((edge) => edge.when.trim())
  if (routes.length < 2) return `O bloco “${label}” precisa de pelo menos duas rotas com nome.`
  if (node.questionType === 'noul' && routes.length !== 2) return `Sim/não no bloco “${label}” precisa de exatamente duas rotas.`
  return null
}
