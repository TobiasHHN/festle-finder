#!/usr/bin/env bash
# Run a k6 load-test scenario against a dev stage (feature 012, AC-2, AC-7, AC-10, AC-11).
# Usage: STAGE=dev-<name> [FORCE=1] bash loadtest/run.sh <stress|spike>
#   STAGE  required, dev-<name> only: prod is refused before any aws/terraform call (AC-2)
#   FORCE  spike only: run although the Lambda had invocations in the last 15 min (AC-7)
# Writes loadtest/results/<YYYY-MM-DD>-<scenario>[-HHMM]/ with summary.json, report.html, run.json.
# Afterwards: make loadtest-collect DIR=<dir>
# Env for tests: LOADTEST_RESULTS_ROOT (results root), LOADTEST_NODE (node binary for step boundaries, default node).
# Exit codes: k6 exit code passed through when the results scan is clean (99 = k6 threshold failure); 98 = results scan
#   failed (secrets/images found and removed, message names k6's exit code); 1 = other errors.
# The API url, tokens and account id are never written to the results (AC-10).
set -euo pipefail

LT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../scripts/deploy/lib.sh
. "${LT_DIR}/../scripts/deploy/lib.sh"

IDLE_WINDOW_SECONDS=900
MIN_CONCURRENCY=100
SCAN_FAIL_EXIT=98

run_preflight() {
  local t missing=""
  for t in k6 aws terraform jq "${LOADTEST_NODE:-node}"; do
    command -v "$t" > /dev/null 2>&1 || missing="${missing:+${missing} }${t}"
  done
  [ -z "$missing" ] || die "missing required tool(s): ${missing}"
  AWS_REGION="$REGION"
  export AWS_REGION
  ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2> /dev/null)" \
    || die "no valid AWS credentials - run \`aws login\`"
  [ -n "$ACCOUNT_ID" ] || die "no valid AWS credentials - run \`aws login\`"
  export ACCOUNT_ID
}

now_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# spike_idle_check <function>: refuse when the Lambda had invocations in the last 15 min, unless FORCE=1.
spike_idle_check() {
  local fn="$1" start end q res sum
  end="$(jq -nr 'now | floor | todate')"
  start="$(jq -nr --argjson s "$IDLE_WINDOW_SECONDS" 'now - $s | floor | todate')"
  q="$(jq -nc --arg f "$fn" '[{Id: "inv", MetricStat: {Metric: {Namespace: "AWS/Lambda", MetricName: "Invocations",
        Dimensions: [{Name: "FunctionName", Value: $f}]}, Period: 60, Stat: "Sum"}, ReturnData: true}]')"
  res="$(aws cloudwatch get-metric-data --region "$REGION" --output json \
    --start-time "$start" --end-time "$end" --metric-data-queries "$q")" \
    || die "aws cloudwatch get-metric-data failed (idle check)"
  sum="$(printf '%s' "$res" | jq -r '[.MetricDataResults[]?.Values[]?] | add // 0')"
  if [ "$(printf '%s' "$sum" | cut -d. -f1)" -gt 0 ]; then
    if [ "${FORCE:-}" = "1" ]; then
      log "WARNING: ${fn} had ${sum} invocation(s) in the last 15 min, continuing because FORCE=1: the spike will not start from zero"
    else
      die "${fn} had ${sum} invocation(s) in the last 15 min: the spike must start from an idle (scaled-to-zero) Lambda. Wait 15 min or run with FORCE=1"
    fi
  else
    log "idle check ok: no invocations of ${fn} in the last 15 min"
  fi
}

# scan_results <dir>: AC-10. Deletes offending files, prints their names (never the content), returns 1 if any.
scan_results() {
  local dir="$1" bad=0 f
  local jwt='eyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+'
  local mail='[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'
  local acct='(^|[^0-9A-Za-z.])[0-9]{12}([^0-9A-Za-z]|$)'
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    log "ERROR: image file in results removed: ${f#"${dir}"/}"
    rm -f "$f"
    bad=1
  done <<EOT
$(find "$dir" -type f \( -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.gif' -o -iname '*.webp' \
    -o -iname '*.ico' -o -iname '*.svg' -o -iname '*.bmp' \))
EOT
  # *.html (k6 web dashboard, big inlined JS bundle): only JWTs and the exact account id, no e-mail/12-digit
  # rules (they match package@version strings and license comments). All other files: full rules.
  local hits acct_exact=""
  # the exact account id as a whole token (not inside floats like 0.<id>)
  [ -z "${ACCOUNT_ID:-}" ] || acct_exact="(^|[^0-9A-Za-z.])${ACCOUNT_ID}([^0-9A-Za-z]|\$)"
  hits="$(find "$dir" -type f -iname '*.html' -exec env LC_ALL=C grep -lE -e "$jwt" {} + 2> /dev/null || true)"
  if [ -n "${ACCOUNT_ID:-}" ]; then
    hits="${hits}"$'\n'"$(find "$dir" -type f -iname '*.html' -exec env LC_ALL=C grep -lE -e "$acct_exact" {} + 2> /dev/null || true)"
  fi
  hits="${hits}"$'\n'"$(find "$dir" -type f ! -iname '*.html' -exec env LC_ALL=C grep -lE -e "$jwt" -e "$mail" -e "$acct" {} + 2> /dev/null || true)"
  if [ -n "${ACCOUNT_ID:-}" ]; then
    hits="${hits}"$'\n'"$(find "$dir" -type f ! -iname '*.html' -exec env LC_ALL=C grep -lE -e "$acct_exact" {} + 2> /dev/null || true)"
  fi
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -e "$f" ] || continue
    log "ERROR: secret-like content (JWT, e-mail address or account id) in results, file removed: ${f#"${dir}"/}"
    rm -f "$f"
    bad=1
  done <<EOT
$(printf '%s\n' "$hits" | sort -u)
EOT
  return "$bad"
}

main() {
  local scenario="${1:-}" stage="${STAGE:-}"
  case "$scenario" in
    stress | spike) ;;
    *) die "usage: STAGE=dev-<name> bash loadtest/run.sh <stress|spike>" ;;
  esac
  [ -n "$stage" ] || die "STAGE is required: dev-<name> (e.g. STAGE=dev-loadtest)"
  [ "$stage" != "prod" ] || die "stage 'prod' is not allowed for load tests: use dev-<name> (e.g. dev-loadtest)"
  case "$stage" in dev-*) ;; *) die "invalid stage '${stage}': only dev-<name> is allowed, never prod" ;; esac
  validate_stage "$stage"

  run_preflight
  tf_init "$stage" > /dev/null || die "terraform init failed for ${stage}"
  local api_url fn limit
  api_url="$(tf_out api_url)" || die "terraform output api_url failed"
  [ -n "$api_url" ] || die "API not deployed for ${stage}"
  fn="partyfinder-${stage}-api"

  limit="$(aws lambda get-account-settings --region "$REGION" --output json \
    | jq -r '.AccountLimit.ConcurrentExecutions // empty')" || die "aws lambda get-account-settings failed"
  [ -n "$limit" ] || die "could not read the Lambda concurrency limit"
  log "Lambda concurrent executions limit: ${limit}"
  if [ "$limit" -lt "$MIN_CONCURRENCY" ]; then
    log "WARNING: limit ${limit} < ${MIN_CONCURRENCY}: throttling will show up early, the results show the account limit, not the architecture (AC-11)"
  fi

  [ "$scenario" != "spike" ] || spike_idle_check "$fn"

  local root="${LOADTEST_RESULTS_ROOT:-${LT_DIR}/results}" dir
  dir="${root}/$(date -u +%Y-%m-%d)-${scenario}"
  [ ! -e "$dir" ] || dir="${dir}-$(date -u +%H%M)"
  mkdir -p "$dir"
  log "results: ${dir}"

  local k6ver start end start_ms code=0
  k6ver="$(k6 version 2> /dev/null | head -n 1 || true)"
  start="$(now_iso)"
  start_ms="$(($(date -u +%s) * 1000))"
  API_URL="$api_url" K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT="${dir}/report.html" \
    k6 run --summary-export "${dir}/summary.json" "${LT_DIR}/k6/${scenario}.js" || code=$?
  end="$(now_iso)"

  local steps='[]'
  if [ "$scenario" = "stress" ]; then
    steps="$("${LOADTEST_NODE:-node}" --input-type=module -e \
      "import {stepBoundaries} from '${LT_DIR}/k6/config.js'; console.log(JSON.stringify(stepBoundaries(${start_ms})))")" \
      || die "could not compute the step boundaries (node, loadtest/k6/config.js)"
    printf '%s' "$steps" | jq -e 'type == "array"' > /dev/null || die "step boundaries are not a JSON array"
  fi

  jq -n --arg stage "$stage" --arg scenario "$scenario" --arg s "$start" --arg e "$end" --arg v "$k6ver" \
    --argjson limit "$limit" --argjson code "$code" --argjson steps "$steps" \
    '{stage: $stage, scenario: $scenario, startUtc: $s, endUtc: $e, k6Version: $v, concurrencyLimit: $limit,
      k6ExitCode: $code, steps: $steps}' > "${dir}/run.json"
  log "k6 exit code ${code}, wrote run.json"

  if ! scan_results "$dir"; then
    log "ERROR: results scan failed (k6 exit code was ${code}): results contain secrets or images (removed, see above), check the k6 script before sharing" >&2
    exit "$SCAN_FAIL_EXIT"
  fi
  log "next: make loadtest-collect DIR=${dir}"
  exit "$code"
}

main "$@"
