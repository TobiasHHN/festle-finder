#!/usr/bin/env bash
# AC-3: preflight
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
setup_stubs
LIB="${REPO_ROOT}/scripts/deploy/lib.sh"
stub_respond aws "sts get-caller-identity" 0 "123456789012"

assert_exit 0 bash -c '. "$1"; preflight; echo "$ACCOUNT_ID $AWS_REGION"' _ "$LIB"
assert_contains "$LAST_OUTPUT" "123456789012 eu-central-1"
assert_exit 0 bash -c '. "$1"; preflight --docker' _ "$LIB"
assert_log_contains "docker info"

# missing tools: named, no aws call
: > "$STUB_LOG"
for t in docker terraform; do
  (
    # fresh stub dir per case: hide_cmd only switches PATH when it creates hidebin
    setup_stubs
    stub_respond aws "sts get-caller-identity" 0 "123456789012"
    hide_cmd "$t"
    assert_exit 1 bash -c '. "$1"; preflight' _ "$LIB"
    assert_contains "$LAST_OUTPUT" "$t"
    assert_log_not_contains "aws "
  )
done

# docker daemon down
stub_respond docker "info" 1 ""
assert_exit 1 bash -c '. "$1"; preflight --docker' _ "$LIB"
assert_contains "$LAST_OUTPUT" "Docker daemon not running"
assert_exit 0 bash -c '. "$1"; preflight' _ "$LIB"

# no credentials
setup_stubs
stub_respond aws "sts" 255 ""
assert_exit 1 bash -c '. "$1"; preflight' _ "$LIB"
assert_contains "$LAST_OUTPUT" "aws login"
echo "ok"
