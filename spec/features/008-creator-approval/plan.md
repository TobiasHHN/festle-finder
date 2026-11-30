---
id: 008
spec: ./spec.md
---

# 008 – Plan

## Approach
New package `backend/internal/orgreq/` (handler, service, validate; same structure as `internal/event` from 004 and `internal/profile` from 016) on top of the 003 skeleton. User handlers require a User Pool token (`auth.RoleOf` = viewer for `POST`, viewer or creator for `GET /me/…`); admin handlers require `RoleAdmin`. The service stores the request item `USER#<sub>` / `ORGREQ` with conditional writes and lists requests with one `Query` on GSI2 `ORGREQ#<status>` (ARCHITECTURE §2.4, CONVENTIONS §3 AP-4/AP-5, ADR-005).

Approve calls Cognito through a small interface so tests use a fake:
```go
type GroupAdder interface { AddToCreator(ctx context.Context, username string) error }
```
The real implementation lives in a new `internal/platform/cognito` package (AWS SDK v2 `cognitoidentityprovider`, `AdminAddUserToGroup` with `UserPoolId` from `USER_POOL_ID`, `GroupName = "creator"`) and maps `UserNotFoundException` to `cognito.ErrUserNotFound`. Order on approve: read (must be `pending`) → Cognito → conditional `UpdateItem` (`#status = :pending`). Retrying is safe because adding an existing member is a no-op in Cognito.

Infra: one new scoped IAM statement in `infra/modules/api` plus a `user_pool_arn` input. Routes need no change (catch-alls).

## Affected components
- [x] `infra/` – `modules/api`: variable `user_pool_arn`, IAM policy `cognito-creator-group` (`cognito-idp:AdminAddUserToGroup` on that ARN); root `main.tf` passes `module.auth.user_pool_arn`; tests in `infra/tests/api.tftest.hcl`.
- [x] `backend/` – `internal/orgreq/` (new), `internal/platform/cognito/` (new), `cmd/api/main.go` (wiring + Cognito client), `go.mod` (`service/cognitoidentityprovider`).
- [x] `frontend/` – mock files `src/api/mocks/organizer-request.json`, `admin-organizer-requests.json` only.
- [ ] `loadtest/` – none.

## IaC changes
- `infra/modules/api/variables.tf`: `variable "user_pool_arn" { type = string }`.
- `infra/modules/api/main.tf`: new `aws_iam_role_policy "cognito"` on the existing Lambda role:
  ```hcl
  Statement = [{ Effect = "Allow", Action = ["cognito-idp:AdminAddUserToGroup"], Resource = [var.user_pool_arn] }]
  ```
- `infra/main.tf`: `user_pool_arn = module.auth.user_pool_arn` in `module "api"`.
- No new resources with hourly cost, no route changes (`POST /organizer-requests`, `GET /me/organizer-request` → `ANY /{proxy+}` with `users` authorizer; `/admin/organizer-requests*` → `ANY /admin/{proxy+}` with `admins` authorizer). Lambda env `USER_POOL_ID` already exists (002 T-13).

## API / handler changes
`orgreq.Register(mux, store, groups GroupAdder, userPoolID, adminPoolID, opts...)` (options: clock), Go 1.22 patterns:
- `POST /organizer-requests` → `Create`
- `GET /me/organizer-request` → `GetMine`
- `GET /admin/organizer-requests` → `List`
- `POST /admin/organizer-requests/{userId}/approve` → `Approve`
- `POST /admin/organizer-requests/{userId}/reject` → `Reject`

Common: claims + non-empty `sub` else 401; role check before reading the body (AC-12, AC-13):
- `Create`: `RoleCreator` → 409 `ALREADY_APPROVED` (AC-5); `RoleViewer` → continue; else 403.
- `GetMine`: viewer or creator; else 403.
- admin routes: `RoleAdmin`; else 403.

`Create`: `MaxBytesReader` 4 KB, decode into `Input{DisplayName, Contact, Note}` (other fields ignored), validate (trim, rune lengths, control chars, e-mail plausibility per AC-2). Service:
1. `PutItem` with `attribute_not_exists(PK)` → 201.
2. On `ErrConditionFailed`: `GetItem`; `pending` → 409 `REQUEST_PENDING`; `approved` → 409 `ALREADY_APPROVED`; `rejected` → `PutItem` of a fresh pending item with condition `#status = :rejected` → 201 (AC-4); if that condition fails (state changed concurrently) → re-read and map as above.

Item: `PK=USER#<sub>`, `SK=ORGREQ`, `GSI2PK=ORGREQ#pending`, `GSI2SK=<createdAt>`, fields `userId, displayName, contact, note, status, createdAt, updatedAt` (`decidedBy`/`decidedAt` absent → JSON `null`).

`GetMine`: `GetItem` → 200 / 404 `ORGANIZER_REQUEST_NOT_FOUND`.

`List`: `status` (default `pending`, enum), `limit` (default 20, 1–100), `cursor` (base64url JSON of `PK, SK, GSI2PK, GSI2SK`; must have `GSI2PK = ORGREQ#<status>`, `SK = ORGREQ`, `PK = USER#<x>` – same hardening as 004 T-10) → `Query{Index: GSI2, GSI2PK = ORGREQ#<status>, ScanForward: true}` (AC-7).

`Approve(adminSub, userID)`: `GetItem` → missing 404; not `pending` → 409 `REQUEST_NOT_PENDING` (no Cognito call); `groups.AddToCreator(userID)` → `cognito.ErrUserNotFound` → 404 `USER_NOT_FOUND`, other error → 500 `INTERNAL`; then `UpdateItem SET #status = :approved, decidedBy = :a, decidedAt = :t, updatedAt = :t, GSI2PK = :gpk` with condition `#status = :pending`; `ErrConditionFailed` → 409. Response 200 with the updated item (AC-8, AC-10, AC-11).

`Reject`: same without Cognito, `status = rejected` (AC-9).

`userId` path value: must be non-empty, ≤ 128 chars, no `#` or control characters, else 404 (it is a key component).

Errors: `apierr` codes from the spec; other errors → 500 without details. The handlers log nothing; the request log only carries `userId` = caller `sub`.

`cmd/api/main.go`: build `cognito.NewClient(ctx, cfg.AWSRegion, cfg.UserPoolID)` once at start (no network call at init), pass it to `orgreq.Register`. Empty `USER_POOL_ID` → `AddToCreator` returns an error (fail closed; local dev without Cognito gets 500 on approve, all other routes work).

## Frontend changes
Mock data only: `frontend/src/api/mocks/organizer-request.json` (one pending request in the response shape) and `admin-organizer-requests.json` (`{items: [2–3 pending requests], nextCursor: null}`). No client functions or screens (015).

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| Lambda role `partyfinder-<stage>-api` (exists) | `dynamodb:GetItem`, `PutItem`, `UpdateItem` | table ARN (already granted) |
| same | `dynamodb:Query` | `<table ARN>/index/*` (already granted) |
| same | **`cognito-idp:AdminAddUserToGroup`** (new) | **User Pool ARN only** (not the Admin Pool, no `*`) |

Also: identity only from the token; role check per route before body parsing; admin approval is the only path into `creator`; `contact`/`note` never logged and only returned to the owner or admins; 4 KB body limit; cursor bound to the queried status; `userId` path value validated.

## Observability
- **Logs:** existing one-line request log. The `orgreq` package logs nothing else (no names, e-mails or notes). A failed Cognito call is logged by the handler as one error line with `error` type and the admin `sub`, without request content.
- **Metrics:** built-in Lambda / API Gateway metrics.
- **Alarms:** none (feature 010).

## Test strategy
Offline Go tests (`httptest`, `auth.WithClaims`, in-memory fake store, fake `GroupAdder` recording calls and returning configurable errors, fixed clock). Location `backend/internal/orgreq/*_test.go` unless noted. Run: `cd backend && go vet ./... && go test ./...`; infra: `cd infra && terraform init -backend=false && terraform test`.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Handler test: viewer POST → 201, response fields, stored item with `GSI2PK=ORGREQ#pending`, `GSI2SK=createdAt` | `go test ./internal/orgreq/` |
| AC-2 | Table-driven validation test (displayName missing/blank/101 runes, contact missing/no `@`/two `@`/no dot in domain/255 chars, note 501, control chars, `\n` allowed in note only, invalid JSON, body > 4 KB, identity fields ignored) → 400, store untouched (`validate_test.go`, `handler_test.go`) | `go test ./internal/orgreq/` |
| AC-3 | Second POST while pending → 409 `REQUEST_PENDING`, item unchanged; while approved → 409 `ALREADY_APPROVED`; concurrent first POSTs (N goroutines) → exactly one 201 | `go test ./internal/orgreq/` (race via Docker, see Risks) |
| AC-4 | Seed rejected item; POST → 201, new `createdAt`, `decidedBy/decidedAt` null, appears in pending list | `go test ./internal/orgreq/` |
| AC-5 | User Pool token with `creator` → POST 409 `ALREADY_APPROVED`, store untouched | `go test ./internal/orgreq/` |
| AC-6 | GET `/me/organizer-request` as viewer and as creator → 200; without item → 404 `ORGANIZER_REQUEST_NOT_FOUND` | `go test ./internal/orgreq/` |
| AC-7 | Seed pending/approved/rejected for several users; list per status, oldest first, one `Query` on GSI2 (recording store); paging limit 2; `status=foo`, `limit=0/101/abc`, malformed and cross-status cursor → 400 | `go test ./internal/orgreq/` |
| AC-8 | Approve pending → 200, fake Cognito called once with `username=U`, call happens before the update (fake checks item still pending when called), item `approved` with `decidedBy` = admin sub, `GSI2PK=ORGREQ#approved` | `go test ./internal/orgreq/` |
| AC-9 | Reject pending → 200, Cognito not called, item `rejected` | `go test ./internal/orgreq/` |
| AC-10 | Approve/reject unknown user → 404; already approved/rejected → 409, Cognito not called; store wrapper changing status between read and update → 409, item unchanged | `go test ./internal/orgreq/` |
| AC-11 | Fake Cognito error → 500, item still pending, retry succeeds; `ErrUserNotFound` → 404 `USER_NOT_FOUND`; update failure after Cognito success → retry calls Cognito again and completes; `cognito` client test maps `UserNotFoundException` and sends pool ID + group `creator` (`internal/platform/cognito/client_test.go`, stub API) | `go test ./internal/orgreq/ ./internal/platform/cognito/` |
| AC-12 | All 5 routes without claims / empty `sub` → 401 | `go test ./internal/orgreq/` |
| AC-13 | User routes with admin token and unknown issuer → 403; admin routes with viewer, creator and unknown issuer → 403; store and Cognito saw zero calls | `go test ./internal/orgreq/` |
| AC-14 | Body with `userId` of another user → stored under token `sub`; no route exposes another user's request to User Pool tokens (covered by AC-13 matrix) | `go test ./internal/orgreq/` |
| AC-15 | Recording store: only `GetItem/PutItem/UpdateItem/Query` with key; request-log capture via `newHandler` contains no displayName/contact/note (`cmd/api/main_test.go`) | `go test ./internal/orgreq/ ./cmd/api/` |
| AC-16 | `infra/tests/api.tftest.hcl`: policy `cognito` has exactly `cognito-idp:AdminAddUserToGroup` on `var.user_pool_arn` (mocked ARN), no `*`, admin pool ARN not referenced; root test passes `module.auth.user_pool_arn` | `cd infra && terraform test` |
| AC-17 | Quality gate | `cd backend && go vet ./... && go test ./...` (gofmt via `tr -d '\r'` on Windows), `cd infra && terraform test` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Adding `service/cognitoidentityprovider` with `go get` upgrades the AWS SDK core and bumps `go` to 1.24 (happened in 004), breaking the `golang:1.23` Dockerfile | high | medium | Pin a `cognitoidentityprovider` version compatible with `aws-sdk-go-v2 v1.36.3`; check that the `go` directive stays `1.23` |
| Cognito username ≠ `sub` | low | high | User Pool has `username_attributes = ["email"]`, so the username is the `sub`. Confirm once on the dev stage (with 002 T-14 / 004 T-8) |
| User sees `creator` only after a token refresh | certain | low | Expected (ADR-005); 015 forces `refreshSession()` once `GET /me/organizer-request` shows `approved` |
| Approve succeeds in Cognito but the DynamoDB update fails | low | low | Request stays `pending`; retrying approve is idempotent (AC-11) |
| `-race` cannot run on Windows without gcc | certain | low | Run `go test -race ./...` in `golang:1.23` via Docker (done for 004) |
| Real Cognito / DynamoDB behavior not covered offline | medium | medium | Smoke test on the dev stage together with 004 T-8 / 002 T-14 (human task) |

## ADRs needed
- None. ADR-005 (flow + IAM) is accepted; the Cognito SDK client is an implementation detail.
