---
id: 002
plan: ./plan.md
---

# 002 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).
Tasks marked with disjoint files may run in parallel.

## Parallel tracks
| Track | Tasks | Touches | Can run in parallel with |
|---|---|---|---|
| A – Infra | T-1 → T-2 → T-3 | `infra/` | B, C |
| B – Backend | T-4 → T-5 | `backend/` | A, C |
| C – Frontend | T-6 → T-7 → T-8 → T-9 → T-10 → T-11 | `frontend/` | A, B (sequential inside C: shared `src/features/auth/` and `client.ts`) |
| D – Docs | T-12 | `spec/decisions/`, `spec/features/003-*/spec.md`, `infra/README.md` | A, B, C (no file overlap) |
| E – Blocked | T-13 → T-14 | `infra/modules/api/`, manual | starts only when the `api` module (HTTP API + Lambda) exists (plan R-1) |

## Track A – Infra (`auth` module)
- [x] **T-1** Create `infra/modules/auth` with the User Pool (Lite, e-mail username + verification, password policy, self sign-up, `deletion_protection` input), group `creator` (no `viewer` group), the Admin Pool (admin-create-only, MFA `ON` with TOTP, no SMS, min length 12), and module variables `name_prefix`, `site_domain`, `allow_localhost`, `deletion_protection`. Check attribute names against the pinned AWS provider 6.71.0 (plan R-6). Add offline tests for both pools.
  - area: infra
  - covers: AC-1, AC-2, AC-7
  - agent: implementer
  - files: `infra/modules/auth/main.tf`, `infra/modules/auth/variables.tf`, `infra/tests/auth.tftest.hcl`
  - done: `cd infra && terraform init -backend=false && terraform validate && terraform test` green
- [x] **T-2** Add the two public app clients (no secret, `code` flow only, scopes `openid email profile`, explicit flows refresh-only, `prevent_user_existence_errors`, token revocation, token validity per plan, callback/logout URLs from `site_domain` + localhost only when `allow_localhost`) and the two prefix domains (`<name_prefix>-users` / `-admins`, classic Hosted UI). Add module outputs (pool id/arn/issuer, client id, Hosted UI domain URL, for both pools). Extend the tests: localhost present for `dev-x`, absent for `prod`; domain prefixes.
  - area: infra
  - covers: AC-3, AC-4, AC-7
  - agent: implementer
  - files: `infra/modules/auth/main.tf`, `infra/modules/auth/outputs.tf`, `infra/tests/auth.tftest.hcl`
  - done: `terraform test` green
- [x] **T-3** Wire the module into the root: `module "auth"` in `infra/main.tf` (`site_domain = module.web.distribution_domain_name`, `allow_localhost = var.stage != "prod"`, `deletion_protection = var.stage == "prod"`), re-export outputs as `cognito_*` in `infra/outputs.tf`. Root test: all `cognito_*` outputs non-null (use `override_resource` for ids/endpoints).
  - area: infra
  - covers: AC-6, AC-7
  - agent: implementer
  - files: `infra/main.tf`, `infra/outputs.tf`, `infra/tests/auth.tftest.hcl`
  - done: `terraform validate && terraform test` green; `terraform plan -var stage=dev-<name> -var owner=<name>` only if the human runs it

## Track B – Backend
- [x] **T-4** Add `UserPoolID` (`USER_POOL_ID`, optional) to `internal/platform/config` and the role helper `RoleOf(c Claims, userPoolID, adminPoolID string) Role` with `RoleNone/Viewer/Creator/Admin` in `internal/platform/auth/role.go` (admin checked first; empty pool IDs → none). Table-driven tests: admin, creator, viewer, unknown issuer, empty pool IDs, admin token carrying `creator`.
  - area: backend
  - covers: AC-10
  - agent: implementer
  - files: `backend/internal/platform/config/config.go`, `backend/internal/platform/config/config_test.go`, `backend/internal/platform/auth/role.go`, `backend/internal/platform/auth/role_test.go`
  - done: `cd backend && gofmt -l . && go vet ./... && go test ./...` clean
- [x] **T-5** New package `internal/adminme` with `Register(mux, adminPoolID)` for `GET /admin/me`: no claims → 401 `UNAUTHORIZED`; `RoleOf` ≠ admin (User Pool issuer, unknown issuer, empty `ADMIN_POOL_ID`) → 403 `FORBIDDEN` "admin token required"; else 200 with the same response shape as `/me` (reuse/export `me.Response`, groups default `[]`). Register it in `cmd/api/main.go` with `cfg.AdminPoolID`; add a route test in `main_test.go`.
  - area: backend
  - covers: AC-8, AC-9
  - agent: implementer
  - files: `backend/internal/adminme/adminme.go`, `backend/internal/adminme/adminme_test.go`, `backend/internal/me/me.go` (export response only), `backend/cmd/api/main.go`, `backend/cmd/api/main_test.go`
  - done: backend quality gate clean

## Track C – Frontend
- [x] **T-6** Spike + dependencies (plan R-5): `npx expo install expo-auth-session expo-crypto expo-web-browser`; add the four `EXPO_PUBLIC_COGNITO_*` vars to `src/config.ts` (literal `process.env` access, required unless `useMocks`) with tests, and to `.env.example`. Confirm in a short note in the task report that `AuthRequest` with PKCE + full-page redirect works with `web.output: "single"` (no popup) and how `maybeCompleteAuthSession()` must be called.
  - area: frontend
  - covers: AC-11 (config part)
  - agent: implementer
  - files: `frontend/package.json`, `frontend/package-lock.json`, `frontend/src/config.ts`, `frontend/src/config.test.ts`, `frontend/.env.example`
  - done: `cd frontend && npm run typecheck && npm test` green
- [x] **T-7** `src/features/auth/pkce.ts`: build the authorize request (`response_type=code`, `S256`, random `state`, client id, redirect `<origin>/auth/callback` or `/admin/auth/callback`, scopes), code exchange and refresh against `<domain>/oauth2/token`, logout URL builder. Unit tests on the generated URLs and on the exchange call (mocked `expo-auth-session`).
  - area: frontend
  - covers: AC-11, AC-16 (URL part)
  - agent: implementer
  - files: `frontend/src/features/auth/pkce.ts`, `frontend/src/features/auth/__tests__/pkce.test.ts`
  - done: typecheck + tests green
- [x] **T-8** `src/features/auth/session.ts`: one `SessionStore` per pool (`user`, `admin`): ID/access token + expiry in memory, refresh token in `sessionStorage` (`partyradar.<pool>.refresh`, never `localStorage`); `getIdToken()` refreshes when < 5 min left, clears the session on refresh failure; exported `refreshSession()`; `signOut(pool)` clears memory + storage and redirects to the logout URL. Tokens never logged. Tests with fake timers and mocked `pkce.ts`.
  - area: frontend
  - covers: AC-15, AC-16, AC-18 (separate sessions), AC-20 (storage)
  - agent: implementer
  - files: `frontend/src/features/auth/session.ts`, `frontend/src/features/auth/__tests__/session.test.ts`
  - done: typecheck + tests green
- [x] **T-9** API client: `setAdminTokenProvider(fn)`; `request` uses the admin provider for `/admin/*` paths, the user provider otherwise; `getAdminMe()`; mock `admin-me.json`; `/me` mock reflects the selected mock role. `AuthProvider` + `useAuth()` (status, signIn, signOut, refreshSession) registering both providers from `session.ts`; mock mode (`src/features/auth/mock.ts`): `signIn(role)` with `viewer`/`creator`/`admin`, no network. Tests: Bearer header when signed in, none when signed out, admin token on `/admin/*`, mock mode makes no `fetch` calls.
  - area: frontend
  - covers: AC-13, AC-18 (client part), AC-19
  - agent: implementer
  - files: `frontend/src/api/client.ts`, `frontend/src/api/client.test.ts`, `frontend/src/api/types.ts`, `frontend/src/api/mocks/admin-me.json`, `frontend/src/features/auth/AuthProvider.tsx`, `frontend/src/features/auth/mock.ts`, `frontend/src/features/auth/__tests__/mock.test.ts`
  - done: typecheck + tests green
- [x] **T-10** User screens (German UI): wrap the app in `AuthProvider` (`app/_layout.tsx`); "Anmelden"/"Abmelden" + account link in `app/index.tsx`; `app/auth/callback.tsx` (checks `state`, handles `error`, exchanges code, goes to `/account`; on failure "Anmeldung fehlgeschlagen" + "Erneut anmelden", no tokens stored); `app/account.tsx` (calls `getMe()`, shows `sub` + groups, "Organisator"/"Besucher"); role picker on sign-in in mock mode. Component tests.
  - area: frontend
  - covers: AC-11, AC-12 (UI part), AC-14, AC-17, AC-19 (UI)
  - agent: implementer
  - files: `frontend/app/_layout.tsx`, `frontend/app/index.tsx`, `frontend/app/auth/callback.tsx`, `frontend/app/account.tsx`, `frontend/__tests__/auth-callback.test.tsx`, `frontend/__tests__/account.test.tsx`
  - done: typecheck + tests green
- [x] **T-11** Admin screens: `app/admin/login.tsx` (sign-in against the Admin Pool, then `getAdminMe()` shows `sub` + issuer, sign-out) and `app/admin/auth/callback.tsx`. Not linked from the main UI. Component test. Then run the full frontend gate including the web export and `check:build` + `check:secrets`.
  - area: frontend
  - covers: AC-18, AC-20 (bundle check)
  - agent: implementer
  - files: `frontend/app/admin/login.tsx`, `frontend/app/admin/auth/callback.tsx`, `frontend/__tests__/admin-login.test.tsx`
  - done: `npm run typecheck && npm test && npx expo export --platform web && npm run check:build && npm run check:secrets` green

## Track D – Docs
- [x] **T-12** Write ADR-007 (auth client library: `expo-auth-session` vs `oidc-client-ts` vs Amplify, status `proposed`) from `spec/_templates/adr.md`, using plan.md "ADRs needed". Add a 3–5 line note to `spec/features/003-backend-skeleton/spec.md` that `/me` is User Pool only and admins use `/admin/me` (plan R-2). Add "Create an admin user" (`aws cognito-idp admin-create-user` + TOTP setup on first login, human only) to `infra/README.md`.
  - area: docs
  - covers: AC-2 (operational note), AC-18 (admin setup)
  - agent: scribe
  - files: `spec/decisions/ADR-007-auth-client-library.md`, `spec/features/003-backend-skeleton/spec.md`, `infra/README.md`

## Track E – API infra (plan R-1 resolution) and M1
- [x] **T-20** New modules `infra/modules/ecr` (repository `<name_prefix>-api`, immutable tags, scan on push, lifecycle: keep last 10 images, `force_delete` on dev) and `infra/modules/data` (DynamoDB `<name_prefix>-table`, `PAY_PER_REQUEST`, `PK`/`SK` strings, GSI1 `GSI1PK`/`GSI1SK`, GSI2 `GSI2PK`/`GSI2SK`, projection ALL, SSE on, PITR + `deletion_protection_enabled` on prod only). Wire both into `infra/main.tf`, outputs `ecr_repository_url`, `table_name`. Offline tests.
  - area: infra
  - covers: AC-7 (groundwork for AC-5)
  - agent: implementer
  - files: `infra/modules/ecr/*`, `infra/modules/data/*`, `infra/main.tf`, `infra/outputs.tf`, `infra/tests/data.tftest.hcl`
  - done: `terraform validate && terraform test` green
- [x] **T-21** New module `infra/modules/api`: Lambda `<name_prefix>-api` (`package_type = "Image"`, `image_uri = <repo>@<digest>`, arm64, 512 MB, timeout 29 s, env `TABLE_NAME`; reserved concurrency not set), IAM role with basic execution + inline policy `dynamodb:GetItem/PutItem/UpdateItem/DeleteItem/Query` on the table ARN and `<table ARN>/index/*` only, log group `/aws/lambda/<name>` retention 14 days, HTTP API `<name_prefix>-api` with CORS (origins `https://<site_domain>` + `http://localhost:8081` when `allow_localhost`; methods GET, POST, PUT, DELETE, OPTIONS; headers Authorization, Content-Type; max_age 3600), AWS_PROXY integration (payload 2.0), `$default` stage auto-deploy, `aws_lambda_permission` scoped to the API's execution ARN. Root: variable `image_digest` (default null, validated `sha256:...`), module created only when set; output `api_url` (null otherwise). Offline tests incl. IAM has no `*` action/resource beyond the index ARN.
  - area: infra
  - covers: AC-7 (groundwork for AC-5)
  - agent: implementer
  - files: `infra/modules/api/main.tf`, `infra/modules/api/variables.tf`, `infra/modules/api/outputs.tf`, `infra/main.tf`, `infra/variables.tf`, `infra/outputs.tf`, `infra/tests/api.tftest.hcl`
  - done: `terraform validate && terraform test` green
- [x] **T-13** (after T-21) In `infra/modules/api`: two JWT authorizers (`users`, `admins`; issuer + audience from the auth outputs), routes `GET /me` → `users`, `GET /admin/me` → `admins` (explicit route), `GET /health` without authorizer; Lambda env `USER_POOL_ID`, `ADMIN_POOL_ID`. Offline tests in `infra/tests/api.tftest.hcl`.
  - area: infra
  - covers: AC-5, AC-7
  - agent: implementer
  - files: `infra/modules/api/authorizers.tf`, `infra/modules/api/variables.tf`, `infra/main.tf`, `infra/tests/api.tftest.hcl`
  - done: `terraform test` green
- [ ] **T-14** (needs a deployed `dev-<name>` stage; human only). Manual M1 run by the human: sign up in the CloudFront-hosted app, confirm the e-mail code, sign in, account screen shows `sub` + `groups: []`; create an admin user, sign in on `/admin/login` with TOTP, `/admin/me` shows `sub` + issuer; a User Pool token on `/admin/me` is rejected. Record steps + results (no tokens, no e-mails) for the README.
  - area: test
  - covers: AC-12, AC-21
  - agent: reviewer (checklist) + human (runs it; deploys only on the human's request)
  - files: `spec/features/002-auth/m1-evidence.md`

## Follow-ups from review (2026-11-25)
- [x] **T-15** Revoke the refresh token on sign-out: `SessionStore.signOut()` calls the Cognito `/oauth2/revoke` endpoint (`revokeAsync` / `RevokeTokenRequest` from `expo-auth-session`, `revocationEndpoint` from `discoveryFor`) before clearing and navigating to `/logout`. A failed revoke must not block sign-out (still clear + navigate). Tests: revoke called with the refresh token for the right pool; revoke failure still signs out; no revoke call when no refresh token.
  - area: frontend
  - covers: AC-16
  - agent: implementer
  - files: `frontend/src/features/auth/session.ts`, `frontend/src/features/auth/__tests__/session.test.ts` (+ `pkce.ts` only for a small `revokeToken` helper)
- [x] **T-16** Close test gaps: callback tests for missing `state` and missing `code` (user + admin), rename the failure tests' titles from AC-12 to AC-17; a UI test that pressing "Abmelden" on `/account` and `/admin/login` calls `signOut` for the right pool.
  - area: test
  - covers: AC-16, AC-17
  - agent: implementer
  - files: `frontend/__tests__/auth-callback.test.tsx`, `frontend/__tests__/admin-auth-callback.test.tsx`, `frontend/__tests__/account.test.tsx`, `frontend/__tests__/admin-login.test.tsx`

## Follow-ups from review 2 (2026-11-25)
- [x] **T-17** Finish T-16 + test `revokeToken`: rename the admin callback failure tests (`admin-auth-callback.test.tsx` "AC-18: state mismatch…", "AC-18: provider error…") to "AC-17/AC-18: …"; add a unit test for `revokeToken` in `pkce.test.ts` (mocked `revokeAsync`: revocation endpoint from `discoveryFor`, right client id per pool, token + `TokenTypeHint.RefreshToken`, no secret).
  - area: test
  - covers: AC-16, AC-17
  - agent: implementer
  - files: `frontend/__tests__/admin-auth-callback.test.tsx`, `frontend/src/features/auth/__tests__/pkce.test.ts`
- [x] **T-18** Harden sign-out: clear local tokens first (UI switches to signed out immediately), then revoke (3 s cap) and navigate; ignore a second sign-out while one is pending; a refresh in flight must not write tokens back after `clear()` (session generation counter); `AuthProvider.signOut` handles the returned promise (`void p.catch(() => {})`). Tests for each.
  - area: frontend
  - covers: AC-15, AC-16
  - agent: implementer
  - files: `frontend/src/features/auth/session.ts`, `frontend/src/features/auth/__tests__/session.test.ts`, `frontend/src/features/auth/AuthProvider.tsx`
- [x] **T-19** `/me` checks the issuer itself (CLAUDE.md rule 1): reject tokens whose issuer is not the User Pool (`RoleOf` = none/admin → 403), using `cfg.UserPoolID`; empty `USER_POOL_ID` fails closed. Do together with T-13 (env var wired there). Team decision needed: shared file `backend/internal/me/me.go` from 003.
  - area: backend
  - covers: AC-10
  - agent: implementer
  - files: `backend/internal/me/me.go`, `backend/internal/me/me_test.go`, `backend/cmd/api/main.go`

## Follow-ups from review 3 (2026-11-25)
- [x] **T-22** CORS preflight safety: add route `OPTIONS /{proxy+}` with `authorization_type = "NONE"` (AWS pattern for catch-all routes with an authorizer; the `ANY /{proxy+}` JWT route would otherwise catch preflights that carry no `Authorization` header), add it to the stage `depends_on`, update the comment in `routes.tf`, add a test asserting it is unauthenticated. Verify on the deployed stage in T-14 (`curl -i -X OPTIONS <api_url>/me -H "Origin: https://<cloudfront>" -H "Access-Control-Request-Method: GET" -H "Access-Control-Request-Headers: authorization"` → 2xx with `access-control-allow-origin`).
  - area: infra
  - covers: AC-5, AC-12
  - agent: implementer
  - files: `infra/modules/api/routes.tf`, `infra/modules/api/main.tf` (stage `depends_on` only), `infra/tests/api.tftest.hcl`

## AC coverage
| AC | Tasks |
|---|---|
| AC-1 | T-1 |
| AC-2 | T-1, T-12 |
| AC-3 | T-2 |
| AC-4 | T-2 |
| AC-5 | T-13 |
| AC-6 | T-3 |
| AC-7 | T-1, T-2, T-3, T-13 |
| AC-8 | T-5 |
| AC-9 | T-5 |
| AC-10 | T-4 |
| AC-11 | T-6, T-7, T-10 |
| AC-12 | T-10, T-14 |
| AC-13 | T-9 |
| AC-14 | T-10 |
| AC-15 | T-8 |
| AC-16 | T-7, T-8 |
| AC-17 | T-10 |
| AC-18 | T-8, T-9, T-11, T-12 |
| AC-19 | T-9, T-10 |
| AC-20 | T-8, T-11 |
| AC-21 | T-14 |

- [x] **T-23** Follow-up from the deployed-stage check (2026-12-07, dev-philipp): the `OPTIONS /{proxy+}` route (T-22) forwards preflights to the Lambda, which answers `405 METHOD_NOT_ALLOWED`. API Gateway adds the CORS headers, but browsers require a 2xx preflight, so every authenticated call from the web app fails (e.g. `/account`: "Das Konto konnte nicht geladen werden"). Fix in the backend: answer every `OPTIONS` request with `204 No Content` before routing/auth (CORS headers stay with API Gateway). Unit test + verify on the stage with the T-22 curl preflight (expect 2xx + `access-control-allow-origin`).
  - area: backend
  - covers: AC-5
  - agent: implementer
  - files: backend/cmd/api/main.go, backend/cmd/api/main_test.go

- [x] **T-24** Bug found with feature 018 (2026-12-17): after a page reload the app shows "Sitzung abgelaufen" although the refresh token is still in `sessionStorage`. `AuthProvider` sets the token providers in a `useEffect`; React runs the effects of child components first, so their first API calls go out without a token. Set the providers before any child effect runs, keep cleanup and mock mode. Test first: a child that calls the API in its first effect with only a stored refresh token sends a refreshed token (user and admin pool).
  - area: frontend
  - covers: AC-16, AC-18
  - agent: implementer
  - files: frontend/src/features/auth/AuthProvider.tsx, frontend/src/features/auth/__tests__/AuthProvider.test.tsx
- [x] **T-25** CORS preflight on `/admin/*`: `ANY /admin/{proxy+}` (JWT) and `OPTIONS /{proxy+}` (no auth) both match `OPTIONS /admin/...`. The AWS docs do not say which one wins, and the emulator answers 401, which would block all admin screens in the browser. Add `OPTIONS /admin/{proxy+}` with `authorization_type = "NONE"`, so that the match is unambiguous, add it to the stage `depends_on` and to the route test. Remove the workaround for this case from the local proxy (feature 018), so that the local app shows such a problem again. Verify on the next deployed stage: `curl -i -X OPTIONS <api_url>/admin/me -H "Origin: https://<cloudfront>" -H "Access-Control-Request-Method: GET" -H "Access-Control-Request-Headers: authorization"` gives 2xx with `access-control-allow-origin`.
  - area: infra
  - covers: AC-5, AC-12
  - agent: implementer
  - files: infra/modules/api/routes.tf, infra/modules/api/main.tf (stage `depends_on` only), infra/tests/api.tftest.hcl, scripts/local/proxy.mjs, scripts/local/test/proxy-api.test.mjs, scripts/local/e2e/02-tokens.test.mjs

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 002`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture, Infrastructure as Code, Security, User Experience, Pricing)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
