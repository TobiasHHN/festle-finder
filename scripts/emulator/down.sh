#!/usr/bin/env bash
# Stop and remove the local AWS Emulator container of feature 017 and delete .emulator/ (make emulator-down).
# Removes only the container named partyfinder-emulator; needs only docker. Works if nothing is running.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if docker info > /dev/null 2>&1; then
  names="$(MSYS_NO_PATHCONV=1 docker ps -a --filter "name=^/${EMU_CONTAINER}\$" --format '{{.Names}}' | tr -d '\r')"
  case "$names" in
    *"${EMU_CONTAINER}"*)
      docker stop "$EMU_CONTAINER" > /dev/null 2>&1 || true
      docker rm "$EMU_CONTAINER" > /dev/null
      log "Container ${EMU_CONTAINER} removed."
      ;;
    *) log "No container ${EMU_CONTAINER} found." ;;
  esac
else
  log "Docker is not running - cannot check for the container ${EMU_CONTAINER} (an existing one stops with Docker). Cleaning local files only."
fi

# Sanity check before rm -rf: only the exact expected directory, never an empty or short path.
case "$EMU_DIR" in
  "${EMU_REPO_ROOT}/.emulator") ;;
  */.emulator) ;; # an EMU_DIR override (offline tests) must still be named .emulator
  *) die "refusing to delete '${EMU_DIR}': not a .emulator directory" ;;
esac
if [ -d "$EMU_DIR" ]; then
  rm -rf "${EMU_DIR:?}"
  log "Deleted ${EMU_DIR}."
else
  log "No ${EMU_DIR} to delete."
fi
