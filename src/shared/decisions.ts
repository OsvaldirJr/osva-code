// Predefinições dos provedores de decisão, usadas pela interface (ao criar um
// provedor) e pelo processo principal (para saber o formato de cada serviço).
import type { DecisionProviderConfig, JevHost } from './types'

export interface DecisionPreset {
  label: string
  endpoint: string
  model: string
  /** Onde criar a chave de API. */
  keyUrl: string
  /** Campo do conteúdo avaliado no corpo da requisição. */
  inputField: 'state' | 'input'
  /** Resposta vem embrulhada em { code, message, data } (jevai.org). */
  envelope?: boolean
}

export const JEV_PRESETS: Record<JevHost, DecisionPreset> = {
  typesafe: {
    label: 'TypeSafe (direto)',
    endpoint: 'https://api.typesafe.ai/v1/systemone',
    model: 'jev-latest',
    keyUrl: 'https://api.typesafe.ai/docs',
    inputField: 'state'
  },
  openrouter: {
    label: 'OpenRouter',
    endpoint: 'https://openrouter.ai/api/alpha/decisions',
    model: 'typesafe/jev-1.14',
    keyUrl: 'https://openrouter.ai/keys',
    inputField: 'state'
  },
  aimlapi: {
    label: 'AIMLAPI',
    endpoint: 'https://api.aimlapi.com/v1/decisions',
    model: 'typesafe/jev',
    keyUrl: 'https://aimlapi.com/app/keys',
    inputField: 'state'
  },
  jevai: {
    label: 'jevai.org',
    endpoint: 'https://www.jevai.org/api/v1/decisions',
    model: 'typesafe-ai/jev',
    keyUrl: 'https://www.jevai.org/agent/keys',
    inputField: 'state',
    envelope: true
  }
}

export const GOOGLE_DECISIONS_PRESET: DecisionPreset = {
  label: 'Gemini Decisions (Google)',
  endpoint: 'https://generativelanguage.googleapis.com/v1beta/decisions',
  model: 'gemini-decision-1',
  keyUrl: 'https://aistudio.google.com/apikey',
  inputField: 'input'
}

export function decisionPreset(p: Pick<DecisionProviderConfig, 'kind' | 'host'>): DecisionPreset {
  return p.kind === 'google' ? GOOGLE_DECISIONS_PRESET : JEV_PRESETS[p.host ?? 'typesafe']
}

/** Pergunta usada no botão "Testar conexão". */
export const DECISION_TEST_QUESTIONS = {
  is_greeting: {
    type: 'noul' as const,
    instructions: 'Esta mensagem é um cumprimento?'
  }
}
