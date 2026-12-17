#!/usr/bin/env bash
# Feature 017 AC-5, AC-11, AC-13: scripts/emulator/test.sh with stubbed aws and go (no emulator, no Docker).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
TEST_SH="${REPO_ROOT}/scripts/emulator/test.sh"
# a port nobody uses, so a real emulator on 9297 cannot interfere
export EMULATOR_PORT=19297

new_case() { # fresh stubs, fresh .emulator directory with credentials file and a valid env file
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  mkdir -p "${EMU_DIR}/${EMULATOR_PORT}"
  printf '[default]\naws_access_key_id = emu\n' > "${EMU_DIR}/${EMULATOR_PORT}/emulator_credentials"
  write_env
  stub_respond aws "sts get-caller-identity" 0 "000000000000"
}
write_env() { # [port] [table]
  cat > "${EMU_DIR}/env" << ENVEOF
EMULATOR_PORT=${1:-${EMULATOR_PORT}}
AWS_ENDPOINT_URL=https://127.0.0.1:${1:-${EMULATOR_PORT}}
AWS_REGION=eu-central-1
TABLE_NAME=${2:-partyfinder-dev-emulator-table}
IMAGE_BUCKET=partyfinder-dev-emulator-images
USER_POOL_ID=eu-central-1_users
ADMIN_POOL_ID=eu-central-1_admin
USER_POOL_CLIENT_ID=clientid123
ENVEOF
}
no_go_call() { assert_log_not_contains "go "; }

# normal case: vet and test with the tag, arguments passed through, in this order (after the guard)
(
  new_case
  assert_exit 0 bash "$TEST_SH" -run TestTableSchema -v
  assert_log_order "aws sts get-caller-identity" "go vet -tags emulator ./emulatortest/..." "go test -tags emulator -count=1 ./emulatortest/... -run TestTableSchema -v"
  assert_contains "$LAST_OUTPUT" "Known gaps: none registered"
  assert_contains "$LAST_OUTPUT" "Emulator tests passed"
  # the guard sees the isolated emulator environment
  assert_contains "$(cat "${STUB_DIR}/env.log")" "aws: AWS_ENDPOINT_URL=https://127.0.0.1:19297"
)

# AC-11: env file missing -> non-zero, tells to run up first, no go and no aws call
(
  new_case
  rm -f "${EMU_DIR}/env"
  assert_exit 1 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "emulator-up"
  no_go_call
  assert_log_not_contains "aws "
)

# AC-11: emulator unreachable (sts fails) -> non-zero, no go call
(
  new_case
  stub_respond aws "sts get-caller-identity" 255 ""
  # the new answer is registered after the standard one, so replace the standard one
  rm -f "${STUB_DIR}"/resp/aws/0001.*
  assert_exit 1 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "guard"
  no_go_call
)

# AC-5: foreign account -> non-zero, no go call
(
  new_case
  rm -f "${STUB_DIR}"/resp/aws/0001.*
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  assert_exit 1 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "123456789012"
  no_go_call
)

# env file of another port -> non-zero, no aws and no go call
(
  new_case
  write_env 9999
  assert_exit 1 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "port"
  no_go_call
  assert_log_not_contains "aws "
)

# a value with shell syntax in the env file is refused and never evaluated
(
  new_case
  write_env "" 'x$(touch pwned)'
  assert_exit 1 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "TABLE_NAME"
  no_go_call
  [ ! -e pwned ] || fail "env file value was evaluated"
)

# a missing key in the env file is refused
(
  new_case
  grep -v '^ADMIN_POOL_ID=' "${EMU_DIR}/env" > "${EMU_DIR}/env.new"
  mv "${EMU_DIR}/env.new" "${EMU_DIR}/env"
  assert_exit 1 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "ADMIN_POOL_ID"
  no_go_call
)

# failing tests -> non-zero, known-gap section still printed, API log named
(
  new_case
  stub_respond go "test -tags emulator" 1 ""
  assert_exit 1 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "Known gaps"
  assert_contains "$LAST_OUTPUT" "FAILED"
  assert_contains "$LAST_OUTPUT" "api.log"
)

# failing vet -> non-zero, go test not called
(
  new_case
  stub_respond go "vet -tags emulator" 1 ""
  assert_exit 1 bash "$TEST_SH"
  assert_log_not_contains "go test"
)

# known gaps written by the tests are printed after the run (here: a fake test run writes the file)
(
  new_case
  # replace the go stub for this case by one that records a gap in EMULATOR_GAPS_FILE
  mkdir -p "${STUB_DIR}/gobin"
  cat > "${STUB_DIR}/gobin/go" << 'EOF2'
#!/bin/bash
echo "go $*" >> "$STUB_LOG"
case "$1" in test) echo "KNOWN GAP EG-9: demo (observed: 501)" >> "$EMULATOR_GAPS_FILE" ;; esac
exit 0
EOF2
  chmod +x "${STUB_DIR}/gobin/go"
  PATH="${STUB_DIR}/gobin:${PATH}"
  assert_exit 0 bash "$TEST_SH"
  assert_contains "$LAST_OUTPUT" "KNOWN GAP EG-9: demo (observed: 501)"
  assert_not_contains "$LAST_OUTPUT" "Known gaps: none"
)

echo "test_emulator_test OK"
