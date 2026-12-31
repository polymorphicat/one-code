#!/bin/bash
# The same VSIX runs on every supported extension host. Never compile or embed a native server here.
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
host="$base/vscode-client"
server="$base/vendor/one-lsp"
output="${1:?expected output VSIX}"
selection="${2:-}"
if [ -e "$server/.git" ]; then
  revision=$(git -C "$server" rev-parse HEAD)
else
  revision=$(cat "$server/.one-lsp.commit")
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/one-lsp.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
stage="$work/extension"
mkdir -p "$stage"
printf '%s\n' "$revision" > "$stage/one-lsp.commit"
cp "$host/"{package.json,package-lock.json,extension.js,acp.js,acp-ui.js,activation.js,shared.js,status.js,download.js,registration.js,management.js,runtime.js,i18n.js,server-release.json,.vscodeignore,LICENSE,README.md} "$stage/"
cp -R "$host/schemas" "$stage/"
mkdir "$stage/acp"
cp "$base/acp/"*.cjs "$stage/acp/"
cp "$host/package.nls.json" "$host"/package.nls.{zh-cn,es,pt-br,ja,de}.json "$stage/"
cp "$host/package.nls.zh-cn.json" "$stage/package.nls.zh.json"
cp "$host/package.nls.pt-br.json" "$stage/package.nls.pt.json"
(cd "$stage" && npm ci --include=dev --ignore-scripts --no-audit --no-fund)
(cd "$stage" && node "$base/scripts/npm-notices.mjs" > THIRD_PARTY_NOTICES.txt)
node "$base/scripts/include-languages.mjs" "$stage" "$base" "$selection"
(cd "$stage" && node_modules/.bin/vsce package --dependencies -o "$work/one-code.vsix")
node "$base/scripts/check-vsix.mjs" "$work/one-code.vsix" "$revision" "$selection"
mv "$work/one-code.vsix" "$output"
echo "$output"
