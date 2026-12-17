#!/usr/bin/env bash
# Run the integration tests of feature 017 against the local AWS Emulator (make emulator-test).
#   emu_env -> .emulator/env (run up.sh first) -> guard -> go vet -tags emulator -> go test -tags emulator
# Extra arguments go to `go test`, e.g.: bash scripts/emulator/test.sh -run TestTableSchema -v
# Known gaps (emulator deviates from AWS) are printed after the run, also without -v.
# Exit code is non-zero when the emulator is unreachable, the guard fails, or any test fails.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

emu_env

ENV_FILE="${EMU_DIR}/env"
[ -f "$ENV_FILE" ] || die "${ENV_FILE} not found - run 'make emulator-up' (bash scripts/emulator/up.sh) first"

# Read KEY=value lines for known keys only. Nothing is sourced or evaluated.
env_get() { # <KEY>: last value of KEY in the env file
  local line val="" k
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    k="${line%%=*}"
    [ "$k" = "$1" ] && val="${line#*=}"
  done < "$ENV_FILE"
  printf '%s' "$val"
}
env_safe() { # <KEY>: value must be non-empty and contain only A-Za-z0-9_.-
  local v
  v="$(env_get "$1")"
  case "$v" in
    "" | *[!A-Za-z0-9_.-]*) die "${ENV_FILE}: ${1} is missing or has unexpected characters - run up.sh again" ;;
  esac
  printf '%s' "$v"
}

file_port="$(env_get EMULATOR_PORT)"
[ "$file_port" = "$EMULATOR_PORT" ] \
  || die "${ENV_FILE} was written for port '${file_port}', but EMULATOR_PORT is '${EMULATOR_PORT}' - run up.sh with the same EMULATOR_PORT"
[ "$(env_get AWS_ENDPOINT_URL)" = "$AWS_ENDPOINT_URL" ] \
  || die "${ENV_FILE}: AWS_ENDPOINT_URL does not match https://127.0.0.1:${EMULATOR_PORT} - run up.sh again"

TABLE_NAME="$(env_safe TABLE_NAME)"
IMAGE_BUCKET="$(env_safe IMAGE_BUCKET)"
USER_POOL_ID="$(env_safe USER_POOL_ID)"
ADMIN_POOL_ID="$(env_safe ADMIN_POOL_ID)"

emu_guard

GAPS_FILE="${EMU_DIR}/known-gaps.txt"
mkdir -p "$EMU_DIR"
rm -f "$GAPS_FILE"
export TABLE_NAME IMAGE_BUCKET USER_POOL_ID ADMIN_POOL_ID EMULATOR_PORT
export EMULATOR_GAPS_FILE
EMULATOR_GAPS_FILE="$(emu_native_path "$EMU_DIR")/known-gaps.txt"
export EMULATOR_API_LOG
EMULATOR_API_LOG="$(emu_native_path "$EMU_DIR")/api.log"

cd "${EMU_REPO_ROOT}/backend"
log "go vet -tags emulator ./emulatortest/..."
go vet -tags emulator ./emulatortest/...

log "go test -tags emulator -count=1 ./emulatortest/... $*"
rc=0
go test -tags emulator -count=1 ./emulatortest/... "$@" || rc=$?

# `go test ./pkg/...` hides the output of passing packages, so gaps come from a file.
log ""
if [ -s "$GAPS_FILE" ]; then
  log "Known gaps (emulator differs from AWS, not failures; see the plan of feature 017):"
  sed 's/\r$//' "$GAPS_FILE"
else
  log "Known gaps: none registered"
fi
if [ "$rc" -ne 0 ]; then
  log "Emulator tests FAILED (exit ${rc}). API log: ${EMU_DIR}/api.log"
  exit "$rc"
fi
log "Emulator tests passed."
