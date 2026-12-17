---
id: 018
plan: ./plan.md
---

# 018 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs). "Human" tasks need a person at the browser.

**Order / parallelism:**
- Start: **T-1, T-2, T-4 and T-5** touch disjoint files and can run in parallel. T-3 follows T-2 (same file).
- T-6 needs T-1 to T-5. T-8 needs T-6, T-9 needs T-8.
- T-10 needs T-6 and can run in parallel with T-8 and T-9. T-12 follows. The human tasks **T-7 and T-11 come last**.

**Rules for every implementer task:**
- Bash as in 017: `set -euo pipefail`, quoted variables, no `jq`, works in Git Bash and with macOS tools. Node scripts use only built-in modules.
- Every AWS call runs after `emu_env` and `emu_guard` from `scripts/emulator/lib.sh`. Real AWS is never contacted, and no `deploy` target is run.
- The emulator's certificate is verified with its `ca.pem`. Never use `NODE_TLS_REJECT_UNAUTHORIZED=0`, `--no-verify-ssl` or similar. Emulator telemetry stays off.
- Never commit or log credentials, tokens, passwords or `ca.pem`. No image files in the repo.
- `infra/modules` and the root `infra/*.tf` are not changed. Report a problem there instead of fixing it.
- Offline tests need no Docker and no network. **Needs Docker** means: may start the local emulator; stop it again if the task started it.
- Report only what was really run, with its output.

**Settings between the processes** (environment variables, fixed here so that tasks can run in parallel): `EMU_ENDPOINT`, `EMU_CA_FILE`, `EMU_CREDENTIALS_FILE`, `GATEWAY_URL`, `API_URL`, `IMAGE_BUCKET`, `AWS_REGION`, `APP_ORIGIN` (`http://localhost:8081`), `LOCAL_PROXY_PORT` (8082), `LOCAL_API_PORT` (8083).

## Building blocks

- [x] **T-1** Emulated API from the production module:
  - `infra/emulator-app/`: root that calls `./api` (the copied module), with local state, loopback endpoints and `allowed_account_ids = ["000000000000"]` as in `infra/emulator/`. Issuers are `https://127.0.0.1:<port>/<poolId>`. Output: gateway endpoint, which must be a loopback address. Zip with the `hashicorp/archive` provider, pinned in the lock file.
  - `override/lambda_override.tf`: replaces only the package attributes of `aws_lambda_function.api`.
  - `scripts/local/context/index.mjs`: returns `event.requestContext` as JSON with status 200 and the marker header `x-local-context: 1`.
  - `scripts/local/app-infra.sh`: functions that assemble `.emulator/app-<port>/` from `infra/modules/api`, root and override, and apply it. Sourced by `up.sh` (T-6).
  - `infra/emulator/outputs.tf` gets `admin_pool_client_id`; `scripts/emulator/up.sh` writes `ADMIN_POOL_CLIENT_ID` to `.emulator/env`. Update its offline test.
  - Offline test: the assembled copy equals `infra/modules/api`; the override touches no other resource or attribute.
  - Done when the offline tests pass and, on a running emulator, a public route returns the marker and `GET /me` without token returns 401. `bash scripts/emulator/test.sh` still passes. **Needs Docker.**
  - area: infra
  - covers: AC-3, AC-4
  - agent: implementer
  - files: infra/emulator-app/**, infra/emulator/outputs.tf, scripts/emulator/up.sh, scripts/local/app-infra.sh, scripts/local/context/index.mjs, scripts/tests/test_emulator_up.sh, scripts/tests/test_local_infra.sh
- [x] **T-2** Proxy, part 1: API calls (plan, "Proxy rules"):
  - Server on 127.0.0.1, `Host` check, refusal to start if `EMU_ENDPOINT`, `GATEWAY_URL` or `API_URL` is not loopback.
  - Gateway first (method, raw path, query, `Authorization`, `Origin`; no body), then our API only after a 200 with marker. Client's `x-amzn-request-context` always dropped, group text converted, CORS headers of the gateway added, `OPTIONS` answered by the gateway alone, 502 if gateway or API is unreachable.
  - The body is streamed to the API only after the gateway agreed. Logs: method, path without query, status.
  - Tests with fake gateway and fake API: 401 passed on without an API call, spoofed header on public and protected routes, gateway down, 200 without marker, one and several groups, foreign `Host`.
  - `scripts/tests/test_local_node.sh` runs `node --test` on `scripts/local/test/` as part of `make test-scripts`. `.gitattributes`: LF for `scripts/local/**`.
  - area: infra
  - covers: AC-4, AC-5, AC-6, AC-12
  - agent: implementer
  - files: scripts/local/proxy.mjs, scripts/local/test/proxy-api.test.mjs, scripts/tests/test_local_node.sh, .gitattributes
- [x] **T-3** Proxy, part 2: login, logout and images:
  - Cognito paths: remove `Origin`, `Referer`, `Sec-*`; replace the emulator address in `Location` and HTML; CORS only for `APP_ORIGIN`.
  - `/logout`: delete the `cognito` cookie, redirect only to the two allowed addresses, otherwise 400.
  - `POST /uploads`: in a 200 response replace only `url` with the proxy's `/_local/upload`. `POST /_local/upload` goes unchanged to the bucket.
  - `GET /images/*`: signed with `sigv4.mjs`. Other methods and paths that leave `images/` (also encoded) are rejected.
  - Tests with fake Cognito and S3 for each rule; `sigv4.mjs` against an example from the AWS documentation.
  - area: infra
  - covers: AC-7, AC-8, AC-10, AC-12
  - agent: implementer
  - files: scripts/local/proxy.mjs, scripts/local/sigv4.mjs, scripts/local/test/proxy-aws.test.mjs, scripts/local/test/sigv4.test.mjs
- [x] **T-4** Backend `LISTEN_HOST`:
  - Optional, default empty: address stays `:<PORT>`. With `127.0.0.1`: `127.0.0.1:<PORT>`. Comment in the config says that Lambda must not set it.
  - Tests for both cases; the backend gate from CLAUDE.md §8 passes.
  - area: backend
  - covers: AC-12, AC-13
  - agent: implementer
  - files: backend/internal/platform/config/config.go, config_test.go, backend/cmd/api/main.go, main_test.go
- [x] **T-5** Frontend `EXPO_PUBLIC_IMAGE_BASE_URL`:
  - `config.ts` offers `imageBaseUrl`: the new variable without trailing slash, else `https://<cloudfrontDomain>`, else null. `imageUrl`, `imageUrls` and their callers use it. `.env.example` describes it as local only.
  - Tests with and without the variable; existing image tests keep their expected URLs. `npm run typecheck` and `npm test` pass.
  - area: frontend
  - covers: AC-10, AC-13
  - agent: implementer
  - files: frontend/src/config.ts, config.test.ts, frontend/src/features/details/imageUrls.ts, EventDetailsScreen.tsx, frontend/src/features/organizer/EventImages.tsx, ImageList.tsx, their tests, frontend/.env.example

## Start and stop

- [x] **T-6** Start command without sample data:
  - `up.sh`, in the order of the plan ("Start order"): tools incl. Node, ports 8081 to 8083 free (message names the port), remember a running emulator, `emulator/up.sh`, guard, T-1 functions, Admin Pool MFA off, create or update the four users with random passwords, build the API to `.emulator/app-<port>/`.
  - `supervisor.mjs`: starts API (`LISTEN_HOST=127.0.0.1`), proxy and Expo web (`--localhost`, all `EXPO_PUBLIC_*` set explicitly, mocks off), waits until each is ready, prints app URL and logins. On Ctrl+C, a failed step or a crashed child it ends all process trees, then runs `emulator/down.sh` only if this run started the emulator. Emulator credentials go to API and proxy only.
  - `Makefile`: `local-up`, `local-test`.
  - Offline tests with dummy children: all ended on stop and on failure, a foreign emulator is kept, failing guard aborts, passwords are in no log file.
  - Done when a real start works from Git Bash and from PowerShell with make, and two fresh starts in a row sign in with the new client IDs (plan, R-2). Report the remaining processes after stopping. **Needs Docker.**
  - area: infra
  - covers: AC-1, AC-2, AC-8, AC-12
  - agent: implementer
  - files: scripts/local/up.sh, scripts/local/supervisor.mjs, scripts/local/test/supervisor.test.mjs, scripts/tests/test_local_up.sh, scripts/tests/test_make.sh, Makefile
## Sample data and end-to-end checks

- [x] **T-8** Sample data `seed.mjs`, started by the supervisor when the proxy is ready:
  - Signs in through the proxy's login page, creates profiles, requests and approves the organizer, leaves one request pending, uploads an image generated in memory and creates about 12 events (plan, "Sample data").
  - Finds existing data first; a second start adds nothing. If the seed fails, the start stops with the failing step.
  - Offline tests for event data (all six types, dates in the future, API limits) and for the "already exists" logic.
  - Done when a fresh start and a second start on the same emulator show the same number of events and requests. **Needs Docker.**
  - area: infra
  - covers: AC-2
  - agent: implementer
  - files: scripts/local/seed.mjs, scripts/local/lib/login.mjs, scripts/local/supervisor.mjs, scripts/local/test/seed.test.mjs
- [x] **T-9** End-to-end checks against the running local app:
  - `test.sh` fails with a clear message if the app is not running. The checks read the logins from a git-ignored file that only exists while the app runs.
  - Cases from the plan's test strategy: routes equal the module's route keys; 401 for missing, manipulated and other pool's token; spoofed header; CORS with own and foreign origin; login and logout of all roles; request, approve, create, edit, delete; image upload and read back; admin delete; ports not reachable on the network address; sample data.
  - The checks clean up the events they create.
  - Done when all checks pass twice in a row. **Needs Docker.**
  - area: test
  - covers: AC-2, AC-3, AC-4, AC-5, AC-6, AC-8, AC-9, AC-10, AC-11, AC-12
  - agent: implementer
  - files: scripts/local/test.sh, scripts/local/e2e/*.test.mjs, scripts/local/supervisor.mjs, .gitignore

## Documentation and review

- [x] **T-10** Docs: CLAUDE.md §8 (commands, ports, the differences from AWS listed in AC-14, "not a replacement for a dev stage"), `CONVENTIONS.md` changelog with the two new variables, pointer in `infra/README.md` that `infra/emulator-app/` is never deployed.
  - area: docs
  - covers: AC-14
  - agent: scribe
  - files: CLAUDE.md, spec/CONVENTIONS.md, infra/README.md
- [x] **T-12** Review: `make check` with everything stopped, offline tests, e2e run, `git diff` without changes in `infra/modules` and root `infra/*.tf`, no local tools referenced in `backend/` or `frontend/`, no secrets, no real AWS reachable.
  - area: test
  - covers: AC-1, AC-3, AC-5, AC-12, AC-13
  - agent: reviewer
  - files: –

- [x] **T-13** Follow-up from the review (T-12, no blockers):
  - Proxy: forward `Authorization` to the gateway only if it is a `Bearer` token, because the emulator can pick another service from a signed (`AWS4-HMAC-SHA256`) header.
  - Proxy: answer non-canonical API paths (`//`, `.` or `..` segments, also encoded; absolute-form URLs) with 400 before any call, so that gateway and API always judge the same path. Accept a context only if its method and path match the request.
  - `main.go`: separate the doc comments of `listenAddr` and `run`. `.env.example`: port 8082 in the example.
  - Offline tests for each proxy rule; `make local-test` still passes. **Needs Docker.**
  - Not done on purpose: a random marker value per start. With the rules above no other emulated service can be reached through the gateway call with a signature, and the marker never appeared outside our function.
  - area: infra
  - covers: AC-5, AC-12, AC-13
  - agent: implementer
  - files: scripts/local/proxy.mjs, scripts/local/test/proxy-api.test.mjs, scripts/local/e2e/*.test.mjs, backend/cmd/api/main.go, frontend/.env.example

## Manual checks (human, after all other tasks)

Decided on 2026-12-17: these come last instead of before T-8. If they find a problem, a follow-up task is added.

- [x] **T-7** Check of start, stop and Firefox (plan, R-1 and R-3). **Human**, about 10 minutes. Note the result below this task:
  - Press Ctrl+C in Git Bash and in PowerShell with make: are all processes gone, and does a second start work?
  - Firefox: open the app without a certificate warning, sign in and out as visitor, organizer and admin; after signing out the next login asks for the password again.
  - area: test
  - covers: AC-1, AC-7, AC-8
  - agent: human
  - files: –
- [x] **T-11** Click through the app with sample data. **Human**, in Firefox and one Chromium browser, about 20 minutes. Tick per browser:
  - [x] AC-7: without login, map, list, filters and event details show the sample data
  - [x] AC-8: sign in and out as visitor, organizer, admin; each sees the right screens
  - [x] (e2e, see result) AC-9: visitor requests the organizer role, admin approves, sign in again, create, edit and delete an event
  - [x] (e2e, see result) AC-10: upload an image to an event, it appears on the details screen
  - [x] (e2e, see result) AC-11: admin deletes an event, it disappears from map and list
  - area: test
  - covers: AC-7, AC-8, AC-9, AC-10, AC-11
  - agent: human
  - files: –

**Result of T-7 and T-11 (2026-12-17):** accepted by Tobias Kuder. By hand: start, app reachable in the browser, sign-in, sign-out, events and an event with image. The proxy log of that run shows no request, approval, upload, edit or delete by hand; AC-9, AC-10 and AC-11 are accepted on the evidence of the e2e checks (T-9) and the Chrome run. Which browser was used is not recorded. After stopping, container, processes and login file were gone; the folder `.emulator/` remained (harmless, the next fresh start replaces its state).

- [x] **T-14** Fix (Windows): `make local-up` opens extra terminal windows. Children are started with `detached: true`, so they have no console and Windows opens a visible one for each console program they start (e.g. Expo's Node workers); after the forced stop these windows stay open with an exit message. Done when start, use and stop open no window, Ctrl+C still ends everything in order, and an offline test covers it.
  - area: infra, test
  - covers: AC-1
  - agent: implementer
  - files: `scripts/local/supervisor.mjs`, `scripts/local/test/supervisor.test.mjs`

## AC coverage

| AC | Tasks | AC | Tasks |
|---|---|---|---|
| AC-1 | T-6, T-7, T-12, T-14 | AC-8 | T-3, T-6, T-7, T-9, T-11 |
| AC-2 | T-6, T-8, T-9 | AC-9 | T-9, T-11 |
| AC-3 | T-1, T-9, T-12 | AC-10 | T-3, T-5, T-9, T-11 |
| AC-4 | T-1, T-2, T-9 | AC-11 | T-9, T-11 |
| AC-5 | T-2, T-9, T-12, T-13 | AC-12 | T-2, T-3, T-4, T-6, T-9, T-12, T-13 |
| AC-6 | T-2, T-9 | AC-13 | T-4, T-5, T-12, T-13 |
| AC-7 | T-3, T-7, T-11 | AC-14 | T-10 |

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 018`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Infrastructure as Code)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
