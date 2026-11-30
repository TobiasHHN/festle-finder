---
id: 004
spec: ./spec.md
---

# 004 – Plan

## Approach
New package `backend/internal/event/` (handler, service, store, validate, as in CONVENTIONS §4 and like `internal/profile` from 016) on top of the 003 skeleton. The handler takes identity from `auth.FromRequest`, requires `auth.RoleOf(...) == RoleCreator` (User Pool issuer + group `creator`), decodes and validates the body, and calls a service. The service builds the DynamoDB item including the GSI keys and writes it with conditional `PutItem` / `DeleteItem`; `GET /me/events` is one `Query` on GSI2 (ARCHITECTURE §3, CONVENTIONS §3, ADR-004).

Two small shared helpers are needed and built first:
- `internal/platform/geo`: `Encode(lat, lng, precision) string` (standard base32 geohash). 005 later adds cell coverage of a bounding box to the same package.
- `internal/platform/ddb`: conditional `DeleteItem` and equality conditions (`a = :v` joined by `AND`, with `#name` placeholders) in the in-memory fake. Shared file from 003 → small commit, announced in the team chat (CLAUDE.md §7).

IDs are ULIDs from `github.com/oklog/ulid/v2` (monotonic entropy, injectable generator for tests). The clock is injectable as in 016. No infra change: all four routes already fall into the `ANY /{proxy+}` User Pool catch-all, and the Lambda role already has the needed DynamoDB actions.

## Affected components
- [ ] `infra/` – none (verified: `infra/modules/api/routes.tf` catch-all, IAM from 002 T-21).
- [x] `backend/` – `internal/event/` (new), `internal/platform/geo/` (new), `internal/platform/ddb/` (conditional delete + fake conditions), `cmd/api/main.go` (wiring), `go.mod` (`oklog/ulid/v2`).
- [x] `frontend/` – mock files `src/api/mocks/events.json` and `me-events.json` only (no screens, no client functions; those come with 005/006/015).
- [ ] `loadtest/` – none.

## IaC changes
None. No new resources, scale-to-zero unchanged. `GET /events/{id}` stays the explicit public route (006); `PUT`/`DELETE /events/{id}`, `POST /events` and `GET /me/events` are matched by `ANY /{proxy+}` with the `users` JWT authorizer, because API Gateway route keys are method-specific.

## API / handler changes
`event.Register(mux, store, userPoolID, adminPoolID, opts...)` registers (Go 1.22 patterns):
- `POST /events` → `Create`
- `PUT /events/{id}` → `Replace`
- `DELETE /events/{id}` → `Delete`
- `GET /me/events` → `ListMine`

Common steps per request:
1. `auth.FromRequest` with non-empty `sub`, else `401 UNAUTHORIZED` (AC-12).
2. `auth.RoleOf(c, userPoolID, adminPoolID)` ≠ `RoleCreator` → `403 FORBIDDEN` "creator role required" (AC-13). Empty `USER_POOL_ID` fails closed (RoleNone).
3. Body (POST/PUT): `http.MaxBytesReader` 32 KB, `json.Decoder` into an input struct that holds only client fields (server-owned and unknown fields are dropped, AC-2). Decode error / too large → `400 VALIDATION_ERROR`.
4. `validate.go`: trims strings, applies the spec's validation table, returns the first error as `apierr.Validation("<field>: <reason>")` (AC-3). Times parsed with `time.Parse(time.RFC3339, …)`, normalized to UTC, formatted `2006-01-02T15:04:05Z`. Create additionally checks `startsAt ≥ now` (AC-4).

Service / store:
- **Create**: id = ULID, item = event fields + `PK=EVENT#<id>`, `SK=META`, `GSI1PK=GEO#<geo.Encode(lat,lng,4)>`, `GSI1SK=<startsAt>#<id>`, `GSI2PK=ORG#<sub>`, `GSI2SK=<startsAt>#<id>`, `status=published`, `imageKeys=[]`, `createdAt=updatedAt=now`. `PutItem` condition `attribute_not_exists(PK)` → `201` (AC-1).
- **Replace**: `GetItem`; `ErrNotFound` or `status=deleted` → `404 EVENT_NOT_FOUND` (AC-7); `organizerId ≠ sub` → `403` (AC-6). Build the new item from input + kept fields (`id`, `organizerId`, `status`, `imageKeys`, `createdAt`), recompute GSI keys, `updatedAt=now`, `PutItem` with condition `organizerId = :sub AND #status = :published` (`#status` because `status` is a reserved word). `ErrConditionFailed` → `404` (AC-8). → `200` (AC-5).
- **Delete**: same read + checks, then `DeleteItem` with the same condition; `ErrConditionFailed` → `404`. → `204` without body (AC-9). Hard delete (spec decision).
- **ListMine**: parse `limit` (default 20, 1–100) and `cursor`; `Query{Index:"GSI2", Key: GSI2PK = ORG#<sub>, ScanForward: true, Limit, StartKey}` (AC-10). Cursor = base64url(JSON of `LastKey` string attributes `PK, SK, GSI2PK, GSI2SK`). A cursor that does not decode, has other attributes, or whose `GSI2PK ≠ ORG#<sub>` → `400 VALIDATION_ERROR` (AC-11, AC-14). `nextCursor` = null when `LastKey` is nil.
- Item ↔ response mapping with `attributevalue.MarshalMap` / `UnmarshalMap` on a struct with `dynamodbav` tags; GSI attributes never appear in the response.
- Errors other than the above → `500 INTERNAL` via `apierr` (no details leaked). `Content-Type: application/json`.

`ddb` changes:
- `Store.DeleteItem(ctx, pk, sk string, opts DeleteOptions) error` with `DeleteOptions{Condition, Names, Values}` (same shape as `PutOptions`); returns `ErrConditionFailed`. Existing callers (none in features today besides tests) pass `ddb.DeleteOptions{}`.
- Memory fake `checkCondition`: additionally supports `<attr> = :val` clauses joined by ` AND ` (with `#name` resolution and `attribute_exists/not_exists` as clauses). Unsupported expressions keep returning an error (so tests notice).

## Frontend changes
Only mock data (CONVENTIONS §4 "Mock data"): `frontend/src/api/mocks/events.json` (`{ "items": [3–5 events], "nextCursor": null }` around Friedrichshafen/Konstanz, varied types and dates, exactly the response shape of the spec) and `me-events.json` (same shape, one `status: deleted` item). No typed client functions here; 005/006/015 add them. The mock files must pass the existing `npm run typecheck && npm test` (JSON only, no code change expected).

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| Lambda role `partyfinder-<stage>-api` (exists, 002 T-21) | `dynamodb:GetItem`, `PutItem`, `DeleteItem` | table ARN |
| same | `dynamodb:Query` | `<table ARN>/index/*` (GSI2) |

No IAM change. Also:
- Authorization in the handler: creator role via issuer + group, admin tokens rejected (CLAUDE.md rule 1, NFR-3).
- Ownership enforced in the conditional write itself, not only by the preceding read (AC-8).
- Identity and server fields never taken from the body (AC-2); 32 KB body limit; complete server-side validation, control characters rejected.
- Cursor bound to the caller's partition, so it cannot be used to page through another organizer's events.
- No CORS change (methods PUT/DELETE already allowed, feature 014).

## Observability
- **Logs:** existing one-line JSON request log (`requestId`, `route`, `status`, `latencyMs`, `userId`). The event handlers log nothing else; no body fields (AC-15).
- **Metrics:** built-in Lambda / API Gateway metrics only.
- **Alarms:** none (feature 010).

## Test strategy
Offline Go tests with `httptest`, the in-memory fake `Store`, `auth.WithClaims`, fixed clock and ID generator. Location `backend/internal/event/*_test.go` unless noted. Run: `cd backend && gofmt -l . && go vet ./... && go test ./...`.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Handler test: valid POST → 201, all response fields (ULID, organizerId = sub, status, `imageKeys: []`, timestamps); stored item has `PK/SK` and the four GSI keys with geohash of the location (`handler_test.go`) | `go test ./internal/event/` |
| AC-2 | Handler test: POST and PUT bodies with `id`, `organizerId`, `status`, `imageKeys`, `createdAt`, `updatedAt`, unknown field → server values in response and store | `go test ./internal/event/` |
| AC-3 | Table-driven test over every row of the validation table (missing, empty after trim, too long, wrong enum, bad time format, `endsAt < startsAt`, lat/lng out of range, too many prices/menu items, negative/non-integer amount, currency ≠ EUR, control chars), invalid JSON, body > 32 KB → 400 `VALIDATION_ERROR`, store unchanged (`validate_test.go`, `handler_test.go`) | `go test ./internal/event/` |
| AC-4 | POST with `startsAt` 1 min before the fixed clock → 400; PUT with the same past `startsAt` → 200 | `go test ./internal/event/` |
| AC-5 | Create then PUT with changed location/startsAt and omitted `menu` → 200, `menu: []`, kept `id/organizerId/createdAt/imageKeys`, new `updatedAt`, recomputed `GSI1PK/GSI1SK/GSI2SK` | `go test ./internal/event/` |
| AC-6 | Event of user B; PUT and DELETE by creator A → 403, item unchanged | `go test ./internal/event/` |
| AC-7 | PUT/DELETE on unknown id → 404 `EVENT_NOT_FOUND`; on an item seeded with `status=deleted` → 404 | `go test ./internal/event/` |
| AC-8 | Service test with a store wrapper that changes the item between `GetItem` and the write (owner changed / status deleted / item removed) → 404, item not overwritten; plus fake test that the condition is evaluated (`service_test.go`, `ddb/memory_test.go`) | `go test ./internal/event/ ./internal/platform/ddb/` |
| AC-9 | Own event DELETE → 204, empty body, item gone; second DELETE and PUT → 404 | `go test ./internal/event/` |
| AC-10 | Seed events for A (past, future, one `status=deleted`) and B; `GET /me/events` as A → only A's, ascending by `startsAt`, deleted one included; recording store asserts exactly one `Query` on `GSI2` | `go test ./internal/event/` |
| AC-11 | 5 events, `limit=2` → pages 2/2/1, each event exactly once, last `nextCursor: null`; `limit=0`, `101`, `abc`, malformed cursor → 400 | `go test ./internal/event/` |
| AC-12 | Each of the 4 routes without claims / with empty `sub` → 401 | `go test ./internal/event/` |
| AC-13 | Each route with viewer token (User Pool, no group), admin-pool token carrying `creator`, unknown issuer → 403, store untouched | `go test ./internal/event/` |
| AC-14 | A's cursor reused by B → 400; B's events never in A's list; covered with AC-6 | `go test ./internal/event/` |
| AC-15 | Recording store asserts only `GetItem`/`PutItem`/`DeleteItem`/`Query` (with key) are used across all handler tests; request-log capture through `newHandler` contains no title/description/address (`cmd/api/main_test.go`) | `go test ./internal/event/ ./cmd/api/` |
| AC-16 | Quality gate | `cd backend && gofmt -l . && go vet ./... && go test ./...` |

Helper tests (no AC of their own, support AC-1/AC-5): `internal/platform/geo/geo_test.go` with known geohash vectors (e.g. `57.64911, 10.40744` → `u4pr`, Friedrichshafen `47.6503, 9.4797` → `u0qx`), boundaries (±90, ±180).

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Changing `ddb.Store.DeleteItem` signature breaks other branches (003/016 code, 009 later) | medium | low | Do it as the first task in its own small commit, announce in the chat; only tests call it today |
| Memory fake condition parser diverges from real DynamoDB semantics | medium | medium | Keep the supported subset tiny (`=` and `attribute_(not_)exists` with `AND`); error on anything else; verify once on the dev stage (manual smoke test, see below) |
| Geohash cell size or key format later changed by 005 | low | medium | ADR-004 accepted; the key format is binding; `geo.Encode` is shared with 005 |
| Hard delete leaves orphan images in S3 once 007 exists | medium (after 007) | low | Noted in spec; 007 handles cleanup (delete objects on event delete or lifecycle rule) |
| 002/003 not `done` yet (T-14 manual run open) | high | low | Only their code is needed (on `main`); end-to-end smoke test of 004 on the dev stage can run together with 002 T-14 |
| Real DynamoDB behavior (reserved word `status`, `attributevalue` empty lists) untested offline | medium | medium | Optional manual smoke test against the deployed dev stage or DynamoDB Local (`DYNAMODB_ENDPOINT`): create, list, replace, delete with `curl` |
| `Replace` is a full `PutItem` rebuilt from `Event`; its condition covers only owner + status. An `imageKeys` change by 007 between read and write would be lost, and attributes not modelled in `Event` (e.g. future 009 fields) are dropped on PUT (review finding) | medium (after 007/009) | medium | When 007 lands, switch `Replace` to `UpdateItem` with `SET` for client fields only, or add an `updatedAt = :old` condition (optimistic locking). 009 must add any new attributes to `Event` or use `UpdateItem`. |

## ADRs needed
- None. ADR-004 (geo keys) is accepted. The ULID library (`oklog/ulid/v2`) and the own geohash encoder are implementation details, not architecture decisions.
