#!/usr/bin/env bash
# AC-2: stage validation
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
setup_stubs
LIB="${REPO_ROOT}/scripts/deploy/lib.sh"

for s in "" "DEV-anna" "dev-anna1" "dev-" "staging"; do
  assert_exit 1 bash -c '. "$1"; validate_stage "$2"' _ "$LIB" "$s"
  assert_contains "$LAST_OUTPUT" "dev-<name> (lowercase letters) or prod" "stage [$s]"
done
assert_exit 1 bash -c '. "$1"; validate_stage' _ "$LIB"
assert_contains "$LAST_OUTPUT" "dev-<name>"
for s in dev-anna prod; do
  assert_exit 0 bash -c '. "$1"; validate_stage "$2"' _ "$LIB" "$s"
done
assert_eq "" "$(cat "$STUB_LOG")" "no external command called"
echo "ok"
