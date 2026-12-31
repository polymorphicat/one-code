#!/bin/bash
# Run only the checked-in examples, isolated from installed language extensions.
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/one-code-host.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
cd "$base"
target="$(node -p 'process.platform + "-" + process.arch')"
if [ -z "${VSIX_DIR:-}" ]; then
  VSIX_DIR="$tmp/packages"
  "$base/scripts/package-vsix.sh" "$target" "$VSIX_DIR"
  "$base/scripts/package-vsix.sh" --server-vsix "$target" "$VSIX_DIR"
fi
# Never start, replace or stop the developer's own service in a host test.
test_home="$(mktemp -d /tmp/one-code-home.XXXXXXXX)"
cleanup() {
  local server="$test_home/.local/share/one-lsp/one-lsp"
  if [ -x "$server" ]; then HOME="$test_home" "$server" service stop || true; fi
  rm -rf -- "$tmp" "$test_home"
}
trap cleanup EXIT
export HOME="$test_home" ONE_CODE_TEST_HOME="$test_home"
export ONE_CODE_TEST_CORE="$VSIX_DIR/one-lsp-server-$target.vsix"
"$base/vendor/one-lsp/scripts/install-vsix.sh" --server-only "$ONE_CODE_TEST_CORE"
mkdir -p "$tmp/probe"
echo '{"name":"one-code-tests","version":"0.0.1","publisher":"local","engines":{"vscode":"^1.82.0"}}' > "$tmp/probe/package.json"
for file in "one-lsp-$target" one-code-go one-code-java one-code-kotlin; do
  "${CODE_CLI:-code}" --user-data-dir="$tmp/install" --extensions-dir="$tmp/extensions" --install-extension "$VSIX_DIR/$file.vsix"
done
examples="$base/vendor/one-lsp/examples"
mkdir -p "$tmp/mixed"
cp -R "$examples/kotlin/"{*.gradle.kts,gradle,src} "$tmp/mixed/"
printf 'module example.org/mixed\n\ngo 1.24\n' > "$tmp/mixed/go.mod"
printf 'package main\nfunc greet() {}\nfunc main() { greet() }\n' > "$tmp/mixed/main.go"
printf 'package demo\nfun greet() = "hello"\nval message = greet()\n' > "$tmp/mixed/Script.kts"
printf 'package client\nimport demo.Greeter as Welcome\nimport demo.Person\nimport demo.welcome\n' > "$tmp/mixed/Imports.kt"
printf 'class Solo { int greet() { return 1; } int test() { return greet(); } }\n' > "$tmp/mixed/Solo.java"
cp -R "$examples/rpc" "$examples/rpc-external" "$tmp/"
export ONE_LSP_INDEX_CACHE="$tmp/index"
if [ "${ONE_LSP_TEST_DOWNLOADS:-}" = 1 ]; then
  export ONE_LSP_CACHE="$tmp/repository" MAVEN_REPO_LOCAL="$tmp/m2" GRADLE_USER_HOME="$tmp/gradle"
  export ONE_LSP_TEST_SOURCES=1
fi
for project in mixed rpc rpc-external core go java kotlin; do
  folder="$project"
  args=(--disable-workspace-trust --disable-gpu --skip-welcome --skip-release-notes)
  runner="$base/scripts/rpc-host.cjs"
  if [ "$project" = mixed ]; then runner="$base/scripts/combined-host.cjs"; fi
  case "$project" in
    core|go|java|kotlin)
      folder=mixed
      runner="$base/scripts/language-host.cjs"
      export ONE_CODE_TEST_LANGUAGE="$project"
      for id in go java kotlin; do
        if [ "$id" != "$project" ]; then args+=(--disable-extension "rivetcat.one-code-$id"); fi
      done ;;
  esac
  profile="$tmp/profile-$project"
  mkdir -p "$profile/User"
  echo '{"update.mode":"none","telemetry.telemetryLevel":"off","extensions.autoUpdate":false,"extensions.autoCheckUpdates":false,"git.enabled":false}' > "$profile/User/settings.json"
  "${CODE:-code}" --user-data-dir="$profile" --extensions-dir="$tmp/extensions" \
    "${args[@]}" --extensionDevelopmentPath="$tmp/probe" --extensionTestsPath="$runner" "$tmp/$folder"
done
