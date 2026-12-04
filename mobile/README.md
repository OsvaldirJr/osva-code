# OsvaCode no celular

App (React Native + Expo) que conecta ao OsvaCode do computador. Com ele você:

- vê se o computador está online, a latência e a pasta atual;
- acompanha as sessões de chat abertas no desktop, com as respostas chegando ao vivo;
- envia mensagens, para uma geração e aprova ou nega ferramentas;
- usa um **shell remoto**: os comandos rodam só no computador, e a saída aparece no celular.
  Dá para abrir um shell novo ou entrar num terminal que já está aberto lá.

Tudo depois do pareamento vai cifrado (NaCl secretbox). O protocolo está em
`../src/shared/remote.ts` e a criptografia em `../src/shared/remoteCrypto.ts`, os mesmos
arquivos usados pelo desktop.

## Rodar

```bash
cd mobile
npm install
npx expo start
```

Abra no **Expo Go** (leia o QR do terminal) ou gere um build nativo:

```bash
npx expo run:ios      # ou: npx expo run:android
```

Outros comandos:

```bash
npm run typecheck     # checa os tipos
```

O `npm install` roda `scripts/embed-xterm.js`, que embute o xterm.js no app
(`src/terminal/xtermAssets.generated.ts`, fora do git). O terminal funciona sem internet.

## Parear

1. No computador, abra o OsvaCode → **Configurações → Acesso remoto → Parear**.
2. No celular, abra o app e aponte a câmera para o QR.
   Também funciona com a câmera do sistema (abre o link `osvacode://pair?p=…`) ou colando o link.
3. O QR vale 2 minutos. Se vencer, gere outro.

Depois disso o app guarda a chave no armazenamento seguro e reconecta sozinho.
Em **Ajustes → Esquecer este computador** o app apaga a chave. Para cortar o acesso de vez,
remova o aparelho na lista do computador.

## Rede

- **Mesma Wi-Fi**: o celular conecta direto no IP do computador (`ws://ip:47400/remote`).
  No iOS, permita "Rede local" quando o sistema pedir.
- **Fora de casa**: ligue o **túnel** no acesso remoto do computador e gere o QR de novo
  (ou só reconecte: o app aprende os endereços novos sempre que conecta).
  O túnel só repassa bytes cifrados.
- Se aparecer "Acesso remoto pausado no computador", ligue o acesso remoto no desktop;
  o app tenta de novo sozinho.

## Estrutura

```
App.tsx                     navegação simples (abas + tela empilhada)
src/connection/             RemoteConnection (aperto de mão, canal, reconexão) e estado
src/store/                  armazenamento seguro do computador pareado
src/screens/                Pareamento, Sessões, Conversa, Terminais, Terminal, Ajustes
src/components/             cabeçalho de status, abas, mensagens, botões, avisos
src/terminal/               xterm.js na WebView, barra de teclas
scripts/embed-xterm.js      embute o xterm no app (postinstall)
```

O `metro.config.js` inclui `../src/shared` e só resolve pacotes de `mobile/node_modules`
(`disableHierarchicalLookup`). O `expo-doctor` avisa sobre isso; é de propósito.
