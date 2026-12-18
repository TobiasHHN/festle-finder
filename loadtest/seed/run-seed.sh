#!/usr/bin/env bash
# Seed the load-test events on a dev stage (feature 012, AC-1, AC-2).
# Usage: STAGE=dev-<name> LOADTEST_ID_TOKEN=<idToken of an approved creator> bash loadtest/seed/run-seed.sh
#   STAGE  required, dev-<name> only: prod is refused before any aws/terraform call
# Reads api_url from the Terraform outputs of the stage and calls seed.mjs. The token stays in the environment
# (never an argument, never printed).
set -euo pipefail

SEED_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../../scripts/deploy/lib.sh
. "${SEED_DIR}/../../scripts/deploy/lib.sh"

seed_preflight() {
  local t missing=""
  for t in node terraform aws jq; do
    command -v "$t" > /dev/null 2>&1 || missing="${missing:+${missing} }${t}"
  done
  [ -z "$missing" ] || die "missing required tool(s): ${missing}"
  AWS_REGION="$REGION"
  export AWS_REGION
  ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2> /dev/null)" \
    || die "no valid AWS credentials - run \`aws login\`"
  [ -n "$ACCOUNT_ID" ] || die "no valid AWS credentials - run \`aws login\`"
  export ACCOUNT_ID
}

main() {
  local stage="${STAGE:-}"
  [ -n "$stage" ] || die "STAGE is required: dev-<name> (e.g. STAGE=dev-loadtest)"
  [ "$stage" != "prod" ] || die "stage 'prod' is not allowed for load tests: use dev-<name> (e.g. dev-loadtest)"
  case "$stage" in dev-*) ;; *) die "invalid stage '${stage}': only dev-<name> is allowed, never prod" ;; esac
  validate_stage "$stage"
  [ -n "${LOADTEST_ID_TOKEN:-}" ] \
    || die "LOADTEST_ID_TOKEN is not set: export the ID token of an approved creator (see loadtest/README.md)"

  seed_preflight
  tf_init "$stage" > /dev/null || die "terraform init failed for ${stage}"
  local api_url
  api_url="$(tf_out api_url)" || die "terraform output api_url failed"
  [ -n "$api_url" ] || die "stage ${stage} has no api_url (API not deployed)"

  log "seeding stage ${stage}"
  STAGE="$stage" node "${SEED_DIR}/seed.mjs" "$api_url"
}

main "$@"
