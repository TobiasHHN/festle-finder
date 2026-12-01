#!/usr/bin/env bash
# AC-14: deploy/plan.sh is read-only (validate + plan, no apply/docker/s3/cloudfront)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
SCRIPT="${REPO_ROOT}/scripts/deploy/plan.sh"
DIGEST="sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json image_digest" 0 "\"${DIGEST}\""
  assert_exit 0 "$SCRIPT" dev-anna
  assert_log_order "init -reconfigure" " validate" " plan " 
  assert_log_contains "-var image_digest=${DIGEST}"
  assert_log_not_contains " apply "
  assert_log_not_contains "docker"
  assert_log_not_contains "aws s3"
  assert_log_not_contains "aws cloudfront"
)
# prod without CONFIRM or git state: no guard
(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  unset CONFIRM
  assert_exit 0 "$SCRIPT" prod
  assert_log_contains " plan "
  assert_log_contains "stage=prod"
  assert_log_not_contains " apply "
  assert_log_not_contains "git "
)
# invalid stage
(
  setup_stubs
  assert_exit 1 "$SCRIPT" nope
  [ ! -s "$STUB_LOG" ] || fail "invalid stage made calls"
)
echo "ok"
