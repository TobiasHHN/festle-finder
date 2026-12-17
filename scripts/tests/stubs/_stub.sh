#!/bin/bash
# Generic CLI stub. Invoked by the thin wrappers in this directory with STUB_CMD set.
# - appends "<cmd> <argv>" to $STUB_LOG (for npx also ENV lines)
# - answers from the responses registered by helpers.sh `stub_respond`
# Never calls the real tool and only writes to $STUB_LOG.
set -eu

cmd="${STUB_CMD:-unknown}"
if [ -z "${STUB_LOG:-}" ] || [ -z "${STUB_DIR:-}" ]; then
  echo "stub ${cmd}: STUB_LOG/STUB_DIR not set (call setup_stubs first)" >&2
  exit 99
fi

if [ "$#" -gt 0 ]; then
  line="${cmd} $*"
else
  line="${cmd}"
fi
printf '%s\n' "$line" >> "$STUB_LOG"

# AWS_* values the stubbed tool sees go to $STUB_DIR/env.log (not STUB_LOG), for isolation tests.
case "$cmd" in
  aws | terraform | go | curl)
    env | grep '^AWS_' | LC_ALL=C sort | sed "s/^/${cmd}: /" >> "${STUB_DIR}/env.log" || true
    ;;
esac

if [ "$cmd" = "npx" ]; then
  env | grep '^EXPO_PUBLIC_' | LC_ALL=C sort | while IFS= read -r e; do
    printf 'ENV %s\n' "$e" >> "$STUB_LOG"
  done || true
  if [ -n "${NODE_ENV+x}" ]; then
    printf 'ENV NODE_ENV=%s\n' "$NODE_ENV" >> "$STUB_LOG"
  fi
fi

# Do not hang on commands that read stdin (e.g. docker login --password-stdin).
if [ ! -t 0 ]; then
  cat > /dev/null || true
fi

rdir="${STUB_DIR}/resp/${cmd}"
if [ -d "$rdir" ]; then
  for pf in "$rdir"/*.pat; do
    [ -e "$pf" ] || continue
    base="${pf%.pat}"
    pat="$(cat "$pf")"
    case "$line" in
      *"$pat"*)
        if [ -s "${base}.out" ]; then
          cat "${base}.out"
          printf '\n'
        fi
        exit "$(cat "${base}.exit")"
        ;;
    esac
  done
fi
exit 0
