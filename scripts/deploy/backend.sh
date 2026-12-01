#!/usr/bin/env bash
# Backend deploy (feature 011): ECR repo -> build/push image (arm64) -> apply with the image digest.
# Usage: scripts/deploy/backend.sh <stage>   (or STAGE=<stage>; via `make deploy-backend`)
# deploy.sh sources this file and calls `backend_deploy <stage>` after validate_stage, preflight --docker,
# prod_guard and tf_init. Needs lib.sh.
set -euo pipefail

BACKEND_SH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "${BACKEND_SH_DIR}/lib.sh"

# image_tag: first 12 chars of the backend tree hash; dirty tree -> <hash>-dirty-<utc timestamp>.
image_tag() {
  local hash
  hash="$(git -C "$REPO_ROOT" rev-parse HEAD:backend | cut -c1-12)"
  [ -n "$hash" ] || die "could not determine backend tree hash"
  if [ -n "$(git -C "$REPO_ROOT" status --porcelain -- backend)" ]; then
    printf '%s-dirty-%s\n' "$hash" "$(date -u +%Y%m%d%H%M%S)"
  else
    printf '%s\n' "$hash"
  fi
}

# backend_deploy <stage>: assumes tf_init was done.
backend_deploy() {
  local stage="$1" repo_url registry repo_name tag digest
  repo_name="partyfinder-${stage}-api"
  tf_vars "$stage"
  tf_apply_flags "$stage"

  step 1 5 "Terraform apply (ECR repository only)"
  terraform -chdir="$INFRA_DIR" apply ${TF_APPLY_FLAGS[@]+"${TF_APPLY_FLAGS[@]}"} ${TF_VARS[@]+"${TF_VARS[@]}"} -target=module.ecr
  repo_url="$(tf_out ecr_repository_url)"
  [ -n "$repo_url" ] || die "terraform output ecr_repository_url is empty"
  registry="${repo_url%%/*}"

  step 2 5 "ECR login (${registry})"
  aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$registry"

  tag="$(image_tag)"
  step 3 5 "Build and push image ${repo_url}:${tag}"
  if aws ecr describe-images --repository-name "$repo_name" --image-ids "imageTag=${tag}" > /dev/null 2>&1; then
    log "image ${tag} exists in ECR, skipping build"
  else
    docker buildx build --platform linux/arm64 --provenance=false --sbom=false --push \
      -t "${repo_url}:${tag}" "${REPO_ROOT}/backend"
  fi

  step 4 5 "Resolve image digest"
  digest="$(aws ecr describe-images --repository-name "$repo_name" --image-ids "imageTag=${tag}" \
    --query 'imageDetails[0].imageDigest' --output text)"
  if ! printf '%s\n' "$digest" | grep -Eq '^sha256:[0-9a-f]{64}$'; then
    die "invalid image digest from ECR: '${digest}'"
  fi
  log "tag: ${tag}"
  log "digest: ${digest}"

  step 5 5 "Terraform apply (full, image_digest=${digest})"
  terraform -chdir="$INFRA_DIR" apply ${TF_APPLY_FLAGS[@]+"${TF_APPLY_FLAGS[@]}"} ${TF_VARS[@]+"${TF_VARS[@]}"} -var "image_digest=${digest}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  stage="${1:-${STAGE:-}}"
  validate_stage "$stage"
  preflight --docker
  prod_guard "$stage"
  tf_init "$stage"
  backend_deploy "$stage"
fi
