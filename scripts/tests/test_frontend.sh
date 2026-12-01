#!/usr/bin/env bash
# AC-12, AC-13: frontend.sh
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"

SCRIPT="${REPO_ROOT}/scripts/deploy/frontend.sh"
API='https://abc123.execute-api.eu-central-1.amazonaws.com'
UCLIENT='userclient123'

# fresh stubs + fake frontend dir + custom npx (writes a dist whose bundle contains $BUNDLE_CONTENT)
setup_case() {
  setup_stubs
  local bin="${STUB_DIR}/bin"
  mkdir -p "$bin"
  cat > "${bin}/npx" <<'NPX'
#!/bin/bash
echo "npx $*" >> "$STUB_LOG"
env | grep '^EXPO_PUBLIC_' | LC_ALL=C sort | while IFS= read -r e; do echo "ENV $e" >> "$STUB_LOG"; done
echo "ENV NODE_ENV=${NODE_ENV:-}" >> "$STUB_LOG"
mkdir -p dist/_expo/static/js/web dist/assets
printf '%s\n' "${BUNDLE_CONTENT:-}" > dist/_expo/static/js/web/entry-abc.js
echo "<html></html>" > dist/index.html
echo x > dist/assets/a.png
echo x > dist/favicon.ico
NPX
  chmod +x "${bin}/npx"
  PATH="${bin}:${PATH}"
  export PATH
  FRONTEND_DIR="${STUB_DIR}/frontend"
  mkdir -p "$FRONTEND_DIR/dist"
  echo stale > "$FRONTEND_DIR/dist/stale.txt"
  export FRONTEND_DIR
  BUNDLE_CONTENT="${API} ${UCLIENT}"
  export BUNDLE_CONTENT
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  # first registered stub wins: BLANK_OUTPUT=<name> makes that terraform output empty
  if [ -n "${BLANK_OUTPUT:-}" ]; then
    stub_respond terraform "output -json ${BLANK_OUTPUT}" 0 '""'
  fi
  stub_respond terraform "output -json api_url" 0 "\"${API}\""
  stub_respond terraform "output -json cognito_user_pool_domain" 0 '"users.auth.eu-central-1.amazoncognito.com"'
  stub_respond terraform "output -json cognito_user_pool_client_id" 0 "\"${UCLIENT}\""
  stub_respond terraform "output -json cognito_admin_pool_domain" 0 '"admin.auth.eu-central-1.amazoncognito.com"'
  stub_respond terraform "output -json cognito_admin_pool_client_id" 0 '"adminclient456"'
  stub_respond terraform "output -json cloudfront_domain_name" 0 '"d111.cloudfront.net"'
  stub_respond terraform "output -json cloudfront_distribution_id" 0 '"EDIST123"'
  stub_respond terraform "output -json site_bucket_name" 0 '"partyfinder-dev-anna-site"'
}

# happy path: env, order, cache-control, delete, invalidation last
(
  setup_case
  assert_exit 0 bash "$SCRIPT" dev-anna
  assert_log_contains "npm ci"
  assert_log_contains "npx expo export --platform web"
  assert_log_contains "ENV EXPO_PUBLIC_API_URL=${API}"
  assert_log_contains "ENV EXPO_PUBLIC_COGNITO_USER_DOMAIN=users.auth.eu-central-1.amazoncognito.com"
  assert_log_contains "ENV EXPO_PUBLIC_COGNITO_USER_CLIENT_ID=${UCLIENT}"
  assert_log_contains "ENV EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN=admin.auth.eu-central-1.amazoncognito.com"
  assert_log_contains "ENV EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID=adminclient456"
  assert_log_contains "ENV EXPO_PUBLIC_CLOUDFRONT_DOMAIN=d111.cloudfront.net"
  assert_log_contains "ENV EXPO_PUBLIC_USE_MOCKS=false"
  assert_log_contains "ENV NODE_ENV=production"
  [ ! -e "${FRONTEND_DIR}/dist/stale.txt" ] || fail "stale dist not removed"
  assert_log_order "npm ci" "npx expo export" "npm run check:build" "npm run check:secrets" \
    "aws s3 sync dist/_expo s3://partyfinder-dev-anna-site/_expo --cache-control public, max-age=31536000, immutable" \
    "aws s3 sync dist/assets s3://partyfinder-dev-anna-site/assets --cache-control public, max-age=31536000, immutable" \
    "--exclude _expo/* --exclude assets/* --exclude *.html --cache-control no-cache" \
    "--exclude * --include *.html --cache-control no-cache" \
    "--delete --size-only" \
    "aws cloudfront create-invalidation --distribution-id EDIST123 --paths /index.html"
  assert_eq 1 "$(grep -c -e '--delete' "$STUB_LOG")" "--delete only once"
  assert_eq "aws cloudfront create-invalidation --distribution-id EDIST123 --paths /index.html" \
    "$(tail -n 1 "$STUB_LOG")" "invalidation is last"
  # no s3 before the checks
  first_s3="$(grep -n 'aws s3' "$STUB_LOG" | head -n 1 | cut -d: -f1)"
  sec="$(grep -n 'npm run check:secrets' "$STUB_LOG" | head -n 1 | cut -d: -f1)"
  [ "$sec" -lt "$first_s3" ] || fail "check:secrets not before first aws s3"
)
# empty api_url
(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 "null"
  FRONTEND_DIR="${STUB_DIR}/frontend"
  mkdir -p "$FRONTEND_DIR"
  export FRONTEND_DIR
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "run make deploy or make deploy-backend first"
  assert_log_not_contains "npx"
  assert_log_not_contains "npm"
  assert_log_not_contains "aws s3"
)
# empty cognito_user_pool_client_id
(
  BLANK_OUTPUT=cognito_user_pool_client_id
  setup_case
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "cognito_user_pool_client_id"
  assert_contains "$LAST_OUTPUT" "make deploy-infra STAGE=dev-anna"
  assert_log_not_contains "npm"
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
)
# empty cognito_admin_pool_domain
(
  BLANK_OUTPUT=cognito_admin_pool_domain
  setup_case
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "cognito_admin_pool_domain"
  assert_contains "$LAST_OUTPUT" "make deploy-infra STAGE=dev-anna"
  assert_log_not_contains "npm"
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
)
# empty cognito_user_pool_domain
(
  BLANK_OUTPUT=cognito_user_pool_domain
  setup_case
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "cognito_user_pool_domain"
  assert_contains "$LAST_OUTPUT" "make deploy-infra STAGE=dev-anna"
  assert_log_not_contains "npm"
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
)
# empty cognito_admin_pool_client_id
(
  BLANK_OUTPUT=cognito_admin_pool_client_id
  setup_case
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "cognito_admin_pool_client_id"
  assert_contains "$LAST_OUTPUT" "make deploy-infra STAGE=dev-anna"
  assert_log_not_contains "npm"
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
)
# empty cloudfront_domain_name
(
  BLANK_OUTPUT=cloudfront_domain_name
  setup_case
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "cloudfront_domain_name"
  assert_contains "$LAST_OUTPUT" "make deploy-infra STAGE=dev-anna"
  assert_log_not_contains "npm"
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
)
# bundle lacks the user client id
(
  setup_case
  BUNDLE_CONTENT="${API} somethingelse"
  export BUNDLE_CONTENT
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_contains "$LAST_OUTPUT" "built bundle does not contain this stage's config"
  assert_log_not_contains "aws s3"
  assert_log_not_contains "check:build"
)
# bundle lacks the api url
(
  setup_case
  BUNDLE_CONTENT="${UCLIENT}"
  export BUNDLE_CONTENT
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_log_not_contains "aws s3"
)
# failing check:secrets
(
  setup_case
  stub_respond npm "run check:secrets" 1 ""
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_log_contains "npm run check:build"
  assert_log_not_contains "aws s3"
  assert_log_not_contains "create-invalidation"
)
# failing check:build
(
  setup_case
  stub_respond npm "run check:build" 1 ""
  assert_exit 1 bash "$SCRIPT" dev-anna
  assert_log_not_contains "npm run check:secrets"
  assert_log_not_contains "aws s3"
)
# prod without CONFIRM, direct execution
(
  setup_case
  stub_respond git "rev-parse --abbrev-ref HEAD" 0 main
  stub_respond git "rev-parse HEAD" 0 abc
  stub_respond git "rev-parse origin/main" 0 abc
  unset CONFIRM
  assert_exit 1 bash "$SCRIPT" prod
  assert_contains "$LAST_OUTPUT" "CONFIRM=prod"
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
)
# invalid stage
(
  setup_case
  assert_exit 1 bash "$SCRIPT" bogus
  assert_log_not_contains "npx"
)
echo "ok"
