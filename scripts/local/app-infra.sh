#!/usr/bin/env bash
# Emulated API Gateway with the production API module (feature 018, T-1). Source it (up.sh of T-6 does);
# it only defines functions. Callers run with `set -euo pipefail`. Bash 3.2 compatible, no jq.
# Needs scripts/emulator/lib.sh (sourced here).
#
# Functions
#   app_infra_dir               print .emulator/app-<port> (the assembled Terraform root)
#   app_infra_assemble          copy infra/modules/api to <dir>/api, add infra/emulator-app/*.tf and
#                               override/lambda_override.tf (as api/lambda_override.tf) and
#                               scripts/local/context/ to <dir>/context. Keeps state and logs. No AWS call.
#   app_infra_apply             emu_env + emu_guard must have run. Reads .emulator/env (written by
#                               scripts/emulator/up.sh), runs terraform init/apply in <dir>, writes the log to
#                               <dir>/apply.log and the loopback endpoint to <dir>/gateway_url, sets and
#                               prints GATEWAY_URL (https://127.0.0.1:<port>). Dies if it is not loopback.
#   app_infra_verify            checks GATEWAY_URL: GET /health returns 200 with the marker header
#                               x-local-context, GET /me without token returns 401. TLS via the emulator CA.
# Inputs: EMULATOR_PORT, EMU_DIR (lib.sh); .emulator/env keys TABLE_NAME, IMAGE_BUCKET, USER_POOL_ID,
#   ADMIN_POOL_ID, USER_POOL_CLIENT_ID, ADMIN_POOL_CLIENT_ID. Outputs: GATEWAY_URL, APP_INFRA_DIR.

APP_INFRA_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "${APP_INFRA_LIB_DIR}/../emulator/lib.sh"
APP_INFRA_SRC_ROOT="${EMU_REPO_ROOT}/infra/emulator-app"
APP_INFRA_MODULE="${EMU_REPO_ROOT}/infra/modules/api"
APP_INFRA_CONTEXT="${EMU_REPO_ROOT}/scripts/local/context"

app_infra_dir() { printf '%s' "${EMU_DIR}/app-${EMULATOR_PORT}"; }

app_infra_assemble() {
  local dir f
  dir="$(app_infra_dir)"
  [ -d "$APP_INFRA_MODULE" ] || die "module not found: ${APP_INFRA_MODULE}"
  mkdir -p "$dir"
  rm -rf "${dir:?}/api" "${dir:?}/context"
  mkdir -p "${dir}/api" "${dir}/context"
  for f in "$APP_INFRA_MODULE"/*.tf; do
    cp "$f" "${dir}/api/"
  done
  cp "${APP_INFRA_SRC_ROOT}/override/lambda_override.tf" "${dir}/api/lambda_override.tf"
  for f in "$APP_INFRA_SRC_ROOT"/*.tf "$APP_INFRA_SRC_ROOT/.terraform.lock.hcl"; do
    cp "$f" "${dir}/"
  done
  cp "${APP_INFRA_CONTEXT}/index.mjs" "${dir}/context/index.mjs"
}

# app_infra_envval <key>: value of KEY=value in .emulator/env
app_infra_envval() {
  local v
  v="$(sed -n "s/^$1=//p" "${EMU_DIR}/env" 2> /dev/null | head -n 1 | tr -d '\r')"
  [ -n "$v" ] || die "$1 missing in ${EMU_DIR}/env - run scripts/emulator/up.sh first"
  printf '%s' "$v"
}

app_infra_apply() {
  local dir tfdata state url
  [ -n "${EMU_STATE_DIR:-}" ] || die "app_infra_apply: call emu_env and emu_guard first"
  emu_guard
  app_infra_assemble
  dir="$(app_infra_dir)"
  tfdata="$(emu_native_path "${EMU_DIR}/tf-data-app")"
  state="$(emu_native_path "$dir")/terraform.tfstate"
  mkdir -p "${EMU_DIR}/tf-data-app"
  log "Terraform: production API module on the emulator ..."
  (
    export TF_DATA_DIR="$tfdata"
    terraform -chdir="$(emu_native_path "$dir")" init -input=false -backend=false -lockfile=readonly > "${dir}/init.log" 2>&1 \
      && terraform -chdir="$(emu_native_path "$dir")" apply -auto-approve -input=false -no-color -state="$state" \
        -var "emulator_port=${EMULATOR_PORT}" \
        -var "table_name=$(app_infra_envval TABLE_NAME)" \
        -var "image_bucket_name=$(app_infra_envval IMAGE_BUCKET)" \
        -var "user_pool_id=$(app_infra_envval USER_POOL_ID)" \
        -var "admin_pool_id=$(app_infra_envval ADMIN_POOL_ID)" \
        -var "user_pool_client_id=$(app_infra_envval USER_POOL_CLIENT_ID)" \
        -var "admin_pool_client_id=$(app_infra_envval ADMIN_POOL_CLIENT_ID)" > "${dir}/apply.log" 2>&1
  ) || {
    tail -n 30 "${dir}/apply.log" 2> /dev/null >&2 || tail -n 30 "${dir}/init.log" >&2
    die "terraform for the emulated API failed (logs: ${dir}/init.log, ${dir}/apply.log)"
  }
  url="$(TF_DATA_DIR="$tfdata" terraform -chdir="$(emu_native_path "$dir")" output -no-color -raw -state="$state" gateway_endpoint | tr -d '\r')"
  case "$url" in
    https://127.0.0.1:[0-9]*) ;;
    *) die "gateway endpoint is not a loopback address: '${url}'" ;;
  esac
  case "${url#https://127.0.0.1:}" in
    *[!0-9]*) die "gateway endpoint is not a loopback address: '${url}'" ;;
  esac
  printf '%s\n' "$url" > "${dir}/gateway_url"
  GATEWAY_URL="$url"
  APP_INFRA_DIR="$dir"
  export GATEWAY_URL APP_INFRA_DIR
  log "Emulated API gateway: ${GATEWAY_URL}"
}

# app_infra_curl <args...>: curl with the emulator CA (never insecure)
app_infra_curl() {
  local rc=0
  curl -sS --max-time 20 --ssl-no-revoke --cacert "${EMU_CA:?emu_env first}" "$@" || rc=$?
  if [ "$rc" -eq 2 ]; then
    curl -sS --max-time 20 --cacert "$EMU_CA" "$@"
    return $?
  fi
  return "$rc"
}

app_infra_verify() {
  local out status tries=0
  [ -n "${GATEWAY_URL:-}" ] || die "app_infra_verify: GATEWAY_URL not set"
  while :; do
    out="$(app_infra_curl -i "${GATEWAY_URL}/health" 2> /dev/null | tr -d '\r' || true)"
    status="$(printf '%s\n' "$out" | head -n 1)"
    case "$status" in *" 200"*) break ;; esac
    tries=$((tries + 1))
    [ "$tries" -lt 15 ] || die "GET ${GATEWAY_URL}/health did not return 200 (got '${status}')"
    sleep 2
  done
  printf '%s\n' "$out" | grep -qi '^x-local-context: 1$' || die "GET /health: marker header x-local-context missing"
  status="$(app_infra_curl -s -o /dev/null -w '%{http_code}' "${GATEWAY_URL}/me" | tr -d '\r')"
  [ "$status" = "401" ] || die "GET /me without token returned ${status}, expected 401"
  log "Gateway check ok: /health 200 with marker, /me without token 401"
}
