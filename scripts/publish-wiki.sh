#!/usr/bin/env bash
# Publica docs/wiki/ na Wiki do GitHub (repositório <repo>.wiki.git).
#
# A Wiki do GitHub só aceita push depois que a primeira página existe: na primeira vez,
# abra a aba Wiki do repositório, clique em "Create the first page" e salve qualquer texto.
# Este script substitui tudo pelo conteúdo de docs/wiki/.
#
# Uso: scripts/publish-wiki.sh [mensagem do commit]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/docs/wiki"
ORIGIN="$(git -C "$ROOT" remote get-url origin)"
WIKI="${ORIGIN%.git}.wiki.git"
MESSAGE="${1:-Atualiza a wiki a partir de docs/wiki ($(git -C "$ROOT" rev-parse --short HEAD))}"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if ! git clone --quiet "$WIKI" "$TMP/wiki"; then
  echo "Não consegui clonar $WIKI." >&2
  echo "Crie a primeira página pela aba Wiki do GitHub e rode de novo." >&2
  exit 1
fi

# espelha docs/wiki/ (apaga da wiki o que não existe mais aqui)
find "$TMP/wiki" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R "$SRC"/. "$TMP/wiki/"

cd "$TMP/wiki"
git add -A
if git diff --cached --quiet; then
  echo "A wiki já está atualizada."
  exit 0
fi
git commit --quiet -m "$MESSAGE"
git push --quiet origin HEAD
echo "Wiki publicada: ${ORIGIN%.git}/wiki" | sed 's#git@github.com:#https://github.com/#'
