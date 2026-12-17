#!/usr/bin/env bash
# Feature 017 AC-3: emu_preflight (tools, Docker, ports) and emu_health/emu_is_running, all stubbed.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
setup_stubs
LIB="${REPO_ROOT}/scripts/emulator/lib.sh"
export EMU_DIR="${STUB_DIR}/emu"

# happy path: no port busy, container not running
assert_exit 0 bash -c '. "$1"; emu_port_in_use() { return 1; }; emu_preflight; echo pre-ok' _ "$LIB"
assert_contains "$LAST_OUTPUT" "pre-ok"
assert_log_contains "docker info"
assert_log_not_contains "aws "

# missing tools: one message naming all of them (hide_cmd is far too slow on Windows, so the tool lookup
# emu_have_tool is redefined instead; the happy path above proves the real lookup finds the stubs)
hide() { # hide <tool>...: bash -c prelude that hides the tools
  local t body=""
  for t in "$@"; do body="${body}${t}) return 1 ;; "; done
  printf 'emu_have_tool() { case "$1" in %s esac; command -v "$1" > /dev/null 2>&1; }; emu_port_in_use() { return 1; };' "$body"
}
: > "$STUB_LOG"
assert_exit 1 bash -c ". \"\$1\"; $(hide docker terraform curl) emu_preflight" _ "$LIB"
assert_contains "$LAST_OUTPUT" "missing required tool(s): docker terraform curl"
assert_log_not_contains "docker "
for t in aws go; do
  : > "$STUB_LOG"
  assert_exit 1 bash -c ". \"\$1\"; $(hide "$t") emu_preflight" _ "$LIB"
  assert_contains "$LAST_OUTPUT" "missing required tool(s): ${t}"
  assert_log_not_contains "docker "
done

# Docker down
(
  setup_stubs
  stub_respond docker "info" 1 ""
  assert_exit 1 bash -c '. "$1"; emu_port_in_use() { return 1; }; emu_preflight' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "Docker Desktop"
)

# port in use: main port and one of the following 20 are named; 21st following is not checked
(
  setup_stubs
  assert_exit 1 bash -c '. "$1"; emu_port_in_use() { [ "$1" = 9297 ]; }; emu_preflight' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "9297"
  assert_exit 1 bash -c '. "$1"; emu_port_in_use() { [ "$1" = 9317 ]; }; emu_preflight' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "9317"
  assert_exit 0 bash -c '. "$1"; emu_port_in_use() { [ "$1" = 9318 ] || [ "$1" = 9296 ]; }; emu_preflight' _ "$LIB"
  assert_exit 1 bash -c '. "$1"; emu_port_in_use() { [ "$1" = 9300 ] || [ "$1" = 9301 ]; }; emu_preflight' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "9300 9301"
  assert_exit 1 env EMULATOR_PORT=9400 bash -c '. "$1"; emu_port_in_use() { [ "$1" = 9420 ]; }; emu_preflight' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "9420"
)

# our own container running: busy ports are fine (they are ours)
(
  setup_stubs
  stub_respond docker "ps" 0 "partyfinder-emulator"
  assert_exit 0 bash -c '. "$1"; emu_port_in_use() { return 0; }; emu_is_running && emu_preflight; echo own-ok' _ "$LIB"
  assert_contains "$LAST_OUTPUT" "own-ok"
)
# a different container name does not count as ours
(
  setup_stubs
  stub_respond docker "ps" 0 "other-container"
  assert_exit 1 bash -c '. "$1"; emu_is_running' _ "$LIB"
  assert_exit 1 bash -c '. "$1"; emu_port_in_use() { return 0; }; emu_preflight' _ "$LIB"
)
# docker ps failing = not running
(
  setup_stubs
  stub_respond docker "ps" 1 ""
  assert_exit 1 bash -c '. "$1"; emu_is_running' _ "$LIB"
)

# health: uses the CA and verifies TLS (no -k / --insecure); retries without --ssl-no-revoke on curl exit 2
(
  setup_stubs
  assert_exit 0 bash -c '. "$1"; emu_env; emu_health' _ "$LIB"
  assert_log_contains "/__admin/health"
  assert_log_contains "--cacert"
  assert_log_contains "ca.pem"
  assert_log_contains "--ssl-no-revoke"
  assert_log_contains "https://127.0.0.1:9297/__admin/health"
  assert_log_not_contains "--insecure"
  assert_log_not_contains " -k"
)
(
  setup_stubs
  stub_respond curl "--ssl-no-revoke" 2 ""
  assert_exit 0 bash -c '. "$1"; emu_env; emu_health' _ "$LIB"
  assert_eq "2" "$(grep -c '^curl ' "$STUB_LOG")" "curl calls"
)
(
  setup_stubs
  stub_respond curl "health" 7 ""
  assert_exit 1 bash -c '. "$1"; emu_env; emu_health' _ "$LIB"
)

# real port probe: closed port is free (a 127.0.0.1 port nobody listens on)
assert_exit 1 bash -c '. "$1"; emu_port_in_use 1' _ "$LIB"
echo "ok"
