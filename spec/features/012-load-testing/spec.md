---
id: 012
title: Load testing – k6 stress and spike tests on the public search, scaling evidence from CloudWatch
owner: Philipp Storz
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-12-18
---

# 012 – Load testing – k6 stress and spike tests on the public search, scaling evidence from CloudWatch

## Problem / Goal
NFR-4 requires "≥ 100 concurrent users on event search without errors", and the README must show how the system reacts to varying load: scaling actions and user experience (response times). Nothing measures this yet. Cold-start time for the container Lambda is only estimated (ARCHITECTURE §3.1: ≈ 1–3 s, "measured in feature 012"), the 005 latency target (p95 < 500 ms) is unverified, and 010 leaves the Duration p95 alarm threshold (3000 ms) open until the load test. This feature adds reproducible [k6](https://k6.io) tests in `loadtest/` against a dedicated `dev-loadtest` stage (a normal dev stage with alarms switched on), a script that pulls the matching CloudWatch metrics and cold-start numbers, and committed results. Outcome: one command runs a test, one command collects the evidence, and the README section "Scalability & Load Testing" is filled from those results.

## User stories
- As the **team**, I want a repeatable load test on the public search and details routes, so that we can prove NFR-4 and show elastic scaling in the README.
- As an **engineer**, I want the CloudWatch metrics of the test window (Lambda concurrency, duration, throttles, cold starts, API errors, DynamoDB throttles) saved next to the k6 results, so that scaling actions are documented without screenshots or console clicking.
- As the **owner of 010**, I want measured Duration p95 values under load and after a cold start, so that the alarm threshold is based on data.

## Decisions (agreed with the owner, 2026-12-18)
| Topic | Decision | Why |
|---|---|---|
| Tool | k6 (JS scripts, local run from a laptop), built-in web dashboard export for the HTML report | Thresholds give pass/fail for NFR-4. No Grafana, no k6 Cloud: no extra service, no data leaves the team's machines |
| Target | Stage `dev-loadtest`: a normal `dev-<name>` stage deployed with `ENABLE_ALARMS=true`. No code or Terraform change for it; all names derive from `var.stage`, so it does not collide with other dev stages. Never `prod` | ROADMAP Phase 4. Lambda (512 MB, arm64), HTTP API and DynamoDB on-demand are configured identically on every stage. The only prod-only settings (`force_destroy` off, no `localhost` CORS/callbacks, Cognito deletion protection, DynamoDB PITR, `infra/main.tf`) don't affect request performance, so the results hold for prod. `dev-loadtest` stays destroyable |
| Routes | Public `GET /events` and `GET /events/{id}` only. No Cognito sign-in during the test | NFR-4 names the search. Cognito has hard rate limits and is not part of what we scale |
| Test data | Seeded through the API (`POST /events`) by a creator test account on `dev-loadtest`, like the local seed of 018 | Exercises the real write path, no new IAM, no duplicate item format outside the backend |
| Scenarios | **Stress** (stepwise ramp, first step = NFR-4 check at 100 VUs, then beyond) and **spike** (from a scaled-to-zero API) | Stress shows elasticity and headroom, spike shows cold starts and scale-out |
| Thresholds | NFR-4 step: error rate 0 %, `GET /events` p95 < 500 ms | NFR-4 and the 005 performance target |
| Out of this spec | CloudWatch dashboard, X-Ray tracing | Separate change, would touch 010 (owned by Tobias Kuder) |

## Acceptance criteria
"Offline" means the check runs without AWS credentials and without network (stubbed `aws` CLI / `fetch`, like `make test-scripts`). "Live" ACs need a deployed `dev-loadtest` stage and are run by a human (CLAUDE.md rule 5); agents only run offline checks.

**Scripts and safety**
- **AC-1** (layout): Given the repo, then `loadtest/` contains the k6 scripts for the two scenarios (AC-5, AC-6), the seed script (AC-3), the collect script (AC-8), a `README.md` (prerequisites, one-time setup, commands, how to read results) and a `results/` folder. Make targets wrap them (names fixed in the plan), and `make help` lists them.
- **AC-2** (stage guard): Given `STAGE=prod` or a stage that is not `dev-<name>`, when any load-test, seed or collect target is run, then it exits non-zero before sending a request, with a message naming the allowed stages. The API base URL is read from the Terraform outputs of the given stage, never typed by hand or committed.
- **AC-3** (seed through the API, idempotent): Given `dev-loadtest` and an ID token of the creator test account in an environment variable (copied by the human from a browser sign-in to the `dev-loadtest` web app; the Cognito clients allow only the Hosted UI code flow, and this feature adds no password auth flow), when the seed target runs, then it creates a fixed set of published events through `POST /events` (count and spread fixed in the plan: at least 200 events spread over several geohash-4 cells around one center, with dates in the next 60 days), and prints how many were created and how many already existed. A second run creates nothing new. It never prints or writes tokens or passwords. Offline: with a stubbed `fetch`, a second run sends no `POST /events`.
- **AC-4** (offline checks): Given the repo without AWS credentials, when the offline load-test checks run (part of `make check` or `make test-scripts`, decided in the plan), then they pass: `k6 inspect` succeeds on both scenario scripts (or a pure-JS check of their `options` where k6 is missing, decided in the plan), and the seed and collect scripts' tests pass with stubbed `fetch` / `aws`.

**Scenarios**
- **AC-5** (stress scenario, NFR-4): Given a seeded `dev-loadtest`, when the stress scenario runs, then k6 drives a stepwise ramp of virtual users. Each VU repeats: `GET /events` with a search around the seed center (radius and filters varied from a fixed list), then `GET /events/{id}` for one id from that response, then a think time of 1–3 s. The first step ramps to **100 VUs and holds them for at least 5 minutes** (tagged as the NFR-4 step). Later steps go beyond, up to at least 500 VUs (exact steps in the plan), each held long enough for one full CloudWatch period (≥ 1 min).
- **AC-6** (k6 thresholds): Given the stress scenario, then k6 enforces on the NFR-4 step: `http_req_failed` rate == 0 and `http_req_duration` p95 < 500 ms for `GET /events`. A run that breaks either threshold exits non-zero. Later steps record latency and errors but do not fail the run (they find the limit). Checks verify status `200` and a JSON body with an `items` array (search, CONVENTIONS §2) or an `id` (details).
- **AC-7** (spike scenario): Given `dev-loadtest` with no API requests for at least 15 minutes (the script checks the last `Invocations` datapoint in CloudWatch and refuses to start otherwise, unless `FORCE=1`), when the spike scenario runs, then the arrival rate jumps from 0 to a high fixed rate within 10 s (rate fixed in the plan, at least 200 requests/s), holds for at least 2 minutes and drops to 0. It records errors and latency but enforces no latency threshold (cold starts are expected); the error rate is reported.

**Evidence**
- **AC-8** (collect CloudWatch metrics): Given a finished run with its start and end time, when the collect target runs, then it writes to `loadtest/results/<YYYY-MM-DD>-<scenario>/` the following, at 1-minute resolution over the run window (with 5 min before and after), as JSON plus a short Markdown summary:
  | Source | Metrics / statistic |
  |---|---|
  | `AWS/Lambda` (function) | `Invocations` Sum, `ConcurrentExecutions` Max, `Duration` p50/p95/p99/Max, `Errors` Sum, `Throttles` Sum |
  | `AWS/ApiGateway` (API, `$default`) | `Count` Sum, `Latency` p95, `IntegrationLatency` p95, `4xx` Sum, `5xx` Sum |
  | `AWS/DynamoDB` (table, GSI1) | `ConsumedReadCapacityUnits` Sum, `ThrottledRequests` Sum, `SuccessfulRequestLatency` Average (`Query`, `GetItem`) |
  | CloudWatch alarms (010) | state changes of the `partyfinder-dev-loadtest-*` alarms in the window |
  It uses read-only calls only (`cloudwatch:GetMetricData`, `cloudwatch:DescribeAlarmHistory`, `logs:StartQuery`/`GetQueryResults`) with the human's short-lived credentials. No new IAM role or Terraform resource.
- **AC-9** (cold starts): Given the run window, when the collect target runs, then a CloudWatch Logs Insights query on the Lambda log group over the `REPORT` lines reports: number of cold starts (lines with `@initDuration`), min/avg/max `@initDuration`, and p95 `@duration` for cold vs. warm invocations, and writes them into the summary of AC-8.
- **AC-10** (k6 results saved): Given a run, then its k6 end-of-test summary (`--summary-export` JSON) and the k6 web dashboard HTML report are saved in the same results folder as AC-8. The folder has no image files (CLAUDE.md §7), no tokens, no e-mail addresses and no account IDs beyond what the API URL contains.
- **AC-11** (preflight on concurrency quota): Given a load-test target is started, then it first reads the account's Lambda `ConcurrentExecutions` limit (`aws lambda get-account-settings`), prints it, writes it into the run's summary, and warns (does not fail) when it is below 100.

**Live run (human, `dev-loadtest`)**
- **AC-12** (NFR-4 passes): Given a seeded `dev-loadtest` with alarms enabled, when the stress scenario runs, then the NFR-4 step passes its k6 thresholds (AC-6): 0 failed requests and `GET /events` p95 < 500 ms at 100 concurrent users. The result folder of that run is committed.
- **AC-13** (scaling is documented): Given the committed results of one stress and one spike run, then the summaries show, per load step: requests/s, `ConcurrentExecutions` max, Lambda `Duration` p95, API `Latency` p95, error and throttle counts, and the number of cold starts. They also state the highest step that still met the NFR-4 thresholds and, if errors or throttles appeared, at which step and why (from the metrics).
- **AC-14** (scale to zero after the test): Given a finished run, when 30 minutes have passed without requests, then `ConcurrentExecutions` and `Invocations` show no datapoints for the function (collected by running the collect target over that window), as evidence for scale to zero. The summary states this.
- **AC-15** (010 threshold decided): Given the results, then the summary recommends a value for the `lambda-duration-p95` alarm of 010 (measured warm p95 under load and cold-start `@initDuration`, with the reasoning), and 010's open question links to it. Changing 010's threshold itself is up to 010's owner.
- **AC-16** (cost guard): Given the plan's scenario settings, then the total requests of one full stress plus one spike run are stated in `loadtest/README.md` and stay at or below 1,000,000 (≈ $1–2 for API Gateway and Lambda in eu-central-1). The account budget alert of 010 stays in place during tests.

## API contract
No new or changed routes. The test calls the existing public routes:

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| GET | `/events?lat=&lng=&radiusKm=&from=&to=&type=&limit=` | none (public) | 200 | 400, 500 |
| GET | `/events/{id}` | none (public) | 200 | 404, 500 |
| POST | `/events` | creator (seed only, AC-3) | 201 | 400, 401, 403 |

## Data model / access patterns
No new items or attributes. The test exercises AP-1 (`Query` on GSI1 per geohash-4 cell) and AP-2 (`GetItem` on `EVENT#<id>`). Seeding writes normal event items through the backend (004). No `Scan`.

## Infrastructure (contract for the plan)
| Where | New / changed | Notes |
|---|---|---|
| `loadtest/` | k6 scenario scripts, seed script (Node, built-in modules only, may reuse `scripts/local/lib`), collect script (bash + `aws` CLI + `jq`), `README.md`, `results/` | No Terraform change |
| `Makefile` | load-test, seed and collect targets with `STAGE=dev-<name>` | Stage guard as in 011 |
| Stage `dev-loadtest` | Deployed with the normal `make deploy STAGE=dev-loadtest ENABLE_ALARMS=true` by a human | `ALERT_EMAIL` optional; alarms fire during stress on purpose and are evidence for Monitoring |
| Accounts | One creator test account on the `dev-loadtest` User Pool (sign-up, then approved once by an admin through 008) | For seeding, the human signs in through the web app and passes the ID token via env var. No password or token in git |

## Non-functional
- **Security:** only public routes under load; the creator account is used once for seeding. No tokens, passwords or e-mails in logs or results. Collect uses read-only CloudWatch/Logs calls with short-lived credentials. No new IAM for the Lambda. Never against `prod` (AC-2).
- **Performance:** targets come from NFR-4 and 005 (p95 < 500 ms for search, 0 errors at 100 concurrent users). Beyond that, the test measures, it does not fix. Findings that need code or config changes (memory size, reserved concurrency, query caps) become their own specs.
- **Cost / scale-to-zero:** nothing billed per hour is added. A full run is ≤ 1M requests (AC-16). Logs Insights queries scan only the run window of one log group (cents). The stage can be removed after the tests by a human (rule 5).

## Out of scope
- CloudWatch dashboard and X-Ray tracing (separate change, touches 010).
- Load on Cognito sign-in, image upload (S3 presigned POST), the CloudFront website or the admin routes.
- Distributed load generation (k6 Cloud, several machines). One laptop is enough for the planned rates; if it is not, the plan says so.
- Changing the backend, Lambda memory or concurrency settings, or 010's alarm threshold (only recommended here).
- Running the tests on a schedule or in CI (there is no CI).

## Changes after approval
- 2026-12-18 (during planning): AC-3 seeds with an ID token copied from a browser sign-in instead of a scripted sign-in, because both Cognito app clients allow only the Hosted UI code flow and enabling `ALLOW_USER_PASSWORD_AUTH` would weaken auth on every stage. AC-6 checks the `items` array, matching CONVENTIONS §2 and the backend. No change in scope.

## Open questions
- [x] Is the account's Lambda concurrency quota 1,000 or a lower new-account value? If it is below the peak of the stress steps, do we request an increase or document the throttles as the found limit? (owner: Philipp Storz, check before the first live run)
  - 2026-12-18: the quota in eu-central-1 is 400 (all unreserved). Decision: keep 400, no increase. Stress (≈ 35–50 concurrent environments expected) stays far below it; throttles in the spike's cold-start phase, if any, are documented as the found limit in the spike `summary.md` and the README.
- [ ] Who approves the creator test account on `dev-loadtest` (needs an admin with MFA in that stage's Admin Pool)? (owner: Philipp Storz)
- [ ] Reviewer for this spec (second engineer). (owner: team, weekly sync)

## README impact
- [ ] Architecture – none.
- [x] Infrastructure as Code – load-test, seed and collect make targets; `dev-loadtest` stage (dev stage, alarms on).
- [ ] Security – none (public routes only; no new IAM).
- [x] Monitoring – which metrics and Logs Insights queries show scaling; which 010 alarms fired under load; recommended Duration p95 threshold.
- [ ] User Experience – none.
- [x] Scalability & Load Testing – scenarios, NFR-4 result, per-step table (rps, concurrency, p95, errors, cold starts), spike/cold-start numbers, scale-to-zero evidence, how to rerun.
- [x] Pricing – request counts and measured duration per request feed the load cost model of 013.
