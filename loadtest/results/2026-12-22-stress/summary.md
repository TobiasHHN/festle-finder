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
| ramp-100 | 35.83 | 17 | 290.31 | 297.31 | 0 | 0 | 0 | 0 | – |
| nfr4 | 80.53 | 25 | 261.82 | 270.36 | 0 | 0 | 0 | 0 | – |
| ramp-200 | 143.2 | 21 | 247.34 | 253.16 | 0 | 0 | 0 | 0 | – |
| hold-200 | 159.55 | 40 | 252.07 | 260.8 | 0 | 0 | 0 | 0 | – |
| ramp-300 | 217.98 | 46 | 251.19 | 258.92 | 0 | 0 | 0 | 0 | – |
| hold-300 | 236.68 | 84 | 251.42 | 261.68 | 0 | 0 | 0 | 0 | – |
| ramp-500 | 344.58 | 61 | 246.81 | 252.85 | 0 | 0 | 0 | 0 | – |
| hold-500 | 381.83 | 70 | 247.81 | 253.18 | 0 | 0 | 0 | 0 | – |
| ramp-down | 35.63 | 30 | 245.65 | 250.96 | 0 | 0 | 0 | 0 | – |

## Per minute (UTC)

| minute (UTC) | step | req/s | ConcurrentExecutions max | Lambda Duration p95 (ms) | API Latency p95 (ms) | 4xx | 5xx | Lambda Errors | Lambda Throttles | DynamoDB throttles |
|---|---|---|---|---|---|---|---|---|---|---|
| 10:00 | – | – | – | – | – | – | – | – | – | – |
| 10:01 | – | – | – | – | – | – | – | – | – | – |
| 10:02 | – | – | – | – | – | – | – | – | – | – |
| 10:03 | – | – | – | – | – | – | – | – | – | – |
| 10:04 | – | – | – | – | – | – | – | – | – | – |
| 10:05 | ramp-100 | 2.83 | 5 | 290.31 | 297.31 | 0 | 0 | 0 | 0 | – |
| 10:06 | ramp-100 | 33.85 | 17 | 270.08 | 282.73 | 0 | 0 | 0 | 0 | – |
| 10:07 | ramp-100 | 70.8 | 13 | 256.98 | 266.08 | 0 | 0 | 0 | 0 | – |
| 10:08 | nfr4 | 79.45 | 16 | 255.89 | 265.34 | 0 | 0 | 0 | 0 | – |
| 10:09 | nfr4 | 79.47 | 18 | 261.82 | 270.36 | 0 | 0 | 0 | 0 | – |
| 10:10 | nfr4 | 79.53 | 25 | 250.47 | 259.77 | 0 | 0 | 0 | 0 | – |
| 10:11 | nfr4 | 79.42 | 15 | 253.07 | 262.34 | 0 | 0 | 0 | 0 | – |
| 10:12 | nfr4 | 80.3 | 14 | 250.44 | 259.1 | 0 | 0 | 0 | 0 | – |
| 10:13 | nfr4 | 85.03 | 16 | 250.33 | 257 | 0 | 0 | 0 | 0 | – |
| 10:14 | ramp-200 | 143.2 | 21 | 247.34 | 253.16 | 0 | 0 | 0 | 0 | – |
| 10:15 | hold-200 | 158.6 | 29 | 248.32 | 256.69 | 0 | 0 | 0 | 0 | – |
| 10:16 | hold-200 | 159.08 | 25 | 247 | 251.72 | 0 | 0 | 0 | 0 | – |
| 10:17 | hold-200 | 160.97 | 40 | 252.07 | 260.8 | 0 | 0 | 0 | 0 | – |
| 10:18 | ramp-300 | 217.98 | 46 | 251.19 | 258.92 | 0 | 0 | 0 | 0 | – |
| 10:19 | hold-300 | 232.9 | 41 | 251.42 | 261.68 | 0 | 0 | 0 | 0 | – |
| 10:20 | hold-300 | 234.52 | 84 | 247.37 | 254.42 | 0 | 0 | 0 | 0 | – |
| 10:21 | hold-300 | 242.63 | 42 | 240.96 | 246.45 | 0 | 0 | 0 | 0 | – |
| 10:22 | ramp-500 | 306.02 | 61 | 246.81 | 252.85 | 0 | 0 | 0 | 0 | – |
| 10:23 | ramp-500 | 383.15 | 42 | 245.3 | 249.94 | 0 | 0 | 0 | 0 | – |
| 10:24 | hold-500 | 398.2 | 70 | 247.81 | 253.18 | 0 | 0 | 0 | 0 | – |
| 10:25 | hold-500 | 397.58 | 48 | 247.48 | 251.88 | 0 | 0 | 0 | 0 | – |
| 10:26 | hold-500 | 349.7 | 44 | 247.6 | 252.97 | 0 | 0 | 0 | 0 | – |
| 10:27 | ramp-down | 35.63 | 30 | 245.65 | 250.96 | 0 | 0 | 0 | 0 | – |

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
- Max per-minute Lambda Duration p95 (ms): 290.31
- Max init duration (ms): 150.34

