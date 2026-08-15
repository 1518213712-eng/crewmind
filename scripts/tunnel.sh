#!/usr/bin/env bash
# Exposes the local Crewmind web app over an HTTPS Cloudflare tunnel so
# teammates elsewhere can reach it, without opening a port on this machine or
# revealing its home IP address.
#
# This is a STOPGAP for trying the product out, not a deployment. The URL is
# public — anyone who has it can reach the login page — so the invite-code
# registration and per-account passwords are what actually keep people out.
#
#   ./scripts/tunnel.sh
#
# It prints a https://<random>.trycloudflare.com URL, then rewrites .env and
# restarts nothing: the Vite dev server and the API both need to already be
# running (npm run dev:server / npm run dev:web), and you must restart BOTH
# after the first run so they pick up the new host in their allow-lists.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WEB_PORT="${CREWMIND_WEB_PORT:-5173}"
LOG="$(mktemp -t crewmind-tunnel)"

command -v cloudflared >/dev/null || { echo "cloudflared 未安装：brew install cloudflared"; exit 1; }

echo "启动隧道 → http://localhost:${WEB_PORT} ..."
cloudflared tunnel --url "http://localhost:${WEB_PORT}" --no-autoupdate >"$LOG" 2>&1 &
TUNNEL_PID=$!
trap 'kill "$TUNNEL_PID" 2>/dev/null || true' EXIT

URL=""
for _ in $(seq 1 60); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1 || true)"
  [ -n "$URL" ] && break
  sleep 1
done
[ -n "$URL" ] || { echo "隧道启动失败，日志：$LOG"; cat "$LOG"; exit 1; }

HOST="${URL#https://}"
python3 - "$REPO_ROOT/.env" "$HOST" "$URL" <<'PY'
import re, sys
env_path, host, url = sys.argv[1], sys.argv[2], sys.argv[3]
try:
    s = open(env_path).read()
except FileNotFoundError:
    s = ''
def upsert(text, key, value):
    if re.search(rf'^{key}=.*$', text, re.M):
        return re.sub(rf'^{key}=.*$', f'{key}={value}', text, flags=re.M)
    return text.rstrip('\n') + f'\n{key}={value}\n'
s = upsert(s, 'CREWMIND_ALLOWED_HOSTS', host)
s = upsert(s, 'CREWMIND_ALLOWED_ORIGINS', url)
open(env_path, 'w').write(s)
PY

cat <<EOF

  访问地址：$URL

  已写入 .env：CREWMIND_ALLOWED_HOSTS / CREWMIND_ALLOWED_ORIGINS
  首次运行后请重启 dev:web 与 dev:server，让它们读到这两个变量。

  注意：地址是公开的，任何拿到它的人都能看到登录页。真正的门是邀请码和密码。
  按 Ctrl-C 关闭隧道。

EOF
wait "$TUNNEL_PID"
