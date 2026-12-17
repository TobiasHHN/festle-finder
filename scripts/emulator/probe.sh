#!/usr/bin/env bash
# Service check of the local AWS Emulator (feature 017, AC-12): make emulator-probe
#
# Usage: bash scripts/emulator/probe.sh [filter ...]
#   Runs every probe against the running emulator and prints one row per item:
#       item | result | evidence
#   result: works | partial | not supported | not tested. Nothing is written to a report file.
#   filter: only probes whose file name (data) or function name (probe_dynamodb, or a part of it) matches.
#   Env: EMULATOR_PORT (default 9297); PROBE_TIMEOUT (seconds per probe, default 150, used only if a GNU
#        timeout/gtimeout exists, otherwise the CLI and curl timeouts apply); EMU_PROBE_DIR (probe directory,
#        default scripts/emulator/probes; the offline test points it at fake probes).
#   Exit code: 0 if every probe ran and gave a result, whatever the results are. Non-zero if the guard
#   fails (then no probe runs), no probe matches the filter, or a probe crashed without giving a result
#   (that item is still listed, as "not tested").
#
# PROBE CONTRACT (for probes/*.sh; T-10 adds compute, edge and terraform this way, probe.sh stays unchanged)
#   Discovery  Files <EMU_PROBE_DIR>/*.sh. Order: data, ops, identity, compute, edge, terraform, then any other
#              file by name. Inside a file the order of the definitions. A probe is a function named
#              probe_<name>() { ... } defined at the start of a line. The line directly above it is
#              `# item: <label shown in the table>` (without it the function name is the label).
#              Files are only sourced inside the probe's own process, so top-level code must be definitions only.
#   Run        Each probe runs in its own bash process (fresh subshell, with timeout if available) after
#              emu_env and with the known keys of .emulator/env set (TABLE_NAME, IMAGE_BUCKET, USER_POOL_ID,
#              ADMIN_POOL_ID, USER_POOL_CLIENT_ID). The guard has passed in the parent. No `set -e` is active:
#              check results yourself. stdout/stderr of the probe are discarded (only the last line of
#              them is shown if the probe crashes), so print nothing the user must read.
#   Result     Exactly one call: probe_report <works|partial|not supported|not tested> "<one short line>".
#              works needs an observed effect (a value read back, an error code that was expected). Creating a
#              resource alone is partial. The evidence comes from real output, never from a fixed claim, and
#              contains no secrets or tokens (the runner also masks JWT-like strings and cuts long lines).
#              A probe that exits without calling probe_report is listed as crashed.
#   Cleanup    Own resources start with the prefix `probe-`. Delete leftovers of an earlier run at the start
#              (repeatable) and use `trap <cleanup> EXIT` so cleanup also runs after failures and timeouts.
#              The trap runs after the probe function returned: variables it uses must not be `local`.
#   Helpers    (defined here, available in probes)
#     pa <aws args>            aws with connect/read timeouts (the emulator endpoint comes from the environment)
#     pcurl <curl args>        curl with --cacert <emulator CA>, --ssl-no-revoke (dropped if curl does not know
#                              it), timeouts; never -k
#     p_errcode <text>         error code out of aws CLI output, e.g. ConditionalCheckFailedException
#     p_account                the account id (000000000000)
#     p_b64url_decode <str>    decode a base64url string (JWT part) to stdout
#     p_have <tool>            0 if the tool is installed
#     p_oneline <text>         squeeze text to one line
#     PROBE_TMP                a private temp directory of this probe (native path form). The PARENT creates it
#                              before the probe and removes it after the probe, also after a crash or timeout, so a
#                              probe may set its own EXIT trap (it cannot orphan the directory) and may remove
#                              PROBE_TMP itself (compute, edge, terraform do).
set -euo pipefail
PROBE_SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Git Bash would turn names like "/aws/x" into Windows paths in native program arguments.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
PROBE_DIR="${EMU_PROBE_DIR:-${EMU_LIB_DIR}/probes}"
PROBE_TIMEOUT="${PROBE_TIMEOUT:-150}"
PROBE_ORDER="data ops identity compute edge terraform"
PROBE_MAX_EVIDENCE=125
tmp=""

# ---- helpers for probes -----------------------------------------------------------------------------
pa() { aws --cli-connect-timeout 5 --cli-read-timeout 40 "$@"; }

pcurl() {
  local rc=0
  curl --max-time 30 --connect-timeout 5 --ssl-no-revoke --cacert "$EMU_CA" "$@" || rc=$?
  if [ "$rc" -eq 2 ]; then # this curl does not know --ssl-no-revoke
    rc=0
    curl --max-time 30 --connect-timeout 5 --cacert "$EMU_CA" "$@" || rc=$?
  fi
  return "$rc"
}

p_errcode() { printf '%s\n' "$*" | sed -n 's/.*An error occurred (\([A-Za-z0-9._]*\)).*/\1/p' | head -n 1; }
p_account() { pa sts get-caller-identity --query Account --output text | tr -d '\r'; }
p_have() { command -v "$1" > /dev/null 2>&1; }
p_oneline() { printf '%s' "$*" | tr '\r\n\t' '   ' | sed 's/  */ /g; s/^ //; s/ $//'; }
p_b64url_decode() {
  local s pad
  s="$(printf '%s' "$1" | tr '_-' '/+')"
  pad=$(((4 - ${#s} % 4) % 4))
  while [ "$pad" -gt 0 ]; do
    s="${s}="
    pad=$((pad - 1))
  done
  if p_have openssl; then printf '%s' "$s" | openssl base64 -d -A; else printf '%s' "$s" | base64 -d; fi
}

probe_report() {
  [ "$#" -eq 2 ] || {
    echo "probe_report <result> <evidence>" >&2
    return 2
  }
  case "$1" in
    works | partial | "not supported" | "not tested") ;;
    *)
      echo "probe_report: invalid result '$1'" >&2
      return 2
      ;;
  esac
  printf '%s\t%s\n' "$1" "$(p_oneline "$2")" > "${PROBE_RESULT_FILE:?}"
}

# ---- settings from .emulator/env (read as data, never sourced) --------------------------------------------
load_known_keys() {
  local f="${EMU_DIR}/env" line k v
  [ -f "$f" ] || die "${f} not found - run 'make emulator-up' (bash scripts/emulator/up.sh) first"
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    k="${line%%=*}"
    v="${line#*=}"
    case "$k" in
      TABLE_NAME | IMAGE_BUCKET | USER_POOL_ID | ADMIN_POOL_ID | USER_POOL_CLIENT_ID) export "$k=$v" ;;
      EMULATOR_PORT) [ "$v" = "$EMULATOR_PORT" ] || die "${f} belongs to port ${v}, but EMULATOR_PORT is ${EMULATOR_PORT}" ;;
    esac
  done < "$f"
}

# ---- discovery -------------------------------------------------------------------------------------------
# list_probe_files: ordered file names, one per line
list_probe_files() {
  local n f seen=" "
  for n in $PROBE_ORDER; do
    if [ -f "${PROBE_DIR}/${n}.sh" ]; then
      printf '%s\n' "${PROBE_DIR}/${n}.sh"
      seen="${seen}${n} "
    fi
  done
  for f in $(find "$PROBE_DIR" -maxdepth 1 -type f -name '*.sh' 2> /dev/null | LC_ALL=C sort); do
    n="$(basename "$f" .sh)"
    case "$seen" in *" ${n} "*) ;; *) printf '%s\n' "$f" ;; esac
  done
}

# list_probes <file>: "<function>\t<label>" per probe, in file order
list_probes() {
  tr -d '\r' < "$1" | awk '
    /^# item: / { lab = substr($0, 9); next }
    /^probe_[a-z0-9_]+\(\)/ { n = $1; sub(/\(\).*/, "", n); print n "\t" (lab == "" ? n : lab); lab = ""; next }
    { lab = "" }'
}

# ---- child: run one probe in its own process ------------------------------------------------------------
run_child() {
  local file="$1" fn="$2"
  set +e
  emu_env
  load_known_keys
  : "${PROBE_TMP:?PROBE_TMP is created by the parent}"
  export PROBE_TMP
  # shellcheck disable=SC1090
  . "$file"
  "$fn"
  exit 0
}

# ---- parent ------------------------------------------------------------------------------------------------
run_parent() {
  local filters=("$@") timeout_cmd="" f fn label match flt rc res ev out i=0 crashed=0 total=0
  local version w=0 ptmp="" pnative=""

  emu_env
  load_known_keys
  emu_guard

  if timeout --version 2> /dev/null | grep -q GNU; then
    timeout_cmd="timeout"
  elif gtimeout --version 2> /dev/null | grep -q GNU; then
    timeout_cmd="gtimeout"
  fi

  tmp="$(mktemp -d "${TMPDIR:-/tmp}/probe-run.XXXXXX")"
  trap 'rm -rf "${tmp:?}"' EXIT
  : > "${tmp}/rows"

  version="$(docker exec "$EMU_CONTAINER" aws-emulator --version 2> /dev/null | tr -d '\r' | head -n 1 || true)"
  log "AWS Emulator service check - ${version:-version unknown} - $(date '+%Y-%m-%d %H:%M')"
  log "Endpoint ${AWS_ENDPOINT_URL}. Results describe THIS emulator build only, not real AWS."
  log "  works          the expected effect was observed (value read back, expected error code)"
  log "  partial        created or called without error, but the effect was not (fully) observed"
  log "  not supported  the emulator refused or ignored the operation"
  log "  not tested     not tried or not tryable here (reason in the evidence)"
  log ""

  while IFS= read -r f; do
    [ -n "$f" ] || continue
    while IFS="$(printf '\t')" read -r fn label; do
      [ -n "$fn" ] || continue
      if [ "${#filters[@]}" -gt 0 ]; then
        match=0
        for flt in "${filters[@]}"; do
          case "$(basename "$f" .sh)" in "$flt") match=1 ;; esac
          case "$fn" in *"$flt"*) match=1 ;; esac
        done
        [ "$match" -eq 1 ] || continue
      fi
      i=$((i + 1))
      total=$((total + 1))
      printf '  ... %s\n' "$label" >&2
      res="${tmp}/res.${i}"
      out="${tmp}/out.${i}"
      : > "$res"
      ptmp="${tmp}/pt.${i}"
      mkdir -p "$ptmp"
      pnative="$(emu_native_path "$ptmp")"
      rc=0
      if [ -n "$timeout_cmd" ]; then
        PROBE_TMP="$pnative" PROBE_RESULT_FILE="$res" "$timeout_cmd" "$PROBE_TIMEOUT" bash "$PROBE_SELF" __run "$f" "$fn" < /dev/null > "$out" 2>&1 || rc=$?
      else
        PROBE_TMP="$pnative" PROBE_RESULT_FILE="$res" bash "$PROBE_SELF" __run "$f" "$fn" < /dev/null > "$out" 2>&1 || rc=$?
      fi
      # the parent owns the directory; a failing rm (Windows file lock) must not abort the run
      [ -z "$ptmp" ] || rm -rf "$ptmp" 2> /dev/null || true
      if [ -s "$res" ]; then
        IFS="$(printf '\t')" read -r r ev < "$res" || true
        case "$r" in works | partial | "not supported" | "not tested") ;; *) r="" ;; esac
      else
        r=""
      fi
      if [ -z "$r" ]; then
        crashed=$((crashed + 1))
        r="not tested"
        if [ "$rc" -eq 124 ]; then
          ev="CRASH: no result after ${PROBE_TIMEOUT}s (timeout)"
        else
          ev="CRASH: no result (exit ${rc}); last output: $(p_oneline "$(tail -n 1 "$out" 2> /dev/null)")"
        fi
      fi
      # one line, no JWT-like strings, bounded length
      ev="$(printf '%s' "$ev" | sed 's/eyJ[A-Za-z0-9._-]*/<token>/g')"
      if [ "${#ev}" -gt "$PROBE_MAX_EVIDENCE" ]; then ev="$(printf '%s' "$ev" | cut -c1-$((PROBE_MAX_EVIDENCE - 3)))..."; fi
      printf '%s\t%s\t%s\n' "$label" "$r" "$ev" >> "${tmp}/rows"
      [ "${#label}" -le "$w" ] || w="${#label}"
    done < <(list_probes "$f")
  done < <(list_probe_files)

  if [ "$total" -eq 0 ]; then
    if [ "${#filters[@]}" -gt 0 ]; then
      die "no probe matches: ${filters[*]} (files and function names in ${PROBE_DIR})"
    fi
    die "no probes found in ${PROBE_DIR}"
  fi


  while IFS="$(printf '\t')" read -r label r ev; do
    [ "${#label}" -le "$w" ] || w="${#label}"
  done < "${tmp}/rows"
  [ "$w" -le 60 ] || w=60
  log ""
  printf "%-${w}s | %-13s | %s\n" "ITEM" "RESULT" "EVIDENCE"
  printf '%s\n' "$(printf '%*s' "$((w + 13 + 12 + 20))" '' | tr ' ' '-')"
  while IFS="$(printf '\t')" read -r label r ev; do
    printf "%-${w}s | %-13s | %s\n" "$label" "$r" "$ev"
  done < "${tmp}/rows"
  log ""
  log "$(awk -F'\t' '{ c[$2]++ } END { for (k in c) printf "%s: %d  ", k, c[k] }' "${tmp}/rows")"

  if [ "$crashed" -gt 0 ]; then
    printf 'ERROR: %s probe(s) crashed without a result (listed above as CRASH)\n' "$crashed" >&2
    return 1
  fi
  return 0
}

if [ "${1:-}" = "__run" ]; then
  run_child "$2" "$3"
else
  run_parent "$@"
fi
