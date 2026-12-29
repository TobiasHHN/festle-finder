#!/usr/bin/env bash
# Feature 012 T-6: loadtest/collect.sh with stubbed aws/terraform (AC-2, AC-8, AC-9, AC-14). No AWS.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
SCRIPT="${REPO_ROOT}/loadtest/collect.sh"
FIX="${HELPERS_DIR}/fixtures/loadtest"
export COLLECT_POLL_SLEEP=0

fx() { cat "${FIX}/$1"; }

# new_run <dir> <stage>: results dir with run.json
new_run() {
  mkdir -p "$1"
  cat > "$1/run.json" <<EOT
{"stage":"$2","scenario":"stress","startUtc":"2026-12-18T10:00:00Z","endUtc":"2026-12-18T10:22:00Z","k6Version":"v1.4.0","concurrencyLimit":1000,"k6ExitCode":0}
EOT
}

# stub_ok: canned answers for a normal run
stub_ok() {
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 '"https://abc123xyz.execute-api.eu-central-1.amazonaws.com"'
  stub_respond terraform "output -json table_name" 0 '"partyfinder-dev-loadtest-table"'
  stub_respond aws "get-metric-data" 0 "$(fx metric_single.json)"
  stub_respond aws "describe-alarms" 0 "$(fx alarms.json)"
  stub_respond aws "describe-alarm-history" 0 "$(fx alarm_history.json)"
  stub_respond aws "start-query" 0 "$(fx query_start.json)"
  stub_respond aws "get-query-results" 0 "$(fx query_complete.json)"
}

# 1. normal run: request content, window +-5 min, three files, read-only calls, order
(
  stub_ok
  R="${TEST_TMP:-$(mktemp -d)}/r1"
  new_run "$R" dev-loadtest
  assert_exit 0 bash "$SCRIPT" "$R"
  for f in metrics.json alarms.json coldstarts.json; do
    [ -s "$R/$f" ] || fail "$f not written"
    jq -e . "$R/$f" > /dev/null || fail "$f is not valid JSON"
  done
  # AC-8 metrics and stats
  for m in Invocations ConcurrentExecutions Duration Errors Throttles Count Latency IntegrationLatency '"4xx"' '"5xx"' \
    ConsumedReadCapacityUnits ThrottledRequests SuccessfulRequestLatency; do
    case "$m" in
      \"*) assert_log_contains "\"MetricName\":${m}" ;;
      *) assert_log_contains "\"MetricName\":\"${m}\"" ;;
    esac
  done
  for s in Sum Maximum p50 p95 p99 Average; do assert_log_contains "\"Stat\":\"${s}\""; done
  for ns in AWS/Lambda AWS/ApiGateway AWS/DynamoDB; do assert_log_contains "\"Namespace\":\"${ns}\""; done
  assert_log_contains '"Period":60'
  assert_log_contains '"Name":"FunctionName","Value":"partyfinder-dev-loadtest-api"'
  assert_log_contains '"Name":"ApiId","Value":"abc123xyz"'
  assert_log_contains '"Name":"Stage","Value":"$default"'
  assert_log_contains '"Name":"TableName","Value":"partyfinder-dev-loadtest-table"'
  assert_log_contains '"Name":"GlobalSecondaryIndexName","Value":"GSI1"'
  assert_log_contains '"Name":"Operation","Value":"Query"'
  assert_log_contains '"Name":"Operation","Value":"GetItem"'
  assert_log_not_contains '__'
  # window: run.json +-5 min
  assert_log_contains "--start-time 2026-12-18T09:55:00Z --end-time 2026-12-18T10:27:00Z"
  assert_log_contains "--start-date 2026-12-18T09:55:00Z --end-date 2026-12-18T10:27:00Z"
  assert_log_contains "--start-time 1797587700 --end-time 1797589620"
  assert_log_contains "--log-group-name /aws/lambda/partyfinder-dev-loadtest-api"
  assert_log_contains "--alarm-name-prefix partyfinder-dev-loadtest-"
  assert_log_contains "--alarm-name partyfinder-dev-loadtest-lambda-errors --history-item-type StateUpdate"
  assert_log_contains "--alarm-name partyfinder-dev-loadtest-lambda-duration-p95 --history-item-type StateUpdate"
  assert_log_contains "REPORT"
  assert_log_contains "@initDuration"
  assert_log_not_contains "initMs"
  assert_log_not_contains "parse @message"
  assert_log_order "get-metric-data" "describe-alarms" "describe-alarm-history" "start-query" "get-query-results"
  # only read-only aws subcommands
  bad="$(grep '^aws ' "$STUB_LOG" | grep -v -E '^aws (sts get-caller-identity|cloudwatch (get-metric-data|describe-alarms|describe-alarm-history)|logs (start-query|get-query-results)) ' || true)"
  [ -z "$bad" ] || fail "unexpected aws calls: $bad"
  assert_log_not_contains " apply"
  # content
  assert_eq "120" "$(jq -r '.MetricDataResults[0].Values[0]' "$R/metrics.json" | cut -d. -f1)" "metrics content"
  assert_eq "2" "$(jq '.Alarms | length' "$R/alarms.json")" "alarm count"
  assert_eq "1" "$(jq '.Alarms[0].History | length' "$R/alarms.json")" "alarm history"
  assert_eq "Complete" "$(jq -r .status "$R/coldstarts.json")" "cold starts"
  # no token/account id in results
  ! grep -q 123456789012 "$R"/*.json || fail "account id in results"
)

# 2. explicit FROM/TO is used as given (no widening)
(
  stub_ok
  R="${TEST_TMP:-$(mktemp -d)}/r2"
  new_run "$R" dev-loadtest
  assert_exit 0 bash "$SCRIPT" "$R" 2026-12-18T11:00:00Z 2026-12-18T11:30:00Z
  assert_log_contains "--start-time 2026-12-18T11:00:00Z --end-time 2026-12-18T11:30:00Z"
  assert_log_contains "--start-date 2026-12-18T11:00:00Z --end-date 2026-12-18T11:30:00Z"
  assert_log_not_contains "10:55:00Z"
  assert_log_not_contains "09:55:00Z"
  W="$R/window-20261218T110000Z_20261218T113000Z"
  for f in metrics.json alarms.json coldstarts.json summary.md; do
    [ -s "$W/$f" ] || fail "$f not written to window folder"
  done
  # window summary must not use the run's k6 summary (no NFR-4 verdict for the idle window)
  cp "${FIX}/summary_k6_pass.json" "$R/summary.json"
  assert_exit 0 bash "$SCRIPT" "$R" 2026-12-18T11:00:00Z 2026-12-18T11:30:00Z
  grep -q "unknown (no k6 summary)" "$W/summary.md" || fail "window summary used the run's k6 summary"
  [ -z "$(ls "$R" | grep ':' || true)" ] || fail "colon in folder name"
  assert_contains "$LAST_OUTPUT" "$W"
)

# 2b. FROM/TO never overwrites the run's own files (AC-14)
(
  stub_ok
  R="${TEST_TMP:-$(mktemp -d)}/r2b"
  new_run "$R" dev-loadtest
  for f in metrics.json alarms.json coldstarts.json summary.md; do printf 'SENTINEL %s\n' "$f" > "$R/$f"; done
  assert_exit 0 bash "$SCRIPT" "$R" 2026-12-18T11:00:00Z 2026-12-18T11:30:00Z
  for f in metrics.json alarms.json coldstarts.json summary.md; do
    assert_eq "SENTINEL $f" "$(cat "$R/$f")" "$f overwritten"
  done
  assert_exit 0 bash "$SCRIPT" "$R" 2026-12-18T11:00:00Z 2026-12-18T11:30:00Z
  # without FROM/TO the files go into <dir> as before
  assert_exit 0 bash "$SCRIPT" "$R"
  jq -e . "$R/metrics.json" > /dev/null || fail "normal collect did not write metrics.json to dir"
  [ -s "$R/summary.md" ] && ! grep -q SENTINEL "$R/summary.md" || fail "normal collect did not write summary.md"
)

# 3. bad FROM/TO and wrong arg count
(
  stub_ok
  R="${TEST_TMP:-$(mktemp -d)}/r3"
  new_run "$R" dev-loadtest
  assert_exit 1 bash "$SCRIPT" "$R" 2026-12-18T11:30:00Z 2026-12-18T11:00:00Z
  assert_exit 1 bash "$SCRIPT" "$R" yesterday today
  assert_exit 1 bash "$SCRIPT" "$R" 2026-12-18T11:00:00Z
  [ ! -s "$STUB_LOG" ] || fail "calls made on bad window: $(cat "$STUB_LOG")"
)

# 4. prod and invalid stages are refused before any aws/terraform call (AC-2)
for st in prod nope dev-Bad dev- staging; do
  (
    stub_ok
    R="${TEST_TMP:-$(mktemp -d)}/r4"
    new_run "$R" "$st"
    assert_exit 1 bash "$SCRIPT" "$R"
    [ ! -s "$STUB_LOG" ] || fail "stage ${st} made calls: $(cat "$STUB_LOG")"
    [ ! -e "$R/metrics.json" ] || fail "stage ${st} wrote results"
  )
done
(
  stub_ok
  R="${TEST_TMP:-$(mktemp -d)}/r4b"
  new_run "$R" prod
  assert_exit 1 bash "$SCRIPT" "$R" 2026-12-18T11:00:00Z 2026-12-18T11:30:00Z
  assert_contains "$LAST_OUTPUT" "prod"
  [ ! -s "$STUB_LOG" ] || fail "prod with FROM/TO made calls"
)

# 5. paging merges all pages of get-metric-data
(
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 '"https://abc123xyz.execute-api.eu-central-1.amazonaws.com"'
  stub_respond terraform "output -json table_name" 0 '"t"'
  stub_respond aws "--next-token tok1" 0 "$(fx metric_page2.json)"
  stub_respond aws "get-metric-data" 0 "$(fx metric_page1.json)"
  stub_respond aws "describe-alarms" 0 '{"MetricAlarms":[]}'
  stub_respond aws "start-query" 0 "$(fx query_start.json)"
  stub_respond aws "get-query-results" 0 "$(fx query_complete.json)"
  R="${TEST_TMP:-$(mktemp -d)}/r5"
  new_run "$R" dev-loadtest
  assert_exit 0 bash "$SCRIPT" "$R"
  assert_eq "2" "$(grep -c 'get-metric-data' "$STUB_LOG")" "two get-metric-data calls"
  assert_eq "2" "$(jq '.MetricDataResults | length' "$R/metrics.json")" "merged ids"
  assert_eq "2" "$(jq '.MetricDataResults[] | select(.Id=="lambda_invocations") | .Values | length' "$R/metrics.json")" "merged values"
  assert_eq "Complete" "$(jq -r '.MetricDataResults[] | select(.Id=="api_count") | .StatusCode' "$R/metrics.json")" "last status"
  assert_eq "0" "$(jq '.Alarms | length' "$R/alarms.json")" "no alarms"
  assert_log_not_contains "describe-alarm-history"
)

# 6. failed Logs Insights query fails the script
(
  stub_ok
  stub_respond aws "get-query-results" 0 "$(fx query_failed.json)"
  R="${TEST_TMP:-$(mktemp -d)}/r6"
  new_run "$R" dev-loadtest
  # stub_ok already registered a Complete answer first; build a fresh stub set where Failed wins
  setup_stubs
  stub_respond aws "sts get-caller-identity" 0 "123456789012"
  stub_respond terraform "output -json api_url" 0 '"https://abc123xyz.execute-api.eu-central-1.amazonaws.com"'
  stub_respond terraform "output -json table_name" 0 '"t"'
  stub_respond aws "start-query" 0 "$(fx query_start.json)"
  stub_respond aws "get-query-results" 0 "$(fx query_failed.json)"
  assert_exit 1 bash "$SCRIPT" "$R"
  assert_contains "$LAST_OUTPUT" "Failed"
)

# 6b. aws is called with TZ=UTC, whatever the caller's TZ is
(
  stub_ok
  R="${TEST_TMP:-$(mktemp -d)}/r6b"
  new_run "$R" dev-loadtest
  cat > "${STUB_DIR}/aws" <<EOT
#!/usr/bin/env bash
printf '%s\n' "\${TZ:-unset}" >> "${STUB_DIR}/tz.log"
exec "${STUBS_BIN}/aws" "\$@"
EOT
  chmod +x "${STUB_DIR}/aws"
  PATH="${STUB_DIR}:${PATH}" TZ=Europe/Berlin assert_exit 0 bash "$SCRIPT" "$R"
  assert_eq "UTC" "$(sort -u "${STUB_DIR}/tz.log")" "TZ of aws calls"
)

# 7. missing run.json / usage
(
  setup_stubs
  assert_exit 1 bash "$SCRIPT"
  assert_exit 1 bash "$SCRIPT" "${TEST_TMP:-$(mktemp -d)}/nonexistent"
  [ ! -s "$STUB_LOG" ] || fail "calls made without run.json"
)
echo "ok"
