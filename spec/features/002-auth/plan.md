# 002 – Plan

Spec: `spec/features/002-auth/spec.md` (approved 2026-11-25). Architecture: `spec/architecture/ARCHITECTURE.md` §2.2, §3.3, §4, §5.

## Approach
Three independent slices plus one blocked slice:

1. **Infra `auth` module (Terraform)**: two Cognito pools (User Pool on Lite tier, Admin Pool with TOTP MFA), group `creator`, one public app client per pool (code flow only), Cognito prefix domains for the classic Hosted UI. Wired into the root module next to `web`, with callback URLs built from `module.web.distribution_domain_name`.
2. **Backend**: a role helper in `internal/platform/auth` (AC-10), `USER_POOL_ID` in config, and the new route `GET /admin/me` with a fail-closed issuer check (AC-8, AC-9). Reuses the existing `ADMIN_POOL_ID` and `Claims.IssuedByPool` from 003/016. No new dependencies.
3. **Frontend**: Hosted UI login with Authorization Code + PKCE via `expo-auth-session` (ADR-007), a small session store per pool (ID/access token in memory, refresh token in `sessionStorage`), token provider plugged into the 014 hook, refresh before expiry, sign-out via the Cognito `/logout` endpoint, account screen calling `GET /me`, hidden `/admin/login`, mock sessions with a role picker.
4. **Authorizers (blocked)**: two `aws_apigatewayv2_authorizer` resources (`users`, `admins`) and the routes `GET /me` → `users`, `GET /admin/me` → `admins`. **No HTTP API exists in `infra/` yet** (003 put it out of scope, 011 has no spec). These tasks start once an `api` module with the HTTP API + Lambda integration exists (see Risks R-1). Then the M1 check (AC-21).

Naming decisions made in this plan:
- **Backend env vars** are `USER_POOL_ID` and `ADMIN_POOL_ID` (not `*_ISSUER` as the spec text first said). `ADMIN_POOL_ID` already exists in `config.go` and is used by 016; the issuer check is `Claims.IssuedByPool(id)`. The spec's API contract section is updated accordingly (naming only, no behavior change).
- **Frontend env vars**: `EXPO_PUBLIC_COGNITO_USER_DOMAIN`, `EXPO_PUBLIC_COGNITO_USER_CLIENT_ID`, `EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN`, `EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID`. The redirect base is taken from `window.location.origin` at runtime on web, so no `AUTH_REDIRECT_BASE` variable is needed (one less thing to get wrong per stage).

## Affected components
| Area | Files |
|---|---|
| Infra (new) | `infra/modules/auth/{main.tf,variables.tf,outputs.tf}` |
| Infra (changed) | `infra/main.tf` (module call), `infra/outputs.tf` (auth outputs), `infra/README.md` (admin user creation) |
| Infra tests (new) | `infra/tests/auth.tftest.hcl` |
| Infra (blocked, later) | `infra/modules/api/authorizers.tf` (+ routes), `infra/tests/api.tftest.hcl` |
| Backend (changed) | `backend/internal/platform/auth/auth.go` (+ `role.go`), `backend/internal/platform/config/config.go`, `backend/cmd/api/main.go` (register `/admin/me`) |
| Backend (new) | `backend/internal/adminme/{adminme.go,adminme_test.go}` |
| Frontend (new) | `frontend/src/features/auth/*` (pkce/session/store/mock), `frontend/app/auth/callback.tsx`, `frontend/app/account.tsx`, `frontend/app/admin/login.tsx`, `frontend/app/admin/auth/callback.tsx`, `frontend/src/api/mocks/admin-me.json` |
| Frontend (changed) | `frontend/src/config.ts`, `frontend/src/api/client.ts` (admin token provider, `getAdminMe`), `frontend/src/api/types.ts`, `frontend/app/index.tsx` (sign-in/out button), `frontend/.env.example`, `frontend/package.json` |
| Docs | `spec/decisions/ADR-007-auth-client-library.md`, `README.md` sections via `/spec-verify` |

## IaC changes
Module `infra/modules/auth` (inputs: `name_prefix`, `site_domain` (CloudFront domain), `allow_localhost` = `var.stage != "prod"`, `deletion_protection` = `var.stage == "prod"`). Tags come from provider `default_tags` (no per-resource tags, as in `web`).

**User Pool** `aws_cognito_user_pool.users` – `${name_prefix}-users` (AC-1):
- `user_pool_tier = "LITE"`, `username_attributes = ["email"]`, `auto_verified_attributes = ["email"]`, e-mail via `COGNITO_DEFAULT` (free, 50 mails/day is enough for the project).
- `admin_create_user_config.allow_admin_create_user_only = false` (self sign-up).
- `password_policy { minimum_length = 8, require_uppercase/lowercase/numbers = true, require_symbols = false }`.
- `account_recovery_setting` via verified e-mail. `deletion_protection = ACTIVE` on prod only.
- `aws_cognito_user_group.creator` (description: "Approved organizers, added by admin approval (ADR-005)"). **No `viewer` group.**

**Admin Pool** `aws_cognito_user_pool.admins` – `${name_prefix}-admins` (AC-2):
- `user_pool_tier = "LITE"`, `allow_admin_create_user_only = true`, `mfa_configuration = "ON"`, `software_token_mfa_configuration { enabled = true }`, **no** `sms_configuration` (no SMS cost), same password policy with `minimum_length = 12`. No groups.

**App clients** `aws_cognito_user_pool_client.{users,admins}` (AC-3):
- `generate_secret = false`, `allowed_oauth_flows_user_pool_client = true`, `allowed_oauth_flows = ["code"]`, `allowed_oauth_scopes = ["openid","email","profile"]`, `supported_identity_providers = ["COGNITO"]`.
- `explicit_auth_flows = ["ALLOW_REFRESH_TOKEN_AUTH"]` only (Hosted UI does the password/SRP step itself; no password flows from the app).
- `prevent_user_existence_errors = "ENABLED"`, `enable_token_revocation = true`.
- Token validity: ID/access 60 min; refresh 1 day (users) / 8 h (admins).
- `callback_urls`: `https://<site_domain>/auth/callback` (users) / `https://<site_domain>/admin/auth/callback` (admins), plus `http://localhost:8081/...` when `allow_localhost`. `logout_urls`: `https://<site_domain>/` (+ `http://localhost:8081/`), admins `.../admin/login`.

**Domains** `aws_cognito_user_pool_domain.{users,admins}` (AC-4): prefix domains `${name_prefix}-users` / `${name_prefix}-admins`, classic Hosted UI (`managed_login_version = 1`, no branding resource, which keeps it on Lite).

**Outputs** (AC-6): `user_pool_id`, `user_pool_arn` (needed by 008 for `AdminAddUserToGroup`), `user_pool_client_id`, `user_pool_domain` (full `https://…auth.eu-central-1.amazoncognito.com`), `user_pool_issuer`, same five for admins. Root `infra/outputs.tf` re-exports them as `cognito_*`.

**Authorizers (blocked on the `api` module, AC-5)**:
- `aws_apigatewayv2_authorizer.users` / `.admins`: `authorizer_type = "JWT"`, `identity_sources = ["$request.header.Authorization"]`, `jwt_configuration { issuer = <pool issuer>, audience = [<client id>] }`.
- Routes: `GET /me` → `users`; `GET /admin/me` → `admins` (explicit route, not a catch-all); `GET /health` no authorizer.
- Lambda env: `USER_POOL_ID`, `ADMIN_POOL_ID` from the auth module outputs.
- Note: `/me` becomes **User Pool only**. 003 spec said "User Pool or Admin Pool", which one HTTP API route can't do (one authorizer per route). Admins use `/admin/me`. 003's spec gets a one-line note.

No IAM changes: the Lambda role gets no Cognito permission in 002 (`AdminAddUserToGroup` stays with 008).

## API / handler changes
- `internal/platform/config`: add `UserPoolID` from `USER_POOL_ID` (optional, like `ADMIN_POOL_ID`, so local runs and existing tests keep working).
- `internal/platform/auth/role.go`: `type Role string` (`RoleNone`, `RoleViewer`, `RoleCreator`, `RoleAdmin`) and `RoleOf(c Claims, userPoolID, adminPoolID string) Role` (AC-10):
  - `IssuedByPool(adminPoolID)` → `admin` (checked first; admin tokens never become viewer)
  - `IssuedByPool(userPoolID)` + `HasGroup("creator")` → `creator`
  - `IssuedByPool(userPoolID)` → `viewer`
  - otherwise (incl. empty pool IDs) → `none` (fail closed)
- `internal/adminme`: `Register(mux, adminPoolID)` mounts `GET /admin/me`. No claims → `401 UNAUTHORIZED`; `RoleOf(...) != admin` → `403 FORBIDDEN` "admin token required"; else `200` with the same `Response{sub, groups, issuer}` as `/me` (groups default `[]`). Reuse `me.Response` (export it if needed) to keep one shape.
- `cmd/api/main.go`: register `adminme` with `cfg.AdminPoolID`. `/me` handler stays as is (it only needs a `sub`; the authorizer restricts it to the User Pool).

## Frontend changes
- **Dependencies** (`npx expo install`): `expo-auth-session`, `expo-crypto`, `expo-web-browser` (ADR-007). No Amplify.
- **Config** (`src/config.ts`): add `cognito: { user: {domain, clientId}, admin: {domain, clientId} }`, read with literal `process.env.EXPO_PUBLIC_*` (014 AC-3 test). Required unless `useMocks`. `.env.example` lists them.
- **`src/features/auth/`**:
  - `pkce.ts`: builds the authorize request via `AuthRequest` (`usePKCE: true`, `S256`, random `state`) against `<domain>/oauth2/authorize`; exchange via `exchangeCodeAsync` at `<domain>/oauth2/token`; refresh via `refreshAsync`.
  - `session.ts`: one `SessionStore` per pool (`user`, `admin`). ID/access token + expiry in memory; refresh token in `sessionStorage` under `partyradar.<pool>.refresh` (never `localStorage`, AC-20). `getIdToken()` refreshes when `exp - now < 5 min`; on refresh failure clears the session (AC-15). `refreshSession()` exported for 008/015. Expiry is read from the token's `exp` only; roles/groups shown in the UI come from `/me` (AC-14).
  - `signOut(pool)`: clears memory + storage, then redirects to `<domain>/logout?client_id=…&logout_uri=…` (AC-16).
  - `AuthProvider` + `useAuth()` hook (React context) exposing `status`, `signIn`, `signOut`, `refreshSession`.
  - `mock.ts`: when `useMocks`, `signIn(role)` creates a fake session without network; the API client's mock for `/me` and `/admin/me` returns the selected role (AC-19).
- **API client** (`src/api/client.ts`): add `setAdminTokenProvider(fn)`; `request` uses the admin provider for paths starting with `/admin/`, the user provider otherwise. Add `getAdminMe()` and mocks `admin-me.json`; `/me` mock reflects the mock role. The token is never logged.
- **Screens** (German UI):
  - `app/index.tsx`: "Anmelden" / "Abmelden" button and link to the account screen.
  - `app/auth/callback.tsx`: validates `state`, handles `error`, exchanges the code, redirects to `/account`; on failure shows "Anmeldung fehlgeschlagen" + "Erneut anmelden" (AC-17).
  - `app/account.tsx`: calls `getMe()` and shows `sub` and groups (AC-14); "Organisator" if `creator`, else "Besucher".
  - `app/admin/login.tsx` + `app/admin/auth/callback.tsx`: same flow against the Admin Pool, then `getAdminMe()` shows `sub` + issuer (AC-18). Not linked from the main UI.
- SPA routing already maps 403/404 to `index.html` (001), so `/auth/callback` deep links work on CloudFront.

## Security & IAM (least privilege)
- No new IAM permissions anywhere in 002.
- PKCE S256 + `state`, no client secret, code flow only, no implicit flow, no password flows from the app.
- Separate audiences + authorizers per pool, and the backend checks the issuer again (`RoleOf`, fail closed when pool IDs are missing).
- Admin Pool: no self sign-up, TOTP MFA mandatory, longer password, shorter refresh lifetime.
- `prevent_user_existence_errors` and token revocation enabled.
- Tokens never logged (backend logs only `sub`; frontend never `console.log`s tokens). `check:secrets` keeps running on `dist/`.
- Admin users are created by a human with `aws cognito-idp admin-create-user` (documented in `infra/README.md`), never by code.

## Observability
No new alarms. Backend request log already records `userId` = `sub` and status, so 401/403 on `/admin/me` show up in CloudWatch. Cognito sign-in metrics are left to feature 010.

## Test strategy
| AC | Test | Where |
|---|---|---|
| AC-1 | plan: user pool self sign-up, e-mail username/verification, password policy, `creator` group exists, no `viewer` group, Lite tier | `infra/tests/auth.tftest.hcl` (`module { source = "./modules/auth" }`) |
| AC-2 | plan: admin pool `allow_admin_create_user_only = true`, `mfa_configuration = "ON"`, TOTP on, no SMS config | `infra/tests/auth.tftest.hcl` |
| AC-3 | plan: both clients `generate_secret = false`, flows `["code"]`, scopes, explicit flows refresh-only; callback URLs contain localhost for `dev-x` and **not** for `prod` | `infra/tests/auth.tftest.hcl` (two runs) |
| AC-4 | plan: domain prefixes `partyfinder-<stage>-users/-admins` | `infra/tests/auth.tftest.hcl` |
| AC-5 | plan: two JWT authorizers with issuer/audience from the auth outputs; `/me` → users, `/admin/me` → admins, `/health` none | `infra/tests/api.tftest.hcl` (blocked until `api` module) |
| AC-6 | root run: all `cognito_*` outputs are non-null (override_resource for ids) | `infra/tests/auth.tftest.hcl` |
| AC-7 | `terraform test` passes offline with `mock_provider` | quality gate |
| AC-8 | admin claims → 200 with sub/groups/issuer | `backend/internal/adminme/adminme_test.go` |
| AC-9 | user-pool claims, unknown issuer, empty `ADMIN_POOL_ID` → 403 FORBIDDEN; no claims → 401 | `adminme_test.go` (table-driven) + `cmd/api/main_test.go` route registered |
| AC-10 | `RoleOf` table: admin, creator, viewer, unknown issuer, empty pool IDs, admin token with `creator` group | `backend/internal/platform/auth/role_test.go` |
| AC-11 | authorize URL has `response_type=code`, `code_challenge_method=S256`, `state`, client id, redirect `<origin>/auth/callback` | `frontend/src/features/auth/__tests__/pkce.test.ts` |
| AC-12 | manual: sign-up + e-mail code on dev stage; `/me` returns `groups: []` | AC-21 run, README evidence |
| AC-13 | token provider: signed in → `Authorization: Bearer`, signed out → none; `/admin/*` uses admin token | `src/api/client.test.ts`, `session.test.ts` |
| AC-14 | account screen renders `sub`/groups from mocked `getMe` | `__tests__/account.test.tsx` |
| AC-15 | token expiring in < 5 min triggers refresh; failed refresh clears session; `refreshSession()` works | `session.test.ts` (fake timers, mocked `refreshAsync`) |
| AC-16 | sign-out clears memory + sessionStorage and builds the `/logout` URL | `session.test.ts` |
| AC-17 | callback with wrong/missing state or `error` → no tokens stored, error text + retry button | `__tests__/auth-callback.test.tsx` |
| AC-18 | admin session separate from user session; admin login screen calls `getAdminMe` | `session.test.ts`, `__tests__/admin-login.test.tsx` |
| AC-19 | mock mode: role picker, no `fetch`/network calls, `/me` mock matches the role | `mock.test.ts` |
| AC-20 | `check:secrets` on `dist/`; test that refresh token goes to `sessionStorage`, never `localStorage` | `npm run check:secrets`, `session.test.ts` |
| AC-21 | manual M1 run on `dev-<name>`: sign up, sign in, account screen shows `/me`; admin login with TOTP shows `/admin/me` | steps + result in README Security (via `/spec-verify`) |

Quality gates: `cd infra && terraform test`; `cd backend && gofmt -l . && go vet ./... && go test ./...`; `cd frontend && npm run typecheck && npm test && npx expo export --platform web && npm run check:build && npm run check:secrets`.

## Risks
- **R-1 (blocker for AC-5, AC-21): no HTTP API in Terraform.** Nobody owns the `api` module (HTTP API, Lambda from ECR image, integration, CORS from 014, Lambda env). Without it 002 can't attach authorizers, and M1 can't be shown. Mitigation: decide in the sync who builds the `api`+`ecr` modules (proposal: extend 003 with an infra slice, or a new feature before 011). 002's slices 1–3 don't wait for it.
  - **Resolution (2026-11-25, decided by the 002 owner; announce in the team chat, 003/011 owners to review):** 002 builds the missing infra slices itself, following ARCHITECTURE §3.6, §4 (CORS) and §5 (modules, IAM): `ecr` (repository + lifecycle keep 10), `data` (DynamoDB single table only; the image bucket stays with 007), `api` (Lambda from the ECR image by digest, arm64, IAM role per §5 DynamoDB row + basic execution, log group with 14-day retention, HTTP API with CORS from 014, `$default` stage with auto-deploy, Lambda permission). The Lambda + API are only created when `image_digest` is set (deploy order §5: ECR first, push image, then apply with the digest). Tasks T-20, T-21, then T-13.
- **R-2: `/me` changes from "any pool" (003 spec) to User Pool only.** Needs a one-line note in the 003 spec; no code change in `/me`.
- **R-3: Hosted UI is English** on the Lite tier (classic Hosted UI). Accepted for now (spec open question); Managed Login with German would need the Essentials tier (per-MAU cost above the free tier, check in 013).
- **R-4: Cognito default e-mail** is limited to ~50 mails/day. Fine for dev and the demo; SES would be needed for real use (out of scope).
- **R-5: `expo-auth-session` on web with `output: "single"`** – resolved by the T-6 spike (2026-11-25): `promptAsync` opens a **popup** on web, and `AuthRequest` keeps `state`/`codeVerifier` only in memory. Decision: no `promptAsync`, no `maybeCompleteAuthSession`. Full-page redirect instead: `new AuthRequest({ usePKCE: true, responseType: Code })` → `makeAuthUrlAsync(discovery)` → store `{ state, codeVerifier }` in `sessionStorage` → `window.location.assign(url)`. The callback page compares `state` itself and calls `exchangeCodeAsync` with `extraParams: { code_verifier }` and the identical `redirectUri`. Refresh with `refreshAsync` (keeps the old refresh token if Cognito returns none). Discovery document built by hand from the Cognito domain (no network fetch). `expo-web-browser` stays installed as a peer dependency.
- **R-6: Terraform AWS provider 6.x attribute names** (`user_pool_tier`, `managed_login_version`) must match the pinned 6.71.0; the implementer checks the provider docs.
- **R-7: Destroying a pool deletes all users.** `deletion_protection` is only on `prod`; dev stages lose test users on destroy (acceptable).

## ADRs needed
- **ADR-007 – Auth client library (proposed):** `expo-auth-session` (+ `expo-crypto`, `expo-web-browser`) for Hosted UI + PKCE. Alternatives: `oidc-client-ts` (web only, would need a second solution for native), Amplify Auth (large bundle, pulls in more than we need, its Hosted UI mode still needs config for two pools). Chosen because it is Expo-native, works on web now and on native later, and keeps the bundle small.
