---
id: 009
spec: ./spec.md
---

# 009 – Plan

## Approach
Admin soft delete lives in the existing `backend/internal/event` package, because that package owns the event item shape and its key attributes (`toItem`/`fromItem`, GSI1/GSI2). Splitting it into a new package would duplicate that knowledge. The new code goes in its own files (`admin.go`, `admin_test.go`), so it doesn't overlap with the 004/007 files beyond the route registration and two struct fields.

The handler checks the caller with `auth.RoleOf(...) == auth.RoleAdmin`, using the same pattern as `orgreq.admin()` (`internal/orgreq/handler.go:69-79`). It validates `{id}` as a ULID, then calls `Service.SoftDelete(ctx, adminSub, id)`. That method makes exactly one conditional `UpdateItem` (ARCHITECTURE §2.4 soft delete, ADR-004 sparse GSI1):

```
SET #status = :deleted, deletedBy = :sub, deletedAt = :now, updatedAt = :now
REMOVE GSI1PK, GSI1SK
condition: attribute_exists(PK) AND #status = :published
```

It does no `GetItem` first and never calls the image deleter (007 AC-19). `ErrConditionFailed` maps to `404 EVENT_NOT_FOUND`. The in-memory fake store already supports this expression and condition (`memory.go:68-70, 90, 179-229`), so it needs no change.

There is one small shared change. The request log can't carry extra fields today, so AC-11 (`eventId` on the single request line) needs a field hook in `internal/platform/logging`.

## Affected components
- [ ] `infra/` – no change. The existing `ANY /admin/{proxy+}` route with the `admins` authorizer covers the route, and the Lambda role already has `dynamodb:UpdateItem` (`infra/modules/api/main.tf:51`).
- [x] `backend/` – `internal/event/admin.go` (new: handler + `SoftDelete`), `internal/event/event.go` (2 fields), `internal/event/handler.go` (register 1 route), `internal/platform/logging/logging.go` (field hook, shared), tests.
- [x] `frontend/` – mock `src/api/mocks/me-events.json` only (add `deletedAt` to the existing deleted event).
- [ ] `loadtest/` – none.

## IaC changes
None. AC-12 is shown by the existing assertions in `infra/tests/api.tftest.hcl`: exactly 5 DynamoDB actions (lines 83-84), `admin_proxy` = `ANY /admin/{proxy+}` with the `admins` authorizer (lines 227-229), and no S3/Cognito policy changes. The task also checks that `git diff --stat -- infra/` is empty.

## API / handler changes
**Route:** `DELETE /admin/events/{id}` is registered in `event.Register` (`handler.go:56-60`) next to the 004 routes and goes to `h.adminDelete`. `cmd/api/main.go` doesn't change, because `event.Register` already receives `userPoolID` and `adminPoolID`.

**Handler `adminDelete`** (`internal/event/admin.go`):
1. Get claims with `auth.FromRequest`. Missing claims or an empty `sub` → `401 UNAUTHORIZED`.
2. `auth.RoleOf(c, userPoolID, adminPoolID) != auth.RoleAdmin` → `403 FORBIDDEN`. This covers viewer, creator (also the owner) and unknown issuers, and the store is not called (AC-7).
3. `id := r.PathValue("id")`. `ulid.ParseStrict(id)` fails → `400 VALIDATION_ERROR`, and the store is not called (AC-6). `github.com/oklog/ulid/v2` is already in `go.mod`.
4. `logging.SetField(r.Context(), "eventId", id)` (after validation, so only valid IDs get logged).
5. `svc.SoftDelete(ctx, c.Sub, id)`: on success → `204`, no body; `ErrNotFound` → `404 EVENT_NOT_FOUND`; any other error → `500 INTERNAL`, using the existing `writeErr`. The request body is never read.

**Service `SoftDelete(ctx, adminSub, id string) error`:** `now := s.now().UTC().Format(TimeLayout)`, then `store.UpdateItem("EVENT#"+id, "META", UpdateInput{Expression, Condition, Names{"#status":"status"}, Values{":deleted", ":published", ":sub", ":now"}})`. `ddb.ErrConditionFailed` maps to `ErrNotFound`. The method does not call `GetItem`, `DeleteItem`, `PutItem` or `deleteImages` (AC-3, AC-5).

**Event struct** (`event.go`):
```go
DeletedAt string `json:"deletedAt,omitempty" dynamodbav:"deletedAt,omitempty"`
DeletedBy string `json:"-"                   dynamodbav:"deletedBy,omitempty"`
```
`fromItem` fills both from the item. `deletedBy` never reaches JSON, and `deletedAt` is omitted for published events (AC-9). `ListMine` already returns deleted events with no status filter (`service.go:263`). Owner `PUT`/`DELETE` already return 404 for non-published events (`loadOwned`, `service.go:174-192`), so AC-8 needs only a regression test. `Replace` only works on published items, so the new fields can't be lost or overwritten through it.

**Logging hook** (`internal/platform/logging/logging.go`, shared, small, announce in chat): add an attribute slice to the per-request `entry` and a function `SetField(ctx context.Context, key string, value string)` that adds to it while the request runs. `logging.Request` writes these fields into the one request line. Without an entry in the context, `SetField` does nothing. Keys are fixed by code, never taken from user input. Other handlers stay unchanged.

## Frontend changes
`frontend/src/api/mocks/me-events.json`: the deleted event `01JH8K4A1C3D4E5F6G7H8J9K0M` gets `"deletedAt": "…Z"` (the shape from the spec). There are no client functions or screens (015).

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| Lambda role `partyfinder-<stage>-api` (exists, unchanged) | `dynamodb:UpdateItem` | table ARN (already granted) |
| same | no new action; no `s3:DeleteObject` call on this path | – |

Also:
- The Admin Pool authorizer validates the token at API Gateway. The handler checks the issuer itself (CLAUDE.md rule 1, NFR-3).
- The admin `sub` comes only from the token. The body is ignored.
- The ULID check runs before the ID becomes part of a key.
- `deletedBy` is never serialized.
- The conditional write prevents creating items and overwriting the first audit fields.

## Observability
- **Logs:** the existing request line (`requestId`, `route`, `status`, `latencyMs`, `userId`) plus `eventId` when the ID is valid. No event content is logged and there is no second log line.
- **Metrics:** built-in Lambda / API Gateway metrics.
- **Alarms:** none (feature 010).

## Test strategy
Offline Go tests use `httptest`, `auth.WithClaims`, the in-memory fake store (seeded via `toItem`), a recording store wrapper, a fake `ImageDeleter` that records calls, and a fixed clock (`WithClock`). Unless noted, they live in `backend/internal/event/admin_test.go`.

Commands:
- Backend: `cd backend && gofmt -l . && go vet ./... && go test ./...`
- Infra: `cd infra && terraform init -backend=false && terraform test`

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Handler test: admin token, seeded published event of another owner (also one in the past) → 204, empty body. The item still exists with `status=deleted`, `deletedBy`=admin sub, `deletedAt`=`updatedAt`=fixed clock, and all other fields equal to the seed (compare unmarshalled `Event` minus the 4 fields) | `go test ./internal/event/` |
| AC-2 | After delete: the raw item has no `GSI1PK`/`GSI1SK` and still has `GSI2PK`/`GSI2SK`. A fake-store `Query` on GSI1 `GEO#<cell>` no longer returns it | `go test ./internal/event/` |
| AC-3 | Recording store: exactly one call, `UpdateItem` on `EVENT#<id>`/`META`, with condition `attribute_exists(PK) AND #status = :published`. Zero `GetItem`/`DeleteItem`/`PutItem`/`Query` calls | `go test ./internal/event/` |
| AC-4 | Unknown ULID → 404 `EVENT_NOT_FOUND`, and the store has no new item. A second delete → 404, with `deletedBy`/`deletedAt` unchanged from the first (clock advanced between calls) | `go test ./internal/event/` |
| AC-5 | Event with 2 `imageKeys`: after delete, the fake deleter has 0 calls and `imageKeys` is unchanged | `go test ./internal/event/` |
| AC-6 | Table: `abc`, 25-char string, lowercase/invalid Crockford chars, overflow ULID (`8ZZZ…`) → 400 `VALIDATION_ERROR`, recording store with 0 calls | `go test ./internal/event/` |
| AC-7 | Matrix: viewer, creator, creator = owner, unknown issuer → 403 `FORBIDDEN`, store 0 calls. No claims / empty `sub` → 401 | `go test ./internal/event/` |
| AC-8 | Regression: soft-delete via the handler, then the owner `PUT` and `DELETE /events/{id}` → 404, item still `deleted` | `go test ./internal/event/` |
| AC-9 | After admin delete, the owner calls `GET /me/events` → the item has `status:"deleted"` and `deletedAt`, the raw JSON has no `deletedBy` key, and a published item has no `deletedAt` key. JSON marshal unit test of `Event` | `go test ./internal/event/` |
| AC-10 | Constraint on 005/006, checked there. Here, AC-2 shows the item is out of GSI1. Noted in the 006 spec when it is written | – |
| AC-11 | `logging` unit test: `SetField` adds to the one request line, and does nothing without an entry (`internal/platform/logging/logging_test.go`). Routed test through `newHandler` with log capture: exactly one line for `DELETE /admin/events/{id}`, with `route`, `status=204`, `userId`=admin sub and `eventId`, and no event title/description (`cmd/api/main_test.go`, `TestAdminEventDeleteRoutedAndLogged`) | `go test ./internal/platform/logging/ ./cmd/api/` |
| AC-12 | Existing `infra/tests/api.tftest.hcl` assertions (5 DynamoDB actions, `admin_proxy` + `admins` authorizer) pass unchanged; `git diff --stat -- infra/` is empty | `cd infra && terraform test` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The logging change (shared) breaks the request line for other routes | low | medium | Additive only; the existing `cmd/api` log tests (`TestEventRoundTripRoutedAndLogsNoPII`, `TestOrganizerRequestFlowRoutedAndLogsNoPII`) must stay green. Announce in the team chat |
| Real DynamoDB rejects the expression (e.g. reserved word `status` without a placeholder) where the fake passed | low | medium | Always use `#status`. Check it in the M2 smoke test session (deferred smoke tests, ROADMAP) |
| An Admin Pool token reaching a user route (or the reverse) because of a route precedence mistake | low | high | Handler-level issuer check (AC-7). `/admin/{proxy+}` precedence is already verified by 002/008 (`TestAdminMeRouted`) |
| `ulid.ParseStrict` accepts IDs the event package never generates (any valid ULID) | certain | low | Harmless: unknown IDs fail the condition and return 404 |
| ADR-008 is still `proposed` although 007 is implemented | – | low | Outside 009; raise it in the sync so it gets accepted |

## ADRs needed
- None. Soft delete with sparse GSI1 is covered by ADR-004 (accepted) and CONVENTIONS §3. Keeping images on admin delete is decided in 007 AC-19.
