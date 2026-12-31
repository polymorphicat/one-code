#!/bin/bash
# Build the pinned preview and exercise the packaged service without an editor.
set -euo pipefail
umask 077
base="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$base"
fail() { echo "FAIL $*" >&2; exit 1; }
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)
    target=darwin-arm64
    [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 13 ] || fail 'macOS 13+ required'
    xcrun --find clang >/dev/null || fail 'Install Xcode Command Line Tools'
    ;;
  Linux-x86_64) target=linux-x64 ;;
  *) fail 'Run natively on Apple Silicon (no Rosetta) or Linux x86-64' ;;
esac
for tool in git go cc node npm unzip cargo rustc; do
  command -v "$tool" >/dev/null || fail "Missing $tool"
done
[ "$(node -p 'process.platform + "-" + process.arch')" = "$target" ] || fail "Use native Node.js for $target"
node -e 'process.exit(parseInt(process.versions.node,10) >= 22 ? 0 : 1)' || fail 'Node.js 22+ required'
if [ "$target" = darwin-arm64 ]; then
  [ "$(go env GOHOSTARCH)" = arm64 ] || fail 'Use arm64 Go'
  rustc -vV | grep -q '^host: aarch64-apple-darwin$' || fail 'Use arm64 Rust'
fi
rustc --version | awk -F'[ .]' '$1=="rustc" && ($2>1 || ($2==1 && $3>=98)) {ok=1} END {exit !ok}' || fail 'Rust 1.98+ required'
git diff --quiet HEAD --ignore-submodules=all -- || fail 'Commit or save tracked changes in One Code before verifying'
pinned="$(git rev-parse HEAD:vendor/one-lsp)"
[ "$(git rev-parse :vendor/one-lsp)" = "$pinned" ] || fail 'Staged One LSP revision differs from HEAD'
revision="$(git rev-parse HEAD)"
echo "Checking $target One Code $revision One LSP $pinned"
go version
node --version
rustc --version
# A short, physical path is important on macOS (AF_UNIX and /tmp symlink).
work="$(mktemp -d /tmp/one-check.XXXXXXXX)"
work="$(cd "$work" && pwd -P)"
profile="$work/home"
binary="$profile/.local/share/one-lsp/one-lsp"
cleanup() {
  if [ -x "$binary" ]; then
    HOME="$profile" "$binary" service stop >/dev/null 2>&1 || true
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
packages="$work/packages"
server="$base/vendor/one-lsp"
export ONE_LSP_RUST=1 ONE_LSP_RUSTC=0 GOWORK=off
"$base/scripts/package-vsix.sh" "$target" "$packages" --all
"$base/scripts/package-vsix.sh" --with-server "$target" "$packages"
cp "$base/install.sh" "$server/scripts/install-vsix.sh" "$server/scripts/install-server.sh" "$packages/"
node "$server/scripts/test-vsix-pair.cjs" "$packages/one-lsp-client.vsix" "$packages/one-lsp-server-$target.vsix"
core="$packages/one-lsp-$target.vsix"
[ "$(unzip -p "$core" extension/bin/one-lsp.commit)" = "$pinned" ] || fail 'Unexpected core revision'
version="$(node -p 'require("./vendor/one-lsp/vscode-server/package.json").version')"
pack_version="$(node -p 'require("./extensions/go/package.json").version')"
languages=("$packages"/one-code-*.vsix)
[ "${#languages[@]}" = 13 ] || fail 'Expected all 13 language packs'
for file in "${languages[@]}"; do
  unzip -p "$file" extension/package.json | node -e '
    const pkg = JSON.parse(require("node:fs").readFileSync(0))
    if (pkg.version !== process.argv[1]) throw Error(pkg.name + " version " + pkg.version)
  ' "$pack_version"
done
(
  cd "$packages"
  if command -v sha256sum >/dev/null; then
    sha256sum *.vsix install*.sh > SHA256SUMS
  else
    shasum -a 256 *.vsix install*.sh > SHA256SUMS
  fi
)
cp "$server"/integration/package{,-lock}.json "$work/"
npm --prefix "$work" ci --include=dev --ignore-scripts --no-audit --no-fund
# From here on even a failed upgrade uses only the temporary HOME and cache.
mkdir "$profile"
export HOME="$profile" TMPDIR="$work" ONE_LSP_CACHE="$work/state" ONE_LSP_INDEX_CACHE="$work/index"
export NODE_PATH="$work/node_modules" LSP_BINARY="$binary"
"$packages/install.sh" --server-only
if [ "$target" = darwin-arm64 ]; then
  [ "$(lipo -archs "$binary")" = arm64 ] || fail 'Expected an arm64 Mach-O binary'
fi
"$binary" --self-test
# First install is deliberately idle. Start it, then exercise the live upgrade.
check_service() {
  "$binary" service "$1" | node -e '
    const s = JSON.parse(require("node:fs").readFileSync(0))
    if (!s.running || !(s.pid > 1) || s.version !== process.argv[1]) throw Error("Unexpected service status")
    console.log(s.pid)
  ' "$version"
}
before="$(check_service ensure)"
[ "$(check_service status)" = "$before" ] || fail 'Service changed during startup'
"$packages/install.sh" --server-only
[ "$(check_service status)" != "$before" ] || fail 'Upgrade did not restart the running service'
"$binary" service stop >/dev/null
node --test --test-timeout=90000 --test-concurrency=1 \
  "$server"/integration/test/{service,shared,lifetime,typescript,javascript}.test.js
echo "PASS $target v$version One Code ${revision:0:12} One LSP ${pinned:0:12} client + server, 13 packs"
