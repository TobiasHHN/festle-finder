#!/usr/bin/env bash
# AC-15 (gates), AC-16 (SKIP_CHECKS on dev only)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
CHECK="${REPO_ROOT}/scripts/deploy/check.sh"

# all gates in order
(
  setup_stubs
  assert_exit 0 bash "$CHECK"
  assert_log_order "gofmt -l" "go vet" "go test" "npm ci" "npm run typecheck" "npm test" \
    "terraform fmt -check" "terraform init -backend=false" "terraform validate"
)
# gofmt reports a file
(
  setup_stubs
  stub_respond gofmt "-l" 0 "internal/foo.go"
  assert_exit 1 bash "$CHECK"
  assert_contains "$LAST_OUTPUT" "gofmt"
  assert_contains "$LAST_OUTPUT" "internal/foo.go"
  assert_log_not_contains "go vet"
  assert_log_not_contains "npm"
  assert_log_not_contains "terraform"
)
# typecheck fails
(
  setup_stubs
  stub_respond npm "run typecheck" 1 ""
  assert_exit 1 bash "$CHECK"
  assert_contains "$LAST_OUTPUT" "typecheck"
  assert_log_not_contains "npm test"
  assert_log_not_contains "terraform"
)
# SKIP_CHECKS=1 on dev: skipped with warning
(
  setup_stubs
  SKIP_CHECKS=1 assert_exit 0 bash -c ". '$CHECK'; maybe_check dev-anna"
  assert_contains "$LAST_OUTPUT" "WARNING: SKIP_CHECKS=1"
  assert_log_not_contains "gofmt"
  assert_log_not_contains "npm"
  assert_log_not_contains "terraform"
)
# SKIP_CHECKS=1 on prod: ignored
(
  setup_stubs
  SKIP_CHECKS=1 assert_exit 0 bash -c ". '$CHECK'; maybe_check prod"
  assert_contains "$LAST_OUTPUT" "ignored on prod"
  assert_log_contains "go test"
  assert_log_contains "terraform validate"
)
# no SKIP_CHECKS: gates run
(
  setup_stubs
  assert_exit 0 bash -c ". '$CHECK'; maybe_check dev-anna"
  assert_log_contains "gofmt -l"
  assert_log_contains "terraform validate"
)
echo "PASS test_check"
