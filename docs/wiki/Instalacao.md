# Instalação

Há dois caminhos: baixar o **instalador** pronto ou **rodar a partir do código**.

## Requisitos mínimos

| | Mínimo | Recomendado |
| --- | --- | --- |
| Sistema | macOS 11 (Apple Silicon), Windows 10 x64, Linux x64 com glibc recente | macOS 14+, Windows 11 |
| Memória | 4 GB (só modelos em nuvem) | 16 GB ou mais para modelos locais de 7–8B |
| Disco | 500 MB para o app | + o tamanho dos modelos locais (4–8 GB cada, em média) |
| Para rodar do código | Node.js 20 e npm | Git |
| Terminal integrado (macOS/Linux) | `python3` no `PATH` | — |

> Os requisitos de **modelos locais** dependem do modelo, não do OsvaCode. Veja
> [Limites de contexto e performance](Solucao-de-Problemas#limites-de-contexto-e-performance-em-hardware-local).

## Instalador pronto

O CI gera os instaladores em todo push na `main` e publica um release em cada tag `vX.Y.Z`:

- **Releases**: [github.com/OsvaldirJr/osva-code/releases](https://github.com/OsvaldirJr/osva-code/releases)
- **Builds da `main`**: aba *Actions* → execução mais recente do workflow **CI** → seção *Artifacts*.

### macOS

1. Baixe `OsvaCode-<versão>-arm64.dmg`.
2. Abra o `.dmg` e arraste o **OsvaCode** para **Aplicativos**.
3. O app não é assinado. Na primeira vez, clique com o botão direito no ícone → **Abrir** →
   **Abrir**. Se o macOS bloquear mesmo assim, vá em **Ajustes do Sistema → Privacidade e
   Segurança** e clique em **Abrir mesmo assim**.

> O instalador é só para Apple Silicon (M1 ou mais novo). Em Mac Intel, rode a partir do código.

### Windows

1. Baixe o instalador `.exe`.
2. Execute. O Windows SmartScreen pode avisar que o app é desconhecido: clique em
   **Mais informações → Executar assim mesmo**.
3. Siga o assistente.

### Linux

1. Baixe o `.AppImage`.
2. Dê permissão de execução e abra:

```bash
chmod +x OsvaCode-*.AppImage
```

```bash
./OsvaCode-*.AppImage
```

Se aparecer um erro sobre FUSE, instale o pacote `libfuse2` (Ubuntu/Debian: `sudo apt install libfuse2`).

No Debian/Ubuntu também dá para usar o pacote `.deb`:

```bash
sudo apt install ./OsvaCode-*.deb
```

## Atualizações automáticas

O OsvaCode procura versões novas no GitHub Releases ao abrir e a cada 4 horas (só versões
estáveis: rascunhos e pré-releases ficam de fora). Quando encontra, baixa em segundo plano e
mostra o progresso num aviso no canto da janela. Ao terminar, clique em **Reiniciar e atualizar
agora**, ou deixe para depois: a atualização é aplicada quando você fechar o app.

Para verificar na hora, abra **Configurações → Sobre → Verificar atualizações**.

- **macOS**: o app precisa estar na pasta **Aplicativos** (não rodando de dentro do `.dmg`).
- **Linux `.deb`**: a instalação pede a senha de administrador.
- Configurações, conversas e a pasta `~/.osvacode` ficam fora do app e são mantidas.

## A partir do código

```bash
git clone https://github.com/OsvaldirJr/osva-code.git
```

```bash
cd osva-code && npm install
```

```bash
npm run dev
```

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Abre o app em modo de desenvolvimento, recarregando ao salvar |
| `npm run build` | Gera o build de produção em `out/` |
| `npm start` | Abre o build de produção |
| `npm run typecheck` | Checa os tipos do processo principal e da interface |
| `npm run package` | Gera o `.dmg`/`.app` do macOS em `release/` |

Para gerar instaladores de Windows e Linux, use o `electron-builder` na própria plataforma
(`npx electron-builder --win` ou `--linux`) ou deixe o CI fazer isso.

### Dependências opcionais

Nada disto é obrigatório; cada item liga um recurso:

| Ferramenta | Libera |
| --- | --- |
| [Ollama](https://ollama.com), LM Studio, llama.cpp | Modelos locais |
| `claude`, `cursor-agent`, `copilot` (ou `gh copilot`), `gemini`, `opencode` | Agentes de CLI no chat e no terminal |
| `npx` / `uvx` | Servidores MCP publicados no npm ou no PyPI |
| Android SDK ou Xcode | Botão de emuladores e simuladores na barra do chat |

Próximo passo: [Primeiro acesso](Primeiro-Acesso).
