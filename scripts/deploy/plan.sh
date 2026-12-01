#!/usr/bin/env bash
# Read-only: terraform validate + plan for a stage, never applies (feature 011, AC-14).
# Usage: scripts/deploy/plan.sh <stage>   (or STAGE=<stage>; make plan STAGE=dev-<name>)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

STAGE="${1:-${STAGE:-}}"
validate_stage "$STAGE"
step 1 4 "preflight (${STAGE})"
preflight
step 2 4 "terraform init + validate"
tf_init "$STAGE"
terraform -chdir="$INFRA_DIR" validate
step 3 4 "read deployed image digest"
d="$(deployed_digest)" || exit 1
tf_vars "$STAGE"
DIGEST_VAR=()
if [ -n "$d" ]; then DIGEST_VAR=(-var "image_digest=${d}"); fi
step 4 4 "terraform plan"
terraform -chdir="$INFRA_DIR" plan -input=false ${TF_VARS[@]+"${TF_VARS[@]}"} ${DIGEST_VAR[@]+"${DIGEST_VAR[@]}"}
