# Feature 012 T-7: summary.md from the collected load-test data (AC-9, AC-13, AC-14, AC-15). Needs jq 1.6+.
# Called by loadtest/collect.sh:
#   jq -n -r --slurpfile run run.json --slurpfile metrics metrics.json --slurpfile cold coldstarts.json \
#     --slurpfile alarms alarms.json --argjson k6 <summary.json or null> --arg from ISO --arg to ISO -f summarize.jq
# Only the data above goes in: no tokens, e-mails or account ids.
#
# NFR-4 verdict: computed from the numbers in the k6 summary-export (metric "http_req_failed{step:nfr4}" rate/value and
# "http_req_duration{step:nfr4,name:search}" p(95)), not from metrics.<name>.thresholds, because the meaning of the
# boolean there (true = failed or true = passed) differs between k6 versions. If the numbers are missing, the k6
# exit code decides (99 = a threshold failed, 0 = all passed; only the two nfr4 thresholds exist).

# ISO 8601 (Z, +HH:MM, -HH:MM, +HHMM, optional fraction, no suffix = UTC) or epoch number -> epoch seconds (UTC).
# The date math is done here and not with fromdateiso8601: that one is off by 1 h in jq 1.6 when TZ is in summer time.
# The AWS CLI returns timestamps with the local offset (e.g. +01:00). Fractions of a second are dropped.
def ep:
  if type == "number" then .
  else capture("^(?<y>[0-9]{4})-(?<mo>[0-9]{2})-(?<d>[0-9]{2})[T ](?<h>[0-9]{2}):(?<mi>[0-9]{2}):(?<s>[0-9]{2})(\\.[0-9]+)?(Z|(?<sign>[+-])(?<oh>[0-9]{2}):?(?<om>[0-9]{2}))?$")
    | (.mo | tonumber) as $mo
    | ((.y | tonumber) - (if $mo <= 2 then 1 else 0 end)) as $y
    | (($y / 400) | floor) as $era
    | ($y - $era * 400) as $yoe
    | (((153 * (($mo + 9) % 12) + 2) / 5 | floor) + (.d | tonumber) - 1) as $doy
    | ($yoe * 365 + (($yoe / 4) | floor) - (($yoe / 100) | floor) + $doy) as $doe
    | ($era * 146097 + $doe - 719468) * 86400
      + (.h | tonumber) * 3600 + (.mi | tonumber) * 60 + (.s | tonumber)
      - (if (.sign // "") == "" then 0
         else (if .sign == "-" then -1 else 1 end) * ((.oh | tonumber) * 3600 + (.om | tonumber) * 60) end)
  end;
def utc: ep | todateiso8601;   # normalised for printing: 2026-12-18T10:00:00Z
def r2: if type == "number" then ((. * 100 | round) / 100) else . end;
def f: if . == null then "–" else (r2 | tostring) end;
def sum0: if length == 0 then null else add end;
def max0: if length == 0 then null else max end;
def addn(a; b): if a == null and b == null then null else ((a // 0) + (b // 0)) end;

$run[0] as $r
| $metrics[0] as $m
| ($alarms[0] // {Alarms: []}) as $al
| ($m.MetricDataResults // []) as $res
| ($res | map({key: .Id, value: ([range(0; (.Timestamps | length)) as $i
      | {t: (.Timestamps[$i] | ep), v: .Values[$i]}])}) | from_entries) as $P

# values of series $id whose minute timestamp t satisfies the closure sel
| def inw($id; sel): (($P[$id] // []) | map(select(.t | sel) | .v));

  def row($name; $nmin; sel):
    (inw("api_count"; sel) | sum0) as $cnt
    | {name: $name, nmin: $nmin,
       rps: (if $cnt == null or $nmin == 0 then null else ($cnt / ($nmin * 60)) end),
       conc: (inw("lambda_concurrent_max"; sel) | max0),
       dur: (inw("lambda_duration_p95"; sel) | max0),
       lat: (inw("api_latency_p95"; sel) | max0),
       x4: (inw("api_4xx"; sel) | sum0),
       x5: (inw("api_5xx"; sel) | sum0),
       err: (inw("lambda_errors"; sel) | sum0),
       thr: (inw("lambda_throttles"; sel) | sum0),
       ddb: addn((inw("ddb_throttled_query"; sel) | sum0); (inw("ddb_throttled_getitem"; sel) | sum0))};

  def trouble: ((.x4 // 0) > 0) or ((.x5 // 0) > 0) or ((.err // 0) > 0) or ((.thr // 0) > 0) or ((.ddb // 0) > 0);

  def reasons: [ (if (.x4 // 0) > 0 then "4xx=\(.x4) (API Gateway throttling or client errors)" else empty end),
                 (if (.x5 // 0) > 0 then "5xx=\(.x5)" else empty end),
                 (if (.err // 0) > 0 then "Lambda errors=\(.err)" else empty end),
                 (if (.thr // 0) > 0 then "Lambda throttles=\(.thr)" else empty end),
                 (if (.ddb // 0) > 0 then "DynamoDB throttles=\(.ddb)" else empty end) ] | join(", ");

  ($r.steps // []) as $steps
| ($r.scenario // "unknown") as $sc
| (($sc == "stress") and ($steps | length) > 0) as $isStress
| ([$P[] | .[] | .t] | unique) as $minutes
# Step mapping: each 60 s datapoint [t, t+60) goes to the step with the largest overlap; ties go to the later step;
# a minute that overlaps no step is unassigned.
| ($steps | map({s: (.startUtc | ep), e: (.endUtc | ep)})) as $win
| (if $isStress
   then ($minutes | map(. as $t
          | {key: ($t | tostring),
             value: (reduce range(0; ($win | length)) as $i ({best: 0, idx: null};
                       (([$win[$i].e, $t + 60] | min) - ([$win[$i].s, $t] | max)) as $ov
                       | if $ov > 0 and $ov >= .best then {best: $ov, idx: $i} else . end) | .idx)})
        | from_entries)
   else {} end) as $asg
| (if $isStress
   then ([range(0; ($steps | length)) as $i
          | row($steps[$i].name; ($minutes | map(select($asg[tostring] == $i)) | length); ($asg[tostring] == $i))])
   else ($minutes | map(. as $t | row($t | strftime("%H:%M"); 1; (. == $t))))
   end) as $rows
| (if $isStress then "step" else "minute (UTC)" end) as $rowlabel
# per-minute rows (stress: with the assigned step)
| ($minutes | map(. as $t | row($t | strftime("%H:%M"); 1; (. == $t))
     + {step: (if $isStress and $asg[($t | tostring)] != null then $steps[$asg[($t | tostring)]].name else "–" end)})) as $minrows

# cold starts (Logs Insights rows: cold = 1 / 0)
| (($cold[0].results // []) | map(map({key: .field, value: .value}) | from_entries)) as $cr
| ($cr | map(select(.cold == "1")) | first) as $c
| ($cr | map(select(.cold == "0")) | first) as $w
| def num: if . == null then null else tonumber end;

# k6 NFR-4 verdict
  (if $k6 == null then null else ($k6.metrics // {}) end) as $km
| ($km["http_req_failed{step:nfr4}"] // null) as $kf
| ($km["http_req_duration{step:nfr4,name:search}"] // null) as $kd
| (if $kf == null then null else ($kf.rate // $kf.value // null) end) as $failRate
| ($kd["p(95)"] // null) as $p95
| (if $failRate != null and $p95 != null then (($failRate == 0) and ($p95 < 500))
   elif $km != null and ($r.k6ExitCode // null) == 0 then true   # only with a k6 summary: a window collect (k6 null) never claims the run verdict
   elif $km != null and ($r.k6ExitCode // null) == 99 then false
   else null end) as $nfr4ok
| ([$rows[] | select(trouble)] | first) as $firstBad
| (($P.lambda_invocations // []) | length) as $nInv
| (($P.lambda_concurrent_max // []) | length) as $nConc

| [
  "# Load test summary",
  "",
  "- Stage: \($r.stage // "unknown")",
  "- Scenario: \($sc)",
  "- Window: \($from | utc) .. \($to | utc)",
  "- Run: \($r.startUtc | if . == null then "–" else utc end) .. \($r.endUtc | if . == null then "–" else utc end)",
  "- k6 version: \($r.k6Version // "unknown")",
  "- Lambda concurrency limit: \($r.concurrencyLimit | f)" + (if ($r.concurrencyLimit // null) != null and $r.concurrencyLimit < 100
      then "  WARNING: limit below 100, results are capped by the account quota (see AC-15 / T-12)" else "" end),
  "- k6 exit code: \($r.k6ExitCode | f)",
  ""
]
+ (if ($nInv == 0 and $nConc == 0)
   then ["No invocations in window (scaled to zero)", ""] else [] end)
+ [
  "## Per \($rowlabel)",
  "",
  "Lambda Duration p95 and API Latency p95 are the maximum of the per-minute p95 values in the row (ms)."
    + (if $isStress then " req/s is API Count / (assigned minutes x 60)." else " req/s is API Count / 60." end),
  ""
]
+ (if $isStress then
     ["Steps are mapped to whole CloudWatch minutes by majority overlap: each 60 s datapoint belongs to the step that covers most of its minute (tie: the later step). A step without an assigned minute shows –.", ""]
   else [] end)
+ [
  "| \($rowlabel) | req/s | ConcurrentExecutions max | Lambda Duration p95 (max of per-minute p95, ms) | API Latency p95 (max of per-minute p95, ms) | 4xx | 5xx | Lambda Errors | Lambda Throttles | DynamoDB throttles |",
  "|---|---|---|---|---|---|---|---|---|---|"
]
+ (if ($rows | length) == 0 then ["| – | – | – | – | – | – | – | – | – | – |"]
   else ($rows | map("| \(.name) | \(.rps | f) | \(.conc | f) | \(.dur | f) | \(.lat | f) | \(.x4 | f) | \(.x5 | f) | \(.err | f) | \(.thr | f) | \(.ddb | f) |")) end)
+ (if $isStress then
     ["", "## Per minute (UTC)", "",
      "| minute (UTC) | step | req/s | ConcurrentExecutions max | Lambda Duration p95 (ms) | API Latency p95 (ms) | 4xx | 5xx | Lambda Errors | Lambda Throttles | DynamoDB throttles |",
      "|---|---|---|---|---|---|---|---|---|---|---|"]
     + (if ($minrows | length) == 0 then ["| – | – | – | – | – | – | – | – | – | – | – |"]
        else ($minrows | map("| \(.name) | \(.step) | \(.rps | f) | \(.conc | f) | \(.dur | f) | \(.lat | f) | \(.x4 | f) | \(.x5 | f) | \(.err | f) | \(.thr | f) | \(.ddb | f) |")) end)
   else [] end)
+ [
  "",
  "## Cold starts",
  "",
  "- Cold starts: \($c.coldStarts | num | f)" + (if $c == null then " (no REPORT line with init duration in window)" else "" end),
  "- Init duration ms (min / avg / max): \($c.minInitMs | num | f) / \($c.avgInitMs | num | f) / \($c.maxInitMs | num | f)",
  "- p95 duration ms, cold invocations: \($c.p95DurationMs | num | f)",
  "- p95 duration ms, warm invocations: \($w.p95DurationMs | num | f)",
  "- Invocations in the query (cold / warm): \($c.invocations | num | f) / \($w.invocations | num | f)",
  "",
  "## Alarm state changes",
  ""
]
+ (([ $al.Alarms[]? | .AlarmName as $n | .History[]?
      | {t: (.Timestamp | ep), n: $n, s: (.HistorySummary // "")}
      | . + ((.s | capture("from (?<o>[A-Z_]+) to (?<w>[A-Z_]+)")?) // {o: "?", w: "?"}) ]
    | sort_by(.t)) as $ev
   | if ($ev | length) == 0 then ["none"]
     else ($ev | map("- \(.t | todateiso8601) \(.n): \(.o) -> \(.w)")) end)
+ [
  "",
  "## NFR-4",
  "",
  (if $sc == "stress" then
     "Highest step meeting NFR-4 thresholds: " +
     (if $nfr4ok == true then "nfr4 (100 VUs; failed rate \($failRate | f), search p95 \($p95 | f) ms)"
      elif $nfr4ok == false then "none (NFR-4 thresholds failed in step nfr4)"
      else "unknown (no k6 summary)" end)
   else "Highest step meeting NFR-4 thresholds: n/a (spike has no latency threshold)" end),
  (if $firstBad == null then "Errors or throttles: none in any \($rowlabel) of the window."
   else "Errors or throttles first appear in \($rowlabel) \($firstBad.name): \($firstBad | reasons)." end),
  "",
  "## Recommended 010 duration-p95 threshold",
  "",
  "_To be filled by a human after the live run (T-12)._",
  "",
  "Measured inputs:",
  "- Warm p95 duration (Logs Insights, ms): \($w.p95DurationMs | num | f)",
  "- Max per-minute Lambda Duration p95 (ms): \([$rows[] | .dur | select(. != null)] | max0 | f)",
  "- Max init duration (ms): \($c.maxInitMs | num | f)",
  ""
] | join("\n")
