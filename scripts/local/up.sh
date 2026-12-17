#!/usr/bin/env bash
# Start the whole local app on the AWS Emulator (feature 018, make local-up). Runs until Ctrl+C.
#   tools + ports -> remember whether the emulator already runs -> scripts/emulator/up.sh -> guard
#   -> production API module on the emulator (app-infra.sh) -> Admin Pool MFA off -> test users
#   -> build the API -> supervisor.mjs (API, proxy, Expo; stays in the foreground)
# Env: EMULATOR_PORT (9297), LOCAL_PROXY_PORT (8082), LOCAL_API_PORT (8083). Expo web always uses 8081.
# Only touches the local container and loopback addresses, never real AWS (emu_env + emu_guard first).
# Cleanup has one owner: this script until the supervisor starts (a failure or Ctrl+C before that removes
# the emulator if this run started it), the supervisor afterwards.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/app-infra.sh"

LOCAL_DIR="${EMU_REPO_ROOT}/scripts/local"
EXPO_PORT=8081
LOCAL_PROXY_PORT="${LOCAL_PROXY_PORT:-8082}"
LOCAL_API_PORT="${LOCAL_API_PORT:-8083}"
LOCAL_BASH="${BASH:-bash}"
T0=$SECONDS

OWNED=0 # 1 = this run started the emulator
HANDOFF=0 # 1 = the supervisor owns the cleanup
LOGINS_FILE=""

cleanup() {
  local rc=$?
  trap '' INT TERM HUP # a second Ctrl+C must not abort the cleanup
  if [ "$HANDOFF" -eq 0 ]; then
    [ -z "$LOGINS_FILE" ] || rm -f "$LOGINS_FILE"
    if [ "$OWNED" -eq 1 ]; then
      log "Removing the emulator started by this run ..."
      "$LOCAL_BASH" "${EMU_REPO_ROOT}/scripts/emulator/down.sh" || true
    fi
  fi
  return "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

check_port_number() { # <name> <value>
  case "$2" in "" | *[!0-9]*) die "$1 must be a number between 1024 and 65535 (got '$2')" ;; esac
  if [ "$2" -lt 1024 ] || [ "$2" -gt 65535 ]; then die "$1 must be between 1024 and 65535 (got '$2')"; fi
}

# port_owner <port>: best effort name of the program that listens, empty if unknown
port_owner() {
  local pid="" name=""
  if emu_have_tool netstat && emu_have_tool tasklist; then
    pid="$(netstat -ano 2> /dev/null | tr -d '\r' | awk -v p=":$1" '$1 == "TCP" && $4 == "LISTENING" && substr($2, length($2) - length(p) + 1) == p { print $5; exit }' || true)"
    if [ -n "$pid" ]; then
      name="$(MSYS2_ARG_CONV_EXCL='*' tasklist /FI "PID eq ${pid}" /FO CSV /NH 2> /dev/null | tr -d '\r' | awk -F'","' 'NR == 1 { gsub(/^"/, "", $1); print $1 }' || true)"
    fi
  elif emu_have_tool lsof; then
    name="$(lsof -nP -iTCP:"$1" -sTCP:LISTEN 2> /dev/null | awk 'NR == 2 { print $1 " (pid " $2 ")" }' || true)"
  fi
  if [ -n "$name" ] && [ -n "$pid" ]; then printf '%s (pid %s)' "$name" "$pid"; else printf '%s' "$name"; fi
}

check_local_ports() {
  local tmp p who bad="" desc
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/localports.XXXXXX")"
  for p in "$EXPO_PORT" "$LOCAL_PROXY_PORT" "$LOCAL_API_PORT"; do
    ( if emu_port_in_use "$p"; then : > "${tmp}/${p}"; fi ) &
  done
  wait
  for p in "$EXPO_PORT" "$LOCAL_PROXY_PORT" "$LOCAL_API_PORT"; do
    [ -e "${tmp}/${p}" ] || continue
    case "$p" in
      "$EXPO_PORT") desc="Expo web" ;;
      "$LOCAL_PROXY_PORT") desc="proxy, set LOCAL_PROXY_PORT to change" ;;
      *) desc="API, set LOCAL_API_PORT to change" ;;
    esac
    who="$(port_owner "$p")"
    bad="${bad}port ${p} (${desc}) is in use${who:+ by ${who}}; stop it and try again. "
  done
  rm -rf "${tmp:?}"
  [ -z "$bad" ] || die "$bad"
}

emu_env
check_port_number LOCAL_PROXY_PORT "$LOCAL_PROXY_PORT"
check_port_number LOCAL_API_PORT "$LOCAL_API_PORT"
if [ "$LOCAL_PROXY_PORT" = "$EXPO_PORT" ] || [ "$LOCAL_API_PORT" = "$EXPO_PORT" ] || [ "$LOCAL_PROXY_PORT" = "$LOCAL_API_PORT" ]; then
  die "LOCAL_PROXY_PORT (${LOCAL_PROXY_PORT}), LOCAL_API_PORT (${LOCAL_API_PORT}) and the Expo port ${EXPO_PORT} must differ"
fi

# 1. tools and ports
emu_preflight
emu_have_tool node || die "missing required tool: node (Node.js)"
[ -f "${EMU_REPO_ROOT}/frontend/node_modules/expo/bin/cli" ] \
  || die "frontend/node_modules is missing - run: cd frontend && npm ci"
check_local_ports

# 2. remember whether the emulator already runs; only an emulator started here is removed again
if emu_is_running; then
  OWNED=0
  log "The emulator is already running and keeps running when this command ends."
else
  OWNED=1
fi

# 3. emulator, guard
"$LOCAL_BASH" "${EMU_REPO_ROOT}/scripts/emulator/up.sh"
emu_guard

# 4. production API module on the emulator. A fresh emulator is empty, so state of an earlier run is stale.
APP_DIR="$(app_infra_dir)"
if [ "$OWNED" -eq 1 ]; then
  rm -f "${APP_DIR}"/terraform.tfstate "${APP_DIR}"/terraform.tfstate.backup
fi
app_infra_apply
app_infra_verify

TABLE_NAME="$(app_infra_envval TABLE_NAME)"
IMAGE_BUCKET="$(app_infra_envval IMAGE_BUCKET)"
USER_POOL_ID="$(app_infra_envval USER_POOL_ID)"
ADMIN_POOL_ID="$(app_infra_envval ADMIN_POOL_ID)"
USER_POOL_CLIENT_ID="$(app_infra_envval USER_POOL_CLIENT_ID)"
ADMIN_POOL_CLIENT_ID="$(app_infra_envval ADMIN_POOL_CLIENT_ID)"

# 5. Admin Pool without MFA: the emulated login page cannot serve the challenge. Terraform may switch it
# on again with every emulator start, so this runs on every start. infra/modules/auth is unchanged.
log "Admin Pool: MFA off (local only) ..."
aws cognito-idp set-user-pool-mfa-config --user-pool-id "$ADMIN_POOL_ID" --mfa-configuration OFF > /dev/null

# 6. test users with new random passwords (policy: min 12 characters, upper, lower, digit)
gen_password() {
  local r
  r="$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 20 || true)"
  [ "${#r}" -eq 20 ] || die "could not generate a random password"
  printf 'Aa1%s' "$r"
}

# ensure_user <pool-id> <email> <password>: create if missing (kept otherwise), set a new permanent password
ensure_user() {
  if ! aws cognito-idp admin-get-user --user-pool-id "$1" --username "$2" > /dev/null 2>&1; then
    aws cognito-idp admin-create-user --user-pool-id "$1" --username "$2" \
      --user-attributes "Name=email,Value=$2" "Name=email_verified,Value=true" --message-action SUPPRESS > /dev/null
  fi
  aws cognito-idp admin-set-user-password --user-pool-id "$1" --username "$2" --password "$3" --permanent > /dev/null
}

log "Test users ..."
umask 077
PW_VISITOR="$(gen_password)"
PW_ORGANIZER="$(gen_password)"
PW_APPLICANT="$(gen_password)"
PW_ADMIN="$(gen_password)"
# in parallel: every aws call takes seconds on Windows
user_pids=""
ensure_user "$USER_POOL_ID" "visitor@example.test" "$PW_VISITOR" &
user_pids="$user_pids $!"
ensure_user "$USER_POOL_ID" "organizer@example.test" "$PW_ORGANIZER" &
user_pids="$user_pids $!"
ensure_user "$USER_POOL_ID" "applicant@example.test" "$PW_APPLICANT" &
user_pids="$user_pids $!"
ensure_user "$ADMIN_POOL_ID" "admin@example.test" "$PW_ADMIN" &
user_pids="$user_pids $!"
users_ok=1
for p in $user_pids; do wait "$p" || users_ok=0; done
[ "$users_ok" -eq 1 ] || die "creating the test users failed (is the emulator healthy? see: docker logs ${EMU_CONTAINER})"
# Nobody joins the creator group here: the seed (T-8) does it through the app's own approval flow.

# logins.json: read by the supervisor (summary) and by the e2e checks; deleted when the app stops
LOGINS_FILE="${APP_DIR}/logins.json"
printf '{"visitor":{"email":"visitor@example.test","password":"%s"},"organizer":{"email":"organizer@example.test","password":"%s"},"applicant":{"email":"applicant@example.test","password":"%s"},"admin":{"email":"admin@example.test","password":"%s"}}\n' \
  "$PW_VISITOR" "$PW_ORGANIZER" "$PW_APPLICANT" "$PW_ADMIN" > "$LOGINS_FILE"
chmod 600 "$LOGINS_FILE" 2> /dev/null || true
unset PW_VISITOR PW_ORGANIZER PW_APPLICANT PW_ADMIN

# 7. build the API
API_BIN="${APP_DIR}/api$(go env GOEXE 2> /dev/null | tr -d '\r' || true)"
log "Building the API ..."
(cd "${EMU_REPO_ROOT}/backend" && go build -o "$(emu_native_path "$API_BIN")" ./cmd/api)

# 8. hand over to the supervisor (API, proxy, Expo, summary, stop)
export EMU_ENDPOINT="$AWS_ENDPOINT_URL" EMU_CA_FILE="$EMU_CA" EMU_CREDENTIALS_FILE="$EMU_CREDS"
export GATEWAY_URL IMAGE_BUCKET TABLE_NAME USER_POOL_ID ADMIN_POOL_ID USER_POOL_CLIENT_ID ADMIN_POOL_CLIENT_ID
export API_URL="http://127.0.0.1:${LOCAL_API_PORT}" APP_ORIGIN="http://localhost:${EXPO_PORT}"
export LOCAL_PROXY_PORT LOCAL_API_PORT EMULATOR_PORT
export LOCAL_REPO_ROOT LOCAL_APP_DIR LOCAL_API_BIN LOCAL_BASH LOCAL_EMULATOR_OWNED LOCAL_PREP_SECONDS
LOCAL_REPO_ROOT="$(emu_native_path "$EMU_REPO_ROOT")"
LOCAL_APP_DIR="$(emu_native_path "$APP_DIR")"
LOCAL_API_BIN="$(emu_native_path "$API_BIN")"
LOCAL_EMULATOR_OWNED="$OWNED"
LOCAL_PREP_SECONDS=$((SECONDS - T0))

log "Prepared in ${LOCAL_PREP_SECONDS}s. Starting API, proxy and Expo ..."
HANDOFF=1
# Ctrl+C reaches the supervisor itself; this script only has to survive until it is done.
trap ':' INT TERM HUP
rc=0
node "$(emu_native_path "${LOCAL_DIR}/supervisor.mjs")" || rc=$?
exit "$rc"
