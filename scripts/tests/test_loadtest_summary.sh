#!/usr/bin/env bash
# Feature 012 T-7: loadtest/collect/summarize.jq with canned fixtures (AC-9, AC-13, AC-14, AC-15). No AWS.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
JQ_FILE="${REPO_ROOT}/loadtest/collect/summarize.jq"
FIX="${HELPERS_DIR}/fixtures/loadtest"

# summarize <run> <metrics> <cold> <alarms> <k6 file or ""> [from] [to]: prints summary.md
summarize() {
  local k6=null
  [ -z "$5" ] || k6="$(cat "${FIX}/$5")"
  jq -n -r --slurpfile run "${FIX}/$1" --slurpfile metrics "${FIX}/$2" --slurpfile cold "${FIX}/$3" \
    --slurpfile alarms "${FIX}/$4" --argjson k6 "$k6" \
    --arg from "${6:-2026-12-18T09:55:00Z}" --arg to "${7:-2026-12-18T10:27:00Z}" -f "$JQ_FILE"
}

# 1. stress run, k6 thresholds passed
(
  out="$(summarize summary_stress_run.json summary_stress_metrics.json query_complete.json summary_alarms.json summary_k6_pass.json)"
  assert_contains "$out" "- Stage: dev-loadtest"
  assert_contains "$out" "- Scenario: stress"
  assert_contains "$out" "- Window: 2026-12-18T09:55:00Z .. 2026-12-18T10:27:00Z"
  assert_contains "$out" "- k6 version: v1.4.0"
  assert_contains "$out" "- Lambda concurrency limit: 1000"
  assert_not_contains "$out" "WARNING"
  assert_contains "$out" "- k6 exit code: 0"
  # rows: req/s, conc max, dur p95 max, lat p95 max, 4xx, 5xx, errors, throttles, ddb throttles
  assert_contains "$out" "| ramp-100 | 15 | 20 | 80 | 200 | 0 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| nfr4 | 50 | 32 | 50 | 120 | 1 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| ramp-200 | 60 | 40 | 60 | 150 | 0 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| hold-200 | 60 | 42 | 70 | 160 | 0 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| ramp-300 | 60 | 45 | 90 | 210 | 0 | 7 | 7 | 0 | 3 |"
  # steps without datapoints
  assert_contains "$out" "| hold-300 | – | – | – | – | – | – | – | – | – |"
  assert_contains "$out" "| ramp-down | – | – | – | – | – | – | – | – | – |"
  # cold starts (AC-9)
  assert_contains "$out" "- Cold starts: 12"
  assert_contains "$out" "- Init duration ms (min / avg / max): 300.1 / 350.2 / 420.3"
  assert_contains "$out" "- p95 duration ms, cold invocations: 800"
  assert_contains "$out" "- p95 duration ms, warm invocations: 40"
  # alarms
  assert_contains "$out" "- 2026-12-18T10:12:00Z partyfinder-dev-loadtest-lambda-errors: OK -> ALARM"
  assert_not_contains "$out" "partyfinder-dev-loadtest-lambda-duration-p95: "
  # NFR-4 (AC-13)
  assert_contains "$out" "Highest step meeting NFR-4 thresholds: nfr4 (100 VUs; failed rate 0, search p95 312.4 ms)"
  # the single 4xx in step nfr4 is now counted (T-16), so nfr4 is the first step with trouble
  assert_contains "$out" "Errors or throttles first appear in step nfr4: 4xx=1 (API Gateway throttling or client errors)."
  # per-minute table for stress with the assigned step
  assert_contains "$out" "| minute (UTC) | step | req/s |"
  assert_contains "$out" "| 10:12 | ramp-300 | 60 | 45 | 90 | 210 | 0 | 7 | 7 | 0 | 3 |"
  assert_contains "$out" "mapped to whole CloudWatch minutes by majority overlap"
  # scale to zero line only for the empty window
  assert_not_contains "$out" "scaled to zero"
  # 010 section (AC-15)
  assert_contains "$out" "## Recommended 010 duration-p95 threshold"
  assert_contains "$out" "_To be filled by a human after the live run (T-12)._"
  assert_contains "$out" "- Warm p95 duration (Logs Insights, ms): 40"
  assert_contains "$out" "- Max per-minute Lambda Duration p95 (ms): 90"
  assert_contains "$out" "- Max init duration (ms): 420.3"
  # nothing sensitive
  assert_not_contains "$out" "123456789012"
  printf '%s\n' "$out" > "${TEST_TMP:-${TMPDIR:-/tmp}}/loadtest_summary_stress.md" 2> /dev/null || true
)

# 2. stress run, k6 thresholds failed / no k6 summary / exit code only
(
  out="$(summarize summary_stress_run.json summary_stress_metrics.json query_complete.json summary_alarms.json summary_k6_fail.json)"
  assert_contains "$out" "Highest step meeting NFR-4 thresholds: none (NFR-4 thresholds failed in step nfr4)"
  out="$(summarize summary_stress_run.json summary_stress_metrics.json query_complete.json summary_alarms.json "")"
  assert_contains "$out" "Highest step meeting NFR-4 thresholds: unknown (no k6 summary)"
  # k6 null never claims the run verdict, even with k6ExitCode 0 in run.json (window collects)
  assert_contains "$(cat "${FIX}/summary_stress_run.json")" "\"k6ExitCode\":0"
  assert_not_contains "$out" "meeting NFR-4 thresholds: nfr4"
)

# 2b. step boundaries mid-minute (T-16, AC-13): majority-overlap mapping, 4xx-only trouble
(
  out="$(summarize summary_midminute_run.json summary_midminute_metrics.json query_complete.json summary_empty_alarms.json "")"
  # per step: A=10:00+10:01, B=10:02, C=10:03+10:04, D none, E=10:05 (tie -> later step), F none
  assert_contains "$out" "| A | 15 | 10 | 60 | 110 | 0 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| B | 30 | 15 | 70 | 120 | 5 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| C | 50 | 26 | 90 | 140 | 0 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| D | – | – | – | – | – | – | – | – | – |"
  assert_contains "$out" "| E | 10 | 5 | 40 | 90 | 0 | 0 | 0 | 0 | 0 |"
  assert_contains "$out" "| F | – | – | – | – | – | – | – | – | – |"
  # per-minute table with step column
  assert_contains "$out" "| 10:00 | A | 10 |"
  assert_contains "$out" "| 10:01 | A | 20 |"
  assert_contains "$out" "| 10:02 | B | 30 |"
  assert_contains "$out" "| 10:03 | C | 50 |"
  assert_contains "$out" "| 10:04 | C | 50 |"
  assert_contains "$out" "| 10:05 | E | 10 |"
  assert_not_contains "$out" "| 10:05 | D |"
  assert_contains "$out" "mapped to whole CloudWatch minutes by majority overlap"
  # 4xx only
  assert_contains "$out" "Errors or throttles first appear in step B: 4xx=5 (API Gateway throttling or client errors)."
  assert_contains "$out" "Highest step meeting NFR-4 thresholds: unknown (no k6 summary)"
)

# 3. spike run: one row per minute, concurrency limit warning, no alarms
(
  out="$(summarize summary_spike_run.json summary_spike_metrics.json query_complete.json summary_empty_alarms.json "" 2026-12-18T10:55:00Z 2026-12-18T11:09:00Z)"
  assert_contains "$out" "- Scenario: spike"
  assert_contains "$out" "- Lambda concurrency limit: 50  WARNING"
  assert_contains "$out" "| minute (UTC) | req/s |"
  assert_contains "$out" "| 11:00 | 100 | 50 | – | – | – | 100 | – | 100 | – |"
  assert_contains "$out" "| 11:01 | 300 | 50 | – | – | – | 900 | – | 900 | – |"
  assert_contains "$out" "Highest step meeting NFR-4 thresholds: n/a"
  assert_contains "$out" "Errors or throttles first appear in minute (UTC) 11:00: 5xx=100, Lambda throttles=100."
  assert_contains "$out" "## Alarm state changes

none"
  assert_not_contains "$out" "scaled to zero"
)

# 4. empty idle window (AC-14): scale-to-zero line, no crash, no rows
(
  out="$(summarize summary_stress_run.json summary_empty_metrics.json summary_empty_cold.json summary_empty_alarms.json "" 2026-12-18T10:30:00Z 2026-12-18T11:00:00Z)"
  assert_contains "$out" "No invocations in window (scaled to zero)"
  assert_contains "$out" "- Cold starts: –"
  assert_contains "$out" "- Max per-minute Lambda Duration p95 (ms): –"
)

# 5. real collect fixtures (single datapoint, stubbed run) still produce a summary
(
  out="$(summarize summary_spike_run.json metric_single.json query_complete.json alarms.json "")"
  assert_contains "$out" "# Load test summary"
  assert_not_contains "$out" "scaled to zero"
)

# 6. timestamps with a UTC offset (the AWS CLI prints local time): same instants, identical summary (tables, alarms).
# Run under a summer-time TZ too, where jq 1.6 fromdateiso8601 would be off by 1 h.
(
  for tz in UTC Europe/Berlin America/New_York; do
    export TZ="$tz"
    utc="$(summarize summary_stress_run.json summary_stress_metrics.json query_complete.json summary_alarms.json summary_k6_pass.json)"
    assert_contains "$utc" "| 10:12 | ramp-300 | 60 | 45 | 90 | 210 | 0 | 7 | 7 | 0 | 3 |"
    for off in plus0100 minus0500; do
      out="$(summarize summary_stress_run.json "summary_stress_metrics_${off}.json" query_complete.json "summary_alarms_${off}.json" summary_k6_pass.json)"
      assert_eq "$utc" "$out" "summary with ${off} timestamps (TZ=${tz})"
    done
  done
  # summer date: offset and UTC inputs print the same UTC window
  out="$(TZ=Europe/Berlin summarize summary_stress_run.json summary_empty_metrics.json summary_empty_cold.json summary_empty_alarms.json "" 2026-07-01T12:00:00+02:00 2026-07-01T05:30:00-0500)"
  assert_contains "$out" "- Window: 2026-07-01T10:00:00Z .. 2026-07-01T10:30:00Z"
)

echo "PASS test_loadtest_summary"
