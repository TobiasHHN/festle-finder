#!/usr/bin/env bash
# Feature 012 T-8: layout (AC-1), real Node tests of loadtest/, k6 inspect when a real k6 exists (AC-4),
# and loadtest/seed/run-seed.sh with stubbed node/terraform/aws (AC-1, AC-2). No AWS, no real k6 run.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
LT="${REPO_ROOT}/loadtest"

# resolve the real tools before setup_stubs puts stubs first on PATH
REAL_NODE="$(command -v node 2> /dev/null || true)"
REAL_K6="$(command -v k6 2> /dev/null || true)"

# AC-1: layout
missing=""
for f in README.md results run.sh collect.sh collect/queries.json collect/coldstarts.logsql collect/summarize.jq \
  seed/seed.mjs seed/events.mjs seed/run-seed.sh k6/config.js k6/flow.js k6/stress.js k6/spike.js; do
  [ -e "${LT}/${f}" ] || missing="${missing} loadtest/${f}"
done
[ -z "$missing" ] || fail "AC-1 layout, missing:${missing}"
[ -d "${LT}/results" ] || fail "loadtest/results is not a directory"

# real Node tests (Node 22.2 takes a glob, not a directory)
[ -n "$REAL_NODE" ] || fail "node not found on PATH"
(cd "$REPO_ROOT" && "$REAL_NODE" --test loadtest/test/*.test.mjs) || fail "node --test loadtest/test failed"

# AC-4: k6 inspect, only with a real k6 (the stub lives in scripts/tests/stubs, not on PATH yet)
if [ -n "$REAL_K6" ]; then
  for s in stress spike; do
    "$REAL_K6" inspect -e API_URL=https://example.invalid "${LT}/k6/${s}.js" > "${TMPDIR:-/tmp}/k6inspect_${s}.$$.json" || fail "k6 inspect ${s}.js failed"
  done
  # AC-6/AC-7 against real k6: stress has the two nfr4 thresholds, spike has none
  I_STRESS="${TMPDIR:-/tmp}/k6inspect_stress.$$.json"; I_SPIKE="${TMPDIR:-/tmp}/k6inspect_spike.$$.json"
  jq -e '.thresholds | has("http_req_failed{step:nfr4}") and has("http_req_duration{step:nfr4,name:search}") and (length == 2)' "$I_STRESS" > /dev/null || fail "stress thresholds wrong"
  jq -e '(.thresholds // {}) | length == 0' "$I_SPIKE" > /dev/null || fail "spike must have no thresholds"
  rm -f "$I_STRESS" "$I_SPIKE"
  echo "k6 inspect ok"
else
  echo "SKIP k6 inspect (k6 not installed)"
fi

# run-seed.sh (stubbed)
SEED="${LT}/seed/run-seed.sh"
TOKEN="eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.sigSECRETtoken"
export LOADTEST_ID_TOKEN="$TOKEN"
seed_stubs() {
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 '"https://abc123xyz.execute-api.eu-central-1.amazonaws.com"'
}

# prod and invalid stages are refused before any external call
(
  seed_stubs
  STAGE=prod assert_exit 1 bash "$SEED"
  assert_contains "$LAST_OUTPUT" "not allowed for load tests"
  assert_eq "" "$(cat "$STUB_LOG")" "STUB_LOG empty (prod)"
  STAGE=staging assert_exit 1 bash "$SEED"
  assert_eq "" "$(cat "$STUB_LOG")" "STUB_LOG empty (staging)"
  STAGE=dev-Bad assert_exit 1 bash "$SEED"
  assert_eq "" "$(cat "$STUB_LOG")" "STUB_LOG empty (dev-Bad)"
  STAGE="" assert_exit 1 bash "$SEED"
  assert_contains "$LAST_OUTPUT" "STAGE is required"
)
# missing token fails before terraform/node
(
  seed_stubs
  unset LOADTEST_ID_TOKEN
  STAGE=dev-loadtest assert_exit 1 bash "$SEED"
  assert_contains "$LAST_OUTPUT" "LOADTEST_ID_TOKEN"
  assert_eq "" "$(cat "$STUB_LOG")" "STUB_LOG empty (no token)"
)
# API not deployed
(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 'null'
  STAGE=dev-loadtest assert_exit 1 bash "$SEED"
  assert_contains "$LAST_OUTPUT" "API not deployed"
  assert_log_not_contains "seed.mjs"
)
# happy path: node gets seed.mjs and the api_url, the token never shows up
(
  seed_stubs
  STAGE=dev-loadtest assert_exit 0 bash "$SEED"
  assert_log_contains "seed.mjs https://abc123xyz.execute-api.eu-central-1.amazonaws.com"
  assert_not_contains "$LAST_OUTPUT" "sigSECRETtoken"
  assert_log_not_contains "sigSECRETtoken"
)
echo "ok"
