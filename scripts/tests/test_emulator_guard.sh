#!/usr/bin/env bash
# Feature 017 AC-5 (guard) and AC-6 (no real credentials): emu_env + emu_guard with stubbed aws.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
setup_stubs
LIB="${REPO_ROOT}/scripts/emulator/lib.sh"
ENV_LOG="${STUB_DIR}/env.log"
export EMU_DIR="${STUB_DIR}/emu"
mkdir -p "${EMU_DIR}/9297"
printf '[default]\naws_access_key_id = emu\n' > "${EMU_DIR}/9297/emulator_credentials"

# caller's real ~/.aws as fixture
export HOME="${STUB_DIR}/home"
mkdir -p "${HOME}/.aws"
printf '[default]\naws_access_key_id = AKIAREALREAL\n' > "${HOME}/.aws/credentials"
printf '[profile real]\nregion = us-east-1\n' > "${HOME}/.aws/config"
fixture_sum() { (cd "$HOME" && find .aws -type f | LC_ALL=C sort | xargs cksum; find .aws | LC_ALL=C sort); }
before="$(fixture_sum)"

stub_respond aws "sts get-caller-identity" 0 "000000000000"

# AC-6: real credentials/profile/overrides in the caller's shell are invisible to aws
assert_exit 0 env AWS_ACCESS_KEY_ID=AKIAREALKEY AWS_SECRET_ACCESS_KEY=realsecret AWS_SESSION_TOKEN=realtoken \
  AWS_PROFILE=realprofile AWS_DEFAULT_PROFILE=realdefault AWS_ROLE_ARN=arn:aws:iam::1:role/real \
  AWS_WEB_IDENTITY_TOKEN_FILE=/real/token AWS_CONTAINER_CREDENTIALS_FULL_URI=http://real \
  AWS_ENDPOINT_URL_S3=https://evil.example AWS_ENDPOINT_URL_DYNAMODB=https://evil.example \
  AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true AWS_ENDPOINT_URL=https://evil.example \
  bash -c '. "$1"; emu_env; emu_guard; echo guard-ok' _ "$LIB"
assert_contains "$LAST_OUTPUT" "guard-ok"
seen="$(cat "$ENV_LOG")"
assert_contains "$seen" "aws: AWS_ENDPOINT_URL=https://127.0.0.1:9297"
assert_contains "$seen" "aws: AWS_REGION=eu-central-1"
assert_contains "$seen" "aws: AWS_CA_BUNDLE="
assert_contains "$seen" "ca.pem"
assert_contains "$seen" "emulator_credentials"
assert_contains "$seen" "AWS_EC2_METADATA_DISABLED=true"
for bad in AKIAREAL realsecret realtoken realprofile realdefault AWS_ROLE_ARN AWS_WEB_IDENTITY AWS_CONTAINER \
  AWS_ENDPOINT_URL_ evil.example AWS_IGNORE AWS_PROFILE AWS_ACCESS_KEY_ID AWS_SESSION_TOKEN; do
  assert_not_contains "$seen" "$bad" "aws saw real value ${bad}"
done
assert_eq "$before" "$(fixture_sum)" "~/.aws fixture changed"
# the caller's own shell is untouched because emu_env ran in a child process
assert_eq "x${AWS_PROFILE:-}" "x" "test shell polluted"

# foreign account: exactly one aws call, then abort
(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  assert_exit 1 bash -c '. "$1"; emu_env; emu_guard; echo SHOULD-NOT-PRINT' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "123456789012"
  assert_contains "$LAST_OUTPUT" "000000000000"
  assert_not_contains "$LAST_OUTPUT" "SHOULD-NOT-PRINT"
  assert_eq "1" "$(grep -c '^aws ' "$STUB_LOG")" "aws calls"
)
# CRLF from a Windows aws is tolerated
(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "$(printf '000000000000\r')"
  assert_exit 0 bash -c '. "$1"; emu_env; emu_guard' _ "$LIB"
)
# sts failure
(
  setup_stubs
  stub_respond aws "sts" 255 ""
  assert_exit 1 bash -c '. "$1"; emu_env; emu_guard' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "guard"
)

# non-loopback / tricky endpoints: abort BEFORE any aws call
for url in "https://sts.eu-central-1.amazonaws.com" "https://127.0.0.1.evil.com" "https://127.0.0.1@evil.com" \
  "https://127.0.0.1:9297@evil.com" "https://127.0.0.1:9297.evil.com" "https://127.0.0.1:9297/" \
  "http://127.0.0.1:9297" "https://localhost:9297" "https://127.0.0.1:9298" "https://127.0.0.1" \
  "https://[::1]:9297" "https://127.0.0.1:9297 " "https://evil.com/https://127.0.0.1:9297" "https://127.0.0.1:" ""; do
  (
    setup_stubs
    stub_respond aws "sts get-caller-identity" 0 "000000000000"
    assert_exit 1 bash -c '. "$1"; emu_env; AWS_ENDPOINT_URL="$2"; emu_guard' _ "$LIB" "$url"
    assert_contains "$LAST_OUTPUT" "guard"
    assert_log_not_contains "aws " "aws called for endpoint [$url]"
  )
done
# endpoint unset
(
  setup_stubs
  assert_exit 1 bash -c '. "$1"; emu_env; unset AWS_ENDPOINT_URL; emu_guard' _ "$LIB"
  assert_log_not_contains "aws "
)

# real credential / endpoint override set after emu_env: abort before aws
for var in AWS_ACCESS_KEY_ID AWS_PROFILE AWS_SESSION_TOKEN AWS_ENDPOINT_URL_S3 AWS_IGNORE_CONFIGURED_ENDPOINT_URLS; do
  (
    setup_stubs
    assert_exit 1 bash -c '. "$1"; emu_env; export "$2"=x; emu_guard' _ "$LIB" "$var"
    assert_contains "$LAST_OUTPUT" "$var"
    assert_log_not_contains "aws "
  )
done

# guard without emu_env, and with missing credentials file
(
  setup_stubs
  assert_exit 1 bash -c '. "$1"; emu_guard' _ "$LIB"
  assert_log_not_contains "aws "
)
(
  setup_stubs
  assert_exit 1 env EMU_DIR="${STUB_DIR}/nothing" bash -c '. "$1"; emu_env; emu_guard' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "emulator_credentials"
  assert_log_not_contains "aws "
)

# port validation, custom port is used in the endpoint
for p in abc 80 1023 65516 12a; do
  assert_exit 1 env EMULATOR_PORT="$p" bash -c '. "$1"; emu_env' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "EMULATOR_PORT"
done
assert_exit 0 env EMULATOR_PORT=65515 bash -c '. "$1"; emu_env; echo "$AWS_ENDPOINT_URL"' _ "$LIB"
assert_eq "https://127.0.0.1:65515" "$LAST_OUTPUT"

# constants, one source for the version
assert_exit 0 bash -c '. "$1"; echo "$EMU_CONTAINER $EMU_IMAGE $EMULATOR_PORT"' _ "$LIB"
assert_contains "$LAST_OUTPUT" "partyfinder-emulator partyfinder-emulator:1.0.1289 9297"
echo "ok"
