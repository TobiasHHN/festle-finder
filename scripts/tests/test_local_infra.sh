#!/usr/bin/env bash
# Feature 018 T-1 (AC-3, AC-4): scripts/local/app-infra.sh and infra/emulator-app, offline (stubbed aws and terraform).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
APP_INFRA="${REPO_ROOT}/scripts/local/app-infra.sh"
SRC="${REPO_ROOT}/infra/emulator-app"
OVERRIDE="${SRC}/override/lambda_override.tf"
export EMULATOR_PORT=19297

# terraform fmt of the new folder with the real tool (before stubs shadow it); skipped without terraform
if command -v terraform > /dev/null 2>&1; then
  assert_exit 0 terraform fmt -check -recursive "$(command -v cygpath > /dev/null 2>&1 && cygpath -m "$SRC" || printf '%s' "$SRC")"
fi

# --- context function (real node, before the stubs): status 200, marker header, request context as JSON ---
if command -v node > /dev/null 2>&1; then
  ctx_p="${REPO_ROOT}/scripts/local/context/index.mjs"; command -v cygpath > /dev/null 2>&1 && ctx_p="$(cygpath -m "$ctx_p")"
  ctx_url="file:///${ctx_p#/}"
  out="$(node --input-type=module -e "
    const { handler } = await import(process.argv[1]);
    const r = await handler({ requestContext: { http: { path: '/x' }, authorizer: { jwt: { claims: { sub: 'a' } } } } });
    console.log(r.statusCode, r.headers['x-local-context'], r.body);
  " "$ctx_url")"
  assert_contains "$out" '200 1 {"http":{"path":"/x"}'
fi

setup_stubs
export EMU_DIR="${STUB_DIR}/.emulator"
mkdir -p "${EMU_DIR}/${EMULATOR_PORT}"
printf '[default]\naws_access_key_id = emu\n' > "${EMU_DIR}/${EMULATOR_PORT}/emulator_credentials"
cat > "${EMU_DIR}/env" << 'ENVEOF'
EMULATOR_PORT=19297
TABLE_NAME=partyfinder-dev-emulator-table
IMAGE_BUCKET=partyfinder-dev-emulator-images
USER_POOL_ID=eu-central-1_users
ADMIN_POOL_ID=eu-central-1_admin
USER_POOL_CLIENT_ID=userclient
ADMIN_POOL_CLIENT_ID=adminclient
ENVEOF
stub_respond aws "sts get-caller-identity" 0 "000000000000"
stub_respond terraform "gateway_endpoint" 0 "https://127.0.0.1:19300"

run_fn() { assert_exit 0 bash -c 'set -euo pipefail; . "$1"; shift; emu_env; "$@"' _ "$APP_INFRA" "$@"; }

# --- the override is not picked up in its repo location; the root has no override file ------------------
[ -f "$OVERRIDE" ] || fail "override file missing"
leftover="$(find "$SRC" -maxdepth 1 -name '*_override.tf' -o -maxdepth 1 -name 'override.tf')"
assert_eq "" "$leftover" "override file would be picked up in infra/emulator-app"
case "$OVERRIDE" in *_override.tf) ;; *) fail "override file name must end with _override.tf" ;; esac

# --- override content: one resource, only the package attributes, no nested block, no other resource ----
res="$(grep -E '^[[:space:]]*(resource|data|module|variable|output|locals|provider)\b' "$OVERRIDE" | tr -s ' ')"
assert_eq 'resource "aws_lambda_function" "api" {' "$res" "override must contain exactly resource aws_lambda_function.api"
attrs="$(grep -E '^[[:space:]]+[a-z_]+[[:space:]]*=' "$OVERRIDE" | sed -E 's/^[[:space:]]+([a-z_]+).*/\1/' | LC_ALL=C sort | tr '\n' ' ')"
assert_eq "architectures filename handler image_uri package_type runtime " "$attrs" "override touches attributes outside the package"
blocks="$(grep -E '^[[:space:]]+[a-z_]+[[:space:]]*\{' "$OVERRIDE" || true)"
assert_eq "" "$blocks" "override must not define nested blocks (they would replace environment etc.)"
assert_contains "$(cat "$OVERRIDE")" 'package_type  = "Zip"'
assert_contains "$(cat "$OVERRIDE")" 'image_uri     = null'
assert_contains "$(cat "$OVERRIDE")" 'runtime       = "nodejs22.x"'
# every overridden attribute exists in the module's resource (so nothing new is invented)
mod="$(cat "${REPO_ROOT}/infra/modules/api/main.tf")"
for a in package_type image_uri architectures; do assert_contains "$mod" "  ${a} "; done

# --- assembled copy equals infra/modules/api, plus only the override file ----------------------------------
run_fn app_infra_assemble
DIR="${EMU_DIR}/app-${EMULATOR_PORT}"
assert_eq "" "$(diff -r -x lambda_override.tf "${REPO_ROOT}/infra/modules/api" "${DIR}/api" || true)" "assembled module differs from infra/modules/api"
assert_eq "" "$(diff "$OVERRIDE" "${DIR}/api/lambda_override.tf" || true)" "override not copied unchanged"
extra="$(cd "${DIR}/api" && ls | LC_ALL=C sort | tr '\n' ' ')"
orig="$( (cd "${REPO_ROOT}/infra/modules/api" && ls; echo lambda_override.tf) | LC_ALL=C sort | tr '\n' ' ')"
assert_eq "$orig" "$extra" "unexpected extra files in the assembled module"
for f in main.tf variables.tf outputs.tf versions.tf .terraform.lock.hcl; do [ -f "${DIR}/${f}" ] || fail "root file ${f} missing in ${DIR}"; done
[ -f "${DIR}/context/index.mjs" ] || fail "context function missing"
assert_eq "" "$(diff "${REPO_ROOT}/scripts/local/context/index.mjs" "${DIR}/context/index.mjs" || true)"
# a second assemble keeps state and replaces stale module files
: > "${DIR}/terraform.tfstate"
: > "${DIR}/api/stale.tf"
run_fn app_infra_assemble
[ -f "${DIR}/terraform.tfstate" ] || fail "state lost by a second assemble"
[ ! -e "${DIR}/api/stale.tf" ] || fail "stale module file kept"

# --- root: loopback and account guard in code, pinned providers ----------------------------------------------
main="$(cat "${SRC}/main.tf")"
assert_contains "$main" 'allowed_account_ids = [local.account_id]'
assert_contains "$main" 'account_id  = "000000000000"'
assert_contains "$main" 'endpoint    = "https://127.0.0.1:${var.emulator_port}"'
assert_not_contains "$main" "0.0.0.0"
lock="$(cat "${SRC}/.terraform.lock.hcl")"
assert_contains "$lock" 'provider "registry.terraform.io/hashicorp/archive"'
assert_contains "$lock" 'provider "registry.terraform.io/hashicorp/aws"'


# --- apply: guard first, variables from .emulator/env, loopback endpoint returned ------------------------------------
: > "$STUB_LOG"
run_fn app_infra_apply
assert_log_order "aws sts get-caller-identity" " init -input" " apply -auto" " output -no"
apply_line="$(grep ' apply ' "$STUB_LOG")"
assert_contains "$apply_line" "-var emulator_port=19297"
assert_contains "$apply_line" "-var table_name=partyfinder-dev-emulator-table"
assert_contains "$apply_line" "-var image_bucket_name=partyfinder-dev-emulator-images"
assert_contains "$apply_line" "-var user_pool_id=eu-central-1_users"
assert_contains "$apply_line" "-var admin_pool_id=eu-central-1_admin"
assert_contains "$apply_line" "-var user_pool_client_id=userclient"
assert_contains "$apply_line" "-var admin_pool_client_id=adminclient"
assert_contains "$apply_line" "app-19297/terraform.tfstate"
assert_log_contains "-lockfile=readonly"
assert_eq "https://127.0.0.1:19300" "$(cat "${DIR}/gateway_url")"
assert_contains "$LAST_OUTPUT" "https://127.0.0.1:19300"

# --- a gateway address that is not loopback is refused ----------------------------------------------------------------
for bad in "https://abc.execute-api.eu-central-1.amazonaws.com" "https://localhost:19300" "https://127.0.0.1.evil.test:19300" "http://127.0.0.1:19300" "https://127.0.0.1:"; do
  rm -rf "${STUB_DIR}/resp/terraform"
  stub_respond terraform "gateway_endpoint" 0 "$bad"
  rm -f "${DIR}/gateway_url"
  assert_exit 1 bash -c 'set -euo pipefail; . "$1"; emu_env; app_infra_apply' _ "$APP_INFRA"
  assert_contains "$LAST_OUTPUT" "not a loopback address" "accepted $bad"
  [ ! -f "${DIR}/gateway_url" ] || fail "gateway_url written for $bad"
done

# --- a foreign account stops before any terraform call -----------------------------------------------------------------
rm -rf "${STUB_DIR}/resp"
stub_respond aws "sts get-caller-identity" 0 "123456789012"
: > "$STUB_LOG"
assert_exit 1 bash -c 'set -euo pipefail; . "$1"; emu_env; app_infra_apply' _ "$APP_INFRA"
assert_contains "$LAST_OUTPUT" "guard"
assert_log_not_contains "terraform "

# --- failing apply names the log; missing env key is reported ------------------------------------------------------------
rm -rf "${STUB_DIR}/resp"
stub_respond aws "sts get-caller-identity" 0 "000000000000"
stub_respond terraform " apply " 1 ""
assert_exit 1 bash -c 'set -euo pipefail; . "$1"; emu_env; app_infra_apply' _ "$APP_INFRA"
assert_contains "$LAST_OUTPUT" "apply.log"
rm -rf "${STUB_DIR}/resp"
stub_respond aws "sts get-caller-identity" 0 "000000000000"
sed -i '/^ADMIN_POOL_CLIENT_ID=/d' "${EMU_DIR}/env"
assert_exit 1 bash -c 'set -euo pipefail; . "$1"; emu_env; app_infra_apply' _ "$APP_INFRA"
assert_contains "$LAST_OUTPUT" "ADMIN_POOL_CLIENT_ID"

echo "test_local_infra OK"
