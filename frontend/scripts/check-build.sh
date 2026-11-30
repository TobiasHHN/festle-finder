#!/usr/bin/env bash
# AC-2: verify the static web export in dist/ (index.html + content-hashed JS).
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f dist/index.html ]; then
  echo "check-build: FAIL - dist/index.html not found (run: npx expo export --platform web)" >&2
  exit 1
fi

# JS files whose name contains a hex hash of >= 8 chars, e.g. entry-0f3a9c1b.js
matches="$(find dist -type f -name '*.js' | grep -E '[-._][0-9a-fA-F]{8,}([-._][^/]*)?\.js$' || true)"
if [ -z "$matches" ]; then
  echo "check-build: FAIL - no *.js file with a content hash (>= 8 hex chars) in its name under dist/" >&2
  exit 1
fi

echo "check-build: OK - dist/index.html and hashed JS found:"
echo "$matches"
