#!/usr/bin/env bash
# Frontend deploy (feature 011, AC-12, AC-13): build the Expo web bundle against the stage's Terraform
# outputs, verify it, then upload to the site bucket and invalidate CloudFront.
#
# Usage: scripts/deploy/frontend.sh <stage>      (or STAGE=<stage>; `make deploy-frontend`)
# From deploy.sh: source this file, run validate_stage/preflight/prod_guard/tf_init, then
#   frontend_deploy <stage>
# Env: FRONTEND_DIR overrides the frontend directory (default: <repo>/frontend; used by tests).
# Bash 3.2 compatible.

FRONTEND_SH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "${FRONTEND_SH_DIR}/lib.sh"

# frontend_deploy <stage>: needs tf_init done (and preflight for the aws CLI).
frontend_deploy() {
  local stage="${1:?stage required}"
  local fdir="${FRONTEND_DIR:-${REPO_ROOT}/frontend}"
  local api_url user_domain user_client admin_domain admin_client cf_domain dist_id bucket
  local immutable="public, max-age=31536000, immutable" nocache="no-cache"

  step 1 5 "Reading Terraform outputs for ${stage}"
  api_url="$(tf_out api_url)" || die "could not read terraform output api_url"
  [ -n "$api_url" ] || die "API not deployed for ${stage} - run make deploy or make deploy-backend first"
  user_domain="$(tf_out cognito_user_pool_domain)" || die "could not read cognito_user_pool_domain"
  user_client="$(tf_out cognito_user_pool_client_id)" || die "could not read cognito_user_pool_client_id"
  admin_domain="$(tf_out cognito_admin_pool_domain)" || die "could not read cognito_admin_pool_domain"
  admin_client="$(tf_out cognito_admin_pool_client_id)" || die "could not read cognito_admin_pool_client_id"
  cf_domain="$(tf_out cloudfront_domain_name)" || die "could not read cloudfront_domain_name"
  dist_id="$(tf_out cloudfront_distribution_id)" || die "could not read cloudfront_distribution_id"
  bucket="$(tf_out site_bucket_name)" || die "could not read site_bucket_name"
  [ -n "$bucket" ] || die "terraform output site_bucket_name is empty for ${stage} - run make deploy-infra first"
  [ -n "$dist_id" ] || die "terraform output cloudfront_distribution_id is empty for ${stage} - run make deploy-infra first"
  local pair name val
  for pair in "cognito_user_pool_domain:${user_domain}" "cognito_user_pool_client_id:${user_client}" \
    "cognito_admin_pool_domain:${admin_domain}" "cognito_admin_pool_client_id:${admin_client}" \
    "cloudfront_domain_name:${cf_domain}"; do
    name="${pair%%:*}"
    val="${pair#*:}"
    if [ -z "$val" ] || [ "$val" = "null" ]; then
      die "terraform output ${name} is empty for ${stage} - run make deploy-infra STAGE=${stage} first"
    fi
  done
  [ -d "$fdir" ] || die "frontend directory not found: ${fdir}"

  step 2 5 "Building web bundle (${fdir})"
  (
    cd "$fdir" || exit 1
    npm ci || exit 1
    rm -rf dist
    EXPO_PUBLIC_API_URL="$api_url" \
      EXPO_PUBLIC_COGNITO_USER_DOMAIN="$user_domain" \
      EXPO_PUBLIC_COGNITO_USER_CLIENT_ID="$user_client" \
      EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN="$admin_domain" \
      EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID="$admin_client" \
      EXPO_PUBLIC_CLOUDFRONT_DOMAIN="$cf_domain" \
      EXPO_PUBLIC_USE_MOCKS=false \
      NODE_ENV=production \
      npx expo export --platform web || exit 1
  ) || die "frontend build failed"

  step 3 5 "Verifying bundle"
  (
    cd "$fdir" || exit 1
    [ -d dist ] || exit 1
    grep -rqF -- "$api_url" dist || exit 1
    grep -rqF -- "$user_client" dist || exit 1
  ) || die "built bundle does not contain this stage's config (check frontend/.env*)"
  (cd "$fdir" && npm run check:build) || die "check:build failed - nothing uploaded"
  (cd "$fdir" && npm run check:secrets) || die "check:secrets failed - nothing uploaded"

  step 4 5 "Uploading to s3://${bucket}/"
  (
    cd "$fdir" || exit 1
    local d
    for d in _expo assets; do
      if [ -d "dist/${d}" ]; then
        aws s3 sync "dist/${d}" "s3://${bucket}/${d}" --cache-control "$immutable" || exit 1
      fi
    done
    aws s3 sync dist "s3://${bucket}" --exclude "_expo/*" --exclude "assets/*" --exclude "*.html" \
      --cache-control "$nocache" || exit 1
    aws s3 sync dist "s3://${bucket}" --exclude "*" --include "*.html" --cache-control "$nocache" || exit 1
    aws s3 sync dist "s3://${bucket}" --delete --size-only || exit 1
  ) || die "upload failed"

  step 5 5 "Invalidating CloudFront ${dist_id}"
  aws cloudfront create-invalidation --distribution-id "$dist_id" --paths /index.html > /dev/null \
    || die "CloudFront invalidation failed"
  log "Frontend deployed: https://${cf_domain}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  FRONTEND_STAGE="${1:-${STAGE:-}}"
  validate_stage "$FRONTEND_STAGE"
  preflight
  prod_guard "$FRONTEND_STAGE"
  tf_init "$FRONTEND_STAGE"
  frontend_deploy "$FRONTEND_STAGE"
fi
