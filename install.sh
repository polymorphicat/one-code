#!/bin/bash
# Install the VS Code client. The server is a separate opt-in component.
set -euo pipefail
base="$(cd "$(dirname "$0")" && pwd)"
# Keep the language list in this standalone script. Platform archives ship
# without the checkout, Node.js, or the build scripts.
supported='go java kotlin typescript javascript python c cpp rust csharp php shellscript scala'
# The packaged installer also runs without Node.js or a checkout.
# Keep the arguments in en, zh, es, pt, ja, de order.
install_message() {
  case "${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}" in
    zh*) printf '%s\n' "$2" ;;
    es*) printf '%s\n' "$3" ;;
    pt*) printf '%s\n' "$4" ;;
    ja*) printf '%s\n' "$5" ;;
    de*) printf '%s\n' "$6" ;;
    *)   printf '%s\n' "$1" ;;
  esac
}

resolve_languages() {
  local language selected=
  if [ "$#" = 0 ]; then
    echo 'go java kotlin'
    return
  fi
  if [ "$#" = 1 ] && [ "$1" = --all ]; then
    echo "$supported"
    return
  fi
  for language in "$@"; do
    if [[ ! "$language" =~ ^[a-z]+$ || " $supported " != *" $language "* ]]; then
      install_message "Unsupported language $language. Choose from $supported. KTS → kotlin." "不支持的语言 $language。可选 $supported。KTS 包含在 kotlin 中。" \
        "Lenguaje no compatible $language. Opciones $supported. KTS → kotlin." "Linguagem incompatível $language. Opções $supported. KTS → kotlin." \
        "未対応の言語 $language。対応言語は $supported。KTS → kotlin。" "Nicht unterstützte Sprache $language. Auswahl $supported. KTS → kotlin." >&2
      return 1
    fi
    if [[ " $selected " != *" $language "* ]]; then
      selected="${selected:+$selected }$language"
    fi
  done
  echo "$selected"
}

mode=modular
# Preserve the original default selection when using a legacy offline archive.
if [ "$#" = 0 ] && { [ -f "$base/scripts/package-vsix.sh" ] || [ -f "$base/one-lsp-client.vsix" ]; }; then
  set -- --client-only
fi
if [ "${1:-}" = --list-languages ]; then
  # Shared validation for both packaging entry points. No platform checks or builds.
  shift
  resolve_languages "$@"
  exit
elif [ "$#" = 1 ] && [[ "$1" =~ ^--(client-only|with-server|server-vsix|server-only)$ ]]; then
  mode="$1"
  shift
elif [ "$#" = 1 ] && { [ "$1" = --help ] || [ "$1" = -h ]; }; then
  echo './install.sh [--client-only | --with-server | --server-vsix | --server-only | LANGUAGE ... | --all]'
  echo "$supported"
  install_message 'Default: Client (13 languages). --with-server installs both extensions. --server-vsix installs only the Server extension.' '默认安装含 13 种语言的客户端。--with-server 安装两个扩展，--server-vsix 只安装服务端扩展。' \
    'Por defecto se instala Client (13 lenguajes). --with-server instala ambas extensiones. --server-vsix instala únicamente Server.' 'Por padrão instala Client (13 linguagens). --with-server instala as duas extensões. --server-vsix instala apenas Server.' \
    '既定では Client（13 言語）をインストールします。--with-server は両方の拡張機能、--server-vsix は Server のみをインストールします。' 'Standardmäßig wird Client (13 Sprachen) installiert. --with-server installiert beide Erweiterungen. --server-vsix installiert nur Server.'
  echo '--server-only = standalone executable, no VS Code. LANGUAGE ... / --all = modular client and separate packs.'
  echo 'Kotlin + KTS, TypeScript + TSX, JavaScript + JSX, Scala + sbt'
  exit 0
else
  selection=$(resolve_languages "$@")
  read -r -a languages <<< "$selection"
  set -- "${languages[@]}"
fi
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) target=darwin-arm64 ;;
  Darwin-x86_64) target=darwin-x64 ;;
  Linux-x86_64) target=linux-x64 ;;
  Linux-aarch64) target=linux-arm64 ;;
  *) install_message 'Requires macOS or Linux on x64 or arm64.' '仅支持 Apple Silicon、Intel Mac 和 Linux x64/arm64。' \
       'Se requiere macOS o Linux en x64 o arm64.' 'Requer macOS ou Linux em x64 ou arm64.' \
       'macOS または Linux の x64 または arm64 が必要です。' 'Erfordert macOS oder Linux auf x64 oder arm64.' >&2; exit 1 ;;
esac
if [ -f "$base/scripts/package-vsix.sh" ]; then
  if [ "$mode" = --server-only ]; then
    exec "$base/scripts/package-vsix.sh" --server-only
  fi
  tools=(node npm unzip)
  if [ "$mode" = --with-server ] || [ "$mode" = --server-vsix ]; then tools+=(go cc); fi
  if [ -e "$base/.git" ]; then tools+=(git); fi
  for tool in "${tools[@]}"; do
    if ! command -v "$tool" >/dev/null; then
      install_message "Missing $tool." "找不到 $tool。" "Falta $tool." "Falta $tool." "$tool がありません。" "$tool fehlt." >&2
      exit 1
    fi
  done
  if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
    install_message 'Packaging requires Node.js 22+.' '打包 VS Code 扩展需要 Node.js 22 或更高版本。' \
      'El empaquetado requiere Node.js 22+.' 'O empacotamento exige Node.js 22+.' \
      'パッケージ作成には Node.js 22 以降が必要です。' 'Zum Paketieren ist Node.js 22+ erforderlich.' >&2
    exit 1
  fi
  packages="$(mktemp -d "${TMPDIR:-/tmp}/one-code-install.XXXXXXXX")"
  trap 'rm -rf -- "$packages"' EXIT
  # The shared packaging step also synchronizes a clean checkout to the gitlink.
  if [ "$mode" = modular ]; then
    "$base/scripts/package-vsix.sh" "$target" "$packages" "$@"
  else
    "$base/scripts/package-vsix.sh" "$mode" "$target" "$packages"
  fi
  installer="$base/vendor/one-lsp/scripts/install-vsix.sh"
else
  packages="$base"
  installer="$base/install-vsix.sh"
  if [ ! -f "$base/SHA256SUMS" ] || [ ! -f "$installer" ]; then
    install_message "Use the source checkout or a complete $target package." "安装文件不完整或平台不符。请在源码仓库或解压后的本机平台安装包（$target）中运行脚本。" \
      "Usa el código fuente o el paquete completo para $target." "Use o código-fonte ou o pacote completo para $target." \
      "ソースコードか完全な $target パッケージを使用してください。" "Verwende den Quellcode oder das vollständige Paket für $target." >&2
    exit 1
  fi
  if [[ "$target" = darwin-* ]] && [ "$(sw_vers -productVersion | cut -d. -f1)" -lt 13 ]; then
    install_message 'Requires macOS 13+.' '预编译包需要 macOS 13 或更新版本。' \
      'Se requiere macOS 13 o posterior.' 'Requer macOS 13 ou superior.' \
      'macOS 13 以降が必要です。' 'Erfordert macOS 13 oder neuer.' >&2
    exit 1
  fi
  if command -v sha256sum >/dev/null; then
    (cd "$base" && sha256sum -c SHA256SUMS)
  elif command -v shasum >/dev/null; then
    (cd "$base" && shasum -a 256 -c SHA256SUMS)
  else
    install_message 'Verification requires sha256sum or shasum.' '校验安装包需要 sha256sum 或 shasum。' \
      'Se necesita sha256sum o shasum para la verificación.' 'A verificação requer sha256sum ou shasum.' \
      '検証には sha256sum または shasum が必要です。' 'Die Prüfung erfordert sha256sum oder shasum.' >&2
    exit 1
  fi
fi
core="$packages/one-lsp-$target.vsix"
client="$packages/one-lsp-client.vsix"
provider="$packages/one-lsp-server-$target.vsix"
case "$mode" in
  --server-only)
    # Older archives carried the standalone runtime in the platform core.
    if [ ! -f "$provider" ]; then provider="$core"; fi
    files=("$provider") ;;
  --with-server) files=("$provider" "$client") ;;
  --server-vsix) files=("$provider") ;;
  --client-only) files=("$client") ;;
  modular) files=("$core") ;;
esac
for language in "$@"; do
  file="$packages/one-code-$language.vsix"
  if [ ! -f "$file" ]; then
    install_message "Missing one-code-$language.vsix. Rebuild or use a complete package." "缺少 one-code-$language.vsix。请使用包含所选语言的安装包或从源码安装。" \
      "Falta one-code-$language.vsix. Vuelve a compilar o usa el paquete completo." "Falta one-code-$language.vsix. Recompile ou use o pacote completo." \
      "one-code-$language.vsix がありません。再ビルドするか完全なパッケージを使用してください。" "one-code-$language.vsix fehlt. Erstelle das Paket neu oder verwende das vollständige Paket." >&2
    exit 1
  fi
  files+=("$file")
done
for file in "${files[@]}"; do
  if [ ! -f "$file" ]; then echo "Missing $file" >&2; exit 1; fi
  if [ "$packages" = "$base" ] && ! awk -v file="${file##*/}" '$2 == file || $2 == "*" file { found=1 } END {exit !found}' "$base/SHA256SUMS"; then
    echo "Missing checksum for ${file##*/}" >&2
    exit 1
  fi
done
if [ "$mode" = --server-only ]; then exec "$installer" --server-only "$provider"; fi
"$installer" "${files[@]}"
