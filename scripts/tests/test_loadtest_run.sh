#!/usr/bin/env bash
# Feature 012 T-5: loadtest/run.sh with stubbed k6/aws/terraform/node (AC-2, AC-7, AC-10, AC-11). No AWS, no real k6.
# node is stubbed via LOADTEST_NODE=node (PATH stub), canned with stub_respond node "stepBoundaries" ...
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
SCRIPT="${REPO_ROOT}/loadtest/run.sh"
STEPS='[{"name":"s1","startUtc":"2026-12-18T10:00:00.000Z","endUtc":"2026-12-18T10:02:00.000Z"},{"name":"s2","startUtc":"2026-12-18T10:02:00.000Z","endUtc":"2026-12-18T10:04:00.000Z"}]'

# stub_ok [limit] [invocations]
stub_ok() {
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 '"https://abc123xyz.execute-api.eu-central-1.amazonaws.com"'
  stub_respond aws "get-account-settings" 0 "{\"AccountLimit\":{\"ConcurrentExecutions\":${1:-1000}}}"
  stub_respond aws "get-metric-data" 0 "{\"MetricDataResults\":[{\"Id\":\"inv\",\"Values\":[${2:-}]}]}"
  stub_respond k6 "version" 0 "k6 v1.4.0 (go1.24, linux/arm64)"
  stub_respond node "stepBoundaries" 0 "$STEPS"
  ROOT="$(mktemp -d)/results"
  export LOADTEST_RESULTS_ROOT="$ROOT"
  unset FORCE STUB_K6_PLANT_DIR || true
}

nocalls() { [ ! -s "$STUB_LOG" ] || fail "external calls made: $(cat "$STUB_LOG")"; }
only_dir() { ls -d "$ROOT"/*/ | head -n 1 | sed 's:/$::'; }

# 1. invalid stage / scenario: refused before any call (AC-2)
for st in prod dev-Bad foo dev- ""; do
  (
    stub_ok
    assert_exit 1 env STAGE="$st" bash "$SCRIPT" stress
    nocalls
    [ ! -e "$ROOT" ] || fail "results dir created for stage '${st}'"
  )
done
(
  stub_ok
  assert_exit 1 env STAGE=prod bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "dev-"
  assert_exit 1 env STAGE=dev-loadtest bash "$SCRIPT" nope
  assert_exit 1 env STAGE=dev-loadtest bash "$SCRIPT"
  nocalls
)

# 2. normal stress run: files, k6 args, run.json (AC-11 limit recorded)
(
  stub_ok
  assert_exit 0 env STAGE=dev-loadtest bash "$SCRIPT" stress
  D="$(only_dir)"
  case "$D" in *"/$(date -u +%Y-%m-%d)-stress") ;; *) fail "dir name: $D" ;; esac
  assert_log_contains "k6 run --summary-export ${D}/summary.json ${REPO_ROOT}/loadtest/k6/stress.js"
  [ -s "$D/summary.json" ] && [ -s "$D/report.html" ] || fail "k6 outputs missing"
  assert_contains "$LAST_OUTPUT" "make loadtest-collect DIR=${D}"
  assert_contains "$LAST_OUTPUT" "limit: 1000"
  assert_not_contains "$LAST_OUTPUT" "WARNING"
  assert_eq "dev-loadtest" "$(jq -r .stage "$D/run.json")"
  assert_eq "stress" "$(jq -r .scenario "$D/run.json")"
  assert_eq "1000" "$(jq -r .concurrencyLimit "$D/run.json")"
  assert_eq "0" "$(jq -r .k6ExitCode "$D/run.json")"
  assert_eq "k6 v1.4.0 (go1.24, linux/arm64)" "$(jq -r .k6Version "$D/run.json")"
  assert_eq "2" "$(jq '.steps | length' "$D/run.json")"
  assert_eq "s2" "$(jq -r '.steps[1].name' "$D/run.json")"
  jq -e '.startUtc and .endUtc' "$D/run.json" > /dev/null || fail "start/end missing"
  # no api url / account id in results; no spike idle check for stress
  ! grep -rq -e abc123xyz -e 123456789012 "$D" || fail "api url or account id in results"
  assert_log_not_contains "get-metric-data"
  assert_log_contains "node --input-type=module"
  # API_URL reaches k6 (via env, not argv): the stub log has argv only, so check the script text instead
  grep -q 'API_URL="\$api_url"' "$SCRIPT" || fail "API_URL not passed"
  # second run on the same day gets a -HHMM suffix
  assert_exit 0 env STAGE=dev-loadtest bash "$SCRIPT" stress
  n="$(ls -d "$ROOT"/*/ | wc -l | tr -d ' ')"
  assert_eq "2" "$n" "two result dirs"
  ls -d "$ROOT"/*-stress-[0-9][0-9][0-9][0-9] > /dev/null || fail "no -HHMM suffix"
)

# 3. null api_url: no k6 call
(
  stub_ok
  stub_respond terraform "output -json api_url" 0 "null"
  # first registered answer wins: build fresh stubs with null first
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 "null"
  assert_exit 1 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "API not deployed for dev-loadtest"
  assert_log_not_contains "k6 "
)

# 4. low concurrency limit: warn, continue (AC-11)
(
  stub_ok 10
  assert_exit 0 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "WARNING"
  assert_contains "$LAST_OUTPUT" "limit: 10"
  assert_eq "10" "$(jq -r .concurrencyLimit "$(only_dir)/run.json")"
  assert_log_contains "k6 run"
)

# 5. spike idle check (AC-7)
(
  stub_ok 1000 "5.0, 3.0"
  assert_exit 1 env STAGE=dev-loadtest bash "$SCRIPT" spike
  assert_contains "$LAST_OUTPUT" "FORCE=1"
  assert_log_contains "--metric-data-queries"
  assert_log_contains "partyfinder-dev-loadtest-api"
  assert_log_contains '"Period":60'
  assert_log_not_contains "k6 run"
  [ ! -e "$ROOT" ] || fail "results dir created on refusal"
)
(
  stub_ok 1000 "5.0"
  assert_exit 0 env STAGE=dev-loadtest FORCE=1 bash "$SCRIPT" spike
  assert_log_contains "k6 run --summary-export"
  assert_log_contains "loadtest/k6/spike.js"
  D="$(only_dir)"
  assert_eq "spike" "$(jq -r .scenario "$D/run.json")"
  assert_eq "0" "$(jq '.steps | length' "$D/run.json")"
  assert_log_not_contains "node "
)
(
  stub_ok 1000 "0.0, 0.0"
  assert_exit 0 env STAGE=dev-loadtest bash "$SCRIPT" spike
  assert_log_contains "k6 run"
  stub_ok 1000 ""
  assert_exit 0 env STAGE=dev-loadtest bash "$SCRIPT" spike
  assert_log_contains "k6 run"
)

# 6. k6 exit code is passed through, run.json still written
(
  stub_ok
  stub_respond k6 "k6 run" 99 ""
  assert_exit 99 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_eq "99" "$(jq -r .k6ExitCode "$(only_dir)/run.json")"
)

# 7. scan (AC-10)
plant_run() { # <setup-fn-body-file-dir>
  export STUB_K6_PLANT_DIR="$1"
}
(
  stub_ok
  P="$(mktemp -d)"
  printf 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF_-123\n' > "$P/leak.txt"
  plant_run "$P"
  assert_exit 98 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "leak.txt"
  assert_not_contains "$LAST_OUTPUT" "eyJhbGci"
  [ ! -e "$(only_dir)/leak.txt" ] || fail "offending file not removed"
  [ -s "$(only_dir)/run.json" ] || fail "clean file removed"
)
(
  stub_ok
  P="$(mktemp -d)"
  printf 'x' > "$P/shot.PNG"
  plant_run "$P"
  assert_exit 98 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "shot.PNG"
  [ ! -e "$(only_dir)/shot.PNG" ] || fail "image not removed"
)
(
  stub_ok
  P="$(mktemp -d)"
  printf 'contact someone@example.com\n' > "$P/mail.txt"
  printf 'account 123456789012 here\n' > "$P/acct.txt"
  plant_run "$P"
  assert_exit 98 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "mail.txt"
  assert_contains "$LAST_OUTPUT" "acct.txt"
  assert_not_contains "$LAST_OUTPUT" "someone@"
)
(
  # k6-like report: base64 JSON starting with eyJ, 13-digit ms timestamps, floats, 14+ digit numbers: no false positive
  stub_ok
  P="$(mktemp -d)"
  cat > "$P/report.extra.html" <<'EOT'
<html><script>var d="eyJtZXRyaWNzIjp7Imh0dHBfcmVxcyI6eyJ2YWx1ZSI6MX19fQ==";
var ts=[1797588000000,1797588060000];var v=[0.123456789012,12345.678901234,1234567890123456];
@media screen { a { color: red } }
</script></html>
EOT
  printf '{"metrics":{"http_req_duration":{"p(95)":123.456789012345,"count":1797588000000}}}\n' > "$P/summary.extra.json"
  plant_run "$P"
  assert_exit 0 env STAGE=dev-loadtest bash "$SCRIPT" stress
  [ -s "$(only_dir)/report.extra.html" ] || fail "false positive removed report"
  [ -s "$(only_dir)/summary.extra.json" ] || fail "false positive removed summary"
)
# 8. report.html: only JWT + exact account id; e-mail-like text in JS bundles must survive (AC-10)
(
  stub_ok
  P="$(mktemp -d)"
  cat > "$P/report.html" <<'EOT'
<html><script>/*! lodash@4.17.21.min.js */ /*! author@host.com */
var a=123456789013,b="x 987654321098 y";var d="eyJtZXRyaWNzIjp7fQ==";
</script></html>
EOT
  plant_run "$P"
  assert_exit 0 env STAGE=dev-loadtest bash "$SCRIPT" stress
  grep -q 'author@host.com' "$(only_dir)/report.html" || fail "report.html wrongly removed"
)
(
  stub_ok
  P="$(mktemp -d)"
  printf '{"note":"author@host.com"}\n' > "$P/summary.json"
  plant_run "$P"
  assert_exit 98 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "summary.json"
  assert_not_contains "$LAST_OUTPUT" "author@"
  [ ! -e "$(only_dir)/summary.json" ] || fail "summary.json not removed"
)
(
  stub_ok
  P="$(mktemp -d)"
  printf '<html>eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF_-123</html>\n' > "$P/report.html"
  plant_run "$P"
  assert_exit 98 env STAGE=dev-loadtest bash "$SCRIPT" stress
  [ ! -e "$(only_dir)/report.html" ] || fail "report.html with JWT not removed"
)
(
  stub_ok
  P="$(mktemp -d)"
  printf '<html>acct 123456789012 </html>\n' > "$P/report.html"
  plant_run "$P"
  assert_exit 98 env STAGE=dev-loadtest bash "$SCRIPT" stress
  [ ! -e "$(only_dir)/report.html" ] || fail "report.html with account id not removed"
)
(
  stub_ok
  stub_respond k6 "k6 run" 99 ""
  P="$(mktemp -d)"
  printf '{"m":"a@b.com"}\n' > "$P/summary.json"
  plant_run "$P"
  assert_exit 98 env STAGE=dev-loadtest bash "$SCRIPT" stress
  assert_contains "$LAST_OUTPUT" "k6 exit code was 99"
)
echo "ok"
