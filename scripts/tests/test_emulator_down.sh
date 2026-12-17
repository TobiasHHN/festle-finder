#!/usr/bin/env bash
# Feature 017 AC-4: scripts/emulator/down.sh removes only our container and .emulator/.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
DOWN="${REPO_ROOT}/scripts/emulator/down.sh"

# container present: stopped, then removed, by exact name only
(
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  mkdir -p "${EMU_DIR}/9297" && : > "${EMU_DIR}/9297/ca.pem" && : > "${EMU_DIR}/env"
  stub_respond docker "ps" 0 "partyfinder-emulator"
  assert_exit 0 bash "$DOWN"
  assert_log_order "docker stop partyfinder-emulator" "docker rm partyfinder-emulator"
  assert_eq "1" "$(grep -c '^docker rm ' "$STUB_LOG")" "docker rm calls"
  assert_eq "1" "$(grep -c '^docker stop ' "$STUB_LOG")" "docker stop calls"
  assert_log_not_contains "prune"
  assert_log_not_contains "docker rm -f"
  assert_log_not_contains "docker kill"
  [ ! -e "$EMU_DIR" ] || fail ".emulator not deleted"
)

# nothing running, no .emulator: exit 0, no stop/rm
(
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  assert_exit 0 bash "$DOWN"
  assert_contains "$LAST_OUTPUT" "No container partyfinder-emulator"
  assert_log_not_contains "docker rm"
  assert_log_not_contains "docker stop"
)

# the container filter is our exact name (a foreign container with a similar name is not matched by docker)
(
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  stub_respond docker "ps" 0 "partyfinder-emulator-other"
  assert_exit 0 bash "$DOWN"
  assert_log_contains "name=^/partyfinder-emulator\$"
)

# Docker not running: still cleans the files and says what it could not do
(
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  mkdir -p "$EMU_DIR" && : > "${EMU_DIR}/env"
  stub_respond docker "info" 1 ""
  assert_exit 0 bash "$DOWN"
  assert_contains "$LAST_OUTPUT" "Docker is not running"
  assert_log_not_contains "docker rm"
  [ ! -e "$EMU_DIR" ] || fail ".emulator not deleted"
)

# sanity check: an EMU_DIR that is not a .emulator directory is never deleted
(
  setup_stubs
  export EMU_DIR="${STUB_DIR}/precious"
  mkdir -p "$EMU_DIR" && : > "${EMU_DIR}/keep.txt"
  assert_exit 1 bash "$DOWN"
  assert_contains "$LAST_OUTPUT" "refusing to delete"
  [ -f "${EMU_DIR}/keep.txt" ] || fail "precious directory was deleted"
)
echo "test_emulator_down OK"
