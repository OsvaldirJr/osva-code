// Padrões e dicas do OpenBot, usados pela interface e pelo processo principal.
import type { BotsConfig, OpenBotHostMode, OpenBotServerConfig } from './types'

/** Endereço da API quando o OpenBot roda na própria máquina (scripts/start.sh ou docker run). */
export const OPENBOT_LOCAL_URL = 'http://localhost:3001'

export const DEFAULT_OPENBOT_SERVER: OpenBotServerConfig = {
  mode: 'local',
  url: OPENBOT_LOCAL_URL,
  organizationId: 'default',
  apiKey: ''
}

export const EMPTY_BOTS_CONFIG: BotsConfig = { server: DEFAULT_OPENBOT_SERVER, flows: [] }

export function normalizeBotsConfig(raw: Partial<BotsConfig> | undefined): BotsConfig {
  const server = { ...DEFAULT_OPENBOT_SERVER, ...(raw?.server ?? {}) }
  if (server.mode !== 'local' && server.mode !== 'server') server.mode = 'local'
  return {
    server,
    flows: Array.isArray(raw?.flows)
      ? raw!.flows.filter((f) => f && typeof f.id === 'string' && Array.isArray(f.botIds))
      : []
  }
}

export interface OpenBotTipStep {
  title: string
  text: string
  /** Comandos para copiar, um por linha. */
  commands?: string[]
}

export const OPENBOT_TIPS: Record<OpenBotHostMode, { intro: string; steps: OpenBotTipStep[] }> = {
  local: {
    intro:
      'O jeito mais fácil: o app OpenBot Desktop (Mac ou Windows) já sobe o servidor com Docker. Se preferir o terminal, use o código-fonte.',
    steps: [
      {
        title: 'Instale o Docker e o Bun',
        text: 'O Docker roda o banco e o servidor da API. O Bun (1.4 ou mais novo) roda os scripts de instalação.',
        commands: ['brew install --cask docker', 'curl -fsSL https://bun.sh/install | bash']
      },
      {
        title: 'Baixe o OpenBot e crie o .env',
        text: 'O arquivo .env guarda as chaves. Nunca coloque ele no git.',
        commands: [
          'git clone https://github.com/CopilotKit/OpenBot.git',
          'cd OpenBot',
          'cp .env.example .env',
          'bun install'
        ]
      },
      {
        title: 'Edição pessoal (sem login)',
        text: 'Para usar só você, a edição pessoal dispensa a chave de API aqui no OsvaCode. Pule este passo se for usar com uma equipe.',
        commands: ['bash scripts/use-personal-edition.sh']
      },
      {
        title: 'Conecte a Intelligence (memória e conversas)',
        text: 'Precisa de uma conta gratuita da CopilotKit. Esses comandos instalam a Intelligence na sua máquina e já escrevem os endereços no .env.',
        commands: [
          'npx --yes copilotkit@latest login',
          'npx --yes copilotkit@latest local setup',
          'npx --yes copilotkit@latest local connect --approve-connection'
        ]
      },
      {
        title: 'Coloque a chave do modelo no .env',
        text: 'OPENAI_API_KEY=… ou, para Claude, ANTHROPIC_API_KEY=… junto com BOT_PROVIDER=anthropic.'
      },
      {
        title: 'Suba o servidor',
        text: 'A API fica em http://localhost:3001 (é esse o endereço daqui) e o painel web em http://localhost:3010.',
        commands: ['bash scripts/start.sh']
      }
    ]
  },
  server: {
    intro:
      'Num servidor (VPS, nuvem), uma única imagem Docker traz a API, o painel e o navegador dos Bots. Para equipes grandes há os charts Helm para Kubernetes.',
    steps: [
      {
        title: 'Prepare o .env no servidor',
        text: 'Pegue o .env.example do repositório, preencha a chave do modelo, os endereços da Intelligence e gere uma KEY_ENCRYPTION_KEY própria.',
        commands: ['openssl rand -base64 32']
      },
      {
        title: 'Rode a imagem publicada',
        text: 'Tudo fica na porta 3001. Com EMBEDDED_POSTGRES=on o banco vem junto; sem ele, aponte DATABASE_URL para o seu PostgreSQL.',
        commands: [
          'docker run -d --name openbot -p 3001:3001 --env-file .env -e EMBEDDED_POSTGRES=on -v openbot-data:/var/lib/postgresql ghcr.io/copilotkit/openbot:latest'
        ]
      },
      {
        title: 'Coloque HTTPS na frente',
        text: 'Use um proxy (Caddy, Nginx, Traefik) com certificado e um domínio, ex.: https://bots.seudominio.com. Configure o login antes de abrir para outras pessoas.'
      },
      {
        title: 'Crie uma chave de API',
        text: 'Entre no painel web do OpenBot → Settings → API keys → criar. A chave começa com obk_ e aparece uma vez só: cole aqui ao lado.'
      },
      {
        title: 'Só quer testar sem expor a porta?',
        text: 'Deixe a porta fechada e abra um túnel SSH a partir da sua máquina; aí use http://localhost:3001 aqui.',
        commands: ['ssh -N -L 3001:localhost:3001 usuario@seu-servidor']
      }
    ]
  }
}
