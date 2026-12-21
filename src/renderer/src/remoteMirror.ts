// Espelho das conversas no celular (Acesso remoto).
//
// A janela monta um RemoteSnapshot e manda ao processo principal, que repassa aos
// dispositivos conectados. Sem acesso ligado ou sem celular conectado nada é enviado.
import { useEffect, useRef, useState } from 'react'
import type { AppSettings } from '../../shared/types'
import { cliAgentLabel, modelChoiceValue, parseModelChoice, type PermissionMode } from '../../shared/types'
import type {
  RemoteConversation,
  RemoteHostState,
  RemoteMessage,
  RemoteRendererCommand,
  RemoteSessionSummary,
  RemoteSnapshot
} from '../../shared/remote'
import type { Conversation, UiMessage } from './App'
import { withoutChatViews } from '../../shared/artifactView'
import { transcribeMedia } from './media/whisper'

/** Intervalo mínimo entre dois envios (o primeiro sai na hora, o último nunca se perde). */
const PUBLISH_INTERVAL_MS = 250
/** Quantas mensagens de cada conversa assinada vão ao celular. */
const MAX_MESSAGES = 150
const PREVIEW_MAX = 140

type SendPayload = { text: string; images?: { dataUrl: string }[]; titleSource: string; mode: PermissionMode }

interface MirrorInputs {
  conversations: Conversation[]
  running: Record<string, string>
  activeId: string | null
  settings: AppSettings | null
}

export interface RemoteMirrorOptions extends MirrorInputs {
  sendToConversation: (conversationId: string, payload: SendPayload) => boolean
  /** Cria uma conversa na pasta e manda o texto; devolve o id criado ou null se não deu. */
  startConversation: (folder: string, text: string) => string | null
  stopConversation: (conversationId: string | null) => void
  modeFor: (conversationId: string) => PermissionMode
}

/** Quem responde na conversa, como aparece na lista do celular. */
function agentLabelFor(conversation: Conversation, settings: AppSettings | null): string {
  if (conversation.cliAgent) return cliAgentLabel(conversation.cliAgent, conversation.cliModel)
  if (conversation.cliTarget === 'shell') return 'Shell'
  // mesma regra de conversationModelChoice (App.tsx): a escolha da conversa ou a do app
  const choice = parseModelChoice(
    conversation.modelChoice ?? modelChoiceValue(settings?.activeProviderId ?? null, settings?.activeFlowId)
  )
  if (choice.flowId) {
    const flow = settings?.flows?.find((item) => item.id === choice.flowId)
    return flow?.name.trim() || 'Orquestração'
  }
  const provider = settings?.providers.find((item) => item.id === choice.providerId)
  return provider?.name || provider?.model || 'Modelo'
}

function previewFor(messages: UiMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.kind !== 'user' && message.kind !== 'assistant') continue
    const line = withoutChatViews(message.content).replace(/\s+/g, ' ').trim()
    if (!line) continue
    return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX - 1)}…` : line
  }
  return ''
}

function summaryFor(
  conversation: Conversation,
  running: Record<string, string>,
  settings: AppSettings | null
): RemoteSessionSummary {
  return {
    id: conversation.id,
    title: conversation.title,
    folder: conversation.folder ?? null,
    agentLabel: agentLabelFor(conversation, settings),
    updatedAt: conversation.updatedAt,
    running: Boolean(running[conversation.id]),
    awaitingPermission: conversation.messages.some((m) => m.kind === 'tool' && m.status === 'awaiting'),
    preview: previewFor(conversation.messages)
  }
}

export function toRemoteMessage(message: UiMessage): RemoteMessage {
  switch (message.kind) {
    case 'user':
      return { kind: 'user', id: message.id, content: message.content, images: message.images?.length ?? 0 }
    case 'assistant':
      return { kind: 'assistant', id: message.id, content: message.content, streaming: message.streaming }
    case 'tool':
      return {
        kind: 'tool',
        id: message.id,
        toolName: message.toolName,
        serverName: message.serverName,
        explanation: message.explanation,
        status: message.status,
        ...(message.status === 'awaiting' && message.permissionId ? { permissionId: message.permissionId } : {}),
        ...(message.summary ? { summary: message.summary } : {})
      }
    case 'error':
      return { kind: 'error', id: message.id, content: message.content }
    case 'compact':
      return { kind: 'compact', id: message.id, summary: message.summary }
    case 'agent':
      return {
        kind: 'agent',
        id: message.id,
        name: message.name,
        role: message.role,
        status: message.status,
        ...(message.summary ? { summary: message.summary } : {})
      }
  }
}

export function buildRemoteSnapshot(inputs: MirrorInputs, watched: ReadonlySet<string>): RemoteSnapshot {
  const { conversations, running, activeId, settings } = inputs
  const sessions = [...conversations]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((conversation) => summaryFor(conversation, running, settings))
  const remoteConversations: RemoteConversation[] = []
  for (const id of watched) {
    const conversation = conversations.find((item) => item.id === id)
    if (!conversation) continue
    const kept = conversation.messages.slice(-MAX_MESSAGES)
    remoteConversations.push({
      ...summaryFor(conversation, running, settings),
      messages: kept.map(toRemoteMessage),
      truncated: conversation.messages.length - kept.length
    })
  }
  const active = conversations.find((item) => item.id === activeId)
  return {
    activeConversationId: activeId,
    cwd: active?.folder ?? null,
    sessions,
    conversations: remoteConversations
  }
}

/**
 * Põe a mensagem do celular na conversa pedida (sem trocar a conversa da tela). O áudio é
 * transcrito aqui com o Whisper local e entra como texto; as fotos vão como imagens.
 */
async function deliverPrompt(
  command: Extract<RemoteRendererCommand, { type: 'prompt' }>,
  options: () => RemoteMirrorOptions
): Promise<void> {
  const reject = (message: string): void => window.api.remotePromptRejected(command.conversationId, message)
  const typed = command.text.trim()
  let spoken = ''
  if (command.audio) {
    try {
      spoken = await transcribeMedia(command.audio)
    } catch (err) {
      reject(`O computador não conseguiu transcrever o áudio: ${err instanceof Error ? err.message : String(err)}`)
      return
    } finally {
      void window.api.mediaClose(command.audio.id)
    }
    if (!spoken && !typed && !command.images?.length) {
      reject('Não deu para entender o áudio. Tente gravar de novo, mais perto do microfone.')
      return
    }
  }
  const images = command.images ?? []
  const parts = [typed, spoken, ...images.map((_, index) => `[Imagem anexada: foto ${index + 1} do celular]`)]
  const text = parts.filter(Boolean).join('\n\n')
  if (!text) return
  const current = options()
  const sent = current.sendToConversation(command.conversationId, {
    text,
    images,
    titleSource: typed || spoken || 'Imagem do celular',
    mode: current.modeFor(command.conversationId)
  })
  if (!sent) reject('O computador não aceitou a mensagem: a conversa está respondendo ou não tem pasta.')
}

function hasConnectedDevice(state: RemoteHostState | null): boolean {
  return Boolean(state?.enabled && state.devices.some((device) => device.connected))
}

/**
 * Publica o estado das conversas para os celulares conectados e executa os
 * pedidos deles (enviar mensagem, parar geração). Sem celular conectado não faz nada.
 */
export function useRemoteMirror(options: RemoteMirrorOptions): void {
  const { conversations, running, activeId, settings } = options
  const [remote, setRemote] = useState<RemoteHostState | null>(null)
  const [watched, setWatched] = useState<ReadonlySet<string>>(() => new Set())

  const optionsRef = useRef(options)
  optionsRef.current = options
  const watchedRef = useRef(watched)
  watchedRef.current = watched
  const liveRef = useRef(false)
  liveRef.current = hasConnectedDevice(remote)

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef = useRef(false)

  useEffect(() => {
    let alive = true
    void window.api
      .remoteState()
      .then((state) => {
        if (alive) setRemote(state)
      })
      .catch(() => {})
    const offState = window.api.onRemoteState(setRemote)
    const offCommand = window.api.onRemoteCommand((command) => {
      const current = optionsRef.current
      switch (command.type) {
        case 'watch':
          setWatched(new Set(command.conversationIds))
          break
        case 'prompt':
          void deliverPrompt(command, () => optionsRef.current)
          break
        case 'start': {
          const text = command.text.trim()
          const id = text ? current.startConversation(command.folder, text) : null
          window.api.remoteStartResult(
            command.ref,
            id,
            id ? null : 'O computador não conseguiu criar a conversa nessa pasta.'
          )
          break
        }
        case 'abort':
          current.stopConversation(command.conversationId)
          break
      }
    })
    return () => {
      alive = false
      offState()
      offCommand()
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const live = hasConnectedDevice(remote)
  // Celular que acabou de conectar recebe o estado na hora; a latência mudando não reenvia.
  const connectedKey = live
    ? (remote?.devices ?? []).filter((device) => device.connected).map((device) => device.id).join(',')
    : ''

  useEffect(() => {
    if (!live) {
      pendingRef.current = false
      return
    }
    const publish = (): void => {
      if (!liveRef.current) return
      const { conversations: c, running: r, activeId: a, settings: s } = optionsRef.current
      window.api.remotePublish(
        buildRemoteSnapshot({ conversations: c, running: r, activeId: a, settings: s }, watchedRef.current)
      )
    }
    const tick = (): void => {
      if (pendingRef.current) {
        pendingRef.current = false
        publish()
        timerRef.current = setTimeout(tick, PUBLISH_INTERVAL_MS)
      } else {
        timerRef.current = null
      }
    }
    if (timerRef.current) {
      pendingRef.current = true
      return
    }
    publish()
    timerRef.current = setTimeout(tick, PUBLISH_INTERVAL_MS)
  }, [live, connectedKey, conversations, running, activeId, settings, watched])
}
