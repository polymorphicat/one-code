#!/bin/bash
# Build exactly one VSIX from the pinned checkout.
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
server="$base/vendor/one-lsp"
# A source-only server installation shares the same submodule check.
if [ "${1:-}" = --server-only ]; then
  [ "$#" -eq 1 ] || { echo 'Unexpected arguments for --server-only' >&2; exit 1; }
else
  if [ "${1:-}" = --client-only ]; then shift; fi
  output="$base"
  if [ "${1:-}" = --out-dir ]; then
    output="${2:?Expected a directory after --out-dir}"
    shift 2
  fi
  selection=
  if [ "$#" -gt 0 ] && { [ "$#" -ne 1 ] || [ "$1" != --all ]; }; then
    selection=$("$base/install.sh" --list-languages "$@")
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
if [ "${1:-}" = --server-only ]; then
  exec "$server/install.sh" --server-only
fi
mkdir -p "$output"

vsix="$output/one-code.vsix"
"$base/scripts/package-extension.sh" "$vsix" "$selection"
if [ "$(unzip -p "$vsix" extension/one-lsp.commit)" != "$pinned" ]; then
  echo "One LSP build revision does not match the pinned commit." >&2
  exit 1
fi
