#!/usr/bin/env bash
# Feature 017 AC-1, AC-2, AC-7: scripts/emulator/up.sh with stubbed docker, curl, aws and terraform.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
UP="${REPO_ROOT}/scripts/emulator/up.sh"
IMG="partyfinder-emulator:"
# a port range nobody uses, so the real port check passes while a real emulator may run on 9297
export EMULATOR_PORT=19297
export EMU_WAIT_SECONDS=2 EMU_WAIT_INTERVAL=0.2

new_case() { # [account]: fresh stubs and a fresh .emulator directory with the standard answers
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  stub_respond aws "sts get-caller-identity" 0 "${1:-000000000000}"
  stub_respond aws "head-bucket" 1 ""
  stub_respond terraform "console" 0 '"partyfinder-dev-emulator-images"'
  stub_respond terraform "table_name" 0 "partyfinder-dev-emulator-table"
  stub_respond terraform "admin_pool_id" 0 "eu-central-1_admin"
  stub_respond terraform "user_pool_client_id" 0 "clientid123"
  stub_respond terraform "admin_pool_client_id" 0 "adminclient456"
  stub_respond terraform "user_pool_id" 0 "eu-central-1_users"
  stub_respond docker "exec partyfinder-emulator aws-emulator" 0 "Version: 1.0.1289"
}

# --- fresh start: order build -> run -> health -> sts -> terraform -> bucket (AC-1) -------------------
(
  new_case
  stub_respond docker "image inspect" 1 ""
  assert_exit 0 bash "$UP"
  assert_log_order "docker build" "docker run" "curl " "aws sts get-caller-identity" "terraform " "aws s3api head-bucket" "aws s3api create-bucket"
  assert_log_contains "docker build -t ${IMG}"
  assert_log_contains "create-bucket --bucket partyfinder-dev-emulator-images --create-bucket-configuration LocationConstraint=eu-central-1"
  assert_contains "$LAST_OUTPUT" "https://127.0.0.1:19297"
  assert_contains "$LAST_OUTPUT" "Version: 1.0.1289"

  # AC-2: every -p of docker run (before the image name) binds 127.0.0.1; telemetry off; limits
  run_line="$(grep '^docker run ' "$STUB_LOG")"
  [ "$(grep -c '^docker run ' "$STUB_LOG")" -eq 1 ] || fail "expected exactly one docker run"
  opts="${run_line%% ${IMG}*}"
  # shellcheck disable=SC2086
  set -- $opts
  seen_p=0
  while [ "$#" -gt 0 ]; do
    if [ "$1" = "-p" ]; then
      shift
      case "$1" in 127.0.0.1:*) seen_p=$((seen_p + 1)) ;; *) fail "published port without 127.0.0.1: [$1]" ;; esac
    fi
    shift || true
  done
  [ "$seen_p" -ge 1 ] || fail "no -p argument found"
  assert_contains "$run_line" "-p 127.0.0.1:19297-19317:19297-19317"
  assert_contains "$run_line" "EMULATOR_TELEMETRY=off"
  assert_contains "$run_line" "EMULATOR_LISTENER_PORT_RANGE=19298-19317"
  assert_contains "$run_line" "--name partyfinder-emulator"
  assert_contains "$run_line" "--memory 2g"
  assert_contains "$run_line" "--cap-drop ALL"
  assert_contains "$run_line" "--read-only"
  assert_contains "$run_line" "no-new-privileges"
  assert_contains "$run_line" "${IMG}"
  case "$run_line" in *" -p 19297") ;; *) fail "emulator argument -p <port> missing at the end: $run_line" ;; esac
  assert_not_contains "$run_line" "--privileged"
  assert_not_contains "$run_line" "0.0.0.0"

  # AC-7: both targets on every apply, port passed, state and data dir inside .emulator
  apply_line="$(grep ' apply ' "$STUB_LOG")"
  assert_contains "$apply_line" "-target=module.auth"
  assert_contains "$apply_line" "-target=module.data.aws_dynamodb_table.main"
  assert_contains "$apply_line" "-var emulator_port=19297"
  assert_contains "$apply_line" "-auto-approve"
  assert_contains "$apply_line" "-input=false"
  assert_contains "$apply_line" ".emulator/tf-19297/terraform.tfstate"
  assert_log_contains "-backend=false"
  assert_log_contains "-lockfile=readonly"

  # .emulator/env: plain KEY=value, no quotes, no export, no secrets
  env_file="${EMU_DIR}/env"
  [ -f "$env_file" ] || fail ".emulator/env missing"
  content="$(cat "$env_file")"
  for k in EMULATOR_PORT=19297 AWS_ENDPOINT_URL=https://127.0.0.1:19297 AWS_REGION=eu-central-1 \
    TABLE_NAME=partyfinder-dev-emulator-table IMAGE_BUCKET=partyfinder-dev-emulator-images \
    USER_POOL_ID=eu-central-1_users ADMIN_POOL_ID=eu-central-1_admin USER_POOL_CLIENT_ID=clientid123 \
    ADMIN_POOL_CLIENT_ID=adminclient456; do
    assert_contains "$content" "$k"
  done
  assert_contains "$content" "AWS_CA_BUNDLE="
  assert_contains "$content" "ca.pem"
  assert_contains "$content" "AWS_SHARED_CREDENTIALS_FILE="
  assert_contains "$content" "AWS_CONFIG_FILE="
  assert_not_contains "$content" '"'
  assert_not_contains "$content" "'"
  assert_not_contains "$content" "export"
  assert_not_contains "$content" "SECRET"
  assert_not_contains "$content" "ACCESS_KEY"
  bad="$(grep -v -E '^[A-Z_]+=[^[:space:]]*$' "$env_file" || true)"
  assert_eq "" "$bad" "env lines not KEY=value"
)

# --- image present: no build -------------------------------------------------------------------------
(
  new_case
  assert_exit 0 bash "$UP"
  assert_log_not_contains "docker build"
  assert_log_contains "docker run"
)

# --- second run with a healthy container: no new container, resources still ensured ------------------
(
  new_case
  stub_respond docker "ps" 0 "partyfinder-emulator"
  assert_exit 0 bash "$UP"
  assert_contains "$LAST_OUTPUT" "reusing"
  assert_log_not_contains "docker run"
  assert_log_not_contains "docker build"
  assert_log_not_contains "docker rm"
  assert_log_contains "-target=module.auth"
  assert_log_contains "-target=module.data.aws_dynamodb_table.main"
  assert_log_contains "aws s3api head-bucket"
)

# --- existing but unhealthy container: only ours is removed, then a fresh start ----------------------
(
  new_case
  stub_respond docker "ps" 0 "partyfinder-emulator"
  # health never answers, so the old container is removed and the fresh one times out
  stub_respond curl "__admin/health" 22 ""
  assert_exit 1 bash "$UP"
  assert_log_contains "docker rm -f partyfinder-emulator"
  assert_log_not_contains "docker rm -f partyfinder-emulator partyfinder"
  assert_log_not_contains "prune"
  assert_log_contains "docker run"
)

# --- health timeout: non-zero, clear message, no terraform and no aws ------------------------------------
(
  new_case
  stub_respond curl "__admin/health" 22 ""
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "not healthy after 2s"
  assert_contains "$LAST_OUTPUT" "docker logs partyfinder-emulator"
  assert_log_contains "docker run"
  assert_log_not_contains "terraform "
  assert_log_not_contains "aws "
  [ ! -f "${EMU_DIR}/env" ] || fail "env file written despite the failure"
)

# --- container died right after the start: no waiting for the timeout --------------------------------------
(
  new_case
  stub_respond curl "__admin/health" 22 ""
  stub_respond docker "inspect -f" 0 "false"
  export EMU_WAIT_SECONDS=60
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "stopped right after the start"
  assert_log_not_contains "terraform "
)

# --- foreign account: guard aborts, no terraform call, no bucket ------------------------------------------
(
  new_case 123456789012
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "guard"
  assert_contains "$LAST_OUTPUT" "123456789012"
  assert_log_not_contains "terraform "
  assert_log_not_contains "s3api"
)

# --- Docker down: preflight fails before anything is started -----------------------------------------------
(
  new_case
  stub_respond docker "info" 1 ""
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "Docker"
  assert_log_not_contains "docker run"
  assert_log_not_contains "terraform "
)

# --- a bad terraform apply stops the script and names the log ---------------------------------------------
(
  new_case
  stub_respond terraform " apply " 1 ""
  assert_exit 1 bash "$UP"
  assert_contains "$LAST_OUTPUT" "terraform apply failed"
  [ ! -f "${EMU_DIR}/env" ] || fail "env file written despite the failure"
)

# --- a path with spaces in the repo-independent state dir ---------------------------------------------------
(
  new_case
  export EMU_DIR="${STUB_DIR}/with space/.emulator"
  assert_exit 0 bash "$UP"
  [ -f "${EMU_DIR}/env" ] || fail "env file missing for a path with spaces"
)
echo "test_emulator_up OK"
