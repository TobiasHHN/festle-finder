#!/usr/bin/env bash
# End-to-end checks against the running local app (feature 018, T-9, make local-test).
# Start the app first, in another terminal: make local-up (bash scripts/local/up.sh).
#   emu_env -> emu_guard -> .emulator/ files (env, logins.json, gateway_url) -> app must answer -> node --test
# Black box: everything goes through the proxy like the browser does. Only the AWS CLI (emulator, after the
# guard) is used to create and delete the temporary test user and to read the deployed routes.
# Extra arguments go to node --test, e.g.: bash scripts/local/test.sh --test-name-pattern=AC-6
# Env: EMULATOR_PORT (9297), LOCAL_PROXY_PORT (8082), LOCAL_API_PORT (8083). Same values as for local-up.
# Never prints tokens or passwords.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../emulator/lib.sh"

LOCAL_DIR="${EMU_REPO_ROOT}/scripts/local"
EXPO_PORT=8081
LOCAL_PROXY_PORT="${LOCAL_PROXY_PORT:-8082}"
LOCAL_API_PORT="${LOCAL_API_PORT:-8083}"

emu_have_tool node || die "missing required tool: node (Node.js)"
emu_have_tool aws || die "missing required tool: aws (AWS CLI, used against the emulator only)"
for v in LOCAL_PROXY_PORT LOCAL_API_PORT; do
  case "${!v}" in "" | *[!0-9]*) die "${v} must be a number (got '${!v}')" ;; esac
done

emu_env

APP_DIR="${EMU_DIR}/app-${EMULATOR_PORT}"
ENV_FILE="${EMU_DIR}/env"
LOGINS_FILE="${APP_DIR}/logins.json"
GATEWAY_FILE="${APP_DIR}/gateway_url"
NOT_RUNNING="the local app is not running - start it in another terminal with: make local-up (bash scripts/local/up.sh)"

[ -f "$ENV_FILE" ] || die "${ENV_FILE} not found: ${NOT_RUNNING}"
[ -f "$LOGINS_FILE" ] || die "${LOGINS_FILE} not found (it exists only while the app runs): ${NOT_RUNNING}"
[ -f "$GATEWAY_FILE" ] || die "${GATEWAY_FILE} not found: ${NOT_RUNNING}"

emu_guard # real AWS is never contacted: endpoint, credentials and account are the emulator's

if ! emu_port_in_use "$EXPO_PORT"; then die "nothing answers on 127.0.0.1:${EXPO_PORT} (Expo web): ${NOT_RUNNING}"; fi
if ! emu_port_in_use "$LOCAL_PROXY_PORT"; then die "nothing answers on 127.0.0.1:${LOCAL_PROXY_PORT} (proxy): ${NOT_RUNNING}"; fi
if ! emu_port_in_use "$LOCAL_API_PORT"; then die "nothing answers on 127.0.0.1:${LOCAL_API_PORT} (API): ${NOT_RUNNING}"; fi

export E2E_ENV_FILE E2E_LOGINS_FILE E2E_GATEWAY_FILE E2E_APP_DIR E2E_ROUTES_FILE E2E_EXPO_PORT E2E_PROXY_PORT E2E_API_PORT E2E_APP_ORIGIN E2E_EMULATOR_PORT
E2E_ENV_FILE="$(emu_native_path "$ENV_FILE")"
E2E_LOGINS_FILE="$(emu_native_path "$LOGINS_FILE")"
E2E_GATEWAY_FILE="$(emu_native_path "$GATEWAY_FILE")"
E2E_APP_DIR="$(emu_native_path "$APP_DIR")"
E2E_ROUTES_FILE="$(emu_native_path "${EMU_REPO_ROOT}/infra/modules/api/routes.tf")"
E2E_EXPO_PORT="$EXPO_PORT"
E2E_PROXY_PORT="$LOCAL_PROXY_PORT"
E2E_API_PORT="$LOCAL_API_PORT"
E2E_APP_ORIGIN="http://localhost:${EXPO_PORT}"
E2E_EMULATOR_PORT="$EMULATOR_PORT"

files=()
while IFS= read -r f; do
  [ -n "$f" ] && files+=("$(emu_native_path "$f")")
done <<EOT
$(find "${LOCAL_DIR}/e2e" -maxdepth 1 -type f -name '*.test.mjs' | LC_ALL=C sort)
EOT
[ "${#files[@]}" -gt 0 ] || die "no test files in ${LOCAL_DIR}/e2e"

log "Running ${#files[@]} end-to-end test files against the local app (proxy :${LOCAL_PROXY_PORT}, API :${LOCAL_API_PORT}) ..."
# one file after the other: the checks share the sample data and the API log
rc=0
node --test --test-concurrency=1 "$@" "${files[@]}" || rc=$?
if [ "$rc" -ne 0 ]; then
  log "End-to-end checks FAILED (exit ${rc}). Logs: ${APP_DIR}/api.log, ${APP_DIR}/proxy.log"
  exit "$rc"
fi
log "End-to-end checks passed."
