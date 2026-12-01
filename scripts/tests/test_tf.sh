#!/usr/bin/env bash
# AC-5, AC-6, AC-18: terraform helpers
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
setup_stubs
. "${REPO_ROOT}/scripts/deploy/lib.sh"
ACCOUNT_ID=123456789012

join() { local IFS=' '; printf '%s' "$*"; }

# tf_init
tf_init dev-anna
assert_log_contains "terraform -chdir=${INFRA_DIR} init"
assert_log_contains "-reconfigure"
assert_log_contains "-input=false"
assert_log_contains "-backend-config=bucket=partyfinder-tfstate-123456789012"
assert_log_contains "-backend-config=key=partyfinder/dev-anna.tfstate"
assert_log_contains "-backend-config=region=eu-central-1"

# owner
unset OWNER ALERT_EMAIL ENABLE_ALARMS || true
assert_eq "anna" "$(resolve_owner dev-anna)"
assert_eq "team" "$(resolve_owner prod)"
OWNER=x
assert_eq "x" "$(resolve_owner prod)"
unset OWNER

# tf_vars
tf_vars dev-anna
assert_eq "-var stage=dev-anna -var owner=anna" "$(join ${TF_VARS[@]+"${TF_VARS[@]}"})"
tf_vars prod
assert_eq "-var stage=prod -var owner=team" "$(join "${TF_VARS[@]}")"
ALERT_EMAIL=a@example.com
tf_vars dev-anna
assert_eq "-var stage=dev-anna -var owner=anna -var alert_email=a@example.com" "$(join "${TF_VARS[@]}")"
ENABLE_ALARMS=true
tf_vars dev-anna
assert_eq "-var stage=dev-anna -var owner=anna -var alert_email=a@example.com -var enable_alarms=true" "$(join "${TF_VARS[@]}")"
unset ALERT_EMAIL
tf_vars dev-anna
assert_eq "-var stage=dev-anna -var owner=anna -var enable_alarms=true" "$(join "${TF_VARS[@]}")"
unset ENABLE_ALARMS

# apply flags
tf_apply_flags dev-anna
assert_eq "-input=false -auto-approve" "$(join "${TF_APPLY_FLAGS[@]}")"
tf_apply_flags prod
assert_eq "-input=false" "$(join "${TF_APPLY_FLAGS[@]}")"
assert_not_contains "$(join "${TF_APPLY_FLAGS[@]}")" "auto-approve"

# tf_out / deployed_digest
stub_respond terraform "output -json image_digest" 0 '"sha256:abc"'
stub_respond terraform "output -json api_url" 0 'null'
assert_eq "sha256:abc" "$(tf_out image_digest)"
assert_eq "sha256:abc" "$(deployed_digest)"
assert_eq "" "$(tf_out api_url)"
assert_log_contains "terraform -chdir=${INFRA_DIR} output -json image_digest"
echo "ok"
