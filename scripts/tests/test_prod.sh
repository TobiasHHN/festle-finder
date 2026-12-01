#!/usr/bin/env bash
# AC-17: prod_guard
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
. "${REPO_ROOT}/scripts/deploy/lib.sh"

# fresh stubs per case (separate STUB_DIR); args: branch status fetch_exit head origin
run_case() {
  setup_stubs
  stub_respond git "rev-parse --abbrev-ref HEAD" 0 "$1"
  stub_respond git "status --porcelain" 0 "$2"
  stub_respond git "fetch origin main" "$3" ""
  stub_respond git "rev-parse HEAD" 0 "$4"
  stub_respond git "rev-parse origin/main" 0 "$5"
}
no_tools() {
  assert_log_not_contains "terraform"
  assert_log_not_contains "aws "
  assert_log_not_contains "docker"
}
M_BRANCH="current branch is 'feat/x'"
M_DIRTY="uncommitted or untracked changes"
M_SYNC="HEAD is not equal to origin/main"
M_FETCH="git fetch origin main' failed"
M_CONFIRM="CONFIRM=prod"

# all satisfied
(
  run_case main "" 0 abc abc
  CONFIRM=prod assert_exit 0 prod_guard prod
  assert_log_contains "git -C ${REPO_ROOT} fetch origin main"
  no_tools
)
# wrong branch
(
  run_case feat/x "" 0 abc abc
  CONFIRM=prod assert_exit 1 prod_guard prod
  assert_contains "$LAST_OUTPUT" "$M_BRANCH"
  assert_not_contains "$LAST_OUTPUT" "$M_DIRTY"
  no_tools
)
# dirty tree
(
  run_case main " M file.txt" 0 abc abc
  CONFIRM=prod assert_exit 1 prod_guard prod
  assert_contains "$LAST_OUTPUT" "$M_DIRTY"
  assert_not_contains "$LAST_OUTPUT" "$M_BRANCH"
  no_tools
)
# HEAD != origin/main
(
  run_case main "" 0 abc def
  CONFIRM=prod assert_exit 1 prod_guard prod
  assert_contains "$LAST_OUTPUT" "$M_SYNC"
  no_tools
)
# fetch fails
(
  run_case main "" 1 abc abc
  CONFIRM=prod assert_exit 1 prod_guard prod
  assert_contains "$LAST_OUTPUT" "$M_FETCH"
  assert_not_contains "$LAST_OUTPUT" "$M_SYNC"
  no_tools
)
# missing / wrong CONFIRM
(
  run_case main "" 0 abc abc
  unset CONFIRM
  assert_exit 1 prod_guard prod
  assert_contains "$LAST_OUTPUT" "$M_CONFIRM"
  CONFIRM=yes assert_exit 1 prod_guard prod
  assert_contains "$LAST_OUTPUT" "$M_CONFIRM"
  no_tools
)
# all four failing at once
(
  run_case feat/x " M a" 0 abc def
  unset CONFIRM
  assert_exit 1 prod_guard prod
  assert_contains "$LAST_OUTPUT" "$M_BRANCH"
  assert_contains "$LAST_OUTPUT" "$M_DIRTY"
  assert_contains "$LAST_OUTPUT" "$M_SYNC"
  assert_contains "$LAST_OUTPUT" "$M_CONFIRM"
  no_tools
)
# dev stage: no-op, no git calls
(
  run_case feat/x " M a" 1 abc def
  unset CONFIRM
  assert_exit 0 prod_guard dev-anna
  [ ! -s "$STUB_LOG" ] || fail "dev stage made calls: $(cat "$STUB_LOG")"
  assert_log_not_contains "git"
)
echo "ok"
