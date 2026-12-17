#!/usr/bin/env bash
# Feature 017 AC-12: scripts/emulator/probe.sh with stubbed aws/docker and fake probes (EMU_PROBE_DIR).
# Checks the runner, not the emulator: guard first, continue after failures, one row per item, crash listing,
# filter, order of probe files. The real probes are exercised by `make emulator-probe`.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
PROBE="${REPO_ROOT}/scripts/emulator/probe.sh"
export EMULATOR_PORT=19297 # not the port of a real emulator that may be running on 9297

new_case() { # [account]: stubs, an emulator directory with credentials and env file, an empty fake probe dir
  setup_stubs
  export EMU_DIR="${STUB_DIR}/.emulator"
  export EMU_PROBE_DIR="${STUB_DIR}/probes"
  export FAKE_MARK="${STUB_DIR}/marks"
  mkdir -p "${EMU_DIR}/${EMULATOR_PORT}" "$EMU_PROBE_DIR" "$FAKE_MARK"
  printf '[default]\naws_access_key_id = emu\n' > "${EMU_DIR}/${EMULATOR_PORT}/emulator_credentials"
  printf 'EMULATOR_PORT=%s\nTABLE_NAME=t\nIMAGE_BUCKET=b\nUSER_POOL_ID=p\nADMIN_POOL_ID=a\nUSER_POOL_CLIENT_ID=c\n' "$EMULATOR_PORT" > "${EMU_DIR}/env"
  stub_respond aws "sts get-caller-identity" 0 "${1:-000000000000}"
  stub_respond docker "exec partyfinder-emulator aws-emulator" 0 "Version: 9.9.9"
}

# fake probe files; each probe leaves a mark so that the test sees which ones really ran
write_fakes() {
  cat > "${EMU_PROBE_DIR}/data.sh" << 'EOT'
# item: First item
probe_first() {
  : > "${FAKE_MARK}/first"
  probe_report works "first observed 42"
}

# item: Second item (fails)
probe_second() {
  : > "${FAKE_MARK}/second"
  probe_report "not supported" "refused with Boom"
}
EOT
  cat > "${EMU_PROBE_DIR}/ops.sh" << 'EOT'
# item: Crashing item
probe_crash() {
  : > "${FAKE_MARK}/crash"
  echo "about to die" >&2
  exit 3
}

# item: Item after the crash
probe_after() {
  : > "${FAKE_MARK}/after"
  probe_report partial "token eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln leaked?"
}

probe_without_label() {
  : > "${FAKE_MARK}/nolabel"
  probe_report "not tested" "no label above this function"
}
EOT
  cat > "${EMU_PROBE_DIR}/zzz.sh" << 'EOT'
# item: Last file item
probe_zzz() {
  : > "${FAKE_MARK}/zzz"
  probe_report works "reads known keys: ${TABLE_NAME}/${IMAGE_BUCKET}/${USER_POOL_ID}"
}
EOT
  # written last on purpose: files sort before "data" and "ops" by name but must run after them
  cat > "${EMU_PROBE_DIR}/aaa.sh" << 'EOT'
# item: Alphabetically first file
probe_aaa() {
  : > "${FAKE_MARK}/aaa"
  probe_report works "ok"
}
EOT
}

mark() { [ -e "${FAKE_MARK}/$1" ]; }
count_rows() { printf '%s\n' "$LAST_OUTPUT" | grep -c -F "$1" || true; }

# --- guard fails: no probe runs, non-zero ----------------------------------------------------------------
(
  new_case 123456789012
  write_fakes
  assert_exit 1 bash "$PROBE"
  assert_contains "$LAST_OUTPUT" "guard"
  assert_contains "$LAST_OUTPUT" "123456789012"
  for m in first second crash after nolabel zzz aaa; do
    ! mark "$m" || fail "probe ${m} ran although the guard failed"
  done
  assert_not_contains "$LAST_OUTPUT" "ITEM"
)

# --- no .emulator/env: tells to run up first, nothing else happens -----------------------------------------
(
  new_case
  write_fakes
  rm -f "${EMU_DIR}/env"
  assert_exit 1 bash "$PROBE"
  assert_contains "$LAST_OUTPUT" "emulator-up"
  assert_log_not_contains "aws "
  ! mark first || fail "probe ran without env file"
)

# --- full run: one row per item, continue after failure and crash, order, masking, exit code ----------------
(
  new_case
  write_fakes
  assert_exit 1 bash "$PROBE"
  for m in first second crash after nolabel zzz aaa; do mark "$m" || fail "probe ${m} did not run"; done
  assert_contains "$LAST_OUTPUT" "Version: 9.9.9"
  assert_contains "$LAST_OUTPUT" "works"
  assert_contains "$LAST_OUTPUT" "not supported"
  # exactly one row per item (labels; the function name is the label when there is no item comment)
  for label in "First item" "Second item (fails)" "Crashing item" "Item after the crash" "probe_without_label" "Last file item" "Alphabetically first file"; do
    n="$(printf '%s\n' "$LAST_OUTPUT" | grep -F " | " | grep -c -F "$label" || true)"
    assert_eq 1 "$n" "rows for '${label}'"
  done
  # evidence comes from the probe
  assert_contains "$LAST_OUTPUT" "first observed 42"
  assert_contains "$LAST_OUTPUT" "refused with Boom"
  assert_contains "$LAST_OUTPUT" "reads known keys: t/b/p"
  # crashed probe is listed, as not tested, with its exit code and last output; exit code is non-zero (above)
  crash_row="$(printf '%s\n' "$LAST_OUTPUT" | grep -F "Crashing item" | grep ' | ')"
  assert_contains "$crash_row" "not tested"
  assert_contains "$crash_row" "CRASH"
  assert_contains "$crash_row" "exit 3"
  assert_contains "$crash_row" "about to die"
  # tokens are masked
  assert_not_contains "$LAST_OUTPUT" "eyJhbGci"
  assert_contains "$LAST_OUTPUT" "<token>"
  # order: data, ops, then the rest (aaa before zzz), inside a file in definition order
  rows="$(printf '%s\n' "$LAST_OUTPUT" | grep -F ' | ' | grep -v '^ITEM' | cut -d'|' -f1 | tr -s ' ' | tr '\n' '>')"
  assert_contains "$rows" "First item >Second item (fails) >Crashing item >Item after the crash >probe_without_label >Alphabetically first file >Last file item >"
)

# --- everything ran, results are bad but complete: exit 0 --------------------------------------------------------
(
  new_case
  write_fakes
  rm -f "${EMU_PROBE_DIR}/ops.sh"
  assert_exit 0 bash "$PROBE"
  assert_contains "$LAST_OUTPUT" "not supported"
  assert_not_contains "$LAST_OUTPUT" "CRASH"
)

# --- filter: file name, function name, part of the name; unknown filter fails ---------------------------------
(
  new_case
  write_fakes
  assert_exit 0 bash "$PROBE" data
  mark first && mark second || fail "filter 'data' did not run the data probes"
  ! mark crash && ! mark zzz && ! mark aaa || fail "filter 'data' ran other probes"
  rm -f "${FAKE_MARK}"/*
  assert_exit 0 bash "$PROBE" probe_zzz
  mark zzz || fail "filter by function name"
  ! mark first && ! mark aaa || fail "function filter ran others"
  rm -f "${FAKE_MARK}"/*
  assert_exit 0 bash "$PROBE" zz second
  mark zzz && mark second || fail "two filters"
  ! mark first || fail "two filters ran first"
  rm -f "${FAKE_MARK}"/*
  assert_exit 1 bash "$PROBE" nothing_like_this
  assert_contains "$LAST_OUTPUT" "no probe matches"
  ! mark first || fail "unknown filter ran probes"
)

# --- timeout (only where a GNU timeout exists): a hanging probe is listed as crashed ------------------------------
if timeout --version 2> /dev/null | grep -q GNU; then
  (
    new_case
    cat > "${EMU_PROBE_DIR}/data.sh" << 'EOT'
# item: Hanging item
probe_hang() {
  sleep 120
}

# item: Fine item
probe_fine() {
  probe_report works "fine"
}
EOT
    # generous timeout (loaded machine): only the 120 s hang can run into it, the item after it must deliver
    export PROBE_TIMEOUT=15
    assert_exit 1 bash "$PROBE"
    hang_row="$(printf '%s\n' "$LAST_OUTPUT" | grep -F "Hanging item" | grep ' | ')"
    assert_contains "$hang_row" "CRASH"
    assert_contains "$hang_row" "timeout"
    fine_row="$(printf '%s\n' "$LAST_OUTPUT" | grep -F "Fine item" | grep ' | ')"
    assert_contains "$fine_row" "works"
    assert_contains "$fine_row" "fine"
    assert_not_contains "$fine_row" "CRASH"
  )
fi

# --- PROBE_TMP is owned by the parent: no directory is left behind (own EXIT trap, crash, timeout) -------------------
(
  new_case
  export TMPDIR="${STUB_DIR}/tmpdir"
  mkdir -p "$TMPDIR"
  cat > "${EMU_PROBE_DIR}/data.sh" << 'EOT'
# item: Own trap item
probe_trap() {
  trap 'echo own-trap > /dev/null' EXIT
  [ -d "$PROBE_TMP" ] || exit 4
  echo x > "${PROBE_TMP}/f"
  probe_report works "tmp existed"
}

# item: Crashing tmp item
probe_crashtmp() {
  echo x > "${PROBE_TMP}/f"
  exit 3
}

# item: Self removing item
probe_selfrm() {
  rm -rf "$PROBE_TMP"
  probe_report works "removed itself"
}
EOT
  if timeout --version 2> /dev/null | grep -q GNU; then
    cat >> "${EMU_PROBE_DIR}/data.sh" << 'EOT'

# item: Hanging tmp item
probe_hangtmp() {
  trap 'echo own-trap > /dev/null' EXIT
  echo x > "${PROBE_TMP}/f"
  sleep 120
}
EOT
  fi
  # normal probes: default timeout, so a slow start on a loaded machine cannot time them out
  assert_exit 1 bash "$PROBE" probe_trap probe_crashtmp probe_selfrm
  assert_contains "$LAST_OUTPUT" "tmp existed"
  left="$(ls -A "$TMPDIR")"
  assert_eq "$left" "" "probe directories left behind in TMPDIR: ${left}"
  # the hanging probe alone, short timeout, much shorter than its hang
  if timeout --version 2> /dev/null | grep -q GNU; then
    PROBE_TIMEOUT=3 assert_exit 1 bash "$PROBE" probe_hangtmp
    assert_contains "$LAST_OUTPUT" "timeout"
    left="$(ls -A "$TMPDIR")"
    assert_eq "$left" "" "probe directories left behind in TMPDIR after timeout: ${left}"
  fi
)

# --- the real probe files follow the contract (labels, names), nothing is run -------------------------------------
(
  for f in "${REPO_ROOT}"/scripts/emulator/probes/*.sh; do
    [ -f "$f" ] || continue
    bash -n "$f" || fail "syntax: $f"
    n_fn="$(grep -c '^probe_[a-z0-9_]*() *{' "$f" || true)"
    n_lab="$(grep -B1 '^probe_[a-z0-9_]*() *{' "$f" | grep -c '^# item: ' || true)"
    assert_eq "$n_fn" "$n_lab" "every probe in $(basename "$f") needs a '# item:' line above it"
  done
)
echo "test_emulator_probe OK"
