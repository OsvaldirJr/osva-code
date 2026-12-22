// Acesso remoto: o app OsvaCode do celular conversa com o OsvaCode do computador (host).
//
// Este arquivo só tem tipos e constantes, sem dependências, para o app mobile
// (mobile/) importar com `import type` sem puxar nada do Electron.
//
// Transporte: WebSocket em ws://<ip-da-rede>:<porta>/remote (ou wss://<túnel>/remote).
// Criptografia: NaCl secretbox (XSalsa20-Poly1305, tweetnacl) em todo quadro depois do
// aperto de mão. O servidor do túnel e quem estiver na rede só veem bytes cifrados.
//
// Aperto de mão
// 1. host → app (claro):  { t: 'hello', v, challenge, hostName }
// 2a. Pareamento — app → host (claro): { t: 'pair', offerId, nonce, box }
//     box = secretbox(JSON RemotePairRequest, nonce, chave do QR). A chave do QR nunca
//     passa pela rede: só o host e quem leu o QR a conhecem. A oferta vale uma vez e expira.
//     host → app: { t: 'enc', n, b } cifrado com a chave do QR contendo RemotePairedMessage
//     (deviceId + deviceKey novos). Daí em diante vale a chave da sessão (passo 3).
// 2b. Reconexão — app → host (claro): { t: 'auth', deviceId, nonce, box, clientNonce }
//     box = secretbox(JSON { challenge }, nonce, deviceKey)
// 3. Chave da sessão = primeiros 32 bytes de SHA-512(deviceKey ‖ challenge ‖ clientNonce).
//    Cada quadro: { t: 'enc', n: nonce(24 bytes), b: secretbox(JSON RemoteEnvelope) }.
//    `s` (sequência) cresce 1 a 1 em cada direção; quadro fora de ordem derruba a conexão.
//
// Binários (challenge, nonce, box, chaves) vão em base64 padrão.

export const REMOTE_PROTOCOL_VERSION = 1
/** Porta padrão do acesso remoto; se estiver ocupada, o host tenta as 10 seguintes. */
export const REMOTE_DEFAULT_PORT = 47400
/** Caminho do WebSocket no host. */
export const REMOTE_WS_PATH = '/remote'
/** Esquema do link no QR: osvacode://pair?p=<base64url(JSON RemotePairingPayload)> */
export const REMOTE_PAIR_URL_PREFIX = 'osvacode://pair?p='
/** Quanto tempo o QR vale (ms). */
export const REMOTE_PAIRING_TTL_MS = 2 * 60_000
/** Cabeçalho que pula a tela de aviso do localtunnel. */
export const REMOTE_TUNNEL_BYPASS_HEADER = 'bypass-tunnel-reminder'

// ---------------------------------------------------------------------------
// Relay: endereço fixo + código de acesso (ID do computador + token)
// ---------------------------------------------------------------------------
//
// O computador (host) mantém uma conexão de controle aberta com o relay, registrada com
// um ID fixo de 9 dígitos e um segredo só dele. Quem quer acessar abre
// wss://<relay>/connect?id=<ID>; o relay avisa o host, que abre uma conexão de dados
// (/accept) para aquele acesso, e daí em diante o relay só repassa os quadros nos dois
// sentidos. O aperto de mão e a criptografia continuam os mesmos de ponta a ponta:
// o relay nunca vê o token nem as chaves.
//
// O relay.osvacode.tech está grátis por enquanto. Com a cobrança ligada (BILLING=1 no relay), o
// código da assinatura, feita no site, vai no fim do endereço do computador
// (relay.osvacode.tech/OSVA-…). Relay próprio não usa código.
//
// Pareamento por código: o quadro 'pair' leva offerId = REMOTE_TOKEN_OFFER_ID e a caixa é
// cifrada com a chave derivada do token (remoteCrypto.tokenKey). O token tem 80 bits:
// não dá para adivinhar nem testando offline, e o host trava depois de muitas tentativas.

/** offerId reservado: o pareamento usa o token de acesso fixo do computador, não um QR. */
export const REMOTE_TOKEN_OFFER_ID = 'token'
/** Servidor relay padrão já embutido no app (usado quando o campo fica vazio). Vazio = cada app configura o seu. */
export const REMOTE_DEFAULT_RELAY_URL = 'wss://relay.osvacode.tech'
/** Caminhos do relay: conexão de controle do host, conexão de dados do host e acesso. */
export const RELAY_PATH_HOST = '/host'
export const RELAY_PATH_ACCEPT = '/accept'
export const RELAY_PATH_CONNECT = '/connect'
export const RELAY_PROTOCOL_VERSION = 1

/** Host → relay, sempre o primeiro quadro de cada conexão. */
export type RelayHostFrame =
  /** `billing`: este app conhece o erro 'payment' (relay só para assinantes). */
  | { t: 'register'; v: number; id: string; secret: string; billing?: boolean }
  | { t: 'accept'; v: number; id: string; secret: string; conn: string }

/** Relay → host. */
export type RelayServerFrame =
  | { t: 'registered'; id: string }
  | { t: 'incoming'; conn: string; address: string }
  | { t: 'ready' }
  | { t: 'error'; code: RelayErrorCode; message: string }

export type RelayErrorCode = 'id-taken' | 'invalid' | 'version' | 'unknown-conn' | 'replaced' | 'payment'

/** Situação da ligação deste computador com o relay. */
export type RemoteRelayStatus = 'off' | 'connecting' | 'online' | 'error'

export interface RemoteRelayState {
  /** Acesso por código ligado. */
  enabled: boolean
  /** Endereço do relay (wss://…). */
  url: string
  /** ID fixo deste computador (9 dígitos). */
  hostId: string
  /** Token de acesso atual (16 caracteres). Fica só na tela deste computador. */
  token: string
  status: RemoteRelayStatus
  error: string | null
}

/** Conteúdo do QR (antes de virar base64url). */
export interface RemotePairingPayload {
  v: number
  /** Nome do computador, para o app mostrar antes de conectar. */
  host: string
  /** Endereços para tentar, em ordem: ws://ip:porta/remote da rede local e, se houver, wss do túnel. */
  urls: string[]
  /** Id da oferta de pareamento (vai em claro no quadro 'pair'). */
  offerId: string
  /** Chave de 32 bytes, em base64, que cifra o pareamento. */
  key: string
  /** Validade em ms desde 1970. */
  expiresAt: number
}

// ---------------------------------------------------------------------------
// Quadros na conexão
// ---------------------------------------------------------------------------

export type RemoteClearFrame =
  | { t: 'hello'; v: number; challenge: string; hostName: string }
  | { t: 'pair'; offerId: string; nonce: string; box: string }
  | { t: 'auth'; deviceId: string; nonce: string; box: string; clientNonce: string }
  /** Recusa antes de cifrar (oferta vencida, dispositivo revogado, acesso pausado...). */
  | { t: 'denied'; reason: RemoteDeniedReason; message: string }
  | { t: 'enc'; n: string; b: string }

/** 'offline' vem do relay: o computador não está conectado a ele agora. */
export type RemoteDeniedReason = 'expired' | 'revoked' | 'paused' | 'invalid' | 'version' | 'offline'

/** Corpo cifrado do quadro 'pair'. */
export interface RemotePairRequest {
  challenge: string
  deviceName: string
  platform: string
  /** Nonce do app para derivar a chave da sessão, como no 'auth'. */
  clientNonce: string
}

/** Primeira mensagem do host depois do pareamento, cifrada com a chave do QR. */
export interface RemotePairedMessage {
  type: 'paired'
  deviceId: string
  /** Chave de 32 bytes, base64, que o app guarda no armazenamento seguro. */
  deviceKey: string
  hostName: string
}

/** Texto claro dentro de cada quadro 'enc' (depois do pareamento/autenticação). */
export interface RemoteEnvelope<M> {
  s: number
  m: M
}

// ---------------------------------------------------------------------------
// Mensagens do app (celular) para o host
// ---------------------------------------------------------------------------

export type RemotePermissionDecision = 'allow' | 'allow-always' | 'deny'

/** Imagem enviada pelo celular: JPEG/PNG em base64 (sem o prefixo data:), já reduzida no aparelho. */
export interface RemoteImage {
  mime: string
  data: string
}

/** Áudio gravado no celular (m4a/aac em base64): o computador transcreve com o Whisper local. */
export interface RemoteAudio {
  mime: string
  data: string
  /** Duração em segundos, só para mostrar e validar. */
  seconds: number
}

/** Limites dos anexos do celular (o quadro inteiro precisa caber em REMOTE_MAX_FRAME_BYTES). */
export const REMOTE_MAX_IMAGES = 4
/** Tamanho máximo de cada imagem em base64 (~1,5 MB de arquivo). */
export const REMOTE_MAX_IMAGE_CHARS = 2_000_000
/** Gravação mais longa aceita. */
export const REMOTE_MAX_AUDIO_SECONDS = 300
/** Tamanho máximo do áudio em base64 (~3 MB de arquivo). */
export const REMOTE_MAX_AUDIO_CHARS = 4_000_000
/** Maior quadro que o host aceita: 4 imagens + áudio, cifrados e em base64, com folga. */
export const REMOTE_MAX_FRAME_BYTES = 24 * 1024 * 1024

export type RemoteClientMessage =
  /** O app mede a latência com o eco do `at`. */
  | { type: 'ping'; at: number }
  /** Passa a receber as mensagens desta conversa (null = nenhuma). */
  | {
      type: 'subscribe'
      conversationId: string | null
      /** Este app desenha as visualizações do chat; sem isso o host manda um aviso no lugar do HTML. */
      views?: boolean
    }
  /** `text` pode vir vazio quando há imagem ou áudio. */
  | { type: 'prompt'; conversationId: string; text: string; images?: RemoteImage[]; audio?: RemoteAudio }
  /**
   * Cria uma conversa no computador já com a primeira mensagem, num pedido só (o rascunho nasce no
   * celular). `folder` null = a pasta da conversa aberta no computador. `ref` é gerado pelo celular:
   * reenviar o mesmo ref depois de cair a conexão não cria outra conversa. Resposta: 'started' ou
   * 'error' com o mesmo ref.
   */
  | { type: 'start'; ref: string; text: string; folder: string | null }
  | { type: 'abort'; conversationId: string }
  | { type: 'permission'; permissionId: string; decision: RemotePermissionDecision }
  /** Abre um shell novo no computador. `ref` volta no 'term-opened' para o app casar a resposta. */
  | { type: 'term-open'; ref: string; cols: number; rows: number; cwd?: string | null }
  /** Passa a receber a saída de um terminal já aberto (do desktop ou de outro dispositivo). */
  | { type: 'term-attach'; sessionId: string }
  | { type: 'term-detach'; sessionId: string }
  | { type: 'term-input'; sessionId: string; data: string }
  | { type: 'term-resize'; sessionId: string; cols: number; rows: number }
  /** Encerra o processo do terminal no computador. */
  | { type: 'term-close'; sessionId: string }
  | { type: 'term-list' }
  /** O celular esqueceu este computador: o host remove o dispositivo e fecha a conexão. */
  | { type: 'forget' }

// ---------------------------------------------------------------------------
// Mensagens do host para o app
// ---------------------------------------------------------------------------

export type RemoteHostMessage =
  | RemotePairedMessage
  | { type: 'pong'; at: number; hostTime: number }
  | { type: 'status'; status: RemoteHostStatus }
  | { type: 'sessions'; items: RemoteSessionSummary[] }
  /** Estado inteiro da conversa assinada; chega de novo a cada mudança (com streaming, ~4 por segundo). */
  | { type: 'conversation'; conversation: RemoteConversation }
  /** A conversa pedida com 'start' foi criada e a mensagem já foi enviada. */
  | { type: 'started'; ref: string; conversationId: string }
  | { type: 'terminals'; items: RemoteTerminalInfo[] }
  | { type: 'term-opened'; ref: string; session: RemoteTerminalInfo }
  /** Saída acumulada do terminal, enviada ao abrir/anexar antes dos 'term-data'. */
  | { type: 'term-history'; sessionId: string; buffer: string }
  | { type: 'term-data'; sessionId: string; data: string }
  | { type: 'term-exit'; sessionId: string; code: number | null }
  /** Erro de um pedido do app, em português para mostrar direto. */
  | { type: 'error'; message: string; ref?: string }

export interface RemoteHostStatus {
  hostName: string
  platform: 'darwin' | 'win32' | 'linux' | string
  /** Pasta da conversa aberta no desktop agora, ou a home. */
  cwd: string
  activeConversationId: string | null
  /** Endereços atuais do host (o túnel muda a cada abertura); o app guarda para reconectar. */
  urls: string[]
  appVersion: string
}

/** Uma conversa aberta no desktop, como aparece na lista do app. */
export interface RemoteSessionSummary {
  id: string
  title: string
  folder: string | null
  /** Quem responde: nome do modelo, do CLI (Claude, Cursor...) ou 'Shell'. */
  agentLabel: string
  updatedAt: number
  running: boolean
  /** Há ferramenta esperando aprovação. */
  awaitingPermission: boolean
  /** Prévia da última mensagem. */
  preview: string
}

export interface RemoteConversation extends RemoteSessionSummary {
  messages: RemoteMessage[]
  /** Quantas mensagens antigas ficaram de fora (o host manda só as últimas). */
  truncated: number
}

/** Mensagem simplificada da conversa (sem imagens). */
export type RemoteMessage =
  | { kind: 'user'; id: string; content: string; images: number }
  | { kind: 'assistant'; id: string; content: string; streaming: boolean }
  | {
      kind: 'tool'
      id: string
      toolName: string
      serverName: string
      explanation: string
      status: 'awaiting' | 'running' | 'ok' | 'error' | 'denied'
      /** Presente quando status = 'awaiting': responda com { type: 'permission' }. */
      permissionId?: string
      summary?: string
    }
  | { kind: 'error'; id: string; content: string }
  | { kind: 'compact'; id: string; summary: string }
  | { kind: 'agent'; id: string; name: string; role: string; status: 'running' | 'ok' | 'error'; summary?: string }

export interface RemoteTerminalInfo {
  sessionId: string
  /** 'shell' ou o CLI (claude, copilot...). */
  target: string
  cwd: string
  command: string
  running: boolean
  /** Quem abriu: o desktop ou um dispositivo (nome). */
  owner: string
}

// ---------------------------------------------------------------------------
// Ponte entre o processo principal e a janela do desktop (IPC)
// ---------------------------------------------------------------------------

/** Dispositivo pareado, como aparece em Configurações → Acesso remoto. */
export interface RemoteDeviceInfo {
  id: string
  name: string
  platform: string
  pairedAt: number
  lastSeenAt: number | null
  connected: boolean
  /** Latência do último ping, em ms. */
  latencyMs: number | null
}

export interface RemoteHostState {
  /** Acesso remoto ligado (servidor ouvindo). Desligado = pausado: ninguém conecta. */
  enabled: boolean
  port: number | null
  /** Endereços da rede local (ws://ip:porta/remote). */
  lanUrls: string[]
  tunnelUrl: string | null
  tunnelBusy: boolean
  devices: RemoteDeviceInfo[]
  /** Último erro do servidor ou do túnel, para mostrar na tela. */
  error: string | null
  /** Acesso por código pelo relay. */
  relay: RemoteRelayState
}

export interface RemotePairingOffer {
  offerId: string
  /** Link osvacode://pair?p=... que vai no QR. */
  link: string
  /** QR em data URL (PNG) para mostrar na tela. */
  qrDataUrl: string
  expiresAt: number
}

/**
 * O que a janela do desktop manda ao processo principal para espelhar no celular.
 * Só vai quando há dispositivo conectado.
 */
export interface RemoteSnapshot {
  activeConversationId: string | null
  cwd: string | null
  sessions: RemoteSessionSummary[]
  /** Conversas assinadas por algum dispositivo (ids pedidos em 'watch'). */
  conversations: RemoteConversation[]
}

// ---------------------------------------------------------------------------
// Desktop como cliente: este OsvaCode acessa outro OsvaCode desktop (como o celular faz)
// ---------------------------------------------------------------------------

export type RemoteClientConnection = 'idle' | 'connecting' | 'online' | 'offline' | 'paused'

/** Computador pareado por este desktop, sem a chave (ela fica só no processo principal). */
export interface RemoteHostEntry {
  id: string
  hostName: string
  urls: string[]
  pairedAt: number
  lastConnectedAt: number | null
}

/** Estado do acesso a outro computador, como a janela mostra. */
export interface RemoteClientState {
  hosts: RemoteHostEntry[]
  /** Relay usado para conectar por código (ID + token). Vazio = não configurado. */
  relayUrl: string
  /** Computador escolhido (conectado, conectando ou tentando de novo). */
  activeHostId: string | null
  connection: RemoteClientConnection
  /** Motivo do estado atual (queda, pausa...), em português. */
  detail: string | null
  latencyMs: number | null
  /** Nome do computador sendo pareado agora. */
  pairingHost: string | null
  /** Resultado do último pareamento que falhou. */
  pairError: string | null
  status: RemoteHostStatus | null
  sessions: RemoteSessionSummary[]
  terminals: RemoteTerminalInfo[]
  /** Conversa assinada, com as mensagens. */
  conversation: RemoteConversation | null
}

/** Mensagens que a janela pode mandar ao computador remoto (o resto o processo principal cuida). */
export type RemoteClientRequest = Exclude<RemoteClientMessage, { type: 'ping' } | { type: 'forget' }>

/** Eventos pontuais do computador remoto que não cabem no estado (terminais e avisos). */
export type RemoteClientEvent =
  | Extract<RemoteHostMessage, { type: 'term-opened' | 'term-history' | 'term-data' | 'term-exit' | 'error' }>
  | { type: 'notice'; message: string }

/** Pedidos do processo principal para a janela do desktop executar. */
export type RemoteRendererCommand =
  /** Conversas que algum dispositivo está olhando; a janela manda as mensagens delas no snapshot. */
  | { type: 'watch'; conversationIds: string[] }
  /** A janela responde com remotePromptRejected quando não consegue mandar. */
  | {
      type: 'prompt'
      conversationId: string
      text: string
      deviceName: string
      /** Imagens como data URL, prontas para a conversa. */
      images?: { dataUrl: string }[]
      /** Áudio do celular já aberto como mídia: a janela transcreve e fecha (`mediaClose`). */
      audio?: import('./media').MediaInfo
    }
  /** Cria a conversa na pasta e manda o texto; a janela responde com remoteStartResult. */
  | { type: 'start'; ref: string; text: string; folder: string; deviceName: string }
  | { type: 'abort'; conversationId: string }
