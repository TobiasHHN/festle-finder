#!/usr/bin/env bash
# Collect CloudWatch metrics, alarm history and cold starts for a finished load-test run (feature 012, AC-8, AC-9, AC-14).
# Usage: bash loadtest/collect.sh <results-dir> [FROM TO]
#   <results-dir>  contains run.json (stage, startUtc, endUtc, ...) written by the runner
#   FROM TO        optional explicit window, ISO UTC (2026-12-18T10:00:00Z), used as given (not widened),
#                  e.g. the 30 min after a run for the scale-to-zero evidence (AC-14)
# Without FROM/TO the window is run.json startUtc/endUtc, widened by 5 min on each side.
# Writes metrics.json, alarms.json, coldstarts.json, summary.md into <results-dir>. Only read-only aws calls.
# With FROM/TO the four files go into <results-dir>/window-<FROM>_<TO>/ instead (ISO basic format without separators,
# e.g. window-20261218T110000Z_20261218T113000Z), so the run's own files are never overwritten (AC-14).
# run.json and the optional k6 summary.json are still read from <results-dir>.
# Env: COLLECT_POLL_SLEEP (seconds between Logs Insights polls, default 2), COLLECT_POLL_MAX (polls, default 90).
set -euo pipefail

# The AWS CLI prints timestamps in local time (with offset): run everything in UTC so the raw JSON files are UTC.
# It also keeps jq's date functions (iso_shift, iso_epoch) free of the jq 1.6 summer-time offset.
export TZ=UTC

COLLECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/collect"
# shellcheck source=../scripts/deploy/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../scripts/deploy/lib.sh"

PAD_SECONDS=300
ISO_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'

# iso_shift <iso> <seconds>: ISO UTC shifted by seconds (jq does the date math: no BSD/GNU date differences).
iso_shift() {
  jq -nr --arg t "$1" --argjson s "$2" '$t | fromdateiso8601 + $s | todateiso8601'
}

# compact_iso <iso>: 2026-12-18T11:00:00Z -> 20261218T110000Z (no colons or dashes, sortable, filesystem-safe).
compact_iso() {
  printf '%s' "$1" | tr -d ':-'
}

# iso_epoch <iso>
iso_epoch() {
  jq -nr --arg t "$1" '$t | fromdateiso8601'
}

# collect_preflight: tools aws/jq/terraform, valid credentials (needed for the Terraform backend). Sets ACCOUNT_ID.
collect_preflight() {
  local t missing=""
  for t in aws jq terraform; do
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

# fill_queries <function> <api-id> <table>: metric queries (compact JSON) from the template.
fill_queries() {
  jq -c --arg f "$1" --arg a "$2" --arg t "$3" '
    walk(if type == "string"
         then gsub("__FUNCTION_NAME__"; $f) | gsub("__API_ID__"; $a) | gsub("__TABLE_NAME__"; $t)
         else . end)' "${COLLECT_DIR}/queries.json"
}

# fetch_metrics <queries> <start> <end>: get-metric-data with NextToken paging; prints merged JSON.
fetch_metrics() {
  local queries="$1" start="$2" end="$3" token="" page pages=()
  while :; do
    if [ -n "$token" ]; then
      page="$(aws cloudwatch get-metric-data --region "$REGION" --output json \
        --start-time "$start" --end-time "$end" --metric-data-queries "$queries" --next-token "$token")" \
        || die "aws cloudwatch get-metric-data failed"
    else
      page="$(aws cloudwatch get-metric-data --region "$REGION" --output json \
        --start-time "$start" --end-time "$end" --metric-data-queries "$queries")" \
        || die "aws cloudwatch get-metric-data failed"
    fi
    pages=(${pages[@]+"${pages[@]}"} "$page")
    token="$(printf '%s' "$page" | jq -r '.NextToken // empty')"
    [ -n "$token" ] || break
  done
  printf '%s\n' "${pages[@]}" | jq -s '
    {MetricDataResults: ([.[].MetricDataResults[]?]
      | reduce .[] as $r ([];
          (map(.Id) | index($r.Id)) as $i
          | if $i == null then . + [$r | {Id, Label, StatusCode, Timestamps, Values}]
            else .[$i].Timestamps += $r.Timestamps | .[$i].Values += $r.Values | .[$i].StatusCode = $r.StatusCode
            end))}'
}

# fetch_alarms <prefix> <start> <end>: alarms with prefix plus StateUpdate history in the window.
fetch_alarms() {
  local prefix="$1" start="$2" end="$3" desc name hist out='[]' names
  desc="$(aws cloudwatch describe-alarms --region "$REGION" --output json --alarm-name-prefix "$prefix")" \
    || die "aws cloudwatch describe-alarms failed"
  names="$(printf '%s' "$desc" | jq -r '.MetricAlarms[]?.AlarmName')"
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    hist="$(aws cloudwatch describe-alarm-history --region "$REGION" --output json \
      --alarm-name "$name" --history-item-type StateUpdate --start-date "$start" --end-date "$end" < /dev/null)" \
      || die "aws cloudwatch describe-alarm-history failed for ${name}"
    out="$(jq -n --argjson acc "$out" --argjson d "$desc" --argjson h "$hist" --arg n "$name" '
      $acc + [{AlarmName: $n,
               StateValue: ($d.MetricAlarms[] | select(.AlarmName == $n) | .StateValue),
               History: ($h.AlarmHistoryItems // [])}]')"
  done <<EOT
$names
EOT
  jq -n --arg p "$prefix" --arg s "$start" --arg e "$end" --argjson a "$out" \
    '{AlarmNamePrefix: $p, WindowStart: $s, WindowEnd: $e, Alarms: $a}'
}

# The query (collect/coldstarts.logsql) uses the auto-discovered @initDuration of the Lambda REPORT lines (default text
# log format, no logging_config in infra/modules/api). No comment inside the query file, so it stays a plain query string.
# TODO(first live run, T-11): verify in the Logs Insights console that @initDuration is discovered for this
# container-image Lambda and that min/avg/max are numeric.
# fetch_coldstarts <log-group> <start-epoch> <end-epoch>: Logs Insights query, polled; prints get-query-results JSON.
fetch_coldstarts() {
  local lg="$1" s="$2" e="$3" qid res status n=0 max="${COLLECT_POLL_MAX:-90}" nap="${COLLECT_POLL_SLEEP:-2}"
  qid="$(aws logs start-query --region "$REGION" --output json --log-group-name "$lg" \
    --start-time "$s" --end-time "$e" --query-string "$(cat "${COLLECT_DIR}/coldstarts.logsql")" \
    | jq -r '.queryId // empty')" || die "aws logs start-query failed (log group ${lg})"
  [ -n "$qid" ] || die "aws logs start-query returned no queryId"
  while :; do
    res="$(aws logs get-query-results --region "$REGION" --output json --query-id "$qid")" \
      || die "aws logs get-query-results failed"
    status="$(printf '%s' "$res" | jq -r '.status // empty')"
    case "$status" in
      Complete)
        printf '%s\n' "$res"
        return 0
        ;;
      Failed | Cancelled | Timeout) die "Logs Insights query ended with status ${status}" ;;
    esac
    n=$((n + 1))
    [ "$n" -lt "$max" ] || die "Logs Insights query still ${status:-unknown} after ${max} polls"
    sleep "$nap"
  done
}

main() {
  local dir="${1:-}" from="${2:-}" to="${3:-}"
  if [ -z "$dir" ] || { [ "$#" -ne 1 ] && [ "$#" -ne 3 ]; }; then
    die "usage: collect.sh <results-dir> [FROM TO]  (FROM/TO ISO UTC, e.g. 2026-12-18T10:00:00Z)"
  fi
  [ -f "${dir}/run.json" ] || die "${dir}/run.json not found"
  command -v jq > /dev/null 2>&1 || die "missing required tool(s): jq"

  local stage start end out="$dir"
  stage="$(jq -r '.stage // empty' "${dir}/run.json")"
  [ "$stage" != "prod" ] || die "stage 'prod' is not allowed for load tests: use dev-<name> (e.g. dev-loadtest)"
  case "$stage" in dev-*) ;; *) die "invalid stage '${stage}' in run.json: expected dev-<name>, never prod" ;; esac
  validate_stage "$stage"

  if [ -n "$from" ]; then
    [[ "$from" =~ $ISO_RE && "$to" =~ $ISO_RE ]] || die "FROM/TO must be ISO UTC like 2026-12-18T10:00:00Z"
    [ "$(iso_epoch "$from")" -lt "$(iso_epoch "$to")" ] || die "FROM must be before TO"
    start="$from"
    end="$to"
    out="${dir}/window-$(compact_iso "$from")_$(compact_iso "$to")"
  else
    local rs re
    rs="$(jq -r '.startUtc // empty' "${dir}/run.json")"
    re="$(jq -r '.endUtc // empty' "${dir}/run.json")"
    [[ "$rs" =~ $ISO_RE && "$re" =~ $ISO_RE ]] || die "run.json needs startUtc and endUtc (ISO UTC)"
    start="$(iso_shift "$rs" "-${PAD_SECONDS}")"
    end="$(iso_shift "$re" "${PAD_SECONDS}")"
  fi

  collect_preflight
  tf_init "$stage" > /dev/null || die "terraform init failed for ${stage}"
  local api_url table api_id fn lg
  api_url="$(tf_out api_url)" || die "terraform output api_url failed"
  [ -n "$api_url" ] || die "stage ${stage} has no api_url (API not deployed)"
  table="$(tf_out table_name)" || die "terraform output table_name failed"
  [ -n "$table" ] || die "stage ${stage} has no table_name"
  api_id="${api_url#*://}"
  api_id="${api_id%%.*}"
  fn="partyfinder-${stage}-api"
  lg="/aws/lambda/${fn}"

  log "stage ${stage}, window ${start} .. ${end}"
  mkdir -p "$out"

  log "==> metrics"
  fetch_metrics "$(fill_queries "$fn" "$api_id" "$table")" "$start" "$end" > "${out}/metrics.json"
  log "==> alarms"
  fetch_alarms "partyfinder-${stage}-" "$start" "$end" > "${out}/alarms.json"
  log "==> cold starts"
  fetch_coldstarts "$lg" "$(iso_epoch "$start")" "$(iso_epoch "$end")" > "${out}/coldstarts.json"
  log "wrote metrics.json, alarms.json, coldstarts.json to ${out}"

  # summary.md (loadtest/collect/summarize.jq); summary.json is the optional k6 --summary-export of the run
  # Window mode (FROM/TO) always gets k6 null: the idle window must not show the run's NFR-4 verdict.
  local k6json=null
  [ -n "$from" ] || [ ! -s "${dir}/summary.json" ] || k6json="$(cat "${dir}/summary.json")"
  jq -n -r --slurpfile run "${dir}/run.json" --slurpfile metrics "${out}/metrics.json" \
    --slurpfile cold "${out}/coldstarts.json" --slurpfile alarms "${out}/alarms.json" \
    --argjson k6 "$k6json" --arg from "$start" --arg to "$end" \
    -f "${COLLECT_DIR}/summarize.jq" > "${out}/summary.md" || die "summary generation failed"
  log "wrote summary.md"
  log "output: ${out}"
}

main "$@"
