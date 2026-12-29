# Load test summary

- Stage: dev-loadtest
- Scenario: spike
- Window: 2026-12-23T22:29:25Z .. 2026-12-23T22:48:03Z
- Run: 2026-12-23T22:34:25Z .. 2026-12-23T22:43:03Z
- k6 version: k6 v2.4.0 (commit/devel, go1.27.5, darwin/arm64)
- Lambda concurrency limit: 400
- k6 exit code: 130

## Per minute (UTC)

Lambda Duration p95 and API Latency p95 are the maximum of the per-minute p95 values in the row (ms). req/s is API Count / 60.

| minute (UTC) | req/s | ConcurrentExecutions max | Lambda Duration p95 (max of per-minute p95, ms) | API Latency p95 (max of per-minute p95, ms) | 4xx | 5xx | Lambda Errors | Lambda Throttles | DynamoDB throttles |
|---|---|---|---|---|---|---|---|---|---|
| 22:29 | – | – | – | – | – | – | – | – | – |
| 22:30 | – | – | – | – | – | – | – | – | – |
| 22:31 | – | – | – | – | – | – | – | – | – |
| 22:32 | – | – | – | – | – | – | – | – | – |
| 22:33 | – | – | – | – | – | – | – | – | – |
| 22:34 | 78.57 | 81 | 253.33 | 267.62 | 0 | 0 | 0 | 0 | – |
| 22:35 | 160.77 | 56 | 251.13 | 258.76 | 0 | 0 | 0 | 0 | – |
| 22:36 | 150.55 | 60 | 254.76 | 263.13 | 0 | 0 | 0 | 0 | – |
| 22:37 | 116.48 | 49 | 267.1 | 272.79 | 0 | 0 | 0 | 0 | – |
| 22:38 | 0.45 | 2 | 5 | 14.3 | 0 | 0 | 0 | 0 | – |
| 22:39 | – | – | – | – | – | – | – | – | – |

## Cold starts

- Cold starts: 74
- Init duration ms (min / avg / max): 29 / 45.75 / 80.25
- p95 duration ms, cold invocations: 385.56
- p95 duration ms, warm invocations: 247.71
- Invocations in the query (cold / warm): 74 / 30335

## Alarm state changes

none

## NFR-4

Highest step meeting NFR-4 thresholds: n/a (spike has no latency threshold)
Errors or throttles: none in any minute (UTC) of the window.

## Recommended 010 duration-p95 threshold

_To be filled by a human after the live run (T-12)._

Measured inputs:
- Warm p95 duration (Logs Insights, ms): 247.71
- Max per-minute Lambda Duration p95 (ms): 267.1
- Max init duration (ms): 80.25

