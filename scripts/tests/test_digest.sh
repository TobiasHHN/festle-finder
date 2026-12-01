#!/usr/bin/env bash
# AC-11: tf_out_opt / deployed_digest robustness
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
. "${REPO_ROOT}/scripts/deploy/lib.sh"
HINT="make deploy-backend"

# digest present
(
  setup_stubs
  stub_respond terraform "output -json image_digest" 0 '"sha256:abc"'
  assert_eq "sha256:abc" "$(deployed_digest)"
  assert_eq "sha256:abc" "$(tf_out_opt image_digest)"
)
# digest output present but null -> empty
(
  setup_stubs
  stub_respond terraform "output -json image_digest" 0 'null'
  assert_eq "" "$(deployed_digest)"
  d="$(deployed_digest)" || exit 1
  assert_eq "" "$d"
)
# missing output: tf_out_opt returns 2
(
  setup_stubs
  stub_respond terraform "output -json image_digest" 1 'Error: Output "image_digest" not found'
  rc=0
  tf_out_opt image_digest > /dev/null || rc=$?
  assert_eq "2" "$rc"
)
# other terraform failure: tf_out_opt returns 1
(
  setup_stubs
  stub_respond terraform "output -json image_digest" 1 'Error: Failed to load state'
  rc=0
  tf_out_opt image_digest > /dev/null 2>&1 || rc=$?
  assert_eq "1" "$rc"
  assert_exit 1 deployed_digest
)
# missing digest + missing api_url (fresh stage) -> empty, exit 0
(
  setup_stubs
  stub_respond terraform "output -json" 1 'Error: Output not found'
  assert_exit 0 deployed_digest
  assert_eq "" "$LAST_OUTPUT"
)
# missing digest + api_url null -> empty, exit 0
(
  setup_stubs
  stub_respond terraform "output -json image_digest" 1 'Output not found'
  stub_respond terraform "output -json api_url" 0 'null'
  assert_exit 0 deployed_digest
  assert_eq "" "$LAST_OUTPUT"
)
# missing digest + api_url set -> dies with hint; caller fails with both capture styles
(
  setup_stubs
  stub_respond terraform "output -json image_digest" 1 'Output not found'
  stub_respond terraform "output -json api_url" 0 '"https://x.execute-api.eu-central-1.amazonaws.com"'
  assert_exit 1 deployed_digest
  assert_contains "$LAST_OUTPUT" "$HINT"
  assert_contains "$LAST_OUTPUT" "no image_digest output"
  # plain assignment under set -e aborts the caller
  assert_exit 1 bash -c 'set -euo pipefail; . "$1"; d="$(deployed_digest)"; echo SHOULD_NOT_REACH' _ "${REPO_ROOT}/scripts/deploy/lib.sh"
  assert_not_contains "$LAST_OUTPUT" "SHOULD_NOT_REACH"
  # explicit || exit 1 form
  assert_exit 1 bash -c 'set -euo pipefail; . "$1"; d="$(deployed_digest)" || exit 1; echo SHOULD_NOT_REACH' _ "${REPO_ROOT}/scripts/deploy/lib.sh"
  assert_not_contains "$LAST_OUTPUT" "SHOULD_NOT_REACH"
)
echo "ok"
