#!/usr/bin/env bash
# Feature 018: offline Node tests of the local app tools (scripts/local/test/*.test.mjs).
set -euo pipefail
TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOCAL_DIR="$(cd "${TESTS_DIR}/../local" && pwd)"

command -v node > /dev/null 2>&1 || { echo "node not found on PATH" >&2; exit 1; }

files=()
while IFS= read -r f; do
  [ -n "$f" ] && files+=("$f")
done <<EOT
$(find "${LOCAL_DIR}/test" -maxdepth 1 -type f -name '*.test.mjs' | LC_ALL=C sort)
EOT

[ "${#files[@]}" -gt 0 ] || { echo "no test files in ${LOCAL_DIR}/test" >&2; exit 1; }
node --test "${files[@]}"
