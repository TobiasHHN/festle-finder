#!/usr/bin/env bash
# AC-4, AC-7, AC-8 (offline), AC-16: deploy.sh
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"

SCRIPT="${REPO_ROOT}/scripts/deploy/deploy.sh"
REPO_URL="123456789012.dkr.ecr.eu-central-1.amazonaws.com/partyfinder-dev-anna-api"
DIGEST="sha256:$(printf 'ab%.0s' $(seq 1 32))"
TREE="0123456789abcdef0123456789abcdef01234567"
API='https://abc123.execute-api.eu-central-1.amazonaws.com'
UCLIENT='userclient123'

setup_case() {
  setup_stubs
  unset CONFIRM OWNER ALERT_EMAIL ENABLE_ALARMS SKIP_CHECKS || true
  local bin="${STUB_DIR}/bin"
  mkdir -p "$bin"
  cat > "${bin}/npx" <<'NPX'
#!/bin/bash
echo "npx $*" >> "$STUB_LOG"
[ -z "${NPX_FAIL:-}" ] || exit 1
mkdir -p dist/_expo/static/js/web dist/assets
printf '%s\n' "${BUNDLE_CONTENT:-}" > dist/_expo/static/js/web/entry-abc.js
echo "<html></html>" > dist/index.html
echo x > dist/assets/a.png
NPX
  chmod +x "${bin}/npx"
  PATH="${bin}:${PATH}"
  export PATH
  FRONTEND_DIR="${STUB_DIR}/frontend"
  mkdir -p "$FRONTEND_DIR"
  export FRONTEND_DIR
  BUNDLE_CONTENT="${API} ${UCLIENT}"
  export BUNDLE_CONTENT
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond aws "--query imageDetails" 0 "$DIGEST"
  stub_respond aws "describe-images" 1 ""
  stub_respond git "rev-parse HEAD:backend" 0 "$TREE"
  stub_respond git "status --porcelain" 0 ""
  stub_respond terraform "output -json ecr_repository_url" 0 "\"${REPO_URL}\""
  stub_respond terraform "output -json api_url" 0 "\"${API}\""
  stub_respond terraform "output -json cognito_user_pool_domain" 0 '"users.example"'
  stub_respond terraform "output -json cognito_user_pool_client_id" 0 "\"${UCLIENT}\""
  stub_respond terraform "output -json cognito_admin_pool_domain" 0 '"admin.example"'
  stub_respond terraform "output -json cognito_admin_pool_client_id" 0 '"adminclient456"'
  stub_respond terraform "output -json cloudfront_domain_name" 0 '"d111.cloudfront.net"'
  stub_respond terraform "output -json cloudfront_distribution_id" 0 '"EDIST123"'
  stub_respond terraform "output -json site_bucket_name" 0 '"partyfinder-dev-anna-site"'
}
run_deploy() { assert_exit "$1" bash "$SCRIPT" dev-anna; }

# AC-7, AC-8: happy path order and final lines
(
  setup_case
  run_deploy 0
  assert_log_order "gofmt -l" "go vet" "go test" "npm test" "terraform fmt -check" \
    "init -reconfigure" "-target=module.ecr" "docker buildx build" "-var image_digest=${DIGEST}" \
    "npx expo export" "aws s3 sync" "aws cloudfront create-invalidation"
  assert_contains "$LAST_OUTPUT" "Site: https://d111.cloudfront.net"
  assert_contains "$LAST_OUTPUT" "API:  ${API}"
  assert_eq "API:  ${API}" "$(printf '%s\n' "$LAST_OUTPUT" | tail -n 1)" "API is last line"
  assert_eq "Site: https://d111.cloudfront.net" "$(printf '%s\n' "$LAST_OUTPUT" | tail -n 2 | head -n 1)" "Site before API"
)
# AC-4: summary shown before terraform is called (terraform init fails -> summary still in output)
(
  setup_case
  stub_respond terraform "init -reconfigure" 1 ""
  run_deploy 1
  assert_contains "$LAST_OUTPUT" "Stage:   dev-anna"
  assert_contains "$LAST_OUTPUT" "Account: 123456789012"
  assert_contains "$LAST_OUTPUT" "Region:  eu-central-1"
  assert_contains "$LAST_OUTPUT" "quality gates"
  assert_contains "$LAST_OUTPUT" "5 web build"
  # gates ran first (no terraform before them except fmt/validate gates), no deploy steps after the failure
  assert_log_not_contains "-target=module.ecr"
  assert_log_not_contains "docker buildx"
)
# AC-4: nothing before the summary except preflight (no terraform/gates when the stage is invalid)
(
  setup_case
  assert_exit 1 bash "$SCRIPT" bogus
  assert_log_not_contains "terraform"
  assert_log_not_contains "gofmt"
)
# AC-7: failing gates stop everything
(
  setup_case
  stub_respond gofmt "-l" 1 ""
  run_deploy 1
  assert_log_not_contains "init -reconfigure"
  assert_log_not_contains "docker buildx"
)
(
  setup_case
  stub_respond go "test" 1 ""
  run_deploy 1
  assert_log_not_contains "npm test"
  assert_log_not_contains "-target=module.ecr"
)
(
  setup_case
  stub_respond npm "test" 1 ""
  run_deploy 1
  assert_log_not_contains "fmt -check"
  assert_log_not_contains "-target=module.ecr"
)
# AC-7: failing ECR apply
(
  setup_case
  stub_respond terraform "-target=module.ecr" 1 ""
  run_deploy 1
  assert_log_not_contains "docker buildx"
  assert_log_not_contains "image_digest="
  assert_log_not_contains "npx"
)
# AC-7: failing build
(
  setup_case
  stub_respond docker "buildx build" 1 ""
  run_deploy 1
  assert_log_not_contains "image_digest="
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
)
# AC-7: failing final apply
(
  setup_case
  stub_respond terraform "image_digest=" 1 ""
  run_deploy 1
  assert_log_not_contains "npx"
  assert_log_not_contains "aws s3"
  assert_log_not_contains "create-invalidation"
)
# AC-7: failing expo export
(
  setup_case
  NPX_FAIL=1
  export NPX_FAIL
  run_deploy 1
  assert_log_not_contains "aws s3"
  assert_log_not_contains "create-invalidation"
)
# AC-16: SKIP_CHECKS=1 on dev skips gates, deploy continues
(
  setup_case
  SKIP_CHECKS=1
  export SKIP_CHECKS
  run_deploy 0
  assert_contains "$LAST_OUTPUT" "WARNING: SKIP_CHECKS=1"
  assert_contains "$LAST_OUTPUT" "skipped"
  assert_log_not_contains "gofmt"
  assert_log_not_contains "go test"
  assert_log_not_contains "go vet"
  assert_log_not_contains "npm test"
  assert_log_contains "docker buildx build"
  assert_log_contains "aws cloudfront create-invalidation"
)
echo "ok"
