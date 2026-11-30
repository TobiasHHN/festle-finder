---
id: 002
title: Auth – User Pool + Admin Pool, JWT authorizers, login in Expo
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-25
---

# 002 – Auth: User Pool + Admin Pool, JWT authorizers, login in Expo

## Problem / Goal
Nobody can sign in yet: there are no Cognito pools, the HTTP API has no JWT authorizers, and the Expo app has only the `setTokenProvider` hook from 014. This feature adds the two Cognito pools (Terraform module `auth`), the two JWT authorizers on the HTTP API, and sign-up / sign-in / sign-out in the Expo web app via the Cognito Hosted UI (Authorization Code + PKCE). Outcome (milestone M1): a user signs up and signs in from the CloudFront-hosted app, the app calls `GET /me` with the ID token through the User Pool authorizer and shows the returned `sub` and groups. An admin signs in separately against the Admin Pool (with MFA).

## User stories
- As a **visitor**, I want to sign up and sign in with e-mail and password so that I can later request the organizer role (FR-1).
- As a **visitor or organizer**, I want to sign out so that nobody else uses my session on a shared device (FR-1).
- As an **organizer**, I want my token to carry the `creator` group after approval so that the backend lets me manage events (groundwork for 008).
- As an **admin**, I want a separate sign-in with MFA against the Admin Pool so that admin rights can't be obtained by self sign-up (FR-2).
- As an **engineer of later features**, I want the authorizers and the app's token provider to exist so that my routes only have to check groups/issuer.

## Role model (decided for this feature)
| Role | Token | How the backend recognizes it |
|---|---|---|
| Visitor (`viewer`) | User Pool ID token | issuer = User Pool and `cognito:groups` does **not** contain `creator`. **No `viewer` group membership is assigned** (no trigger, no extra Lambda) |
| Organizer (`creator`) | User Pool ID token | issuer = User Pool and `cognito:groups` contains `creator` (added only by admin approval, ADR-005 / 008) |
| Admin | Admin Pool ID token | issuer = Admin Pool |

This deviates from GeneralSpecs §2 ("group `viewer`, assigned automatically"). GeneralSpecs §2 and ARCHITECTURE §3.3 must be updated before this spec is approved (see Open questions).

## Acceptance criteria

### Infrastructure (Terraform module `infra/modules/auth`, wiring in the `api` module)
- **AC-1** (user pool): Given `terraform plan -var stage=dev-<name>`, then it creates a User Pool `partyfinder-<stage>-users` with self sign-up enabled, e-mail as username, e-mail verification required, a password policy (≥ 8 chars, upper, lower, digit), the group `creator`, and the tags from CONVENTIONS §1.
- **AC-2** (admin pool): Given the same plan, then it creates an Admin Pool `partyfinder-<stage>-admins` with self sign-up **disabled** (`allow_admin_create_user_only = true`), MFA `ON` with TOTP only (no SMS, so no SMS cost), and no groups.
- **AC-3** (app clients): Given the plan, then each pool has exactly one public app client (no client secret) that allows only the `code` OAuth flow with scopes `openid email profile`, and whose callback/logout URLs are the stage's CloudFront domain (`https://<domain>/auth/callback`, `https://<domain>/`) plus `http://localhost:8081/...` on `dev-*` stages only. The admin client uses `/admin/auth/callback`.
- **AC-4** (hosted UI domains): Given the plan, then each pool has a Cognito prefix domain (`partyfinder-<stage>-users`, `partyfinder-<stage>-admins`). No custom domain (ADR-006).
- **AC-5** (JWT authorizers): Given the HTTP API exists, when the plan runs, then it has two JWT authorizers: `users` (issuer = User Pool URL, audience = user app client ID) and `admins` (issuer = Admin Pool URL, audience = admin app client ID). `GET /me` uses `users`; `GET /admin/me` uses `admins`; `GET /health` has no authorizer.
- **AC-6** (outputs): Given `terraform apply` has run, then `terraform output` provides the pool IDs, client IDs and Hosted UI domains for both pools, so feature 011 can pass them to the Expo build as `EXPO_PUBLIC_*` variables, and the pool IDs/issuers to the Lambda as env vars.
- **AC-7** (offline tests): Given `terraform test` with the mocked provider (no credentials), then tests assert AC-1…AC-5 (self sign-up flags, MFA, no client secret, allowed flows, callback URLs per stage type, authorizer issuer/audience, route-to-authorizer mapping).

### Backend
- **AC-8** (admin test route): Given a request to `GET /admin/me` whose claims have `iss` = Admin Pool issuer (pool from env `ADMIN_POOL_ID`), then it returns `200` with `{ "sub", "groups": [], "issuer" }` (same shape as `/me`, feature 003).
- **AC-9** (admin issuer check): Given a request to `GET /admin/me` whose `iss` is the User Pool issuer (or missing), then it returns `403` `FORBIDDEN`, even if the request reached the handler. A User Pool token never passes an admin check (ARCHITECTURE §3.3).
- **AC-10** (role helper): Given claims, when the shared helper in `internal/platform/auth` resolves the role, then: User Pool issuer + `creator` in groups → `creator`; User Pool issuer without `creator` → `viewer`; Admin Pool issuer → `admin`; any other issuer → no role (handlers return `403`). Table-driven tests cover all four cases.

### Frontend (Expo web)
- **AC-11** (sign-in): Given a signed-out user on the app, when they press "Anmelden", then the browser goes to the User Pool Hosted UI with an Authorization Code + PKCE request (`code_challenge_method=S256`, random `state`), and after sign-in returns to `/auth/callback`, which exchanges the code for tokens and shows the user as signed in.
- **AC-12** (sign-up): Given the Hosted UI, when a new user registers with e-mail + password and confirms the e-mail code, then they land back in the app signed in, and `GET /me` returns their `sub` with `groups: []` (role visitor).
- **AC-13** (token on requests): Given a signed-in user, when any API route function is called, then the request carries `Authorization: Bearer <ID token>` via the 014 `setTokenProvider` hook. Signed out, no `Authorization` header is sent and public routes still work.
- **AC-14** (M1 check screen): Given a signed-in user, when the app shows the account screen, then it calls `GET /me` and displays `sub` and the groups returned by the API (not decoded locally).
- **AC-15** (refresh): Given an ID token that expires in < 5 min, when an API call is made, then the app first refreshes the tokens with the refresh token. The app also offers `refreshSession()` so feature 008/015 can force a refresh after approval (ADR-005). If the refresh fails, the user is signed out.
- **AC-16** (sign-out): Given a signed-in user, when they press "Abmelden", then local tokens are deleted and the browser is sent to the Hosted UI `/logout` endpoint, returning to `/`. A following API call carries no token.
- **AC-17** (state / errors): Given a callback with a missing or wrong `state`, or an `error` parameter, then no tokens are stored and the app shows a German error message with a "Erneut anmelden" button.
- **AC-18** (admin sign-in): Given the hidden route `/admin/login`, when an admin signs in via the Admin Pool Hosted UI (password + TOTP), then the app stores the admin session separately from any user session, calls `GET /admin/me` and shows `sub` and issuer. The full admin UI is feature 015.
- **AC-19** (mock mode): Given `EXPO_PUBLIC_USE_MOCKS=true`, then sign-in is replaced by a mock session (selectable role `viewer` / `creator` / `admin`) without network calls, so stream C can build role-based UI without Cognito.
- **AC-20** (no secrets / storage): Given the `dist/` output, then it contains no client secret (the clients have none). Refresh tokens are stored only in `sessionStorage` (web), never in `localStorage`, and tokens are never logged.

### Milestone
- **AC-21** (M1 end-to-end): Given a deployed `dev-<name>` stage, when a new user signs up in the CloudFront-hosted app, signs in and opens the account screen, then `GET /me` succeeds through the User Pool authorizer and shows the user's `sub` and groups. Evidence (manual run, steps + result) is added to the README Security section.

## API contract
| Method | Path | Authorizer | Success | Errors |
|---|---|---|---|---|
| GET | `/me` | `users` (User Pool) | 200 | 401 (from API GW or 003 handler) |
| GET | `/admin/me` | `admins` (Admin Pool) | 200 | 401, 403 `FORBIDDEN` |

`/me` is defined and implemented by 003. 002 only attaches the authorizer. `/admin/me` is new (see Open questions: CONVENTIONS route map).

Response (`/me` and `/admin/me`):
```json
{ "sub": "7a1c...", "groups": ["creator"], "issuer": "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_XXXX" }
```
Error:
```json
{ "error": { "code": "FORBIDDEN", "message": "admin token required" } }
```

Cognito endpoints the app uses (not our API): `/oauth2/authorize`, `/oauth2/token` (code + refresh), `/logout` on each pool's Hosted UI domain.

Frontend config (`EXPO_PUBLIC_*`, public by design): `COGNITO_USER_DOMAIN`, `COGNITO_USER_CLIENT_ID`, `COGNITO_ADMIN_DOMAIN`, `COGNITO_ADMIN_CLIENT_ID` (exact names in plan.md; the redirect base is the page origin at runtime). Backend env: `USER_POOL_ID`, `ADMIN_POOL_ID` (issuer check via `Claims.IssuedByPool`, as in 016; renamed in planning 2026-11-25, naming only).

## Data model / access patterns
None. No DynamoDB items. Identity and groups live only in Cognito and in the token. The user profile is feature 016.

## Non-functional
- **Security:**
  - Authorization Code + PKCE, no implicit flow, no client secret in the browser. `state` is checked on every callback.
  - Admin Pool: no self sign-up, TOTP MFA required. User Pool and Admin Pool tokens are kept apart (different audiences, authorizers, issuer check in the handler: AC-9, AC-10).
  - The backend never trusts the UI: role-based buttons are UX only (NFR-3).
  - Tokens: ID/access tokens in memory, refresh token in `sessionStorage` (cleared when the tab closes). Token lifetimes: ID/access 60 min, refresh 1 day (users) / 8 h (admins). Final values are set in the plan.
  - No new IAM permissions for the Lambda. `AdminAddUserToGroup` stays with 008 (ADR-005).
- **Performance:** the JWT authorizer validates locally against cached JWKS (no extra Lambda). Token refresh only happens when the token is about to expire.
- **Cost / scale-to-zero:** Cognito Lite tier is free up to 10,000 MAU, and HTTP API JWT authorizers have no extra charge. TOTP instead of SMS avoids SMS costs. No trigger Lambda. Idle cost: 0.

## Out of scope
- Organizer request and approval (`POST /organizer-requests`, `AdminAddUserToGroup`): feature 008, screens 015.
- Admin screens beyond sign-in and the `/admin/me` check: 015.
- User profile with first/last name: 016.
- ~~Creating the HTTP API, the Lambda and ECR in Terraform (003/011).~~ Changed 2026-11-25 (owner decision, see open question "HTTP API + Lambda in Terraform" and plan R-1 "Resolution"): 002 builds the `ecr`, `data` (table only) and `api` modules. Deploy scripts stay with 011.
- Social login (Google, Apple), custom domain for the Hosted UI, custom-branded or fully German Hosted UI pages (Managed Login branding is optional, only if free on the Lite tier).
- Native iOS/Android deep-link redirects (web first, NFR-6).
- Creating admin users: done manually by a human (`aws cognito-idp admin-create-user`) and documented in the README.

## Open questions
- [x] **GeneralSpecs §2 + ARCHITECTURE §2.2/§3.3:** visitor = User Pool token without `creator`, no group assigned. Agreed 2026-11-25, changelog updated.
- [x] **CONVENTIONS §2 route map:** `GET /admin/me` added. Agreed 2026-11-25, changelog updated.
- [x] **HTTP API + Lambda in Terraform:** the 003 spec puts "HTTP API, authorizers" out of scope, and nothing in `infra/` creates an HTTP API yet. Who builds the `api` module (HTTP API, Lambda, routes) that 002 attaches its authorizers to: 003 or 011? AC-5 and AC-21 depend on it. (owner: TBD, sync) **Resolved 2026-11-25:** 002 builds `ecr`, `data` and `api` itself (plan R-1 "Resolution", tasks T-20, T-21, T-13); 003/011 owners to review.
- [ ] **Auth client library:** `oidc-client-ts` vs. Expo `expo-auth-session` vs. Amplify Auth (Hosted UI mode). Decided in `/spec-plan` as ADR-007. (owner: Tobias Kuder)
- [ ] **German Hosted UI:** the classic Hosted UI is English only; Managed Login supports German but may need the Essentials tier. Is an English login page acceptable for the project? (owner: TBD, sync)

## README impact
- [x] Architecture – Cognito User Pool + Admin Pool, two JWT authorizers, sign-in flow (Hosted UI, Code + PKCE).
- [x] Infrastructure as Code – Terraform module `auth`, authorizers in the `api` module, offline `terraform test`.
- [x] Security – role model (visitor = no group, creator via approval, admin pool with MFA and no self sign-up), PKCE, token storage, issuer check in the backend, M1 evidence (AC-21).
- [ ] Monitoring – none.
- [x] User Experience – sign-in, sign-up, sign-out, account screen with `/me`.
- [ ] Scalability & Load Testing – none.
- [x] Pricing – Cognito Lite free tier (10,000 MAU), TOTP instead of SMS, authorizers free.
