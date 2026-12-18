#!/usr/bin/env bash
# AC-1, AC-2: Makefile targets and variable passing
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"

MAKE=make
[ -x /usr/bin/make ] && MAKE=/usr/bin/make
mk() { "$MAKE" -s -C "$REPO_ROOT" "$@"; }

# AC-1: help lists all targets
(
  setup_stubs
  assert_exit 0 mk help
  for t in help check plan deploy deploy-infra deploy-backend deploy-frontend test-scripts emulator-up emulator-down emulator-test emulator-probe local-up local-test loadtest-seed loadtest-stress loadtest-spike loadtest-collect; do
    case "$LAST_OUTPUT" in
      *"  ${t} "*) ;;
      *) fail "help does not list ${t}: ${LAST_OUTPUT}" ;;
    esac
  done
)
# AC-2: missing STAGE reaches validate_stage, nothing else runs
(
  setup_stubs
  unset STAGE CONFIRM || true
  assert_exit 2 mk deploy
  assert_contains "$LAST_OUTPUT" "dev-<name> (lowercase letters) or prod"
  assert_eq "" "$(cat "$STUB_LOG")" "STUB_LOG empty"
)
# prod without CONFIRM fails with the CONFIRM message
(
  setup_stubs
  unset CONFIRM || true
  stub_respond git "rev-parse --abbrev-ref HEAD" 0 main
  stub_respond git "rev-parse HEAD" 0 abc
  stub_respond git "rev-parse origin/main" 0 abc
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  assert_exit 2 mk deploy STAGE=prod
  assert_contains "$LAST_OUTPUT" "CONFIRM=prod"
  assert_log_not_contains "terraform"
)
# CONFIRM as make command-line var passes the guard (proves it is exported)
(
  setup_stubs
  unset CONFIRM || true
  stub_respond git "rev-parse --abbrev-ref HEAD" 0 main
  stub_respond git "rev-parse HEAD" 0 abc
  stub_respond git "rev-parse origin/main" 0 abc
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform " init " 1 ""
  assert_exit 2 mk deploy STAGE=prod CONFIRM=prod SKIP_CHECKS=1
  assert_not_contains "$LAST_OUTPUT" "prod guard failed"
  assert_log_contains "terraform"
)
# CONFIRM as environment variable passes the guard too
(
  setup_stubs
  stub_respond git "rev-parse --abbrev-ref HEAD" 0 main
  stub_respond git "rev-parse HEAD" 0 abc
  stub_respond git "rev-parse origin/main" 0 abc
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform " init " 1 ""
  CONFIRM=prod assert_exit 2 mk deploy STAGE=prod
  assert_not_contains "$LAST_OUTPUT" "prod guard failed"
)
# OWNER given on the make command line reaches terraform
(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json ecr_repository_url" 0 '""'
  assert_exit 2 mk deploy-backend STAGE=dev-anna OWNER=bob
  assert_log_contains "-var owner=bob"
)
# 018: local-up and local-test dispatch to scripts/local (dry run: nothing is executed), through BASH_CMD
(
  setup_stubs
  assert_exit 0 mk -n local-up
  assert_contains "$LAST_OUTPUT" "scripts/local/up.sh"
  assert_exit 0 mk -n local-test
  assert_contains "$LAST_OUTPUT" "scripts/local/test.sh"
  assert_exit 0 mk -n local-up LOCAL_PROXY_PORT=18082 LOCAL_API_PORT=18083
  assert_eq "" "$(cat "$STUB_LOG")" "STUB_LOG empty"
)
# 012: load-test targets dispatch to loadtest/ (dry run), through BASH_CMD
(
  setup_stubs
  assert_exit 0 mk -n loadtest-seed STAGE=dev-loadtest
  assert_contains "$LAST_OUTPUT" "loadtest/seed/run-seed.sh"
  assert_exit 0 mk -n loadtest-stress STAGE=dev-loadtest
  assert_contains "$LAST_OUTPUT" "loadtest/run.sh stress"
  assert_exit 0 mk -n loadtest-spike STAGE=dev-loadtest FORCE=1
  assert_contains "$LAST_OUTPUT" "loadtest/run.sh spike"
  assert_exit 0 mk -n loadtest-collect DIR=loadtest/results/x
  assert_contains "$LAST_OUTPUT" 'loadtest/collect.sh "loadtest/results/x"'
  assert_exit 0 mk -n loadtest-collect DIR=loadtest/results/x FROM=2026-12-18T10:00:00Z TO=2026-12-18T10:30:00Z
  assert_contains "$LAST_OUTPUT" "2026-12-18T10:00:00Z 2026-12-18T10:30:00Z"
  assert_eq "" "$(cat "$STUB_LOG")" "STUB_LOG empty"
)
# 012: real run of the guards (no script call): DIR required, FROM and TO only together
(
  setup_stubs
  assert_exit 2 mk loadtest-collect
  assert_contains "$LAST_OUTPUT" "DIR is required"
  assert_exit 2 mk loadtest-collect DIR=x FROM=2026-12-18T10:00:00Z
  assert_contains "$LAST_OUTPUT" "FROM and TO must be given together"
  assert_exit 2 mk loadtest-collect DIR=x TO=2026-12-18T10:00:00Z
  assert_contains "$LAST_OUTPUT" "FROM and TO must be given together"
)
# Windows: no recipe line may call a bare bash or awk (WSL bash.exe / missing awk in PowerShell)
if grep -nE '^[[:space:]]+@?(bash|awk)([[:space:]]|$)' "$REPO_ROOT/Makefile"; then
  fail "Makefile recipe calls bare bash/awk, use \$(BASH_CMD)"
fi
# no redirect to NUL (creates a real file when $(shell) runs through sh)
if grep -nE '[0-9&]?>+[[:space:]]*NUL' "$REPO_ROOT/Makefile"; then
  fail "Makefile redirects to NUL"
fi
echo "ok"
