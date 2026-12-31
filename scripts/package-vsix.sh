#!/bin/bash
# Build the client and optional server extensions from the pinned checkout.
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
server="$base/vendor/one-lsp"
# Reject invalid selections before updating the submodule or building the core.
mode=modular
case "${1:-}" in
  --client-only|--with-server|--server-vsix|--server-only) mode="$1"; shift ;;
esac
if [ "$mode" = --server-only ]; then
  [ "$#" -eq 0 ] || { echo "Unexpected arguments for $mode" >&2; exit 1; }
else
  target=$(node -p 'process.platform + "-" + process.arch')
  if [ "$#" -gt 0 ] && [ "$1" != --all ]; then
    target="${1:-$target}"
    shift
  fi
  case "$target" in
    darwin-arm64|darwin-x64|linux-x64|linux-arm64|win32-x64|win32-arm64) ;;
    *) echo "Unsupported target: $target" >&2; exit 1 ;;
  esac
  output="$base"
  if [ "$#" -gt 0 ] && [ "$1" != --all ]; then
    output="${1:-$base}"
    shift
  fi
  if [ "$mode" = modular ]; then
    "$base/install.sh" --list-languages "$@" >/dev/null
  elif [ "$#" -gt 0 ]; then
    echo "Unexpected language selection for $mode" >&2
    exit 1
  fi
fi

# Follow the gitlink recorded by One Code, never the tip of a moving branch.
if [ -e "$base/.git" ]; then
  pinned=$(git -C "$base" rev-parse :vendor/one-lsp)
  check_clean() {
    local changes
    changes=$(git -C "$server" status --porcelain --untracked-files=normal --ignore-submodules=none)
    if [ -n "$changes" ]; then
      echo "vendor/one-lsp 有本地修改，已停止安装。请先提交或暂存到 stash，再重新运行 ./install.sh。" >&2
      printf '%s\n' "$changes" >&2
      exit 1
    fi
  }
  current=
  if [ -e "$server/.git" ]; then
    check_clean
    current=$(git -C "$server" rev-parse HEAD)
  fi
  if [ "$current" != "$pinned" ]; then
    # A clean detached HEAD may still contain someone's unreferenced work.
    if [ -n "$current" ]; then
      local_only=$(git -C "$server" rev-list -1 HEAD --not --branches --remotes --tags)
      if [ -n "$local_only" ]; then
        echo "vendor/one-lsp 有未保存在分支上的本地提交 $current。请先用 git -C vendor/one-lsp branch <分支名> 保存，再重新安装。" >&2
        exit 1
      fi
    fi
    echo "正在同步 vendor/one-lsp 到 $pinned"
    git -C "$base" submodule update --init --checkout -- vendor/one-lsp
    check_clean
  fi
  if [ "$(git -C "$server" rev-parse HEAD)" != "$pinned" ]; then
    echo "vendor/one-lsp 同步后仍与固定版本 $pinned 不一致，已停止安装。" >&2
    exit 1
  fi
else
  # A source archive may include a pre-exported submodule and its revision.
  pinned=$(cat "$server/.one-lsp.commit")
fi
if [ "$mode" = --server-only ]; then
  exec "$server/install.sh" --server-only
fi
mkdir -p "$output"

verify_revision() {
  if [ "$(unzip -p "$1" extension/bin/one-lsp.commit)" != "$pinned" ]; then
    echo "One LSP build revision does not match the pinned commit." >&2
    exit 1
  fi
}

if [ "$mode" = --server-vsix ] || [ "$mode" = --with-server ]; then
  provider="$output/one-lsp-server-$target.vsix"
  "$base/scripts/package-extension.sh" server "$target" "$provider"
  verify_revision "$provider"
fi
if [ "$mode" = --client-only ] || [ "$mode" = --with-server ]; then
  client="$output/one-lsp-client.vsix"
  "$base/scripts/package-extension.sh" client "$target" "$client"
  verify_revision "$client"
fi
if [ "$mode" = modular ]; then
  core="$output/one-lsp-$target.vsix"
  "$base/scripts/package-extension.sh" modular "$target" "$core"
  verify_revision "$core"
  "$base/scripts/package-languages.sh" "$output" "$@"
fi
