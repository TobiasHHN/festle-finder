---
id: 012
spec: ./spec.md
---

# 012 – Plan

## Approach
Everything lives in `loadtest/` and runs from a laptop. No Terraform, backend or frontend change.

1. **Seed** (`loadtest/seed/seed.mjs`, Node 22, built-in modules only): it creates 240 events titled `LT-0001` … `LT-0240` through `POST /events`, using an ID token from `LOADTEST_ID_TOKEN`. To be idempotent, it pages `GET /me/events` first and skips titles that already exist. The events sit on a jittered grid around Heilbronn (49.14, 9.22), where our university is, out to about 40 km, so a 25 km search covers several geohash-4 cells (ADR-004, AP-1). Dates are spread over the next 60 days, with all 6 types.
2. **Scenarios** (k6 ≥ 1.0): `loadtest/k6/stress.js` and `loadtest/k6/spike.js` import their `options` from `loadtest/k6/config.js`. That file is a plain ES module with no `k6/*` imports, so `node --test` can check it offline. The shared request logic (search, then details of one returned id, then think time) is in `loadtest/k6/flow.js`.
3. **Runner** (`loadtest/run.sh <stress|spike>`, bash): it sources `scripts/deploy/lib.sh` (`validate_stage`, `preflight`, `tf_init`, `tf_out`), refuses `prod`, and reads `api_url` from the stage's Terraform outputs. It runs the preflight checks (AC-7 idle check, AC-11 quota), runs k6 with `--summary-export` and the web dashboard export, and writes `run.json` (stage, scenario, start/end UTC, k6 version, concurrency limit, k6 exit code) to the results folder.
4. **Collect** (`loadtest/collect.sh <results-dir> [--from --to]`, bash + `aws` + `jq`): it reads the window from `run.json` and widens it by 5 min on each side. It then calls `cloudwatch get-metric-data` (one call, all queries from `loadtest/collect/queries.json` filled in with jq), `describe-alarms --alarm-name-prefix` plus `describe-alarm-history`, and Logs Insights `start-query`/`get-query-results` on the `REPORT` lines. The result is `metrics.json`, `coldstarts.json`, `alarms.json` and `summary.md`. The explicit `--from/--to` form covers the scale-to-zero window (AC-14).
5. **Names**: the Lambda function name is `partyfinder-<stage>-api`, the same rule as `local.name_prefix` (`infra/providers.tf:2`). The HTTP API id is the host prefix of `api_url`. The table comes from the `table_name` output. We add no new outputs, so infra stays untouched.

## Affected components
- [ ] `infra/` – none
- [ ] `backend/` – none
- [ ] `frontend/` – none
- [x] `loadtest/` – seed, k6 scripts, runner, collect, offline tests, README, results
- [x] `Makefile` – 4 targets: `loadtest-seed`, `loadtest-stress`, `loadtest-spike`, `loadtest-collect`
- [x] `scripts/tests/` – `test_loadtest.sh` (stubbed `aws`/`terraform`/`k6`) plus a call to the Node tests in `loadtest/test/`, so `make test-scripts` covers them

## Layout
```
loadtest/
  README.md                 prerequisites (k6 >= 1.0, node 22, aws, jq, terraform), one-time setup, commands, request budget, reading results
  run.sh                    stress|spike runner (preflight, k6, run.json)
  collect.sh                CloudWatch + Logs Insights -> metrics.json, coldstarts.json, alarms.json, summary.md
  collect/queries.json      metric queries template (namespaces, metrics, stats, dims)
  collect/coldstarts.logsql Logs Insights query
  collect/summarize.jq      per-step table from metrics.json + run.json step boundaries
  seed/seed.mjs             idempotent seed via POST /events
  seed/events.mjs           pure generator of the 240 events (deterministic)
  k6/config.js              scenario options + step table + estimateRequests() (pure)
  k6/flow.js                search -> details -> think time, checks
  k6/stress.js, k6/spike.js k6 entry points
  test/*.test.mjs           node --test: config, generator, seed (stubbed fetch)
  results/<YYYY-MM-DD>-<scenario>[-<HHMM>]/   committed evidence (suffix only if the folder exists)
```

## Scenario settings (numbers the ACs leave to the plan)
| Scenario | Executor | Steps | Notes |
|---|---|---|---|
| stress | `ramping-vus` | 0→100 in 2 min, **hold 100 for 6 min (tag `step=nfr4`)**, →200 in 1 min, hold 3 min, →300 in 1 min, hold 3 min, →500 in 2 min, hold 3 min, →0 in 1 min | ~22 min. Thresholds on `{step:nfr4}` only (AC-6). Each step is tagged by elapsed time in `flow.js`, using the step table from `config.js` |
| spike | `ramping-arrival-rate` | 0→300 it/s in 10 s, hold 3 min, →0 in 10 s; `preAllocatedVUs` 300, `maxVUs` 1000 | 1 iteration = 1 `GET /events`, plus a `GET /events/{id}` on every 2nd iteration (ids from `setup()`). No latency threshold; `http_req_failed` is reported |

- Search parameters rotate through a fixed list: radius 5/10/25/50 km, with or without `type`, date windows "next 7 days" and "next 60 days", `limit` 20 or 50.
- Think time is a uniform 1–3 s (stress only).
- **Request budget (AC-16):** `estimateRequests()` gives about 2 req per 3 s per VU for stress, so about 180k, and about 81k for spike (300 × 180 s × 1.5). A full pair is about 260k, well under 1M. At roughly $1.30 per million HTTP API requests in eu-central-1 plus Lambda, that's under $1. The offline test asserts the estimate is ≤ 1M.
- **Expected concurrency:** 500 VUs give about 330 req/s; at a warm p95 of about 100 ms that is about 35–50 concurrent environments. The spike adds cold starts of 1–3 s, which can briefly push past 300 environments. `run.sh` warns if the account limit is below 100 (AC-11). Below about 400, spike throttles are possible. If that happens, we document it as the found limit (open question in spec).

## IaC changes
None. `dev-loadtest` is deployed by a human with `make deploy STAGE=dev-loadtest ENABLE_ALARMS=true` (rule 5). Nothing billed per hour is added.

## API / handler changes
None. The test uses `GET /events` (`items`, `nextCursor`), `GET /events/{id}`, `POST /events` and `GET /me/events` (seed idempotency).

## Frontend changes
None. The human copies the creator's ID token from the browser after signing in to the `dev-loadtest` web app. The exact steps (DevTools storage key) go in `loadtest/README.md`.

## Security & IAM (least privilege)
No new principal or policy. The scripts use the human's short-lived credentials (`aws login`):

| Principal | Actions | Resources |
|---|---|---|
| Human engineer (existing access) | `cloudwatch:GetMetricData`, `cloudwatch:DescribeAlarms`, `cloudwatch:DescribeAlarmHistory`, `logs:StartQuery`, `logs:GetQueryResults`, `lambda:GetAccountSettings` | read only; Lambda log group of the stage |
| Lambda role | unchanged | unchanged |

- `LOADTEST_ID_TOKEN` is read from the environment only. It is never logged, never written to `run.json` or results, and is sent only in the `Authorization` header to the stage's own `api_url`.
- `run.sh`, `collect.sh` and `seed.mjs` refuse `prod` and anything that isn't `dev-[a-z]+` (AC-2).
- Before writing, the results folder is checked for image extensions, `eyJ` (JWT) prefixes, `@` e-mail patterns and 12-digit account ids (AC-10). If any is found, the run fails and the suspicious file is not saved.
- Only public routes are under load. Cognito is never called by the scripts.

## Observability
- **Logs:** no change. Cold starts come from the Lambda platform `REPORT` lines (text format, discovered automatically as `@type`, `@initDuration`, `@duration`, `@maxMemoryUsed`):
  `filter @type = "REPORT" | stats count(@initDuration) as coldStarts, min(@initDuration), avg(@initDuration), max(@initDuration), pct(@duration, 95) by ispresent(@initDuration)`
- **Metrics:** built-in only (table in spec AC-8). Resolution 60 s. Lambda `Duration` p50/p95/p99 via `ExtendedStatistics`.
- **Alarms:** none added. The 4 alarms of 010 are on (`ENABLE_ALARMS=true`). Their state changes during the run are collected as Monitoring evidence. AC-15 recommends a `lambda-duration-p95` threshold; changing it stays with 010.

## Test strategy
| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Offline: layout check (files exist, Make targets present in `make help`) in `scripts/tests/test_loadtest.sh` | `make test-scripts` |
| AC-2 | Offline: `run.sh`, `collect.sh` and `seed.mjs` with `STAGE=prod` / `dev-Bad` / `foo` exit non-zero and the stub log shows no `k6`/`aws cloudwatch`/`fetch` call; `api_url` read via stubbed `terraform output` | `make test-scripts` |
| AC-3 | Offline: `loadtest/test/seed.test.mjs` with stubbed `fetch` (first run: 240 POSTs; second run with existing titles: 0 POSTs; token absent from stdout/stderr); `events.test.mjs` checks the generator (240 events, valid per `validate.go` limits, ≥ 4 geohash-4 cells within 25 km, dates within 60 days, all 6 types). Live: human runs `make loadtest-seed` twice on `dev-loadtest` | `make test-scripts`; live: `make loadtest-seed STAGE=dev-loadtest` |
| AC-4 | Offline: the whole offline suite; `k6 inspect` on both scripts when `k6` is on PATH, otherwise `config.test.mjs` only (skip logged) | `make test-scripts` |
| AC-5 | Offline: `config.test.mjs` asserts stress steps (first hold = 100 VUs ≥ 5 min, tagged `nfr4`; peak ≥ 500; each later hold ≥ 1 min) and that `flow.js` calls search then details | `make test-scripts` |
| AC-6 | Offline: `config.test.mjs` asserts thresholds `http_req_failed{step:nfr4}: rate==0` and `http_req_duration{step:nfr4,name:search}: p(95)<500`, and no thresholds on other steps. Live: run exits non-zero when broken (k6 behavior) | `make test-scripts`; live: `make loadtest-stress` |
| AC-7 | Offline: `test_loadtest.sh` with stubbed `aws cloudwatch get-metric-data` returning Invocations > 0 → spike refuses; `FORCE=1` → proceeds; `config.test.mjs` asserts 0→≥200 it/s in ≤ 10 s, hold ≥ 2 min, no latency threshold | `make test-scripts` |
| AC-8 | Offline: `collect.sh` against a stubbed `aws` that returns canned JSON; assert the request covers all metrics/stats of the spec table, the window is ±5 min, and `metrics.json`/`summary.md` are written. Live: human runs collect after each run | `make test-scripts`; live: `make loadtest-collect DIR=…` |
| AC-9 | Offline: canned Logs Insights result → `coldstarts.json` and summary lines (count, min/avg/max init, cold vs warm p95). Live: values present in the committed summary | as AC-8 |
| AC-10 | Offline: runner with stubbed `k6` asserts `--summary-export` and `K6_WEB_DASHBOARD_EXPORT` paths in the results dir; secret/image scan rejects a planted `eyJ…` file and `.png` | `make test-scripts` |
| AC-11 | Offline: stubbed `aws lambda get-account-settings` with limit 10 → warning printed, run continues, limit in `run.json` | `make test-scripts` |
| AC-12 | Live (human): `make loadtest-stress STAGE=dev-loadtest` exits 0; results folder committed | manual, `dev-loadtest` |
| AC-13 | Live (human) + review: `summary.md` of the stress and spike folders has the per-step table (from `summarize.jq`, offline-tested with canned data) and the "highest passing step" line | `reviewer` reads committed results |
| AC-14 | Live (human): `make loadtest-collect DIR=… FROM=<end+30m> TO=<end+60m>`; summary shows no `ConcurrentExecutions`/`Invocations` datapoints | manual |
| AC-15 | Review: summary has a "Recommended 010 threshold" section; 010 spec's open question links to it (doc edit by `scribe`) | `reviewer` |
| AC-16 | Offline: `config.test.mjs` asserts `estimateRequests(stress)+estimateRequests(spike) ≤ 1_000_000`; `loadtest/README.md` states the numbers | `make test-scripts` |

## Order of work (input for `/spec-tasks`)
1. `k6/config.js` + `config.test.mjs` (pure, no AWS) → 2. `seed/events.mjs` + `seed.mjs` + tests → 3. `k6/flow.js`, `stress.js`, `spike.js` → 4. `run.sh` + stubs/tests → 5. `collect.sh` + queries + jq + tests → 6. Makefile targets, `loadtest/README.md` → 7. live runs by the human (deploy `dev-loadtest`, approve creator, seed, stress, spike, collect ×3) → 8. `scribe`: README "Scalability & Load Testing", Monitoring/IaC notes, 010 link.
Steps 1, 2 and 5 touch disjoint files and can run in parallel.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Account Lambda concurrency quota is low (new account, e.g. 10) | Medium | Stress beyond ~100 VUs throttles; spike fails | AC-11 preflight warns; request a quota increase days before (takes time) or document throttles as the limit (spec open question) |
| Lambda environments survive the 15 min idle wait, so spike shows few cold starts | Medium | Weaker cold-start evidence | Report the measured count honestly; optionally wait 30+ min; never force recycling by changing the function (that would be a deploy) |
| Laptop or home uplink becomes the bottleneck at 500 VUs / 300 it/s | Low–Med | Client-side latency inflates p95 | k6 reports `http_req_blocked`/`connecting` and dropped iterations; README notes the machine and network; lower the peak if `dropped_iterations` > 0 |
| ID token expires (1 h) during seeding | Low | Seed stops halfway | Seed is idempotent; rerun with a fresh token |
| `@initDuration` not discovered for container-image Lambdas with the Web Adapter | Low | AC-9 empty | Verify the query in the Logs Insights console on the first live run (T-11); a string `parse` fallback was dropped in T-17 because it breaks min/avg/max. If `@initDuration` is missing, add a numeric parse then |
| Alarms on `dev-loadtest` e-mail the team during tests | High (intended) | Noise | `ALERT_EMAIL` optional; README says alarms are expected and are Monitoring evidence |
| Search caps (005 AC-13) return few items for a 50 km radius | Low | Unrealistic load | Generator spreads events so 25/50 km searches hit 20+ items; `events.test.mjs` asserts it |

## ADRs needed
- None. k6 is a local dev tool. No new AWS service, IAM permission or hourly resource is added. The token-from-browser seeding is recorded in spec 012 ("Changes after approval").
