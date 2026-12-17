#!/usr/bin/env bash
# Feature 018 T-6 (AC-1, AC-2, AC-8, AC-12): scripts/local/up.sh with stubbed docker, aws, terraform, go, curl and a
# fake node (the stub dir's node would shadow the real one after setup_stubs). No Docker, no AWS, no network.
# Needs the real ports 8081 (Expo) and the two proxy/API test ports to be free; skipped when 8081 is busy
# (for example while the local app runs).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
UP="${REPO_ROOT}/scripts/local/up.sh"
export EMULATOR_PORT=19297
export EMU_WAIT_SECONDS=2 EMU_WAIT_INTERVAL=0.2
export LOCAL_PROXY_PORT=18082 LOCAL_API_PORT=18083
REAL_NODE="$(command -v node)"
TMP_BASE="${TMPDIR:-/tmp}"

port_busy() { (exec 3<> "/dev/tcp/127.0.0.1/$1") 2> /dev/null; }
if port_busy 8081 || port_busy 18082 || port_busy 18083; then
  echo "SKIP test_local_up (port 8081, 18082 or 18083 is in use, probably by the local app)"
  exit 0
fi

# new_case: fresh stubs, a fresh .emulator, standard answers, and a fake node that records what it got.
# FAKE_NODE_EXIT: exit code of the fake supervisor; FAKE_GO_SLEEP=1: `go build` blocks (interrupt tests).
new_case() {
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  MYBIN="${STUB_DIR}/mybin"
  mkdir -p "$MYBIN"
  cat > "${MYBIN}/node" << 'EOF'
#!/bin/bash
echo "node $* OWNED=${LOCAL_EMULATOR_OWNED:-} PROXY=${LOCAL_PROXY_PORT:-} API=${LOCAL_API_PORT:-} BIN=${LOCAL_API_BIN:-} GATEWAY=${GATEWAY_URL:-} LOGINS=$([ -f "${LOCAL_APP_DIR}/logins.json" ] && echo present || echo missing)" >> "$STUB_LOG"
cp "${LOCAL_APP_DIR}/logins.json" "${STUB_DIR}/logins.copy" 2> /dev/null || true
exit "${FAKE_NODE_EXIT:-0}"
EOF
  cat > "${MYBIN}/go" << 'EOF'
#!/bin/bash
echo "go $*" >> "$STUB_LOG"
env | grep '^AWS_' | LC_ALL=C sort | sed 's/^/go: /' >> "${STUB_DIR}/env.log" || true
case "$1" in env) [ -z "${FAKE_GOEXE:-}" ] || echo "$FAKE_GOEXE"; exit 0 ;; esac
if [ -n "${FAKE_GO_SLEEP:-}" ]; then
  echo $$ > "${STUB_DIR}/go.pid"
  exec sleep 30
fi
exit 0
EOF
  chmod +x "${MYBIN}/node" "${MYBIN}/go"
  PATH="${MYBIN}:${PATH}"
  export PATH
  stub_respond aws "sts get-caller-identity" 0 "${1:-000000000000}"
  stub_respond aws "head-bucket" 1 ""
  stub_respond aws "admin-get-user" 0 "{}"
  stub_respond terraform "gateway_endpoint" 0 "https://127.0.0.1:19300"
  stub_respond terraform "console" 0 '"partyfinder-dev-emulator-images"'
  stub_respond terraform "table_name" 0 "partyfinder-dev-emulator-table"
  stub_respond terraform "admin_pool_id" 0 "eu-central-1_admin"
  stub_respond terraform "user_pool_client_id" 0 "userclient123"
  stub_respond terraform "admin_pool_client_id" 0 "adminclient456"
  stub_respond terraform "user_pool_id" 0 "eu-central-1_users"
  stub_respond docker "exec partyfinder-emulator aws-emulator" 0 "Version: 1.0.1289"
  stub_respond curl "-i https://127.0.0.1:19300/health" 0 "$(printf 'HTTP/1.1 200 OK\r\nx-local-context: 1')"
  stub_respond curl "http_code" 0 "401"
}

emulator_running() { stub_respond docker "ps --filter" 0 "partyfinder-emulator"; }
container_exists() { stub_respond docker "ps -a" 0 "partyfinder-emulator"; }

# --- happy path, emulator started by this run (AC-1, AC-2, AC-12) ------------------------------------------------------
(
  new_case
  export FAKE_GOEXE="" FAKE_NODE_EXIT=2 # exit code of the supervisor is passed on, nothing is cleaned up by up.sh after the hand-over
  mkdir -p "${EMU_DIR}/app-${EMULATOR_PORT}"
  echo stale > "${EMU_DIR}/app-${EMULATOR_PORT}/terraform.tfstate"
  assert_exit 2 bash "$UP"
  [ -d "$EMU_DIR" ] || fail ".emulator must stay after the hand-over (the supervisor removes it)"
  assert_log_order "docker info" "docker run" "aws sts get-caller-identity" "app-19297" \
    "set-user-pool-mfa-config --user-pool-id eu-central-1_admin --mfa-configuration OFF" \
    "admin-set-user-password" "go build" "node "
  # order from the plan: emulator/up.sh -> guard -> app module -> MFA -> users -> build -> supervisor
  assert_log_order "aws s3api create-bucket" "gateway_endpoint" "set-user-pool-mfa-config" "admin-set-user-password" "go build"
  [ ! -e "${EMU_DIR}/app-${EMULATOR_PORT}/terraform.tfstate" ] || fail "state of an earlier emulator must be deleted after a fresh start"
  node_line="$(grep '^node ' "$STUB_LOG")"
  assert_contains "$node_line" "supervisor.mjs"
  assert_contains "$node_line" "OWNED=1"
  assert_contains "$node_line" "PROXY=18082 API=18083"
  assert_contains "$node_line" "GATEWAY=https://127.0.0.1:19300"
  assert_contains "$node_line" "LOGINS=present"
  assert_contains "$node_line" "/app-19297/api"
  case "$node_line" in *"/api.exe"*) fail "no .exe expected here" ;; esac
  assert_log_contains "go build -o"
  assert_log_contains "./cmd/api"
  # the supervisor owns the cleanup after the hand-over: up.sh itself removes nothing
  assert_log_not_contains "docker stop"
  # users (AC-2): four, all @example.test, none in the creator group, strong distinct passwords
  [ "$(grep -c 'admin-set-user-password' "$STUB_LOG")" -eq 4 ] || fail "expected 4 admin-set-user-password calls"
  assert_log_contains "admin-set-user-password --user-pool-id eu-central-1_admin --username admin@example.test"
  for u in visitor organizer applicant; do
    assert_log_contains "admin-set-user-password --user-pool-id eu-central-1_users --username ${u}@example.test"
  done
  assert_log_not_contains "admin-add-user-to-group"
  assert_log_not_contains "admin-create-user" # all four exist in this case (admin-get-user answers 0): kept
  pws="$(sed -n 's/.*--password \([^ ]*\) --permanent.*/\1/p' "$STUB_LOG")"
  [ "$(printf '%s\n' "$pws" | sort -u | wc -l | tr -d ' ')" -eq 4 ] || fail "passwords must differ: $pws"
  for p in $pws; do
    [ "${#p}" -ge 12 ] || fail "password too short"
    case "$p" in *[A-Z]*) ;; *) fail "no upper case" ;; esac
    case "$p" in *[a-z]*) ;; *) fail "no lower case" ;; esac
    case "$p" in *[0-9]*) ;; *) fail "no digit" ;; esac
    case "$LAST_OUTPUT" in *"$p"*) fail "a password was printed by up.sh" ;; esac
  done
  # the logins file has all four roles and the same passwords
  logins="$(cat "${STUB_DIR}/logins.copy")"
  for r in visitor organizer applicant admin; do assert_contains "$logins" "\"${r}\":{\"email\":\"${r}@example.test\""; done
  for p in $pws; do assert_contains "$logins" "\"password\":\"${p}\""; done
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) ;; # no POSIX modes on Windows
    *) [ "$(stat -c %a "${EMU_DIR}/app-${EMULATOR_PORT}/logins.json" 2> /dev/null || stat -f %Lp "${EMU_DIR}/app-${EMULATOR_PORT}/logins.json")" = "600" ] || fail "logins.json must be mode 600" ;;
  esac
  # no AWS call goes anywhere but the emulator (emu_env)
  if grep -E 'aws_access_key|AWS_PROFILE' "${STUB_DIR}/env.log" > /dev/null 2>&1; then fail "real AWS credentials in the environment"; fi
)

# --- a missing user is created (silent, verified e-mail), an existing one is kept ---------------------------------------------
(
  new_case
  export FAKE_GOEXE=".exe" # Windows: the API binary gets the suffix
  rm -rf "${STUB_DIR}/resp/aws"
  stub_respond aws "sts get-caller-identity" 0 "000000000000"
  stub_respond aws "head-bucket" 1 ""
  stub_respond aws "get-user --user-pool-id eu-central-1_users --username organizer@example.test" 0 "{}"
  stub_respond aws "get-user --user-pool-id eu-central-1_users --username visitor@example.test" 0 "{}"
  stub_respond aws "get-user --user-pool-id eu-central-1_users --username applicant@example.test" 255 ""
  stub_respond aws "get-user --user-pool-id eu-central-1_admin" 255 ""
  assert_exit 0 bash "$UP"
  [ "$(grep -c 'admin-create-user' "$STUB_LOG")" -eq 2 ] || fail "expected 2 created users: $(grep -c admin-create-user "$STUB_LOG")"
  assert_log_contains "admin-create-user --user-pool-id eu-central-1_users --username applicant@example.test --user-attributes Name=email,Value=applicant@example.test Name=email_verified,Value=true --message-action SUPPRESS"
  assert_log_contains "admin-create-user --user-pool-id eu-central-1_admin --username admin@example.test"
  assert_log_order "admin-create-user --user-pool-id eu-central-1_admin" "admin-set-user-password --user-pool-id eu-central-1_admin"
  assert_contains "$(grep '^node ' "$STUB_LOG")" "/app-19297/api.exe"
)

# --- emulator running before: kept, state kept, supervisor told OWNED=0; exit code of the supervisor passed on (AC-1) -------------------------------------------------
(
  new_case
  emulator_running
  export FAKE_NODE_EXIT=3 # the supervisor's exit code is passed on; up.sh cleans up nothing after the hand-over
  mkdir -p "${EMU_DIR}/app-${EMULATOR_PORT}"
  echo state > "${EMU_DIR}/app-${EMULATOR_PORT}/terraform.tfstate"
  assert_exit 3 bash "$UP"
  assert_contains "$LAST_OUTPUT" "keeps running"
  assert_log_not_contains "docker run"
  assert_log_not_contains "docker stop"
  assert_contains "$(grep '^node ' "$STUB_LOG")" "OWNED=0"
  [ -f "${EMU_DIR}/app-${EMULATOR_PORT}/terraform.tfstate" ] || fail "state must be kept when the emulator was running"
)

# --- failing step after a fresh start removes the emulator; an emulator that ran before is kept (AC-1) -------------------------
(
  new_case
  container_exists
  stub_respond terraform "app-19297" 1 ""
  # the order matters: the failing answer must be found first, so rebuild the terraform answers behind it
  rm -rf "${STUB_DIR}/resp/terraform"
  stub_respond terraform "app-19297" 1 ""
  stub_respond terraform "console" 0 '"partyfinder-dev-emulator-images"'
  stub_respond terraform "table_name" 0 "partyfinder-dev-emulator-table"
  stub_respond terraform "admin_pool_id" 0 "eu-central-1_admin"
  stub_respond terraform "user_pool_client_id" 0 "userclient123"
  stub_respond terraform "admin_pool_client_id" 0 "adminclient456"
  stub_respond terraform "user_pool_id" 0 "eu-central-1_users"
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "terraform for the emulated API failed"
  assert_log_order "docker run" "app-19297" "docker stop partyfinder-emulator" "docker rm partyfinder-emulator"
  assert_log_not_contains "go build"
  assert_log_not_contains "node "
  [ ! -d "$EMU_DIR" ] || fail ".emulator must be deleted after a failed fresh start"
)
(
  new_case
  emulator_running
  rm -rf "${STUB_DIR}/resp/terraform"
  stub_respond terraform "app-19297" 1 ""
  stub_respond terraform "console" 0 '"partyfinder-dev-emulator-images"'
  stub_respond terraform "table_name" 0 "partyfinder-dev-emulator-table"
  stub_respond terraform "admin_pool_id" 0 "eu-central-1_admin"
  stub_respond terraform "user_pool_client_id" 0 "userclient123"
  stub_respond terraform "admin_pool_client_id" 0 "adminclient456"
  stub_respond terraform "user_pool_id" 0 "eu-central-1_users"
  assert_exit 1 bash "$UP"
  assert_log_not_contains "docker stop"
  assert_log_not_contains "docker rm"
  [ -d "$EMU_DIR" ] || fail ".emulator of a running emulator must stay"
)

# --- a failing guard (foreign account) aborts before any app call and removes only an emulator of this run --------------------
(
  new_case 123456789012
  container_exists
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "guard"
  assert_log_not_contains "app-19297"
  assert_log_not_contains "admin-set-user-password"
  assert_log_not_contains "set-user-pool-mfa-config"
  assert_log_order "docker run" "docker stop partyfinder-emulator"
)

# --- interrupted preparation (SIGTERM while `go build` runs) --------------------------------------------------------------------
interrupt_case() { # <running|fresh>
  new_case
  export FAKE_GO_SLEEP=1
  container_exists
  [ "$1" = running ] && emulator_running
  bash "$UP" > "${STUB_DIR}/up.out" 2>&1 < /dev/null &
  local up_pid=$! i=0
  while [ ! -s "${STUB_DIR}/go.pid" ]; do
    sleep 0.5
    i=$((i + 1))
    [ "$i" -lt 240 ] || { kill "$up_pid" 2> /dev/null || true; fail "up.sh never reached go build: $(cat "${STUB_DIR}/up.out")"; }
  done
  kill -TERM "$up_pid" "$(cat "${STUB_DIR}/go.pid")" 2> /dev/null || true
  local rc=0
  wait "$up_pid" || rc=$?
  [ "$rc" -ne 0 ] || fail "interrupted up.sh must not exit 0"
}
(
  interrupt_case fresh
  assert_log_order "go build" "docker stop partyfinder-emulator" "docker rm partyfinder-emulator"
  assert_log_not_contains "node "
  [ ! -d "$EMU_DIR" ] || fail ".emulator must be deleted after an interrupted fresh start"
)
(
  interrupt_case running
  assert_log_contains "go build"
  assert_log_not_contains "docker stop"
  assert_log_not_contains "node "
  [ ! -e "${EMU_DIR}/app-${EMULATOR_PORT}/logins.json" ] || fail "logins.json must be deleted after an interrupt"
)

# --- ports -----------------------------------------------------------------------------------------------------------------------
listener() { # <port>: a real listener, ends itself after 120 s
  "$REAL_NODE" -e 'const s=require("net").createServer().listen(Number(process.argv[1]),"127.0.0.1");setTimeout(()=>process.exit(0),120000)' "$1" &
  LISTENER_PID=$!
  local i=0
  while ! port_busy "$1"; do
    sleep 0.3
    i=$((i + 1))
    [ "$i" -lt 100 ] || fail "test listener on $1 did not start"
  done
}
for spec in "18082:proxy:LOCAL_PROXY_PORT" "18083:API:LOCAL_API_PORT" "8081:Expo:Expo web"; do
  p="${spec%%:*}"
  rest="${spec#*:}"
  what="${rest%%:*}"
  (
    new_case
    listener "$p"
    trap 'kill $LISTENER_PID 2> /dev/null || true' EXIT
    assert_exit 1 bash "$UP"
    assert_contains "$LAST_OUTPUT" "port ${p} (${what}"
    assert_contains "$LAST_OUTPUT" "is in use"
    assert_log_not_contains "docker run"
    assert_log_not_contains "aws "
  )
done

# bad values, nothing started
(
  new_case
  LOCAL_API_PORT=abc assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "LOCAL_API_PORT must be a number"
  LOCAL_PROXY_PORT=8081 assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "must differ"
  LOCAL_PROXY_PORT=18083 LOCAL_API_PORT=18083 assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "must differ"
  assert_log_not_contains "docker "
)

# --- frontend/node_modules missing: stop before anything starts, message names npm ci -------------------------------------------
(
  new_case
  fake="${STUB_DIR}/repo"
  mkdir -p "${fake}/scripts" "${fake}/infra"
  cp -R "${REPO_ROOT}/scripts/local" "${REPO_ROOT}/scripts/emulator" "${fake}/scripts/"
  cp -R "${REPO_ROOT}/infra/emulator" "${REPO_ROOT}/infra/emulator-app" "${REPO_ROOT}/infra/modules" "${fake}/infra/"
  assert_exit 1 bash "${fake}/scripts/local/up.sh"
  assert_contains "$LAST_OUTPUT" "npm ci"
  assert_log_not_contains "docker run"
)

# --- no emulator without Docker: preflight comes first ----------------------------------------------------------------------------
(
  new_case
  rm -rf "${STUB_DIR}/resp/docker"
  stub_respond docker "info" 1 ""
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "Docker is not running"
  assert_log_not_contains "docker run"
)

echo "test_local_up OK"
