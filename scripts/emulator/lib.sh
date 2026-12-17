#!/usr/bin/env bash
# Shared library for the AWS Emulator scripts (feature 017). Source it; it only defines constants and
# functions. Callers run with `set -euo pipefail`. Bash 3.2 compatible, no jq. FROZEN after T-4.
#
# Functions
#   log <msg>, die <msg>   print / print to stderr and exit 1
#   emu_env                isolate the AWS environment (see below); call first, in the script process
#   emu_guard              abort unless env points to the local emulator and the account is 000000000000
#   emu_health             0 if the emulator answers on /__admin/health (TLS verified with the emulator CA)
#   emu_is_running         0 if our container is running
#   emu_preflight          tools, Docker daemon, ports free (unless our own container is running)
# Constants: EMU_CONTAINER, EMU_VERSION, EMU_IMAGE, EMU_REGION, EMULATOR_PORT, EMU_PORT_COUNT, EMU_DIR,
#   EMU_STATE_DIR (<EMU_DIR>/<port>; the emulator writes config, emulator_credentials, ca.pem there and
#   the directory is mounted at /home/emulator/.aws/emulator in the container).

EMU_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EMU_REPO_ROOT="$(cd "${EMU_LIB_DIR}/../.." && pwd)"
EMU_CONTAINER="partyfinder-emulator"
EMU_REGION="eu-central-1"
EMU_PORT_COUNT=20 # ports EMULATOR_PORT+1 .. +20 are used for resources with their own endpoint
EMULATOR_PORT="${EMULATOR_PORT:-9297}"
EMU_DIR="${EMU_DIR:-${EMU_REPO_ROOT}/.emulator}"

log() { printf '%s\n' "$*"; }
die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

# One source for the version: the Dockerfile.
EMU_VERSION="$(sed -n 's/^ARG EMULATOR_VERSION=//p' "${EMU_LIB_DIR}/Dockerfile" 2> /dev/null | head -n 1 | tr -d '\r')"
[ -n "$EMU_VERSION" ] || die "cannot read ARG EMULATOR_VERSION from ${EMU_LIB_DIR}/Dockerfile"
EMU_IMAGE="partyfinder-emulator:${EMU_VERSION}"

# Credential-ish variables that must never reach an emulator call.
EMU_REAL_CRED_VARS="AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN AWS_PROFILE
AWS_DEFAULT_PROFILE AWS_WEB_IDENTITY_TOKEN_FILE AWS_ROLE_ARN AWS_ROLE_SESSION_NAME
AWS_CONTAINER_CREDENTIALS_RELATIVE_URI AWS_CONTAINER_CREDENTIALS_FULL_URI AWS_CONTAINER_AUTHORIZATION_TOKEN"

# Path form that native Windows programs (aws, terraform, go) understand; unchanged elsewhere.
emu_native_path() {
  if command -v cygpath > /dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}

emu_check_port() {
  case "$EMULATOR_PORT" in
    "" | *[!0-9]*) die "EMULATOR_PORT must be a number between 1024 and 65515 (got '${EMULATOR_PORT}')" ;;
  esac
  # the next ${EMU_PORT_COUNT} ports are used too, so the upper limit is 65535-20
  if [ "$EMULATOR_PORT" -lt 1024 ] || [ "$EMULATOR_PORT" -gt 65515 ]; then
    die "EMULATOR_PORT must be between 1024 and 65515 (got '${EMULATOR_PORT}')"
  fi
}

emu_env() {
  local v
  emu_check_port
  for v in $EMU_REAL_CRED_VARS AWS_IGNORE_CONFIGURED_ENDPOINT_URLS AWS_USE_FIPS_ENDPOINT AWS_USE_DUALSTACK_ENDPOINT; do
    unset "$v"
  done
  # every AWS_ENDPOINT_URL_<SERVICE> override
  for v in $(compgen -v AWS_ENDPOINT_URL_ || true); do
    unset "$v"
  done
  EMU_STATE_DIR="${EMU_DIR}/${EMULATOR_PORT}"
  EMU_CREDS="$(emu_native_path "${EMU_STATE_DIR}")/emulator_credentials"
  EMU_CONFIG="$(emu_native_path "${EMU_STATE_DIR}")/config"
  EMU_CA="$(emu_native_path "${EMU_STATE_DIR}")/ca.pem"
  export AWS_ENDPOINT_URL="https://127.0.0.1:${EMULATOR_PORT}"
  export AWS_SHARED_CREDENTIALS_FILE="$EMU_CREDS"
  export AWS_CONFIG_FILE="$EMU_CONFIG"
  export AWS_CA_BUNDLE="$EMU_CA"
  export AWS_EC2_METADATA_DISABLED=true
  export AWS_DISABLE_HOST_PREFIX_INJECTION=true
  export AWS_REGION="$EMU_REGION"
  export AWS_DEFAULT_REGION="$EMU_REGION"
  export AWS_PAGER=""
}

# emu_guard: no AWS call happens before the offline checks pass; after a failure nothing more is called.
emu_guard() {
  local v acct
  emu_check_port
  [ "${AWS_ENDPOINT_URL:-}" = "https://127.0.0.1:${EMULATOR_PORT}" ] \
    || die "guard: AWS_ENDPOINT_URL is '${AWS_ENDPOINT_URL:-}', expected https://127.0.0.1:${EMULATOR_PORT} - refusing to call AWS"
  for v in $EMU_REAL_CRED_VARS AWS_IGNORE_CONFIGURED_ENDPOINT_URLS; do
    [ -z "${!v:-}" ] || die "guard: ${v} is set - call emu_env first, refusing to call AWS"
  done
  for v in $(compgen -v AWS_ENDPOINT_URL_ || true); do
    die "guard: ${v} is set - refusing to call AWS"
  done
  [ -n "${EMU_STATE_DIR:-}" ] && [ "${AWS_SHARED_CREDENTIALS_FILE:-}" = "$(emu_native_path "${EMU_STATE_DIR}")/emulator_credentials" ] \
    || die "guard: credentials file is not the emulator's - call emu_env first"
  [ -f "${EMU_STATE_DIR}/emulator_credentials" ] \
    || die "guard: ${EMU_STATE_DIR}/emulator_credentials not found - is the emulator started (make emulator-up)?"
  acct="$(aws sts get-caller-identity --query Account --output text 2> /dev/null | tr -d '\r')" \
    || die "guard: aws sts get-caller-identity failed against ${AWS_ENDPOINT_URL}"
  [ "$acct" = "000000000000" ] || die "guard: account is '${acct}', expected 000000000000 - not the emulator, refusing"
}

# TLS is always verified with the emulator CA. --ssl-no-revoke is needed for Windows Schannel (no
# revocation server for the local CA); curl exits 2 when it does not know a flag, then we retry without.
emu_health() {
  local url="${AWS_ENDPOINT_URL:?emu_env first}/__admin/health" rc=0
  curl -fsS --max-time 5 --ssl-no-revoke --cacert "${EMU_CA:?emu_env first}" "$url" > /dev/null 2>&1 || rc=$?
  if [ "$rc" -eq 2 ]; then
    rc=0
    curl -fsS --max-time 5 --cacert "$EMU_CA" "$url" > /dev/null 2>&1 || rc=$?
  fi
  [ "$rc" -eq 0 ]
}

# MSYS_NO_PATHCONV: Git Bash would turn the "^/name" of the filter into a Windows path and match nothing.
emu_is_running() {
  local names
  names="$(MSYS_NO_PATHCONV=1 docker ps --filter "name=^/${EMU_CONTAINER}\$" --format '{{.Names}}' 2> /dev/null | tr -d '\r')" || return 1
  case "$names" in
    *"${EMU_CONTAINER}"*) return 0 ;;
  esac
  return 1
}

# emu_port_in_use <port>: 0 if something accepts connections on 127.0.0.1:<port>. Plain bash /dev/tcp.
# Tests redefine this function to simulate a busy port.
emu_port_in_use() {
  (exec 3<> "/dev/tcp/127.0.0.1/$1") 2> /dev/null
}

# emu_busy_ports: prints busy ports of the range, space separated. The 21 checks run in parallel
# because connecting to a closed port can take ~2 s each on Windows (serial: ~40 s, parallel: ~2 s).
emu_busy_ports() {
  local tmp p last out="" f
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/emuports.XXXXXX")"
  last=$((EMULATOR_PORT + EMU_PORT_COUNT))
  p="$EMULATOR_PORT"
  while [ "$p" -le "$last" ]; do
    ( if emu_port_in_use "$p"; then : > "${tmp}/${p}"; fi ) &
    p=$((p + 1))
  done
  wait
  p="$EMULATOR_PORT"
  while [ "$p" -le "$last" ]; do
    f="${tmp}/${p}"
    [ ! -e "$f" ] || out="${out:+${out} }${p}"
    p=$((p + 1))
  done
  rm -rf "${tmp:?}"
  printf '%s' "$out"
}

# emu_have_tool <cmd>: PATH lookup. Tests redefine it to hide a tool (hide_cmd is far too slow on Windows).
emu_have_tool() { command -v "$1" > /dev/null 2>&1; }

emu_preflight() {
  local t missing="" busy
  emu_check_port
  for t in docker aws terraform go curl; do
    emu_have_tool "$t" || missing="${missing:+${missing} }${t}"
  done
  [ -z "$missing" ] || die "missing required tool(s): ${missing}"
  docker info > /dev/null 2>&1 || die "Docker is not running - start Docker Desktop and try again"
  if ! emu_is_running; then
    busy="$(emu_busy_ports)"
    [ -z "$busy" ] || die "port(s) in use by another program: ${busy} (needed: ${EMULATOR_PORT}-$((EMULATOR_PORT + EMU_PORT_COUNT))) - stop it or set EMULATOR_PORT"
  fi
}
