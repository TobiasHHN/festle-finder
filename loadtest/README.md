# Load tests (feature 012)

k6 stress and spike tests against the public `GET /events` and `GET /events/{id}` routes on the dev stage `dev-loadtest`. The stage is a normal dev stage deployed with alarms on. The scripts never target `prod`. Each run writes a results folder under `loadtest/results/`. A collect step adds CloudWatch metrics, alarm history and cold-start numbers for the run window, and writes a Markdown summary. Spec: [spec/features/012-load-testing/spec.md](../spec/features/012-load-testing/spec.md). Plan: [plan.md](../spec/features/012-load-testing/plan.md). Tasks: [tasks.md](../spec/features/012-load-testing/tasks.md).

## Prerequisites

| Tool | Version | Used for |
|---|---|---|
| k6 | >= 1.0 | scenarios (`k6 run`) |
| Node.js | 22 | seed script (built-in modules only) and offline tests |
| AWS CLI | v2 | CloudWatch, Logs, Lambda, STS calls |
| jq | 1.6+ | JSON handling, `summarize.jq` |
| Terraform | as in `infra/` | reads `api_url`, `table_name` from the stage outputs |
| `aws login` | - | short-lived credentials, region `eu-central-1` |

Read-only AWS permissions used by the scripts (plan, "Security & IAM"):

| Call | Script | Access |
|---|---|---|
| `cloudwatch:GetMetricData` | `run.sh` (spike idle check), `collect.sh` | read |
| `cloudwatch:DescribeAlarms`, `cloudwatch:DescribeAlarmHistory` | `collect.sh` | read |
| `logs:StartQuery`, `logs:GetQueryResults` | `collect.sh` | read, log group `/aws/lambda/partyfinder-<stage>-api` |
| `lambda:GetAccountSettings` | `run.sh`, `collect.sh` | read |

The scripts also call `sts:GetCallerIdentity` and `terraform init`/`output`, which read the stage state from its backend. These are not in the plan table; they are needed by `scripts/deploy/lib.sh`.

No new IAM role, policy or Terraform resource is added.

## One-time setup (human only)

1. **Deploy the stage** (CLAUDE.md rule 5: the human runs this):

   ```bash
   make deploy STAGE=dev-loadtest ENABLE_ALARMS=true
   ```

   `ALERT_EMAIL=<address>` is optional. Alarm e-mails during the tests are expected (see [Alarms](#alarms-during-the-tests)).

2. **Check the Lambda concurrency quota.** Run the command below, or let `run.sh` print it:

   ```bash
   aws lambda get-account-settings --region eu-central-1 --query 'AccountLimit.ConcurrentExecutions'
   ```

   `run.sh` warns when the limit is below 100. If the limit is below about 400, spike throttles are possible. Then either request a quota increase early (it takes time), or run the test and document the throttles as the limit found (spec open question).

3. **Create the creator test account and approve it.**
   - Open the `dev-loadtest` web app and sign up through the sign-in page (Cognito Hosted UI).
   - In the app, request organizer status (the app calls `POST /organizer-requests`, see `frontend/src/api/client.ts:278-279`).
   - Sign in to the admin app of `dev-loadtest` (MFA) and open the organizer requests. Approve the request with the **Freigeben** button (`frontend/src/features/admin/RequestList.tsx:140`). Feature 008 describes the flow.

4. **Copy the ID token from the browser.** The token is only needed for the seed.
   - Sign in to the `dev-loadtest` web app as the creator and open the organizer's "My events" screen. This screen calls `GET /me/events` (`frontend/src/features/organizer/useMyEvents.ts`, `frontend/src/api/client.ts:284-290`).
   - Open DevTools (Chrome/Edge/Firefox: F12, Network tab). Type `me/events` in the filter.
   - Click the `me/events` request, open **Headers**, and find **Request Headers** → `authorization`. The value is `Bearer <token>`.
   - Copy only the part after `Bearer `.

   Where the token is (checked in `frontend/src`):
   - The ID token is **not** in browser storage. `frontend/src/features/auth/session.ts:3-4` says the id and access tokens live in memory only.
   - The only stored token is the refresh token, in **sessionStorage** under the key `partyradar.user.refresh` (`frontend/src/features/auth/session.ts:19`). It is not the value you need. Do not copy it.
   - The web app sends the ID token as `Authorization: Bearer <token>` (`frontend/src/api/client.ts:186`).
   - Alternative: the Network response of the Cognito token request (`POST <cognito domain>/oauth2/token`, `frontend/src/features/auth/pkce.ts:63`) contains the field `id_token`.

   Put the token only in the shell environment. Do not write it to a file, to git, or to the shell profile. Reading it without echoing it to the history:

   ```bash
   read -rs LOADTEST_ID_TOKEN; export LOADTEST_ID_TOKEN
   ```

   The token expires after about 1 hour. If the seed fails with an expired token, copy a fresh one and run the seed again. The seed is idempotent.

## Commands (in this order)

Run from the repository root. All targets take `STAGE=dev-loadtest` (other `dev-<name>` stages are allowed; `prod` is refused).

| # | Command | What it does | Expected result |
|---|---|---|---|
| 1 | `make loadtest-seed STAGE=dev-loadtest` (with `LOADTEST_ID_TOKEN` set) | Creates the 240 `LT-*` events through `POST /events` | `created 240, already existed 0` |
| 2 | same command again | Pages `GET /me/events`, sends only missing titles | `created 0, already existed 240` |
| 3 | `make loadtest-stress STAGE=dev-loadtest` | Runs the stress scenario, writes `loadtest/results/<date>-stress/` | k6 exit code 0 (NFR-4 passed) |
| 4 | `make loadtest-collect DIR=loadtest/results/<date>-stress` | Writes `metrics.json`, `alarms.json`, `coldstarts.json`, `summary.md` | three files plus summary |
| 5 | wait at least 15 min with no requests to the API | | |
| 6 | `make loadtest-spike STAGE=dev-loadtest` | Refuses if the Lambda had invocations in the last 15 min. `FORCE=1` runs anyway, and the spike then does not start from zero | `loadtest/results/<date>-spike/` |
| 7 | `make loadtest-collect DIR=loadtest/results/<date>-spike` | Collects the spike window (±5 min) | summary of the spike |
| 8 | wait 30 min after the spike ends, then `make loadtest-collect DIR=loadtest/results/<date>-spike FROM=<spike endUtc + 30 min> TO=<spike endUtc + 60 min>` | Scale-to-zero check (AC-14). `FROM`/`TO` are ISO UTC, e.g. `2026-12-18T11:00:00Z`; the window is used as given (no ±5 min). Output goes into `<DIR>/window-<FROM>_<TO>/` (e.g. `window-20261218T110000Z_20261218T113000Z`: ISO UTC without `-` and `:`), the step 7 files stay untouched | summary says "No invocations in window (scaled to zero)" |

`DIR` must contain a `run.json` (written by the runner). The stage is read from it. Step 8 uses the spike folder for that reason.

The FROM/TO collect writes `metrics.json`, `alarms.json`, `coldstarts.json` and `summary.md` into the subfolder `window-<FROM>_<TO>/` of the run folder. The files of the normal collect (step 7) are not touched. Running the same window again overwrites only that subfolder.

`run.sh` writes `run.json` with the stage, scenario, start and end (UTC), k6 version, the concurrency limit and the k6 exit code. For the stress scenario it also writes the step boundaries.

Offline checks (no AWS, no token):

```bash
make test-scripts                                                # bash tests, incl. the Node tests in loadtest/test/
k6 inspect -e API_URL=https://example.invalid loadtest/k6/stress.js  # k6 parses the script
k6 inspect -e API_URL=https://example.invalid loadtest/k6/spike.js
```

`k6 inspect` ignores the shell environment by default (`k6 run` does not), so `API_URL` is passed with `-e`.

## Scenarios

Source: `loadtest/k6/config.js` (pure module, tested by `loadtest/test/config.test.mjs`). Each iteration runs `GET /events` with a rotated parameter set, then `GET /events/{id}` for one returned id, then (stress only) a 1–3 s think time (`loadtest/k6/flow.js`).

### Stress (`ramping-vus`, total 22 min)

| Step | Duration | VUs at end of step | Thresholds |
|---|---|---|---|
| ramp-100 | 2 min | 100 | none |
| **nfr4** | **6 min** | **100** | **yes** (see below) |
| ramp-200 | 1 min | 200 | none |
| hold-200 | 3 min | 200 | none |
| ramp-300 | 1 min | 300 | none |
| hold-300 | 3 min | 300 | none |
| ramp-500 | 2 min | 500 | none |
| hold-500 | 3 min | 500 | none |
| ramp-down | 1 min | 0 | none |

Thresholds apply only to the `nfr4` step (tag `step=nfr4`):
- `http_req_failed{step:nfr4}`: rate == 0
- `http_req_duration{step:nfr4,name:search}`: p(95) < 500 ms

A breach makes k6 exit non-zero. The other steps are measured, not gated.

### Spike (`ramping-arrival-rate`, total 200 s)

| Stage | Duration | Rate |
|---|---|---|
| ramp up | 10 s | 0 → 300 it/s |
| hold | 180 s | 300 it/s |
| ramp down | 10 s | 300 → 0 it/s |

`preAllocatedVUs` 300, `maxVUs` 1000. One iteration is one `GET /events`, plus `GET /events/{id}` on every 2nd iteration. There is no latency threshold. Errors and latency are recorded.

## Request budget (AC-16)

Values from `estimateRequests()` in `loadtest/k6/config.js`, computed from the code:

| Scenario | Estimate | How it is computed |
|---|---|---|
| stress | 206,000 | sum over steps of (average VUs × step seconds × 2/3 requests per VU per second) |
| spike | 85,500 | (average rate × seconds) summed over stages = 57,000 iterations × 1.5 requests |
| **total** | **291,500** | limit 1,000,000 (asserted by `loadtest/test/config.test.mjs`) |

API Gateway HTTP API costs about $1.30 per million requests in eu-central-1, so 291,500 requests are about $0.38. Lambda is extra and depends on the measured Duration. The spec expects the full run around $1–2. Check the actual numbers from `summary.md` against the Pricing Calculator (feature 013) after the live run.

The budget alert of feature 010 stays on during the tests.

## Alarms during the tests

Alarms of the `dev-loadtest` stage (prefix `partyfinder-dev-loadtest-`) are expected to fire during the stress run. This is intended. The state changes are collected into `alarms.json` and shown in `summary.md` as Monitoring evidence. Do not disable the alarms to hide them.

## Results folder

Path: `loadtest/results/<YYYY-MM-DD>-<scenario>[-HHMM]/`. The `-HHMM` suffix is added only if a folder with the same date and scenario already exists.

| File | Written by | Content |
|---|---|---|
| `run.json` | `run.sh` | stage, scenario, startUtc, endUtc, k6Version, concurrencyLimit, k6ExitCode, steps (stress only) |
| `summary.json` | `run.sh` (k6 `--summary-export`) | k6 end-of-test summary, incl. the NFR-4 metrics |
| `report.html` | `run.sh` (k6 web dashboard export) | k6 HTML report |
| `metrics.json` | `collect.sh` | CloudWatch `GetMetricData` result (1-min periods, window ±5 min) |
| `alarms.json` | `collect.sh` | `partyfinder-<stage>-*` alarms and their state changes in the window |
| `coldstarts.json` | `collect.sh` | Logs Insights result (`loadtest/collect/coldstarts.logsql`) |
| `summary.md` | `collect.sh` via `loadtest/collect/summarize.jq` | the report described below |

`run.sh` scans the folder before it finishes (AC-10). It looks for image files (png, jpg, jpeg, gif, webp, ico, svg, bmp), JWTs (`eyJ…`), e-mail addresses and 12-digit numbers. A hit deletes the file, prints its name (never the content), and makes the run fail. The k6 exit code is not passed through in that case.

`collect.sh` does not run this scan. Before committing, check the folder yourself. Stage only explicit paths, never images, and check the staged list:

```bash
git add -- loadtest/results/<folder>
git diff --cached --name-only    # no *.png, *.jpg, … and no unexpected files
```

## Reading `summary.md`

Produced by `loadtest/collect/summarize.jq`. Sections, in order:

1. **Header:** stage, scenario, window (collect window), run start and end, k6 version, k6 exit code, and the Lambda concurrency limit (with a warning when it is below 100). If there are no invocations and no concurrency datapoints, the line "No invocations in window (scaled to zero)" appears.
2. **Per step** (stress: one row per k6 step; spike: one row per minute, UTC). Columns:

   | Column | Meaning |
   |---|---|
   | req/s | API Gateway `Count` sum divided by the row length in seconds |
   | ConcurrentExecutions max | maximum of the Lambda concurrent executions in the row |
   | Lambda Duration p95 | maximum of the per-minute p95 values (ms) |
   | API Latency p95 | maximum of the per-minute p95 values (ms) |
   | 4xx, 5xx | API Gateway error counts |
   | Lambda Errors, Lambda Throttles | Lambda counts |
   | DynamoDB throttles | `ThrottledRequests` of the Query (GSI1) and GetItem |

3. **Cold starts:** number of cold starts (`@initDuration` present), min/avg/max init duration (ms), p95 duration for cold and warm invocations, and the number of invocations in each group.
4. **Alarm state changes:** one line per state change in the window, or "none".
5. **NFR-4:** "Highest step meeting NFR-4 thresholds" (stress only). The verdict is computed from the k6 summary numbers (failed rate and search p95), not from k6's threshold flags. Then "Errors or throttles first appear in …", or "none".
6. **Recommended 010 duration-p95 threshold:** a placeholder until the human fills it after the live run (task T-12). It lists the measured inputs (warm p95, max per-minute Lambda Duration p95, max init duration).

## Known caveats

- **The laptop or the uplink can be the bottleneck.** Watch k6's `dropped_iterations` (spike, arrival rate) and `http_req_blocked` / `http_req_connecting` (stress). If the client is the limit, the latency numbers show the client, not the API. Lower the peak and document it.
- **Cold-start query:** the Logs Insights query (`loadtest/collect/coldstarts.logsql`) is verified only on the first live run. It has a fallback that parses `Init Duration:` from `@message`.
- **Spike cold starts depend on idle time.** Lambda environments may survive the 15 min wait, so the spike can show fewer cold starts than expected. Report the measured count.
- **Results are for `dev-loadtest` only.** The stage config matches prod for request performance (spec, Decisions), not for every setting.
- The tests use the human's credentials and the creator account. Do not run them against `prod` (CLAUDE.md rule 5).

## Teardown

Teardown is a human decision. There is no `make` target. The procedure is the raw `terraform destroy` for a dev stage, documented in [infra/README.md](../infra/README.md#teardown-human-only-dev-stages) ("Teardown (human only, dev stages)"):

```bash
cd infra
terraform destroy -var stage=dev-loadtest -var owner=<name>
```

Run it only after the init steps in `infra/README.md`. The `dev-*` site buckets use `force_destroy`, so destroy empties them.
