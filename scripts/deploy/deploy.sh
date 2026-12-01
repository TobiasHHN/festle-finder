#!/usr/bin/env bash
# Full deploy (feature 011, AC-4, AC-7, AC-8, AC-16): quality gates -> ECR -> image -> apply -> web.
# Usage: scripts/deploy/deploy.sh <stage>   (or STAGE=<stage>; via `make deploy`)
# Env: OWNER, ALERT_EMAIL, ENABLE_ALARMS, SKIP_CHECKS (dev only), CONFIRM (prod), FRONTEND_DIR.
set -euo pipefail

DEPLOY_SH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "${DEPLOY_SH_DIR}/lib.sh"
# shellcheck source=check.sh
. "${DEPLOY_SH_DIR}/check.sh"
# shellcheck source=backend.sh
. "${DEPLOY_SH_DIR}/backend.sh"
# shellcheck source=frontend.sh
. "${DEPLOY_SH_DIR}/frontend.sh"

deploy_main() {
  local stage="${1:-${STAGE:-}}" checks_note="" site api
  validate_stage "$stage"
  preflight --docker
  prod_guard "$stage"

  if [ "${SKIP_CHECKS:-}" = "1" ] && [ "$stage" != "prod" ]; then
    checks_note=" [skipped: SKIP_CHECKS=1]"
  fi
  log "Deploy summary"
  log "  Stage:   ${stage}"
  log "  Account: ${ACCOUNT_ID}"
  log "  Region:  ${REGION}"
  log "  Steps:"
  log "    1 quality gates${checks_note}"
  log "    2 ECR repository (terraform apply -target=module.ecr)"
  log "    3 build & push image (linux/arm64)"
  log "    4 terraform apply with image digest"
  log "    5 web build & upload + CloudFront invalidation"

  maybe_check "$stage"
  tf_init "$stage"
  backend_deploy "$stage"
  frontend_deploy "$stage"

  site="$(tf_out cloudfront_domain_name)" || die "could not read cloudfront_domain_name"
  api="$(tf_out api_url)" || die "could not read api_url"
  log "Site: https://${site}"
  log "API:  ${api}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  deploy_main "${1:-${STAGE:-}}"
fi
