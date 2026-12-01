#!/usr/bin/env bash
# AC-11: deploy/infra.sh keeps the deployed image digest, guards prod
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
SCRIPT="${REPO_ROOT}/scripts/deploy/infra.sh"
DIGEST="sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

base() {
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
}

# dev, digest present
(
  base
  stub_respond terraform "output -json image_digest" 0 "\"${DIGEST}\""
  assert_exit 0 "$SCRIPT" dev-anna
  assert_log_contains "-var image_digest=${DIGEST}"
  assert_log_contains "-auto-approve"
  assert_log_order "init -reconfigure" "output -json image_digest" " apply "
)
# STAGE env fallback
(
  base
  STAGE=dev-anna assert_exit 0 "$SCRIPT"
  assert_log_contains "stage=dev-anna"
)
# digest null
(
  base
  stub_respond terraform "output -json image_digest" 0 "null"
  assert_exit 0 "$SCRIPT" dev-anna
  assert_log_contains " apply "
  assert_log_not_contains "image_digest="
)
# fresh stage: both outputs missing
(
  base
  stub_respond terraform "output -json" 1 'Error: Output "image_digest" not found'
  assert_exit 0 "$SCRIPT" dev-anna
  assert_log_contains " apply "
  assert_log_not_contains "image_digest="
)
# digest missing, API deployed -> abort with hint
(
  base
  stub_respond terraform "output -json image_digest" 1 'Error: Output "image_digest" not found'
  stub_respond terraform "output -json api_url" 0 '"https://x.execute-api.eu-central-1.amazonaws.com"'
  assert_exit 1 "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "make deploy-backend"
  assert_log_not_contains " apply "
)
# prod, guard satisfied: no -auto-approve
(
  base
  stub_respond git "rev-parse --abbrev-ref HEAD" 0 main
  stub_respond git "status --porcelain" 0 ""
  stub_respond git "rev-parse HEAD" 0 abc
  stub_respond git "rev-parse origin/main" 0 abc
  stub_respond terraform "output -json image_digest" 0 "\"${DIGEST}\""
  CONFIRM=prod assert_exit 0 "$SCRIPT" prod
  assert_log_contains " apply "
  assert_log_contains "stage=prod"
  assert_log_contains "-var image_digest=${DIGEST}"
  assert_log_not_contains "-auto-approve"
)
# prod without CONFIRM
(
  base
  stub_respond git "rev-parse --abbrev-ref HEAD" 0 main
  stub_respond git "status --porcelain" 0 ""
  stub_respond git "rev-parse HEAD" 0 abc
  stub_respond git "rev-parse origin/main" 0 abc
  unset CONFIRM
  assert_exit 1 "$SCRIPT" prod
  assert_contains "$LAST_OUTPUT" "CONFIRM=prod"
  assert_log_not_contains " apply "
)
# invalid stage: nothing runs
(
  base
  assert_exit 1 "$SCRIPT" staging
  [ ! -s "$STUB_LOG" ] || fail "invalid stage made calls: $(cat "$STUB_LOG")"
)
echo "ok"
