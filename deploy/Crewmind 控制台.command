#!/usr/bin/env bash
# Double-click entry point (macOS). Finder runs .command files in Terminal.app
# with a login shell, but that shell's PATH can still miss Homebrew or nvm
# depending on how the user's shell profile is set up — so we widen PATH with
# the usual suspects before giving up.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DEPLOY_DIR"

# Common Node install locations not always on a Terminal.app login shell's PATH.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/current/bin:$PATH"
if [ -d "$HOME/.nvm/versions/node" ]; then
  latest_nvm_node="$(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | sort -V | tail -1 || true)"
  [ -n "$latest_nvm_node" ] && export PATH="$HOME/.nvm/versions/node/$latest_nvm_node/bin:$PATH"
fi

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  没找到 node。"
  echo ""
  echo "  安装方法（任选一种）："
  echo "    1) brew install node        （需要先装 Homebrew: https://brew.sh）"
  echo "    2) 去 https://nodejs.org 下载 LTS 版安装包，双击安装"
  echo ""
  echo "  装好之后，重新双击这个文件即可。"
  echo ""
  read -n 1 -s -r -p "按任意键关闭这个窗口..."
  exit 1
fi

node_major="$(node -e 'console.log(process.versions.node.split(".")[0])')"
if [ "$node_major" -lt 20 ]; then
  echo ""
  echo "  当前 node 版本太旧（v$(node -v | tr -d v)），Crewmind 需要 >= 20。"
  echo "  升级：brew upgrade node   或去 https://nodejs.org 装新的 LTS 版本。"
  echo ""
  read -n 1 -s -r -p "按任意键关闭这个窗口..."
  exit 1
fi

echo "启动 Crewmind 控制台…（这个终端窗口开着，控制台才活着；关掉窗口 = 关掉控制台，但不会停掉已经启动的 Crewmind 服务）"
exec node "$DEPLOY_DIR/console.mjs"
