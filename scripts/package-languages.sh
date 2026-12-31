#!/bin/bash
# Package only the selected platform-independent language extensions.
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
output="$base"
if [ "$#" -gt 0 ] && [ "$1" != --all ]; then
  output="$1"
  shift
fi
selection=$("$base/install.sh" --list-languages "$@")
read -r -a languages <<< "$selection"
mkdir -p "$output"
output="$(cd "$output" && pwd)"
stage="$(mktemp -d "${TMPDIR:-/tmp}/one-code.XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
vsce="$base/node_modules/.bin/vsce"
if [ ! -x "$vsce" ]; then
  cp "$base/package.json" "$base/package-lock.json" "$stage/"
  (cd "$stage" && npm ci --include=dev --ignore-scripts --no-audit --no-fund)
  vsce="$stage/node_modules/.bin/vsce"
fi
for language in "${languages[@]}"; do
  src="$base/extensions/$language"
  dir="$stage/$language"
  mkdir -p "$dir"
  cp "$src/"{package.json,README.md} "$dir/"
  license="$src/LICENSE"
  if [ ! -f "$license" ]; then license="$base/extensions/language-pack.LICENSE"; fi
  cp "$license" "$dir/LICENSE"
  if [ "$language" = kotlin ]; then
    cp "$src/kotlin-source.json" "$dir/"
    cp -R "$base/vscode/"{language-configuration.json,snippets.json,syntaxes} "$dir/"
  else
    cp "$src/snippets.json" "$dir/"
    if [ -f "$src/language-configuration.json" ]; then
      cp -R "$src/"{language-configuration.json,syntaxes} "$dir/"
    fi
  fi
  node "$base/scripts/language-locales.mjs" "$dir"
  file="one-code-$language.vsix"
  (cd "$dir" && "$vsce" package --no-dependencies --out "$stage/$file")
  node "$base/scripts/check-language.mjs" "$language" "$stage/$file"
  mv "$stage/$file" "$output/$file"
done
