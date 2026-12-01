#!/usr/bin/env bash
# Quality gates (feature 011, AC-15/AC-16). Executed directly (`make check`) it runs all gates;
# sourced (by deploy.sh) it only defines run_checks and maybe_check. Bash 3.2 compatible.
#
# The infra gates run with TF_DATA_DIR pointing at a throwaway directory, so `terraform init
# -backend=false` never touches infra/.terraform (the stage's backend config stays intact).
set -euo pipefail

CHECK_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "${CHECK_LIB_DIR}/lib.sh"

# _gate <n> <name> <dir> <cmd...>: run cmd in dir, die naming the gate on failure.
_gate() {
  local n="$1" name="$2" dir="$3"
  shift 3
  step "$n" 9 "$name"
  (cd "$dir" && "$@") || die "quality gate failed: ${name}"
}

run_checks() {
  local be="${REPO_ROOT}/backend" fe="${REPO_ROOT}/frontend" out tmp rc

  step 1 9 "backend: gofmt -l"
  out="$(cd "$be" && gofmt -l .)" || die "quality gate failed: backend gofmt -l"
  if [ -n "$out" ]; then
    printf '%s\n' "$out" >&2
    die "quality gate failed: backend gofmt -l (files above are not formatted)"
  fi
  _gate 2 "backend: go vet ./..." "$be" go vet ./...
  _gate 3 "backend: go test ./..." "$be" go test ./...
  _gate 4 "frontend: npm ci" "$fe" npm ci
  _gate 5 "frontend: npm run typecheck" "$fe" npm run typecheck
  _gate 6 "frontend: npm test" "$fe" npm test

  tmp="$(mktemp -d "${TMPDIR:-/tmp}/tfcheck.XXXXXX")"
  rc=0
  (
    export TF_DATA_DIR="$tmp"
    _gate 7 "infra: terraform fmt -check" "$INFRA_DIR" terraform fmt -check -recursive
    _gate 8 "infra: terraform init -backend=false" "$INFRA_DIR" terraform init -backend=false -input=false
    _gate 9 "infra: terraform validate" "$INFRA_DIR" terraform validate
  ) || rc=$?
  rm -rf "$tmp"
  [ "$rc" -eq 0 ] || exit "$rc"
  log "All quality gates passed."
}

# maybe_check <stage>: honours SKIP_CHECKS=1 on dev-* stages only.
maybe_check() {
  local stage="${1:-}"
  if [ "${SKIP_CHECKS:-}" = "1" ]; then
    case "$stage" in
      prod) log "SKIP_CHECKS is ignored on prod" ;;
      *)
        log "WARNING: SKIP_CHECKS=1 - quality gates skipped"
        return 0
        ;;
    esac
  fi
  run_checks
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  run_checks
fi
