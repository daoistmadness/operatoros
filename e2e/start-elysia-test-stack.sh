#!/usr/bin/env bash
set -euo pipefail

if [[ "${1:-}" == "--validate" ]]; then exit 0; fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
workspace="${1:?workspace required}"
logs="${2:?log directory required}"
database="${OPERATOROS_E2E_DATABASE:?OPERATOROS_E2E_DATABASE is required}"
source "$repo_root/scripts/validate-wsl-bun.sh"
operatoros_wsl_prepare_bun "$repo_root" || { printf '%s\n' "$OPERATOROS_WSL_TOOLCHAIN_ERROR" >&2; exit 2; }
bun "$repo_root/e2e/helpers/create-test-workspace.ts" \
  --database "$database" \
  --runtime-root "$(dirname -- "$workspace")" \
  --repository-root "$repo_root" >/dev/null
mkdir -p "$workspace/runtime" "$logs" "$workspace/state/backups"
case "$database" in "$workspace"/*) ;; *) exit 2 ;; esac
[[ -f "$database" ]] || exit 2

bun_bin="$(dirname -- "$OPERATOROS_BUN_REALPATH")"

choose_port() {
  bun "$repo_root/e2e/helpers/choose-port.ts" "$1" "$2"
}

backend_port="$(choose_port "${OPERATOROS_E2E_BACKEND_PORT:-8090}" "${OPERATOROS_E2E_BACKEND_PORT:-8199}")"
frontend_port="$backend_port"
backend_log="$logs/elysia-backend.log"
frontend_log="$logs/elysia-frontend.log"
: >"$backend_log"
: >"$frontend_log"
backend_pid=""

group_is_running() {
  ps -eo pgid=,stat= | awk -v group="$1" '$1 == group && $2 !~ /^Z/ { live=1 } END { exit(live ? 0 : 1) }'
}
stop_group() {
  local pid="$1" elapsed=0
  [[ -n "$pid" ]] || return 0
  kill -INT -- "-$pid" 2>/dev/null || true
  while group_is_running "$pid" && (( elapsed < 100 )); do sleep 0.1; ((elapsed += 1)); done
  if group_is_running "$pid"; then kill -TERM -- "-$pid" 2>/dev/null || true; fi
  elapsed=0
  while group_is_running "$pid" && (( elapsed < 50 )); do sleep 0.1; ((elapsed += 1)); done
  if group_is_running "$pid"; then kill -KILL -- "-$pid" 2>/dev/null || true; fi
}
cleanup() { stop_group "$backend_pid"; }
trap cleanup EXIT INT TERM

export DATABASE_URL="sqlite:///$database"
export HOST=127.0.0.1
export PORT="$backend_port"
export NODE_ENV=production
export OPERATOROS_DEV_RELOAD=0
server_entry=apps/api/src/server.ts
if [[ "${OPERATOROS_E2E_DEVELOPMENT:-false}" == true ]]; then
  server_entry=scripts/dev-bun.ts
else
  export OPERATOROS_FRONTEND_DIR="$repo_root/apps/web/build/client"
  (cd "$repo_root/apps/web" && bun run build) >"$frontend_log" 2>&1
fi
export AUTH_COOKIE_SECRET="${AUTH_COOKIE_SECRET:?AUTH_COOKIE_SECRET is required}"
export COOKIE_SECURE=false
export ENABLE_DESTRUCTIVE_OPERATIONS="${ENABLE_DESTRUCTIVE_OPERATIONS:-false}"
export OPERATOROS_DATA_DIR="$workspace/state"
export BACKUP_DIR="$workspace/state/backups"
export OPERATOROS_ISOLATED_TEST=true
export ALLOWED_ORIGINS="http://127.0.0.1:$frontend_port,http://localhost:$frontend_port,http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173"

(
  cd "$repo_root"
  if [[ " $(id -G) " == *" 1000 "* ]]; then
    exec setsid env PATH="$bun_bin:/usr/bin:/bin" bun --no-env-file "$server_entry"
  fi
  if [[ "${CI:-false}" != true ]] || ! command -v setpriv >/dev/null 2>&1; then
    printf '%s\n' "E2E production server requires GID 1000 access." >&2
    exit 2
  fi
  exec setsid sudo -n --preserve-env=ALLOWED_ORIGINS,AUTH_COOKIE_SECRET,BACKUP_DIR,BACKUP_ENCRYPTION_KEY,BACKUP_ENCRYPTION_KEY_ID,COOKIE_SECURE,DATABASE_URL,ENABLE_DESTRUCTIVE_OPERATIONS,HOST,LOGIN_RATE_LIMIT_GLOBAL,LOGIN_RATE_LIMIT_PER_ACCOUNT,LOGIN_RATE_LIMIT_PER_IP,NODE_ENV,OPERATOROS_DATA_DIR,OPERATOROS_DEV_RELOAD,OPERATOROS_FRONTEND_DIR,OPERATOROS_ISOLATED_TEST,PORT setpriv --reuid "$(id -u)" --regid 1000 --groups 1000 -- env PATH="$bun_bin:/usr/bin:/bin" bun --no-env-file "$server_entry"
) >"$backend_log" 2>&1 &
backend_pid=$!

wait_until_ready() {
  local url="$1" pid="$2" log="$3" elapsed=0
  while (( elapsed < 60 )); do
    if curl --fail --silent --max-time 2 --header 'Accept: text/html' --output /dev/null "$url" 2>/dev/null; then return 0; fi
    if ! ps -p "$pid" >/dev/null 2>&1; then tail -n 30 "$log" >&2 || true; return 1; fi
    sleep 1
    ((elapsed += 1))
  done
  tail -n 30 "$log" >&2 || true
  return 1
}
wait_until_ready "http://127.0.0.1:$backend_port/health" "$backend_pid" "$backend_log"

wait_until_ready "http://127.0.0.1:$frontend_port/" "$backend_pid" "$backend_log"
printf '{"status":"ready","backend":"elysia","backend_url":"http://127.0.0.1:%s","frontend_url":"http://127.0.0.1:%s","backend_pid":%s}\n' "$backend_port" "$frontend_port" "$backend_pid" >"$workspace/ports.json"
trap - EXIT INT TERM
