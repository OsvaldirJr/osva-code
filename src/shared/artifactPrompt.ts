/** Marcador que separa o pedido do usuário do artefato que vai junto como contexto. */
export const ARTIFACT_CONTEXT_MARKER = '--- Artefato ativo'

/**
 * Instruções ao modelo: visualizações desenhadas no chat e artefatos que o painel abre.
 * As classes e variáveis citadas ficam em renderer/src/artifactView.ts.
 */
export const ARTIFACT_INSTRUCTIONS =
  'Visualizações no chat: quando a resposta ganhar com isso (comparação com vários números, evolução no tempo, ' +
  'resumo de dados, linha do tempo, fluxo), mostre-a desenhada dentro da conversa com um trecho de HTML cercado assim:\n' +
  '```html artifact id="nome-curto" title="Título legível"\n<div class="cards">…</div>\n```\n' +
  'Para resposta curta, explicação em texto ou tabela simples, use só Markdown. Regras da visualização:\n' +
  '- É um TRECHO: sem <!doctype>, <html>, <head> nem <body>. O OsvaCode aplica fonte, cores e tema claro ou escuro. ' +
  'Não defina fundo da página, fonte nem altura em vh, e não repita o título no conteúdo.\n' +
  '- Classes prontas: .cards > .card com .label e .value (números em destaque), .up e .down (variação boa ou ruim), ' +
  '.badge, .muted, .legend com <i style="background:var(--s1)"></i>, .table-wrap em volta de tabela larga e ' +
  '.num em th e td numéricos. Tabelas, títulos, botões e campos já vêm com estilo.\n' +
  '- Cores só por variável: --text, --text-dim, --border, --accent, --ok, --warn, --err e, para séries de gráfico, ' +
  '--s1 a --s6 nessa ordem. Nunca escreva cores fixas.\n' +
  '- Gráficos em <svg> com viewBox, dentro de <figure>: um só eixo de valores, barras a partir do zero, ' +
  'linhas de 2px, class="grid" e class="axis" nas linhas de apoio, valores principais escritos no gráfico, ' +
  'legenda quando houver duas ou mais séries e data-tip="texto" em cada barra ou ponto (vira dica ao passar o mouse).\n' +
  '- Sem internet: nada de CDN, fetch, imagem ou fonte externa, nem links. JavaScript embutido funciona, sem localStorage.\n' +
  '- Use só dados reais da conversa ou dos arquivos; se forem de exemplo, diga isso na visualização. ' +
  'Escreva também a conclusão em texto, fora do bloco.\n' +
  'Artefatos: quando o pedido for uma página, componente visual, protótipo ou mini-app, ' +
  'entregue UM arquivo HTML completo e autocontido (com <!doctype html>, CSS e JS embutidos) no mesmo tipo de bloco:\n' +
  '```html artifact id="nome-curto" title="Título legível"\n<!doctype html>…\n```\n' +
  'O OsvaCode abre esse arquivo num painel lateral com pré-visualização. ' +
  `Se a mensagem do usuário trouxer "${ARTIFACT_CONTEXT_MARKER}", o pedido é uma alteração desse artefato: ` +
  'devolva o conteúdo COMPLETO atualizado, no mesmo formato e com o MESMO id, e explique a mudança em uma ou duas frases. ' +
  'Não grave o artefato em arquivo a menos que o usuário peça.\n' +
  'Mini Apps: se o usuário pedir um "mini app" (ferramenta para usar dentro do OsvaCode), entregue o mesmo ' +
  'bloco html artifact; o usuário salva na galeria pelo botão "Mini App" do painel. O app roda num iframe ' +
  'isolado, sem internet a menos que receba a permissão. localStorage funciona e persiste entre ' +
  'reinicializações (até 5 MB). APIs extras em window.osva: osva.storage.get(chave, padrão)/set(chave, valor) ' +
  'com JSON; await osva.clipboard.readText()/writeText(texto); await osva.project.info(), ' +
  'osva.project.list() e osva.project.readFile(caminho) para ler a pasta do projeto aberto. ' +
  'Não use CDNs nem fetch externo se o app puder funcionar sem rede.'

