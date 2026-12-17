#!/usr/bin/env bash
# Start the local AWS Emulator and create the resources of feature 017 (make emulator-up).
#   preflight -> (reuse a healthy container | fresh start: build, run, wait for health) -> guard
#   -> targeted Terraform apply (pools, table) -> image bucket by CLI -> .emulator/env
# Env: EMULATOR_PORT (default 9297); EMU_WAIT_SECONDS (health timeout, default 120), EMU_WAIT_INTERVAL
# (poll interval in seconds, default 2). Only touches the local container, never real AWS.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

EMU_WAIT_SECONDS="${EMU_WAIT_SECONDS:-120}"
EMU_WAIT_INTERVAL="${EMU_WAIT_INTERVAL:-2}"
T0=$SECONDS

emu_env
emu_preflight

TF_ROOT="${EMU_REPO_ROOT}/infra/emulator"
TF_DIR="${EMU_DIR}/tf-${EMULATOR_PORT}"   # Terraform state of this port (deleted on every fresh start)
TF_DATA="${EMU_DIR}/tf-data"              # provider downloads (.terraform), reused between starts
ENV_FILE="${EMU_DIR}/env"
EMU_CONTAINER_STATE_ROOT="/home/emulator/.aws/emulator" # inside the container; <port>/ below it

emu_container_exists() {
  local names
  names="$(MSYS_NO_PATHCONV=1 docker ps -a --filter "name=^/${EMU_CONTAINER}\$" --format '{{.Names}}' 2> /dev/null | tr -d '\r')" || return 1
  case "$names" in
    *"${EMU_CONTAINER}"*) return 0 ;;
  esac
  return 1
}

emu_fresh_start() {
  local last=$((EMULATOR_PORT + EMU_PORT_COUNT))
  local -a run_args

  # The emulator keeps everything in memory, so files of an earlier run describe nothing.
  rm -rf "${EMU_STATE_DIR:?}" "${TF_DIR:?}" "${ENV_FILE:?}"
  mkdir -p "$EMU_STATE_DIR" "$TF_DIR" "$TF_DATA"

  if ! docker image inspect "$EMU_IMAGE" > /dev/null 2>&1; then
    log "Building ${EMU_IMAGE} (first time, downloads the package; takes a few minutes) ..."
    docker build -t "$EMU_IMAGE" "$(emu_native_path "${EMU_LIB_DIR}")"
  fi

  # Hardening as recommended by AWS: no capabilities, no privilege escalation, read-only root fs.
  # Writable: /tmp and the emulator's own state directory (config, credentials, CA), both tmpfs.
  # No bind mount: on Windows (Docker Desktop) the emulator fails on a bind-mounted state directory
  # ("Operation not permitted"), so emu_sync_state copies the three small files out with docker exec.
  # That also makes --user unnecessary on Linux (nothing is written to the host by the container).
  run_args=(run -d --name "$EMU_CONTAINER" --memory 2g
    --cap-drop ALL --security-opt no-new-privileges --read-only
    --tmpfs /tmp
    --tmpfs "${EMU_CONTAINER_STATE_ROOT}:uid=1000,gid=1000,mode=700"
    -p "127.0.0.1:${EMULATOR_PORT}-${last}:${EMULATOR_PORT}-${last}"
    -e "EMULATOR_LISTENER_PORT_RANGE=$((EMULATOR_PORT + 1))-${last}"
    -e EMULATOR_TELEMETRY=off
    "$EMU_IMAGE" -p "$EMULATOR_PORT")
  log "Starting ${EMU_CONTAINER} on 127.0.0.1:${EMULATOR_PORT} ..."
  # MSYS_NO_PATHCONV: Git Bash must not rewrite the container paths (/tmp, /home/...)
  MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' docker "${run_args[@]}" > /dev/null
}

# emu_sync_state: copy the files the emulator generated (CA, client config, credentials) to .emulator/<port>/.
# Returns 1 while they do not exist yet. A file is replaced only when the copy is not empty.
emu_sync_state() {
  local f tmp
  mkdir -p "$EMU_STATE_DIR"
  for f in ca.pem config emulator_credentials; do
    tmp="${EMU_STATE_DIR}/.${f}.tmp"
    if MSYS_NO_PATHCONV=1 docker exec "$EMU_CONTAINER" cat "${EMU_CONTAINER_STATE_ROOT}/${EMULATOR_PORT}/${f}" > "$tmp" 2> /dev/null; then
      mv -f "$tmp" "${EMU_STATE_DIR}/${f}"
    else
      rm -f "$tmp"
      return 1
    fi
  done
}

emu_wait_healthy() {
  local deadline=$((SECONDS + EMU_WAIT_SECONDS))
  until emu_sync_state && emu_health; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$EMU_CONTAINER" 2> /dev/null | tr -d '\r')" = "false" ]; then
      die "the emulator container stopped right after the start. See: docker logs ${EMU_CONTAINER}. Remove with: bash scripts/emulator/down.sh"
    fi
    if [ "$SECONDS" -ge "$deadline" ]; then
      die "emulator not healthy after ${EMU_WAIT_SECONDS}s. See: docker logs ${EMU_CONTAINER} (and 'docker ps -a'). Remove with: bash scripts/emulator/down.sh"
    fi
    sleep "$EMU_WAIT_INTERVAL"
  done
}

if emu_is_running && emu_sync_state && emu_health; then
  log "Emulator ${EMU_CONTAINER} is already running and healthy - reusing it."
else
  if emu_container_exists; then
    log "Removing the stopped or unhealthy container ${EMU_CONTAINER} ..."
    docker rm -f "$EMU_CONTAINER" > /dev/null
  fi
  emu_fresh_start
  emu_wait_healthy
fi

# From here on every call is checked: loopback endpoint and account 000000000000.
emu_guard

tf() {
  TF_DATA_DIR="$(emu_native_path "$TF_DATA")" terraform -chdir="$(emu_native_path "$TF_ROOT")" "$@"
}
tf_state="$(emu_native_path "$TF_DIR")/terraform.tfstate"

mkdir -p "$TF_DIR" "$TF_DATA"
log "Terraform: pools, group and table from infra/modules (targeted apply) ..."
tf init -input=false -backend=false -lockfile=readonly > /dev/null
tf apply -auto-approve -input=false -no-color -state="$tf_state" \
  -var "emulator_port=${EMULATOR_PORT}" \
  -target=module.auth -target=module.data.aws_dynamodb_table.main > "${TF_DIR}/apply.log" \
  || {
    tail -n 30 "${TF_DIR}/apply.log" >&2
    die "terraform apply failed (full log: ${TF_DIR}/apply.log)"
  }

tfout() { tf output -no-color -raw -state="$tf_state" "$1" | tr -d '\r'; }
TABLE_NAME="$(tfout table_name)"
# A targeted apply does not store outputs that depend on nothing targeted, so the bucket name (the
# output's own expression) is evaluated from the configuration instead.
IMAGE_BUCKET="$(printf '%s\n' '"${local.name_prefix}-images"' \
  | tf console -no-color -state="$tf_state" -var "emulator_port=${EMULATOR_PORT}" | tr -d '"\r')"
[ -n "$IMAGE_BUCKET" ] || die "could not determine the image bucket name from infra/emulator"
USER_POOL_ID="$(tfout user_pool_id)"
ADMIN_POOL_ID="$(tfout admin_pool_id)"
USER_POOL_CLIENT_ID="$(tfout user_pool_client_id)"
ADMIN_POOL_CLIENT_ID="$(tfout admin_pool_client_id)"

# The bucket is created by CLI: the Terraform provider cannot reach S3 Control on the emulator.
if aws s3api head-bucket --bucket "$IMAGE_BUCKET" > /dev/null 2>&1; then
  log "Bucket ${IMAGE_BUCKET} exists."
else
  aws s3api create-bucket --bucket "$IMAGE_BUCKET" \
    --create-bucket-configuration "LocationConstraint=${EMU_REGION}" > /dev/null
  log "Bucket ${IMAGE_BUCKET} created."
fi

# .emulator/env: KEY=value lines, no quotes, no export, no secrets (the credentials stay in their own file).
cat > "$ENV_FILE" << ENVEOF
EMULATOR_PORT=${EMULATOR_PORT}
AWS_ENDPOINT_URL=${AWS_ENDPOINT_URL}
AWS_SHARED_CREDENTIALS_FILE=${AWS_SHARED_CREDENTIALS_FILE}
AWS_CONFIG_FILE=${AWS_CONFIG_FILE}
AWS_CA_BUNDLE=${AWS_CA_BUNDLE}
AWS_REGION=${AWS_REGION}
TABLE_NAME=${TABLE_NAME}
IMAGE_BUCKET=${IMAGE_BUCKET}
USER_POOL_ID=${USER_POOL_ID}
ADMIN_POOL_ID=${ADMIN_POOL_ID}
USER_POOL_CLIENT_ID=${USER_POOL_CLIENT_ID}
ADMIN_POOL_CLIENT_ID=${ADMIN_POOL_CLIENT_ID}
ENVEOF

version="$(docker exec "$EMU_CONTAINER" aws-emulator --version 2> /dev/null | tr -d '\r' | head -n 1 || true)"
log ""
log "AWS Emulator ready after $((SECONDS - T0))s: ${version:-version unknown}"
log "  endpoint: ${AWS_ENDPOINT_URL}  (ports ${EMULATOR_PORT}-$((EMULATOR_PORT + EMU_PORT_COUNT)) on 127.0.0.1 only)"
log "  settings: ${ENV_FILE}"
log "  use:      make emulator-test | make emulator-probe | make emulator-down   (or bash scripts/emulator/<up|test|probe|down>.sh)"
