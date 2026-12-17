---
id: 018
spec: ./spec.md
---

# 018 – Plan

## Approach
One command starts the emulator (017), adds the production API module to it, and runs three local processes: our Go API, a small proxy and the Expo web server. The browser only talks to Expo and the proxy. The proxy is plain Node.js without dependencies.

For every API call the proxy first sends method, path, query, `Authorization` and `Origin` to the emulated API Gateway, without the body. The gateway applies our real routes, authorizers and CORS settings. If it lets the call through, the context function returns the request context, and the proxy calls our API with it. Otherwise the client gets the gateway's answer.

Everything lives outside the build contexts of backend and frontend. Deployed code changes in two places only, both optional and off by default: a listen address in the API and an image base URL in the web app.

## Key decisions
1. **Open question "API only on loopback":** new environment variable `LISTEN_HOST` in the backend. Empty (default) keeps `:PORT`, as on Lambda. The start command sets `127.0.0.1`.
2. **Open question "upload URL":** the proxy replaces only the field `url` in the 200 response of `POST /uploads`. The signature covers the policy, not the host, so the form fields stay valid.
3. **Open question "image URLs":** new optional `EXPO_PUBLIC_IMAGE_BASE_URL`. If it is not set, the app builds `https://<EXPO_PUBLIC_CLOUDFRONT_DOMAIN>` as today.
4. **Production API module with another Lambda package (AC-3):** on every start, `infra/modules/api` is copied to `.emulator/`, and a Terraform override file is placed next to it. It replaces only package type, code, handler, runtime and architecture of `aws_lambda_function.api`. Checked offline on 2026-12-17: validate passes, the plan shows 22 resources and a zip Lambda.
5. **One proxy address for both pools:** the emulator picks the pool by `client_id`, so both `EXPO_PUBLIC_COGNITO_*_DOMAIN` values are the proxy URL.
6. **Marker instead of guessing:** the context function adds a response header. Only a 200 with this marker counts as "let through"; everything else is passed to the client or, if the gateway is unreachable, becomes a 502.
7. **Sample data through the app's own path:** the seed script signs in through the login page, creates profiles, requests and approves the organizer role, uploads an image and creates events. Only the users come from the AWS CLI. The seed is therefore also a smoke test of the whole chain.
8. **A Node.js process owns start and stop:** background processes started by Git Bash are not reliably ended on Windows. One Node.js supervisor starts the children, ends their process trees, and then removes the emulator if this run started it.

## Affected components
- [x] `scripts/local/` – new: start command, proxy, seed, tests
- [x] `infra/emulator-app/` – new Terraform root for the emulated API; `infra/emulator/` gets one output. Modules and deployed root unchanged
- [x] `backend/` – `LISTEN_HOST` in `internal/platform/config` and `cmd/api/main.go`
- [x] `frontend/` – `EXPO_PUBLIC_IMAGE_BASE_URL` in `src/config.ts`, `imageUrls.ts` and its three callers
- [ ] `loadtest/` – none
- [x] Shared files – `Makefile`, `.gitattributes`, `CLAUDE.md` §8, `CONVENTIONS.md` changelog, `frontend/.env.example`, `README.md` (announce in the team chat)

```
scripts/local/
  up.sh               preflight, emulator up, API module, users, build API, start supervisor
  supervisor.mjs      starts and stops API, proxy, seed and Expo
  proxy.mjs           routing and header rules (pure functions exported for tests)
  sigv4.mjs           signs GET requests for images
  seed.mjs            sample data through the proxy
  context/index.mjs   context function (zipped by Terraform)
  test/*.test.mjs     offline tests with fake gateway, API, Cognito and S3
  e2e/*.test.mjs      checks against the running local app
infra/emulator-app/   main.tf, variables.tf, outputs.tf, versions.tf, lock file, override/lambda_override.tf
.emulator/app-<port>/ git-ignored: assembled Terraform root, state, API binary, logs
```

## Commands and ports

| Make target | Without make | Does |
|---|---|---|
| `make local-up` | `bash scripts/local/up.sh` | Starts everything, prints app URL and test logins, runs until Ctrl+C |
| `make local-test` | `bash scripts/local/test.sh` | e2e checks, needs a running `local-up` in another terminal |

| Port on 127.0.0.1 | Process |
|---|---|
| 8081 | Expo web (fixed: callback URLs and CORS origin in our modules) |
| 8082 | Proxy, change with `LOCAL_PROXY_PORT` |
| 8083 | Go API, change with `LOCAL_API_PORT` |
| 9297–9317 | Emulator (017) |

**Start order:** tools and ports → remember whether the emulator is already running → `emulator/up.sh` → guard → assemble and apply `infra/emulator-app` → switch off MFA in the emulated Admin Pool → create users and set new passwords → build API → API, proxy, seed, Expo → print summary. A failed step stops everything this run started.

## Proxy rules

| Path | Goes to | Rules |
|---|---|---|
| `GET /oauth2/authorize`, `GET/POST /login`, `POST /oauth2/token`, `POST /oauth2/revoke` | Emulated Cognito | Remove `Origin`, `Referer` and `Sec-*`. Replace the emulator address in `Location` and HTML. CORS only for `http://localhost:8081` |
| `GET /logout` | answered by the proxy | Delete the `cognito` cookie, redirect only to `http://localhost:8081/` or `/admin/login`, otherwise 400 |
| `POST /_local/upload` | Emulated S3 bucket | Body unchanged, remove `Origin`, `Referer` and `Sec-*`, same CORS rule |
| `GET /images/*` | Emulated S3 bucket | Signed by the proxy; no other method, bucket or prefix |
| everything else | Gateway, then our API | See below |

- **API calls:** the client's `x-amzn-request-context` is always dropped. Our API receives the context from the gateway, with the group text changed from `["creator"]` to `[creator]`, as documented in spec 003. CORS headers of the gateway are added to the response of our API.
- **Same path for both calls:** the proxy forwards the raw path to gateway and API unchanged, so that both judge the same request.
- **Preflight:** `OPTIONS` for API paths is answered by the gateway alone.
- **Host check:** only `localhost` and `127.0.0.1` with the proxy port are accepted as `Host`, so that a foreign website cannot reach the proxy through its own domain name.

## IaC changes
No deployed stack changes. `infra/emulator-app/` has local state, stage name `dev-emulator`, loopback endpoints and `allowed_account_ids = ["000000000000"]` in code, as in 017. It passes the emulator's issuer (`https://127.0.0.1:<port>/<poolId>`) to the module. The zip is built with the `hashicorp/archive` provider, pinned in the lock file. `infra/emulator/outputs.tf` gets `admin_pool_client_id`, and `scripts/emulator/up.sh` writes it to `.emulator/env`.

## API / handler changes
No routes or handlers. `config.Config` gets `ListenHost`; `main.go` uses `net.JoinHostPort(cfg.ListenHost, cfg.Port)`, which gives `:8080` for an empty host.

## Frontend changes
`config.ts` offers `imageBaseUrl`, taken from the new variable or built from the CloudFront domain. `imageUrl` and `imageUrls` take this base URL. No screen changes. The start command sets all `EXPO_PUBLIC_*` values explicitly, including `EXPO_PUBLIC_USE_MOCKS=false`, so that a personal `frontend/.env` has no influence.

## Sample data
- **Logins:** visitor, organizer, admin, and a fourth user whose organizer request stays pending. Addresses end in `@example.test`. The passwords are random per start. They appear in the terminal and in a git-ignored file under `.emulator/` for the e2e checks, which is deleted on stop.
- **Events:** about 12, of all six types, in several German cities, 1 to 60 days after the start. One has an image, generated in memory because image files are not committed.
- **Second start with a running emulator:** existing users, requests and events are kept. Events are matched by title, so nothing is duplicated. Only the passwords are new.

## Security & IAM (least privilege)
No AWS principals or policies change.

- All listeners are bound to 127.0.0.1. The API trusts the context header, so every local program could call it directly on port 8083. That is accepted for a local tool with sample data.
- `emu_env` and `emu_guard` from 017 run before any AWS call. The proxy refuses to start unless emulator and gateway addresses are loopback.
- The proxy verifies TLS with the emulator's CA. Logs contain method, path and status, never tokens, passwords, query strings or bodies.
- Emulator credentials are given to API and proxy only, not to Expo.

## Observability
- **Logs:** API, proxy and Terraform each write to `.emulator/app-<port>/`. Expo output appears in the terminal. On failure the path of the log is printed.
- **Metrics / alarms:** none.

## Test strategy
"Offline" is `node --test scripts/local/test/`, also run by `make test-scripts`. "e2e" is `bash scripts/local/test.sh` against the running local app. "Manual" is a checklist in `tasks.md`, done in Firefox and one Chromium browser.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Offline: supervisor ends all children on stop and on a failed step, and keeps an emulator it did not start. Manual: start and Ctrl+C in Git Bash and PowerShell with make, then check for leftover processes | Offline + Manual |
| AC-2 | e2e: types, cities, future dates, image, pending request. Second start: same number of events. Offline: no password in the repo or logs | e2e + Offline |
| AC-3 | Offline: the override changes only the Lambda package attributes; the assembled copy equals `infra/modules/api`. e2e: deployed routes equal the route keys in the module | Offline + e2e |
| AC-4 | Offline with a fake gateway: a 401 is passed on and the API is not called; group format converted. e2e: missing, manipulated and other pool's token give 401; organizer reads `/me/events` | Offline + e2e |
| AC-5 | Offline and e2e: own context header on a public and a protected route is ignored; gateway down gives 502 without an API call | Offline + e2e |
| AC-6 | e2e: preflight and request with the app's origin; another origin gets no CORS header | e2e |
| AC-7 | Manual | Manual |
| AC-8 | Offline: header, cookie and redirect rules, foreign logout address rejected. e2e: login of all three roles, next login after logout shows the form. Manual | Offline + e2e + Manual |
| AC-9 | e2e: request, approve, sign in again, create, edit, delete. Manual | e2e + Manual |
| AC-10 | Offline: upload URL rewritten, only `GET /images/*` is signed. e2e: upload and read back the same bytes. Manual | Offline + e2e + Manual |
| AC-11 | e2e: admin deletes an event, it is missing from the list. Manual | e2e + Manual |
| AC-12 | e2e: connection to proxy, API and Expo port on the machine's network address is refused. Offline: foreign `Host` rejected, start aborts when the guard fails. Review: nothing under `backend/` or `frontend/` refers to the local tools | e2e + Offline + Review |
| AC-13 | Go: `LISTEN_HOST` empty gives `:8080`, set gives `127.0.0.1:8080`. Jest: image URLs with and without the new variable. `make check`; `git diff` shows no change in `infra/modules` | `make check` + Review |
| AC-14 | Review of CLAUDE.md §8 | Review |

## Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R-1 | Ctrl+C leaves processes behind on Windows, especially through make and PowerShell | high | medium | Supervisor ends process trees; first task after the proxy, tested in both shells by the implementer and at the end by a person; next start names the program on a busy port |
| R-2 | Expo serves old values from its cache, because client IDs change with every fresh emulator | medium | medium | Check with two fresh starts; if it happens, start Expo with `--clear` (slower) |
| R-3 | Firefox behaves differently from Chrome, for example with the `Secure` login cookie on `http://localhost` | medium | medium | Automated run in Chrome during implementation; manual test in Firefox at the end (T-7) |
| R-4 | A pass is mistaken for proof on AWS | medium | high | Differences listed in CLAUDE.md §8 (AC-14); smoke tests on a real stage stay mandatory |
| R-5 | A new emulator version changes the observed behavior | medium | low | Pinned version; offline tests describe the rules, e2e tests find differences |
| R-6 | The module gets a change that the override or emulator cannot handle | low | medium | Start aborts with the Terraform error; the AC-3 test names the difference |
| R-7 | Start takes long (the emulator alone took about 100 s) | high | low | Keep the emulator running between starts; documented |
| R-8 | Group format on real AWS differs from `[creator]` | low | high | Not solved here; check on the next deploy (spec, open questions) |
| R-9 | The emulated gateway answers CORS preflights on `/admin/*` with 401, because it prefers `ANY /admin/{proxy+}` (with authorizer) to `OPTIONS /{proxy+}`. The proxy turned them into 204. Update: the route map now has the explicit route `OPTIONS /admin/{proxy+}` without authorizer (feature 002 T-25), and the proxy workaround is removed, so the local app shows such a problem again. Check on a real deployed `dev` stage (one `OPTIONS /admin/me`) is still open | medium | high | Check with one `OPTIONS /admin/me` on the next deployed `dev` stage; if it fails, fix the route map in feature 002 |

Map tiles come from OpenStreetMap, so the map background needs internet access.

## ADRs needed
None. This is a local tool and does not change the architecture.
