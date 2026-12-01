#!/usr/bin/env bash
# Apply the Terraform stack for a stage, keeping the deployed Lambda image digest (feature 011, AC-11).
# Usage: scripts/deploy/infra.sh <stage>   (or STAGE=<stage>; make deploy-infra STAGE=dev-<name>)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

STAGE="${1:-${STAGE:-}}"
validate_stage "$STAGE"
step 1 4 "preflight (${STAGE})"
preflight
prod_guard "$STAGE"
step 2 4 "terraform init"
tf_init "$STAGE"
step 3 4 "read deployed image digest"
d="$(deployed_digest)" || exit 1
tf_vars "$STAGE"
tf_apply_flags "$STAGE"
DIGEST_VAR=()
if [ -n "$d" ]; then
  DIGEST_VAR=(-var "image_digest=${d}")
  log "keeping image ${d}"
else
  log "no image deployed yet (fresh stage)"
fi
step 4 4 "terraform apply"
terraform -chdir="$INFRA_DIR" apply ${TF_APPLY_FLAGS[@]+"${TF_APPLY_FLAGS[@]}"} \
  ${TF_VARS[@]+"${TF_VARS[@]}"} ${DIGEST_VAR[@]+"${DIGEST_VAR[@]}"}
