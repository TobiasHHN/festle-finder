#!/usr/bin/env bash
# Shared library for the deploy scripts (feature 011). Source it; it only defines functions and
# constants (no set -e, no side effects). Callers run with `set -euo pipefail`. Bash 3.2 compatible.
#
# Calling convention for list results: functions that produce an argument list do NOT print it;
# they fill a global array which the caller expands with the bash-3.2-safe idiom
#   terraform ... ${TF_VARS[@]+"${TF_VARS[@]}"} ${TF_APPLY_FLAGS[@]+"${TF_APPLY_FLAGS[@]}"}
# Globals: TF_VARS (tf_vars), TF_APPLY_FLAGS (tf_apply_flags), ACCOUNT_ID + AWS_REGION (preflight).

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${LIB_DIR}/../.." && pwd)"
INFRA_DIR="${REPO_ROOT}/infra"
REGION="eu-central-1"

log() { printf '%s\n' "$*"; }

# step <n> <N> <msg>  -> "==> [n/N] msg"
step() { printf '==> [%s/%s] %s\n' "$1" "$2" "$3"; }

# die <msg>: message to stderr, exit 1 (exits the calling shell).
die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

# validate_stage <stage>: dev-<lowercase letters> or prod. No external commands.
validate_stage() {
  local s="${1:-}"
  case "$s" in
    prod) return 0 ;;
    dev-*)
      case "${s#dev-}" in
        "" | *[!a-z]*) ;;
        *) return 0 ;;
      esac
      ;;
  esac
  die "invalid stage '${s}': expected dev-<name> (lowercase letters) or prod"
}

# preflight [--docker]: checks tools (and Docker daemon with --docker), exports AWS_REGION and ACCOUNT_ID.
preflight() {
  local want_docker=0 t missing=""
  [ "${1:-}" = "--docker" ] && want_docker=1
  for t in terraform aws docker node npm go git jq; do
    command -v "$t" > /dev/null 2>&1 || missing="${missing:+${missing} }${t}"
  done
  [ -z "$missing" ] || die "missing required tool(s): ${missing}"
  if [ "$want_docker" -eq 1 ]; then
    docker info > /dev/null 2>&1 || die "Docker daemon not running"
  fi
  AWS_REGION="$REGION"
  export AWS_REGION
  ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2> /dev/null)" \
    || die "no valid AWS credentials - run \`aws login\`"
  [ -n "$ACCOUNT_ID" ] || die "no valid AWS credentials - run \`aws login\`"
  export ACCOUNT_ID
}

# resolve_owner <stage>: prints $OWNER if set, else dev-x -> x, prod -> team.
resolve_owner() {
  if [ -n "${OWNER:-}" ]; then
    printf '%s\n' "$OWNER"
  elif [ "${1:-}" = "prod" ]; then
    printf 'team\n'
  else
    printf '%s\n' "${1#dev-}"
  fi
}

# tf_init <stage>: needs ACCOUNT_ID (preflight).
tf_init() {
  terraform -chdir="$INFRA_DIR" init -reconfigure -input=false \
    -backend-config="bucket=partyfinder-tfstate-${ACCOUNT_ID}" \
    -backend-config="key=partyfinder/${1}.tfstate" \
    -backend-config="region=${REGION}"
}

# tf_vars <stage>: sets TF_VARS=(-var stage=.. -var owner=.. [-var alert_email=..] [-var enable_alarms=..]).
tf_vars() {
  local owner
  owner="$(resolve_owner "$1")"
  TF_VARS=(-var "stage=${1}" -var "owner=${owner}")
  if [ -n "${ALERT_EMAIL:-}" ]; then TF_VARS=("${TF_VARS[@]}" -var "alert_email=${ALERT_EMAIL}"); fi
  if [ -n "${ENABLE_ALARMS:-}" ]; then TF_VARS=("${TF_VARS[@]}" -var "enable_alarms=${ENABLE_ALARMS}"); fi
}

# tf_apply_flags <stage>: sets TF_APPLY_FLAGS. dev-*: no prompt; prod: Terraform asks for confirmation.
tf_apply_flags() {
  if [ "$1" = "prod" ]; then
    TF_APPLY_FLAGS=(-input=false)
  else
    TF_APPLY_FLAGS=(-input=false -auto-approve)
  fi
}

# prod_guard <stage>: dev-* -> no-op (no git calls). prod -> ALL must hold: branch main, clean tree
# (no uncommitted/untracked files), HEAD == origin/main (after `git fetch origin main`), CONFIRM=prod.
# Every failed condition is printed, then the script exits 1. Uses only git (no aws/terraform/docker).
prod_guard() {
  [ "${1:-}" = "prod" ] || return 0
  local fails="" n=0 branch status head remote
  branch="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD 2> /dev/null)" || branch="?"
  if [ "$branch" != "main" ]; then
    fails="${fails}  - current branch is '${branch}', prod deploys must run from 'main'
"
    n=$((n + 1))
  fi
  status="$(git -C "$REPO_ROOT" status --porcelain 2> /dev/null)" || status="?"
  if [ -n "$status" ]; then
    fails="${fails}  - uncommitted or untracked changes in the working tree
"
    n=$((n + 1))
  fi
  if git -C "$REPO_ROOT" fetch origin main > /dev/null 2>&1; then
    head="$(git -C "$REPO_ROOT" rev-parse HEAD 2> /dev/null)" || head="?"
    remote="$(git -C "$REPO_ROOT" rev-parse origin/main 2> /dev/null)" || remote="?"
    if [ "$head" != "$remote" ] || [ "$head" = "?" ]; then
      fails="${fails}  - HEAD is not equal to origin/main (pull/push first)
"
      n=$((n + 1))
    fi
  else
    fails="${fails}  - 'git fetch origin main' failed (cannot verify HEAD against origin/main)
"
    n=$((n + 1))
  fi
  if [ "${CONFIRM:-}" != "prod" ]; then
    fails="${fails}  - missing confirmation: pass CONFIRM=prod
"
    n=$((n + 1))
  fi
  if [ "$n" -gt 0 ]; then
    printf 'ERROR: prod guard failed (%s problem(s)):\n%s' "$n" "$fails" >&2
    exit 1
  fi
  return 0
}

# tf_out <name>: raw value of a Terraform output; empty string when null. Needs prior tf_init.
# Fails (non-zero) if the output does not exist.
tf_out() {
  terraform -chdir="$INFRA_DIR" output -json "$1" | jq -r '. // empty'
}

# tf_out_opt <name>: like tf_out (prints value, empty for null) but returns 2 when the output does not
# exist in the state; any other terraform failure returns 1. Needs prior tf_init.
tf_out_opt() {
  local out rc=0
  out="$(terraform -chdir="$INFRA_DIR" output -json "$1" 2>&1)" || rc=$?
  if [ "$rc" -ne 0 ]; then
    case "$out" in
      *"not found"* | *"not be found"* | *"No outputs found"*) return 2 ;;
    esac
    printf '%s\n' "$out" >&2
    return 1
  fi
  printf '%s\n' "$out" | jq -r '. // empty'
}

# deployed_digest: image digest currently deployed (empty if none, e.g. fresh stage or API not deployed).
# Dies if the state has an API (api_url set) but no image_digest output (applied before feature 011):
# an infra-only apply would otherwise destroy the API.
# CAPTURE CONVENTION: `d="$(deployed_digest)" || exit 1` (plain assignment, never `local d=$(...)`).
# The die runs in the command-substitution subshell, so the caller must act on the non-zero status;
# under `set -e` a plain assignment also exits (verified on bash 3.2), but not in `if`/`&&`/`||` contexts.
deployed_digest() {
  local rc=0 v api
  v="$(tf_out_opt image_digest)" || rc=$?
  if [ "$rc" -eq 0 ]; then
    printf '%s\n' "$v"
    return 0
  fi
  [ "$rc" -eq 2 ] || die "could not read terraform output image_digest"
  rc=0
  api="$(tf_out_opt api_url)" || rc=$?
  if [ "$rc" -eq 0 ] && [ -n "$api" ]; then
    die "state has an API but no image_digest output (applied before feature 011) - run \`make deploy-backend STAGE=${STAGE:-<stage>}\` once"
  fi
  [ "$rc" -eq 0 ] || [ "$rc" -eq 2 ] || die "could not read terraform output api_url"
  printf '\n'
}
