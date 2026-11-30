---
id: 016
spec: ./spec.md
---

# 016 – Plan

## Approach
New package `backend/internal/profile/` (handler, service, store, as in CONVENTIONS §4) on top of the 003 skeleton. The handler takes identity from `auth.FromRequest`, rejects Admin Pool issuers, validates the body, and calls a service. The service creates the profile with a conditional `PutItem` (`attribute_not_exists(PK)`); on `ddb.ErrConditionFailed` it reads the existing item with `GetItem` and returns it (`200`). `GET /me/profile` is a `GetItem`. No GSI, no Scan, no new AWS resources (ARCHITECTURE §3, CONVENTIONS §3).

Wiring: `newHandler` in `cmd/api/main.go` currently ignores `store` (`_ = store`). It will call `profile.Register(mux, store, cfg.AdminPoolID)` and drop the placeholder. `newHandler` gets the admin pool ID as a parameter (tests pass it directly).

Admin check: `config` gets an optional `ADMIN_POOL_ID`. A new helper `auth.Claims.IssuedByPool(poolID)` is true when the `iss` ends with `/<poolID>` (region-independent, Cognito issuer is `https://cognito-idp.<region>.amazonaws.com/<poolId>`). When `ADMIN_POOL_ID` is empty (local dev) the check is skipped. In AWS the User Pool authorizer already keeps Admin tokens out, so this is defense in depth (CLAUDE.md rule 1).

Spec alignment (done before implementation, see Risks): the validation error code is `VALIDATION_ERROR` (as in `apierr.Validation`), not `VALIDATION`. The route map in CONVENTIONS §2 / ARCHITECTURE and `PROFILE` in CONVENTIONS §3 are updated.

## Affected components
- [ ] `infra/` – nothing now. The api/data stacks (not built yet, feature 001/003 follow-ups) must add routes `POST /users` and `GET /me/profile` with the User Pool authorizer, env `ADMIN_POOL_ID`, and `dynamodb:GetItem`/`PutItem` on the table.
- [x] `backend/` – `internal/profile/`, `internal/platform/auth` (helper), `internal/platform/config` (`ADMIN_POOL_ID`), `cmd/api/main.go` (wiring).
- [ ] `frontend/` – nothing (call after login is feature 014/015).
- [ ] `loadtest/` – nothing.

## IaC changes
None in this feature. Scale-to-zero is unaffected (no new resources).

## API / handler changes
- `POST /users` → `profile.Handler.Create`
  1. `auth.FromRequest` else `401 UNAUTHORIZED`; `IssuedByPool(adminPoolID)` → `403 FORBIDDEN`.
  2. Read body with `http.MaxBytesReader` (1 KB), decode with a struct that only has `firstName`/`lastName` (unknown fields like `id`, `email`, `role` are ignored, AC-3). Invalid JSON → `400 VALIDATION_ERROR`.
  3. Validate: trim, non-empty, ≤ 50 runes, no control characters (`unicode.IsControl`).
  4. `service.Create(ctx, sub, first, last)`: build item (`PK=USER#<sub>`, `SK=PROFILE`, `firstName`, `lastName`, `createdAt`, `updatedAt` in UTC RFC3339, clock injectable for tests), `PutItem` with condition `attribute_not_exists(PK)`. On `ErrConditionFailed`: `GetItem` and return `created=false`.
  5. `201` if created, else `200`; body = `Profile{id, firstName, lastName, createdAt, updatedAt}`.
- `GET /me/profile` → `profile.Handler.Get`: same auth checks, `GetItem` → `200`, `ddb.ErrNotFound` → `404 PROFILE_NOT_FOUND`.
- Store access sits behind a small `profile.store` interface (`Get`, `PutIfAbsent`) implemented on top of `ddb.Store`, so handler tests need only the in-memory fake from 003 (supports `attribute_not_exists`, memory.go).
- Other errors → `500 INTERNAL` via `apierr` (no details leaked). Response `Content-Type: application/json`.

## Frontend changes
None.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| Lambda role (already planned in ARCHITECTURE §Security) | `dynamodb:GetItem`, `dynamodb:PutItem` | table ARN only (no index ARNs needed) |

Also: identity only from validated claims, never from the body; User Pool authorizer on both routes; handler-level Admin-issuer rejection; body size limit; names never logged (logging middleware only logs `userId`=sub); no CORS change.

## Observability
- **Logs:** existing one-line request log (003 AC-6). The handler logs no names or e-mail.
- **Metrics:** built-in Lambda/API Gateway metrics only.
- **Alarms:** none (feature 010).

## Test strategy
All tests are offline Go tests (`httptest`, in-memory fake store, `auth.WithClaims` helper). Location `backend/internal/profile/*_test.go` unless noted. Run: `cd backend && gofmt -l . && go vet ./... && go test ./...`.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Handler test: valid POST → 201, body fields, item `USER#<sub>`/`PROFILE` in fake store (`handler_test.go`) | `go test ./internal/profile/` |
| AC-2 | Service/handler test: second POST with other body → 200, existing profile, `createdAt` unchanged; concurrent test with N goroutines → exactly one 201 (`-race`) | `go test -race ./internal/profile/` |
| AC-3 | Handler test: body with `id`, `sub`, `email`, `role` → stored under token `sub`, fields not stored | `go test ./internal/profile/` |
| AC-4 | Table-driven validation test: missing/empty/whitespace/51 runes/control char/invalid JSON/oversized body → 400 `VALIDATION_ERROR`, store untouched; trim case stores trimmed | `go test ./internal/profile/` |
| AC-5 | Handler test: seeded profile → `GET /me/profile` 200 | `go test ./internal/profile/` |
| AC-6 | Handler test: no profile → 404 `PROFILE_NOT_FOUND` | `go test ./internal/profile/` |
| AC-7 | Handler test: no header / no `sub` on both routes → 401 `UNAUTHORIZED` | `go test ./internal/profile/` |
| AC-8 | Handler test: `iss` of the admin pool with `ADMIN_POOL_ID` set → 403 `FORBIDDEN` on both routes; unit test for `IssuedByPool` in `platform/auth`; config test for optional `ADMIN_POOL_ID` | `go test ./internal/profile/ ./internal/platform/...` |
| AC-9 | Handler test: profiles A and B seeded, A's call returns only A's | `go test ./internal/profile/` |
| AC-10 | Recording wrapper around the fake store asserts only `GetItem`/`PutItem` are called; test captures the log output of a request through `newHandler` and asserts it contains neither name nor e-mail (`cmd/api/main_test.go`) | `go test ./internal/profile/ ./cmd/api/` |
| AC-11 | Quality gate | `cd backend && gofmt -l . && go vet ./... && go test ./...` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Spec says `VALIDATION`, `apierr` uses `VALIDATION_ERROR` | certain | low | Spec changed to `VALIDATION_ERROR` before implementation (apierr is the shared contract) |
| `ADMIN_POOL_ID` empty in AWS → admin check skipped | low | low | API Gateway authorizer already blocks Admin tokens; infra must set the variable (noted under IaC); local-only default |
| CONVENTIONS/ARCHITECTURE route map and `PROFILE` row out of date | certain | medium | Update both before code (shared files, small commit, announce in team chat) |
| Concurrent first calls create two items | low | medium | Conditional put + `-race` concurrency test |
| In-memory fake differs from real DynamoDB conditions | low | low | Only `attribute_not_exists(PK)` is used, already covered by fake tests and the SDK mapping |
| Names are personal data (GDPR) | medium | medium | Not logged, own-profile read only; delete/export explicitly out of scope |

## ADRs needed
- [ ] None. Profile item and routes follow CONVENTIONS §3/§2 and ADR-002 (plain `net/http`). Open ADR-002 status `proposed` does not block this feature.
