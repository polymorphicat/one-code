#!/bin/bash
# The portable client package does not bundle a language server.
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
host="$base/vscode-client"
server="$base/vendor/one-lsp"
kind="${1:?expected client, modular or server}"
target="${2:?expected target}"
output="${3:?expected VSIX output path}"
case "$kind" in
  client|modular|server) ;;
  *) echo "Unsupported extension: $kind" >&2; exit 1 ;;
esac
native=$(node -p 'process.platform + "-" + process.arch')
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
if [ "$kind" = server ]; then
  src="$base/vscode-server"
  os="${target%-*}"
  binary=one-lsp
  if [ "$os" = win32 ]; then os=windows; binary=one-lsp.exe; fi
  arch="${target#*-}"
  if [ "$arch" = x64 ]; then arch=amd64; fi
  if [ -n "${4:-}" ]; then
    # A release builder can supply its already verified cross-build directory.
    cp "$4/$binary" "$4/THIRD_PARTY_NOTICES.txt" "$stage/bin/"
  else
    GOOS="$os" GOARCH="$arch" "$server/scripts/build-server.sh" "$stage/bin"
  fi
  mv "$stage/bin/THIRD_PARTY_NOTICES.txt" "$stage/"
  chmod 755 "$stage/bin/$binary"
  if [ "$target" = "$native" ]; then
    test "$("$stage/bin/$binary" --version)" = "$(cd "$src" && node -p "require('./package.json').version")"
    "$stage/bin/$binary" --self-test
  fi
  if [ "$os" != windows ]; then cp "$server/scripts/install-server.sh" "$stage/bin/"; fi
  cp "$src/"{package.json,extension.js,README.md} "$stage/"
  tools="$work/tools"
  mkdir "$tools"
  args=(--no-dependencies --target "$target")
else
  src="$host"
  cp "$src/"{package.json,extension.js,activation.js,shared.js,status.js,download.js,registration.js,management.js,server-release.json,.vscodeignore,README.md} "$stage/"
  cp -R "$src/schemas" "$stage/"
  tools="$stage"
  args=(--dependencies)
fi
cp "$host/"{LICENSE,i18n.js,runtime.js} "$stage/"
cp "$src/package.nls.json" "$src"/package.nls.{zh-cn,es,pt-br,ja,de}.json "$stage/"
cp "$src/package.nls.zh-cn.json" "$stage/package.nls.zh.json"
cp "$src/package.nls.pt-br.json" "$stage/package.nls.pt.json"
cp "$host/"{package.json,package-lock.json} "$tools/"
(cd "$tools" && npm ci --include=dev --ignore-scripts --no-audit --no-fund)
if [ "$kind" != server ]; then
  (cd "$stage" && node "$base/scripts/npm-notices.mjs" > THIRD_PARTY_NOTICES.txt)
  if [ "$kind" = client ]; then
    node "$base/scripts/include-languages.mjs" "$stage" "$base"
  fi
fi
(cd "$stage" && "$tools/node_modules/.bin/vsce" package "${args[@]}" -o "$work/one-lsp.vsix")
node "$base/scripts/check-vsix.mjs" "$work/one-lsp.vsix" "$revision" "$kind" "$target"
mv "$work/one-lsp.vsix" "$output"
echo "$output"
