#!/usr/bin/env bash
# AC-9: no AWS keys, tokens or .env files in frontend/ sources or frontend/dist.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
self="scripts/check-no-secrets.sh"
root="$(git -C "$here" rev-parse --show-toplevel)"
rel="${here#"$root"/}"
fail=0
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

# Candidate files, relative to repo root (tracked + untracked-not-ignored, then dist)
{
  git -C "$root" ls-files --cached --others --exclude-standard -- "$rel" | grep -v '/node_modules/' || true
  if [ -d "$here/dist" ]; then
    (cd "$root" && find "$rel/dist" -type f -not -path '*/node_modules/*')
  fi
} | sort -u > "$tmp"

# Filename checks
while IFS= read -r f; do
  base="$(basename "$f")"
  case "$base" in
    .env.example) ;;
    .env|.env.*) echo "FORBIDDEN env file: $f"; fail=1 ;;
  esac
done < "$tmp"

# Content checks
while IFS= read -r f; do
  [ -f "$root/$f" ] || continue
  [ "$f" = "$rel/$self" ] && continue
  if grep -InHE 'AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}' "$root/$f" \
     || grep -InHi 'aws_secret_access_key' "$root/$f"; then
    fail=1
  fi
done < "$tmp"

if [ "$fail" -ne 0 ]; then
  echo "check-no-secrets: FAIL - potential secrets found (see above)" >&2
  exit 1
fi
echo "no secrets found"
