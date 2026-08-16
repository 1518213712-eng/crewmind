#!/usr/bin/env bash
# Double-click entry point (Linux). Works from a file manager that runs
# .sh scripts directly, or from a terminal: ./crewmind-console.sh
# See crewmind-console.desktop for a launcher-menu entry.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DEPLOY_DIR"

# Common Node install locations that a GUI-launched process's PATH can miss.
export PATH="/usr/local/bin:/usr/bin:$HOME/.nvm/current/bin:$PATH"
if [ -d "$HOME/.nvm/versions/node" ]; then
  latest_nvm_node="$(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | sort -V | tail -1 || true)"
  [ -n "$latest_nvm_node" ] && export PATH="$HOME/.nvm/versions/node/$latest_nvm_node/bin:$PATH"
fi

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  没找到 node。"
  echo ""
  echo "  安装方法（任选一种）："
  echo "    1) 用发行版包管理器: sudo apt install -y nodejs npm   （版本较旧时改用下面的方法）"
  echo "    2) NodeSource 源装新版: https://github.com/nodesource/distributions"
  echo "    3) nvm: https://github.com/nvm-sh/nvm"
  echo ""
  echo "  装好之后，重新运行这个脚本即可。"
  echo ""
  read -n 1 -s -r -p "按任意键关闭..." || true
  exit 1
fi

node_major="$(node -e 'console.log(process.versions.node.split(".")[0])')"
if [ "$node_major" -lt 20 ]; then
  echo ""
  echo "  当前 node 版本太旧（v$(node -v | tr -d v)），Crewmind 需要 >= 20。"
  echo "  升级参考: https://github.com/nodesource/distributions 或 nvm install --lts"
  echo ""
  read -n 1 -s -r -p "按任意键关闭..." || true
  exit 1
fi

echo "启动 Crewmind 控制台…（这个终端窗口开着，控制台才活着；关掉窗口 = 关掉控制台，但不会停掉已经启动的 Crewmind 服务）"
exec node "$DEPLOY_DIR/console.mjs"
