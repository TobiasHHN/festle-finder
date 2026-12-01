#!/usr/bin/env bash
# Test helpers, meant to be sourced by scripts/tests/test_*.sh (bash 3.2 compatible).
#
# API
#   setup_stubs                      temp STUB_DIR + STUB_LOG, stubs first on PATH (call once, first)
#   stub_respond <cmd> <substr> <exit> <stdout>
#                                    register a canned answer. Matched as fixed substring against the
#                                    full line "<cmd> <argv...>"; first registered match wins; no match
#                                    = exit 0 with empty stdout. Non-empty stdout gets a trailing newline.
#   hide_cmd <cmd>                   make <cmd> invisible to `command -v`/PATH lookup (see below)
#   assert_eq <expected> <actual> [msg]
#   assert_contains <haystack> <needle> [msg]      fixed-string
#   assert_not_contains <haystack> <needle> [msg]
#   assert_log_contains <pattern>    fixed-string, some STUB_LOG line contains it
#   assert_log_not_contains <pattern>
#   assert_log_order <p1> <p2> ...   p1 appears on an earlier line than p2, and so on
#   assert_exit <code> <cmd...>      runs cmd (stdin </dev/null); sets LAST_OUTPUT (stdout+stderr), LAST_EXIT
# A failed assertion prints "FAIL: ..." to stderr and `exit 1`s the calling shell (so call assertions
# directly, not inside $(...) where only the subshell would exit).

HELPERS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STUBS_BIN="${HELPERS_DIR}/stubs"
REPO_ROOT="$(cd "${HELPERS_DIR}/../.." && pwd)"
LAST_OUTPUT=""
LAST_EXIT=0

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

setup_stubs() {
  STUB_DIR="$(mktemp -d "${TMPDIR:-/tmp}/stubs.XXXXXX")"
  STUB_LOG="${STUB_DIR}/stub.log"
  : > "$STUB_LOG"
  export STUB_DIR STUB_LOG
  PATH="${STUBS_BIN}:${PATH}"
  export PATH
}

stub_respond() {
  [ "$#" -eq 4 ] || fail "stub_respond <cmd> <argv-substring> <exit> <stdout> (got $# args)"
  local cmd="$1" pat="$2" code="$3" out="$4" dir n
  [ -n "${STUB_DIR:-}" ] || fail "stub_respond: call setup_stubs first"
  dir="${STUB_DIR}/resp/${cmd}"
  mkdir -p "$dir"
  n="$(find "$dir" -name '*.pat' | wc -l | tr -d ' ')"
  n="$(printf '%04d' "$((n + 1))")"
  printf '%s' "$pat" > "${dir}/${n}.pat"
  printf '%s' "$code" > "${dir}/${n}.exit"
  printf '%s' "$out" > "${dir}/${n}.out"
}

# hide_cmd: PATH lookup is the only way `command -v` finds external programs, and the real tool may live
# in /usr/bin or /usr/local/bin, so merely not stubbing it is not enough. On the first call we build
# $STUB_DIR/hidebin containing a symlink for every executable currently reachable via PATH (first
# occurrence wins, so stubs shadow real tools) and set PATH to that single directory. hide_cmd then
# removes the symlink for <cmd>, so neither stub nor real binary is found. Later calls only remove
# more links. Shell builtins/functions are unaffected.
hide_cmd() {
  [ "$#" -eq 1 ] || fail "hide_cmd <cmd>"
  [ -n "${STUB_DIR:-}" ] || fail "hide_cmd: call setup_stubs first"
  local hb="${STUB_DIR}/hidebin" d f name oldifs
  if [ ! -d "$hb" ]; then
    mkdir -p "$hb"
    oldifs="$IFS"
    IFS=:
    for d in $PATH; do
      [ -d "$d" ] || continue
      for f in "$d"/*; do
        [ -f "$f" ] && [ -x "$f" ] || continue
        name="${f##*/}"
        case "$name" in _stub.sh) continue ;; esac
        [ -e "${hb}/${name}" ] || ln -s "$f" "${hb}/${name}"
      done
    done
    IFS="$oldifs"
    PATH="$hb"
    export PATH
  fi
  rm -f "${hb:?}/${1:?}"
}

assert_eq() {
  [ "$1" = "$2" ] || fail "${3:-assert_eq}: expected [$1] but got [$2]"
}

assert_contains() {
  case "$1" in
    *"$2"*) ;;
    *) fail "${3:-assert_contains}: [$2] not found in: $1" ;;
  esac
}

assert_not_contains() {
  case "$1" in
    *"$2"*) fail "${3:-assert_not_contains}: [$2] unexpectedly found in: $1" ;;
  esac
}

assert_log_contains() {
  grep -F -q -e "$1" "$STUB_LOG" || fail "assert_log_contains: [$1] not in STUB_LOG: $(cat "$STUB_LOG")"
}

assert_log_not_contains() {
  if grep -F -q -e "$1" "$STUB_LOG"; then
    fail "assert_log_not_contains: [$1] found in STUB_LOG: $(cat "$STUB_LOG")"
  fi
}

assert_log_order() {
  local last=0 p ln
  for p in "$@"; do
    ln="$(grep -n -F -e "$p" "$STUB_LOG" | awk -F: -v last="$last" '$1 > last { print $1; exit }')"
    [ -n "$ln" ] || fail "assert_log_order: [$p] not found after line ${last} in STUB_LOG: $(cat "$STUB_LOG")"
    last="$ln"
  done
}

assert_exit() {
  local want="$1"
  shift
  set +e
  LAST_OUTPUT="$("$@" 2>&1 < /dev/null)"
  LAST_EXIT=$?
  set -e
  [ "$LAST_EXIT" -eq "$want" ] || fail "assert_exit: expected exit ${want}, got ${LAST_EXIT} from [$*]: ${LAST_OUTPUT}"
}
