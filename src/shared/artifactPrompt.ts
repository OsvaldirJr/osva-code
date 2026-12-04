/** Marcador que separa o pedido do usuário do artefato que vai junto como contexto. */
export const ARTIFACT_CONTEXT_MARKER = '--- Artefato ativo'

/** Instruções ao modelo: como entregar um artefato que o painel reconhece. */
export const ARTIFACT_INSTRUCTIONS =
  'Artefatos: quando o pedido for uma página, componente visual, protótipo, gráfico ou mini-app, ' +
  'entregue UM arquivo HTML completo e autocontido (CSS e JS embutidos) num bloco cercado assim:\n' +
  '```html artifact id="nome-curto" title="Título legível"\n<!doctype html>…\n```\n' +
  'O OsvaCode abre esse bloco num painel lateral com pré-visualização. ' +
  `Se a mensagem do usuário trouxer "${ARTIFACT_CONTEXT_MARKER}", o pedido é uma alteração desse artefato: ` +
  'devolva o arquivo COMPLETO atualizado, com o MESMO id, e explique a mudança em uma ou duas frases. ' +
  'Não grave o artefato em arquivo a menos que o usuário peça.'

