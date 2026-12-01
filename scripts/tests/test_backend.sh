#!/usr/bin/env bash
# AC-7 (steps 2-4), AC-9 (offline), AC-10: backend.sh
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
BACKEND="${REPO_ROOT}/scripts/deploy/backend.sh"
REPO_URL="123456789012.dkr.ecr.eu-central-1.amazonaws.com/partyfinder-dev-anna-api"
DIGEST="sha256:$(printf 'ab%.0s' $(seq 1 32))"
TREE="0123456789abcdef0123456789abcdef01234567"

# args: exists(0/1) dirty("" or line) digest
setup_case() {
  setup_stubs
  unset CONFIRM OWNER ALERT_EMAIL ENABLE_ALARMS || true
  stub_respond terraform "output -json ecr_repository_url" 0 "\"${REPO_URL}\""
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond aws "--query" 0 "$3"
  stub_respond aws "describe-images" "$1" ""
  stub_respond git "rev-parse HEAD:backend" 0 "$TREE"
  stub_respond git "status --porcelain" 0 "$2"
}
run_backend() { assert_exit "$1" bash "$BACKEND" dev-anna; }

# order, build path
(
  setup_case 1 "" "$DIGEST"
  run_backend 0
  assert_log_order \
    "-target=module.ecr" \
    "docker login --username AWS --password-stdin 123456789012.dkr.ecr.eu-central-1.amazonaws.com" \
    "docker buildx build --platform linux/arm64 --provenance=false --sbom=false --push" \
    "--query imageDetails[0].imageDigest" \
    "-var image_digest=${DIGEST}"
  # the two ends of the login pipe run concurrently, so their log order is not fixed
  assert_log_contains "aws ecr get-login-password --region eu-central-1"
  assert_log_order "-target=module.ecr" "aws ecr get-login-password" "docker buildx build"
  assert_log_contains "-t ${REPO_URL}:0123456789ab ${REPO_ROOT}/backend"
  assert_log_contains "--repository-name partyfinder-dev-anna-api --image-ids imageTag=0123456789ab"
  assert_log_contains "-var stage=dev-anna -var owner=anna"
  assert_contains "$LAST_OUTPUT" "${DIGEST}"
  # AC-10
  assert_log_not_contains "npx"
  assert_log_not_contains "npm"
  assert_log_not_contains "aws s3"
  assert_log_not_contains "aws cloudfront"
)
# tag exists: no build
(
  setup_case 0 "" "$DIGEST"
  run_backend 0
  assert_log_not_contains "docker buildx"
  assert_log_contains "-var image_digest=${DIGEST}"
  assert_contains "$LAST_OUTPUT" "exists in ECR, skipping build"
)
# dirty tree
(
  setup_case 1 " M backend/main.go" "$DIGEST"
  run_backend 0
  assert_log_contains "${REPO_URL}:0123456789ab-dirty-"
)
# failing build
(
  setup_case 1 "" "$DIGEST"
  stub_respond docker "buildx build" 1 ""
  run_backend 1
  assert_log_not_contains "image_digest="
)
# invalid digest
(
  setup_case 1 "" "None"
  run_backend 1
  assert_contains "$LAST_OUTPUT" "invalid image digest"
  assert_log_not_contains "image_digest="
)
# prod without CONFIRM
(
  setup_case 1 "" "$DIGEST"
  assert_exit 1 bash "$BACKEND" prod
  assert_log_not_contains "terraform"
  assert_log_not_contains "docker login"
  assert_log_not_contains "docker buildx"
)
echo "ok"
