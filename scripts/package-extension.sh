#!/bin/bash
# Either format produces one self-contained VS Code extension with all language assets.
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
host="$base/vscode-client"
server="$base/vendor/one-lsp"
kind="${1:?expected bundle or client}"
target="${2:?expected target}"
output="${3:?expected VSIX output path}"
prebuilt="${4:-}"
case "$kind" in
  bundle|client) ;;
  *) echo "Unsupported package format: $kind" >&2; exit 1 ;;
esac
case "$target" in
  darwin-arm64|darwin-x64|linux-x64|linux-arm64|win32-x64|win32-arm64) ;;
  *) echo "Unsupported target: $target" >&2; exit 1 ;;
esac
if [ -e "$server/.git" ]; then
  revision=$(git -C "$server" rev-parse HEAD)
else
  revision=$(cat "$server/.one-lsp.commit")
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/one-lsp.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
stage="$work/extension"
mkdir -p "$stage/bin"
printf '%s\n' "$revision" > "$stage/bin/one-lsp.commit"
cp "$host/"{package.json,package-lock.json,extension.js,activation.js,shared.js,status.js,download.js,registration.js,management.js,runtime.js,i18n.js,server-release.json,.vscodeignore,LICENSE,README.md} "$stage/"
cp -R "$host/schemas" "$stage/"
cp "$host/package.nls.json" "$host"/package.nls.{zh-cn,es,pt-br,ja,de}.json "$stage/"
cp "$host/package.nls.zh-cn.json" "$stage/package.nls.zh.json"
cp "$host/package.nls.pt-br.json" "$stage/package.nls.pt.json"
args=(--dependencies)
if [ "$kind" = bundle ]; then
  os="${target%-*}"
  binary=one-lsp
  if [ "$os" = win32 ]; then os=windows; binary=one-lsp.exe; fi
  arch="${target#*-}"
  if [ "$arch" = x64 ]; then arch=amd64; fi
  if [ -n "$prebuilt" ]; then
    cp "$prebuilt/$binary" "$prebuilt/THIRD_PARTY_NOTICES.txt" "$stage/bin/"
  else
    GOOS="$os" GOARCH="$arch" "$server/scripts/build-server.sh" "$stage/bin"
  fi
  chmod 755 "$stage/bin/$binary"
  if [ "$target" = "$(node -p 'process.platform + "-" + process.arch')" ]; then
    test "$("$stage/bin/$binary" --version)" = "$(cd "$host" && node -p "require('./server-release.json').version")"
    "$stage/bin/$binary" --self-test
  fi
  args+=(--target "$target")
fi
(cd "$stage" && npm ci --include=dev --ignore-scripts --no-audit --no-fund)
(cd "$stage" && node "$base/scripts/npm-notices.mjs" > THIRD_PARTY_NOTICES.txt)
node "$base/scripts/include-languages.mjs" "$stage" "$base" "$kind" "$target" "${5:-}"
(cd "$stage" && node_modules/.bin/vsce package "${args[@]}" -o "$work/one-lsp.vsix")
node "$base/scripts/check-vsix.mjs" "$work/one-lsp.vsix" "$revision" "$kind" "$target" "${5:-}"
mv "$work/one-lsp.vsix" "$output"
echo "$output"
