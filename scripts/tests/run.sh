#!/usr/bin/env bash
# Runs all offline script tests. Usage: bash scripts/tests/run.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS_DIR="$(cd "${TESTS_DIR}/.." && pwd)"
failed=0

# 1. syntax check (find, not globstar: macOS bash 3.2)
syntax_files="$(
  find "$SCRIPTS_DIR" -type f \( -name '*.sh' -o -path '*/tests/stubs/*' \)
  find "${SCRIPTS_DIR}/../loadtest" -type f -name '*.sh'
)"
syntax_files="$(printf '%s\n' "$syntax_files" | LC_ALL=C sort)"
syn_ok=1
while IFS= read -r f; do
  [ -n "$f" ] || continue
  if ! bash -n "$f"; then
    echo "FAIL syntax: $f"
    syn_ok=0
  fi
done <<EOT
$syntax_files
EOT
if [ "$syn_ok" -eq 1 ]; then echo "PASS bash -n (all scripts)"; else failed=1; fi

# 2. shellcheck, if installed
if command -v shellcheck > /dev/null 2>&1; then
  sh_files="$(find "$SCRIPTS_DIR" -type f -name '*.sh' | LC_ALL=C sort)"
  if echo "$sh_files" | xargs shellcheck -x; then
    echo "PASS shellcheck"
  else
    echo "FAIL shellcheck"
    failed=1
  fi
else
  echo "SKIP shellcheck (not installed)"
fi

# 3. tests, each in its own bash process and fresh temp dir
tests="$(find "$TESTS_DIR" -maxdepth 1 -type f -name 'test_*.sh' | LC_ALL=C sort)"
while IFS= read -r t; do
  [ -n "$t" ] || continue
  name="$(basename "$t")"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/ptest.XXXXXX")"
  set +e
  (cd "$tmp" && TEST_TMP="$tmp" bash "$t" < /dev/null > "${tmp}.out" 2>&1)
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    echo "PASS ${name}"
  else
    echo "FAIL ${name} (exit ${rc})"
    sed 's/^/    | /' "${tmp}.out"
    failed=1
  fi
  rm -rf "${tmp:?}" "${tmp:?}.out"
done <<EOT
$tests
EOT

if [ "$failed" -ne 0 ]; then
  echo "RESULT: FAILED"
  exit 1
fi
echo "RESULT: OK"
