---
id: 012
plan: ./plan.md
---

# 012 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs). Tasks marked `human` touch AWS (deploy, live load) and are run only by the human (CLAUDE.md rule 5).

**Parallel groups (disjoint files):**
- Wave 1: T-1, T-2 and T-6 can run in parallel.
- Wave 2: T-3 (after T-2), T-4 (after T-1) and T-7 (after T-6) can run in parallel.
- After that, in order: T-5 (after T-4), then T-8 (after T-3, T-5, T-7), then T-9.
- Live (human): T-10 → T-11 → T-12 → T-13.

Shared rules for every implementer task:
- Node 22, built-in modules only, tests with `node --test`.
- Bash in the style of `scripts/deploy/lib.sh`: reuse `validate_stage`, `preflight`, `tf_init`, `tf_out`, `log`, `die`, and pass `bash -n` and shellcheck.
- Offline tests use the stub pattern in `scripts/tests/helpers.sh` (`setup_stubs`, `stub_respond`, `assert_log_contains`).
- No real AWS call, no token or e-mail in output or results. Region `eu-central-1`.

- [x] **T-1** Scenario config as a pure module. `loadtest/k6/config.js`, an ES module with no `k6/*` imports, exports:
  - the stress step table: ramp 0→100 in 2 min, hold 100 for 6 min tagged `nfr4`, →200 (1 min), hold 3 min, →300 (1 min), hold 3 min, →500 (2 min), hold 3 min, →0 (1 min)
  - `stressOptions`: `ramping-vus`, with thresholds only on `{step:nfr4}`: `http_req_failed` `rate==0` and `http_req_duration{name:search}` `p(95)<500`
  - `spikeOptions`: `ramping-arrival-rate`, 0→300 it/s in 10 s, hold 3 min, →0 in 10 s, `preAllocatedVUs` 300, `maxVUs` 1000, no latency threshold
  - `stepAt(elapsedSec)`, which returns the step tag for a time into the stress run
  - the search parameter list: center Heilbronn 49.14, 9.22; radius 5/10/25/50; with or without `type`; date windows of 7 and 60 days; `limit` 20 or 50
  - `estimateRequests(scenario)`

  Tests assert every number above, that no thresholds exist outside `nfr4`, and that stress plus spike is ≤ 1,000,000 requests.
  - area: test
  - covers: AC-5, AC-6, AC-7, AC-16
  - agent: implementer
  - files: `loadtest/k6/config.js`, `loadtest/test/config.test.mjs`
- [x] **T-2** Deterministic event generator. `loadtest/seed/events.mjs` exports `buildLoadtestEvents(now)`, which returns 240 `POST /events` payloads:
  - titles `LT-0001`…`LT-0240`
  - a jittered grid around Heilbronn (49.14, 9.22) out to about 40 km, with a fixed seed
  - all 6 types
  - `startsAt` within the next 60 days
  - fields and limits as in `backend/internal/event/validate.go`

  Tests assert: 240 unique titles; all payloads pass the validate.go limits (title 1–100, address fields 1–100, etc.); at least 4 distinct geohash-4 cells within 25 km of the center (small geohash helper inside the test); at least 20 events within 25 km; all 6 types present.
  - area: test
  - covers: AC-3
  - agent: implementer
  - files: `loadtest/seed/events.mjs`, `loadtest/test/events.test.mjs`
- [x] **T-3** Idempotent seed script. `loadtest/seed/seed.mjs <apiUrl>`:
  - reads `LOADTEST_ID_TOKEN` (exits non-zero with a clear message if it is missing)
  - refuses unless the env `STAGE` matches `^dev-[a-z]+$`
  - pages `GET /me/events` to collect the existing `LT-*` titles, then sends `POST /events` only for missing ones (sequential with small concurrency, e.g. 5)
  - prints "created N, already existed M"
  - never prints the token or puts it in error messages
  - takes a `fetchImpl` parameter for tests

  Tests with a stubbed fetch: the first run makes 240 POSTs; a second run with all titles existing makes 0 POSTs; a partial existing set gives the right N/M; the token never appears in stdout or stderr or thrown messages; `STAGE=prod` exits before any fetch.
  - area: test
  - covers: AC-2, AC-3
  - agent: implementer
  - files: `loadtest/seed/seed.mjs`, `loadtest/test/seed.test.mjs`
- [x] **T-4** k6 entry points.
  - `loadtest/k6/flow.js`: one iteration does `GET /events` with a rotated parameter set (`name:search` tag, `step` tag from `stepAt`), checks for 200 and an `items` array, then `GET /events/{id}` for one returned id (`name:details` tag), checks for 200 and an `id`, then a 1–3 s uniform think time (stress only).
  - `loadtest/k6/stress.js` and `loadtest/k6/spike.js` import their options from `config.js` and the base URL from `__ENV.API_URL`.
  - The spike `setup()` fetches ids once; details run on every 2nd iteration, with no think time.
  - Check: `k6 inspect` succeeds on both scripts (k6 is installed on the human's machine; if it is missing in the agent env, report that).
  - area: test
  - covers: AC-5, AC-6, AC-7
  - agent: implementer
  - files: `loadtest/k6/flow.js`, `loadtest/k6/stress.js`, `loadtest/k6/spike.js`
- [x] **T-5** Runner. `loadtest/run.sh <stress|spike>` with `STAGE`:
  - `validate_stage`, then explicitly refuses `prod`
  - `preflight` for the tools `k6`, `aws`, `terraform`, `jq`
  - `tf_init` and `tf_out api_url` (fails if null: "API not deployed")
  - `aws lambda get-account-settings`: prints the concurrency limit and warns below 100 (AC-11)
  - spike only: `cloudwatch get-metric-data` `Invocations` for `partyfinder-<stage>-api` over the last 15 min; refuses if Sum > 0 unless `FORCE=1` (AC-7)
  - creates `loadtest/results/<YYYY-MM-DD>-<scenario>[-HHMM]/`
  - runs k6 with `--summary-export summary.json` and `K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=report.html`
  - writes `run.json` (stage, scenario, startUtc, endUtc, k6 version, concurrency limit, k6 exit code)
  - scans the folder for image extensions, `eyJ`, e-mail patterns and 12-digit numbers, and fails if any is found (AC-10)
  - exits with k6's exit code

  Add a `k6` stub to `scripts/tests/stubs/`. Tests in `scripts/tests/test_loadtest_run.sh` cover:
  - prod, bad stage names and a null `api_url` make no k6 call
  - limit 10 gives a warning but continues
  - the spike idle check refuses or forces
  - results paths and `run.json` keys
  - a planted `eyJ` file fails the run
  - k6 exit code 99 is passed through
  - area: test
  - covers: AC-2, AC-7, AC-10, AC-11
  - agent: implementer
  - files: `loadtest/run.sh`, `scripts/tests/stubs/k6`, `scripts/tests/test_loadtest_run.sh`
- [x] **T-6** Collect script.
  - `loadtest/collect.sh <results-dir> [FROM TO]`: same stage checks as T-5 (stage taken from `run.json`, `prod` refused). The window is `run.json` ±5 min, or explicit `FROM`/`TO` in ISO UTC for AC-14.
  - `loadtest/collect/queries.json`: the template with all metrics and stats from the spec AC-8 table, period 60 s. Dimensions: function `partyfinder-<stage>-api`, `ApiId` = host prefix of `api_url`, `Stage=$default`, `TableName` from `tf_out table_name`, plus a GSI1 query.
  - Calls in order: one `get-metric-data` (with paging), `describe-alarms --alarm-name-prefix partyfinder-<stage>-` plus `describe-alarm-history` per alarm in the window, and Logs Insights `start-query` with `loadtest/collect/coldstarts.logsql`, polling `get-query-results`. The query reads `@initDuration` (the string `parse` fallback was dropped in T-17).
  - Writes `metrics.json`, `alarms.json` and `coldstarts.json`.

  Tests in `scripts/tests/test_loadtest_collect.sh` with a stubbed `aws` returning canned JSON assert:
  - the request contains every metric and stat of AC-8
  - the window is ±5 min
  - explicit `FROM`/`TO` is honored
  - `prod` is refused
  - the three files are written
  - only read-only `aws` subcommands are called
  - area: test
  - covers: AC-2, AC-8, AC-9, AC-14
  - agent: implementer
  - files: `loadtest/collect.sh`, `loadtest/collect/queries.json`, `loadtest/collect/coldstarts.logsql`, `scripts/tests/test_loadtest_collect.sh`, `scripts/tests/fixtures/loadtest/*.json` (canned responses)
- [x] **T-7** Summary generation. `loadtest/collect/summarize.jq` is called at the end of `collect.sh` and writes `summary.md` from `run.json`, `metrics.json`, `coldstarts.json` and `alarms.json`. It contains:
  - a header with stage, scenario, window, k6 version and concurrency limit
  - a per-step table (stress steps from boundaries recorded in `run.json`, or one row per minute for spike): req/s, `ConcurrentExecutions` max, Lambda `Duration` p95, API `Latency` p95, 4xx/5xx/errors/throttles, DynamoDB throttles
  - cold starts: count, min/avg/max init, cold vs warm p95
  - alarm state changes
  - a "Highest step meeting NFR-4 thresholds" line
  - when there are no datapoints, a "No invocations in window (scaled to zero)" line (AC-14)
  - a placeholder section "Recommended 010 duration-p95 threshold" that the human fills after the live run

  Store the stress step boundaries in `run.json` (T-5 writes them from `config.js`; coordinate by passing them via k6 `--env` or computing them in `run.sh` from the same table). Tests use canned fixtures and assert table rows, the cold-start numbers and the scale-to-zero line.
  - area: test
  - covers: AC-9, AC-13, AC-14, AC-15
  - agent: implementer
  - files: `loadtest/collect/summarize.jq`, `loadtest/collect.sh` (call site only), `scripts/tests/test_loadtest_summary.sh`, `scripts/tests/fixtures/loadtest/*`
- [x] **T-8** Make targets and offline suite wiring.
  - Makefile targets with `## help`: `loadtest-seed` (STAGE, reads `api_url` via a small bash wrapper and calls `seed.mjs`), `loadtest-stress`, `loadtest-spike` (`FORCE` passed through) and `loadtest-collect` (`DIR`, optional `FROM`/`TO`).
  - `scripts/tests/test_loadtest_node.sh` runs `node --test loadtest/test/`, then `k6 inspect` on both scripts if a real k6 is on PATH; otherwise it logs a skip (AC-4).
  - Add an AC-1 layout assertion (files exist, the 4 targets appear in `make help`) and extend `scripts/tests/test_make.sh` for the new targets.
  - Check that `make test-scripts` is green.
  - area: test
  - covers: AC-1, AC-2, AC-4
  - agent: implementer
  - files: `Makefile`, `loadtest/seed/run-seed.sh`, `scripts/tests/test_loadtest_node.sh`, `scripts/tests/test_make.sh`
- [x] **T-9** `loadtest/README.md` and `loadtest/results/.gitkeep`. The README covers:
  - prerequisites (k6 ≥ 1.0, Node 22, aws, jq, terraform, `aws login`)
  - one-time setup: `make deploy STAGE=dev-loadtest ENABLE_ALARMS=true`; sign up the creator, approve it via the admin app (008); copy the ID token from the browser (exact DevTools steps and storage key, which `explorer` looks up in `frontend/src`); check the Lambda concurrency quota
  - commands
  - the request budget table from `estimateRequests` (about 180k stress, 81k spike, < $1), plus a note that alarms on `dev-loadtest` are expected
  - how to read `summary.md`
  - teardown is a human decision

  Done when every path and target named exists.
  - area: docs
  - covers: AC-1, AC-16
  - agent: scribe
  - files: `loadtest/README.md`, `loadtest/results/.gitkeep`
- [ ] **T-10** (human) Prepare `dev-loadtest`.
  - `aws lambda get-account-settings`: if the limit is below 400, decide between requesting a quota increase and documenting throttles (spec open question).
  - `make deploy STAGE=dev-loadtest ENABLE_ALARMS=true` (optionally with `ALERT_EMAIL`).
  - Sign up the creator test account and approve it with an admin of that stage.
  - area: infra
  - covers: AC-12 (precondition)
  - agent: human
  - files: none
- [ ] **T-11** (human) Live runs.
  - `make loadtest-seed STAGE=dev-loadtest` twice (the second run creates 0).
  - `make loadtest-stress STAGE=dev-loadtest`, then `make loadtest-collect DIR=…`.
  - Wait at least 15 min, then `make loadtest-spike` and collect.
  - 30 min after the last run, collect with `FROM`/`TO` for scale to zero.
  - Commit the results folders without images (check `git diff --cached --name-only`).
  - area: test
  - covers: AC-3, AC-12, AC-13, AC-14
  - agent: human
  - files: `loadtest/results/*/`
- [ ] **T-12** Fill in the analysis.
  - In the stress `summary.md`, write the "Recommended 010 duration-p95 threshold" section: warm p95 under load, cold-start init max, proposed value and reasoning.
  - In `spec/features/010-observability/spec.md`, link the open question on the p95 threshold to it. Don't change the threshold; tell Tobias.
  - area: docs
  - covers: AC-15
  - agent: scribe
  - files: `loadtest/results/<stress-run>/summary.md`, `spec/features/010-observability/spec.md`
- [ ] **T-13** Review the committed evidence (read-only): no images, `eyJ`, e-mails or account ids in `loadtest/results/`; per-step table and highest passing step present (AC-13); scale-to-zero line present (AC-14); NFR-4 thresholds passed in the stress `summary.json` (AC-12).
  - area: test
  - covers: AC-10, AC-12, AC-13, AC-14
  - agent: reviewer
  - files: none

### Follow-ups from the review (2026-12-18, before the live run)
- [x] **T-14** `collect.sh` with explicit `FROM`/`TO` must not overwrite the run's own evidence: write to `<dir>/window-<FROM>_<TO>/` (filesystem-safe timestamps), keep reading `run.json` from `<dir>`. Test that the run's `metrics.json`/`summary.md` stay unchanged. Update the AC-14 step in `loadtest/README.md`.
  - covers: AC-14
  - agent: implementer
  - files: `loadtest/collect.sh`, `scripts/tests/test_loadtest_collect.sh`, `loadtest/README.md`
- [x] **T-15** Results scan without false positives on the k6 HTML report: `report.html` is checked only for full JWTs and the exact `ACCOUNT_ID` (`grep -F`); e-mail and 12-digit rules apply to `*.json`/`*.md`. A scan failure must not hide k6's exit code (report both, exit non-zero). Tests: a report with `lodash@4.17.21.min.js` and `author@host.com` in a comment passes; the same in `summary.json` fails.
  - covers: AC-10
  - agent: implementer
  - files: `loadtest/run.sh`, `scripts/tests/test_loadtest_run.sh`
- [x] **T-16** Summary accuracy (AC-13): count `4xx` in "errors or throttles first appear" (reason "API Gateway throttling or client errors"); assign each 60 s datapoint to the step that covers most of its minute (or align step windows to whole minutes) and add a per-minute table for stress as well. Tests with fixtures where step boundaries fall mid-minute.
  - covers: AC-13
  - agent: implementer
  - files: `loadtest/collect/summarize.jq`, `scripts/tests/test_loadtest_summary.sh`, `scripts/tests/fixtures/loadtest/summary_*`
- [x] **T-17** Cold-start query: drop the string `parse` fallback from `coldstarts.logsql` (mixing a string with `@initDuration` in `coalesce` breaks min/avg/max) or make it numeric; verify the query in the Logs Insights console during T-11.
  - covers: AC-9
  - agent: implementer (+ human check in T-11)
  - files: `loadtest/collect/coldstarts.logsql`, `scripts/tests/test_loadtest_collect.sh` (if it asserts the query text)

## Coverage check
| AC | Tasks |
|---|---|
| AC-1 | T-8, T-9 |
| AC-2 | T-3, T-5, T-6, T-8 |
| AC-3 | T-2, T-3, T-11 |
| AC-4 | T-8 |
| AC-5 | T-1, T-4 |
| AC-6 | T-1, T-4 |
| AC-7 | T-1, T-4, T-5 |
| AC-8 | T-6 |
| AC-9 | T-6, T-7 |
| AC-10 | T-5, T-13 |
| AC-11 | T-5 |
| AC-12 | T-10, T-11, T-13 |
| AC-13 | T-7, T-11, T-13 |
| AC-14 | T-6, T-7, T-11, T-13 |
| AC-15 | T-7, T-12 |
| AC-16 | T-1, T-9 |

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 012`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update the README sections listed in the spec's "README impact" (Scalability & Load Testing, Monitoring, Infrastructure as Code, Pricing input)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set the spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
