# Load test summary

- Stage: dev-loadtest
- Scenario: stress
- Window: 2026-12-22T10:00:38Z .. 2026-12-22T10:32:41Z
- Run: 2026-12-22T10:05:38Z .. 2026-12-22T10:27:41Z
- k6 version: k6 v2.4.0 (commit/devel, go1.27.5, darwin/arm64)
- Lambda concurrency limit: 400
- k6 exit code: 0

## Per step

Lambda Duration p95 and API Latency p95 are the maximum of the per-minute p95 values in the row (ms). req/s is API Count / (assigned minutes x 60).

Steps are mapped to whole CloudWatch minutes by majority overlap: each 60 s datapoint belongs to the step that covers most of its minute (tie: the later step). A step without an assigned minute shows –.

| step | req/s | ConcurrentExecutions max | Lambda Duration p95 (max of per-minute p95, ms) | API Latency p95 (max of per-minute p95, ms) | 4xx | 5xx | Lambda Errors | Lambda Throttles | DynamoDB throttles |
|---|---|---|---|---|---|---|---|---|---|
| ramp-100 | – | – | – | – | – | – | – | – | – |
| nfr4 | – | – | – | – | – | – | – | – | – |
| ramp-200 | – | – | – | – | – | – | – | – | – |
| hold-200 | – | – | – | – | – | – | – | – | – |
| ramp-300 | – | – | – | – | – | – | – | – | – |
| hold-300 | – | – | – | – | – | – | – | – | – |
| ramp-500 | – | – | – | – | – | – | – | – | – |
| hold-500 | – | – | – | – | – | – | – | – | – |
| ramp-down | – | – | – | – | – | – | – | – | – |

## Per minute (UTC)

| minute (UTC) | step | req/s | ConcurrentExecutions max | Lambda Duration p95 (ms) | API Latency p95 (ms) | 4xx | 5xx | Lambda Errors | Lambda Throttles | DynamoDB throttles |
|---|---|---|---|---|---|---|---|---|---|---|
| 11:00 | – | – | – | – | – | – | – | – | – | – |
| 11:01 | – | – | – | – | – | – | – | – | – | – |
| 11:02 | – | – | – | – | – | – | – | – | – | – |
| 11:03 | – | – | – | – | – | – | – | – | – | – |
| 11:04 | – | – | – | – | – | – | – | – | – | – |
| 11:05 | – | 2.83 | 5 | 290.31 | 297.31 | 0 | 0 | 0 | 0 | – |
| 11:06 | – | 33.85 | 17 | 270.08 | 282.73 | 0 | 0 | 0 | 0 | – |
| 11:07 | – | 70.8 | 13 | 256.98 | 266.08 | 0 | 0 | 0 | 0 | – |
| 11:08 | – | 79.45 | 16 | 255.89 | 265.34 | 0 | 0 | 0 | 0 | – |
| 11:09 | – | 79.47 | 18 | 261.82 | 270.36 | 0 | 0 | 0 | 0 | – |
| 11:10 | – | 79.53 | 25 | 250.47 | 259.77 | 0 | 0 | 0 | 0 | – |
| 11:11 | – | 79.42 | 15 | 253.07 | 262.34 | 0 | 0 | 0 | 0 | – |
| 11:12 | – | 80.3 | 14 | 250.44 | 259.1 | 0 | 0 | 0 | 0 | – |
| 11:13 | – | 85.03 | 16 | 250.33 | 257 | 0 | 0 | 0 | 0 | – |
| 11:14 | – | 143.2 | 21 | 247.34 | 253.16 | 0 | 0 | 0 | 0 | – |
| 11:15 | – | 158.6 | 29 | 248.32 | 256.69 | 0 | 0 | 0 | 0 | – |
| 11:16 | – | 159.08 | 25 | 247 | 251.72 | 0 | 0 | 0 | 0 | – |
| 11:17 | – | 160.97 | 40 | 252.07 | 260.8 | 0 | 0 | 0 | 0 | – |
| 11:18 | – | 217.98 | 46 | 251.19 | 258.92 | 0 | 0 | 0 | 0 | – |
| 11:19 | – | 232.9 | 41 | 251.42 | 261.68 | 0 | 0 | 0 | 0 | – |
| 11:20 | – | 234.52 | 84 | 247.37 | 254.42 | 0 | 0 | 0 | 0 | – |
| 11:21 | – | 242.63 | 42 | 240.96 | 246.45 | 0 | 0 | 0 | 0 | – |
| 11:22 | – | 306.02 | 61 | 246.81 | 252.85 | 0 | 0 | 0 | 0 | – |
| 11:23 | – | 383.15 | 42 | 245.3 | 249.94 | 0 | 0 | 0 | 0 | – |
| 11:24 | – | 398.2 | 70 | 247.81 | 253.18 | 0 | 0 | 0 | 0 | – |
| 11:25 | – | 397.58 | 48 | 247.48 | 251.88 | 0 | 0 | 0 | 0 | – |
| 11:26 | – | 349.7 | 44 | 247.6 | 252.97 | 0 | 0 | 0 | 0 | – |
| 11:27 | – | 35.63 | 30 | 245.65 | 250.96 | 0 | 0 | 0 | 0 | – |

## Cold starts

- Cold starts: 54
- Init duration ms (min / avg / max): 30.03 / 51.78 / 150.34
- p95 duration ms, cold invocations: 387.42
- p95 duration ms, warm invocations: 240.03
- Invocations in the query (cold / warm): 54 / 244068

## Alarm state changes

none

## NFR-4

Highest step meeting NFR-4 thresholds: nfr4 (100 VUs; failed rate 0, search p95 315.18 ms)
Errors or throttles: none in any step of the window.

## Recommended 010 duration-p95 threshold

_To be filled by a human after the live run (T-12)._

Measured inputs:
- Warm p95 duration (Logs Insights, ms): 240.03
- Max per-minute Lambda Duration p95 (ms): –
- Max init duration (ms): 150.34

