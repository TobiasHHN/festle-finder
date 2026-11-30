---
id: 004
plan: ./plan.md
---

# 004 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

Order and parallelism:
- **Wave 1 (parallel, disjoint files):** T-1 (`platform/ddb`), T-2 (`platform/geo`), T-3 (`frontend/src/api/mocks`), T-4 (`internal/event` types + validation), T-9 (docs).
- **Wave 2:** T-5 (needs T-1, T-2, T-4).
- **Wave 3:** T-6 (needs T-5).
- **Wave 4:** T-7 (needs T-6). Then T-8 (human, optional before verify), then the final block.

T-1 changes a shared file from 003 (`ddb.Store`): commit it on its own and announce it in the team chat (CLAUDE.md §7).

- [x] **T-1** `platform/ddb`: conditional delete and equality conditions. Change `Store.DeleteItem(ctx, pk, sk string, opts DeleteOptions) error` with `DeleteOptions{Condition, Names, Values}` (same shape as `PutOptions`), returning `ErrConditionFailed` on a failed condition (SDK client: `ConditionExpression`, names/values via the existing `nilIfEmpty*` helpers; map `ConditionalCheckFailedException` with `mapErr`). Memory fake `checkCondition`: additionally support `<attr> = :val` clauses (attr may be `#name`) and combine clauses with ` AND ` (also with `attribute_exists`/`attribute_not_exists`); anything else still returns an error. Update all existing callers/tests to pass `ddb.DeleteOptions{}`. Tests: client passes condition/names/values to the API and maps the error; fake: `=` true/false, `#status` resolution, `AND` of two clauses, missing item fails `=`, unsupported expression errors; conditional delete keeps the item on failure.
  - area: backend
  - covers: AC-8, AC-9
  - agent: implementer
  - files: backend/internal/platform/ddb/store.go, client.go, client_test.go, memory.go, memory_test.go (+ any caller of `DeleteItem`)
- [x] **T-2** `platform/geo`: `Encode(lat, lng float64, precision int) string` (standard base32 geohash, alphabet `0123456789bcdefghjkmnpqrstuvwxyz`). Table-driven tests: `57.64911, 10.40744` → `u4pr` (precision 4) and `u4pruydqqvj` (11), `47.6503, 9.4797` → `u0qx`, `0,0` → `s000`, corners (±90, ±180) produce valid hashes of the requested length, precision 1 and 12. No external dependency.
  - area: backend
  - covers: AC-1, AC-5
  - agent: implementer
  - files: backend/internal/platform/geo/geo.go, geo_test.go
- [x] **T-3** Frontend mock data in the exact response shape of spec 004: `frontend/src/api/mocks/events.json` (`{ "items": [...], "nextCursor": null }`, 4–5 published events around Friedrichshafen/Konstanz, different `type`s, future dates in 2027, one with `prices` and `menu`, one with empty `prices`/`menu` and no `endsAt`/`description`) and `me-events.json` (same shape, 3 events of one organizer incl. one past and one `status: "deleted"`). Valid ULIDs, UTC times with `Z`, money in cents `EUR`, `imageKeys: []`. No code changes; run the frontend gate to confirm nothing breaks.
  - area: frontend
  - covers: - (contract for 005/006/015, spec "Mock data")
  - agent: implementer
  - files: frontend/src/api/mocks/events.json, frontend/src/api/mocks/me-events.json
- [x] **T-4** `internal/event` types and validation: `Event`, `Address`, `Location`, `Price`, `MenuItem`, `Money` (JSON camelCase + `dynamodbav` tags), `Input` struct with client fields only (server-owned and unknown fields dropped on decode), and `Validate(in Input, now time.Time, isCreate bool) (Input, error)` in `validate.go`: trims strings, rune lengths, control characters (only `\n` allowed in `description`), type enum, RFC3339 with timezone → normalized UTC `2006-01-02T15:04:05Z`, `endsAt ≥ startsAt`, lat/lng ranges, prices ≤ 20 / menu ≤ 100, label/name lengths, integer amount 0…10 000 000, currency `EUR`, create-only `startsAt ≥ now`. Error = `apierr.Validation("<field>: <reason>")` for the first invalid field. Table-driven test covering every row of the spec's validation table plus trim and UTC normalization.
  - area: backend
  - covers: AC-2, AC-3, AC-4
  - agent: implementer
  - files: backend/internal/event/event.go, validate.go, validate_test.go
- [x] **T-5** `internal/event` store + service (needs T-1, T-2, T-4). Add `github.com/oklog/ulid/v2` to `go.mod`. Service with injectable clock and ID generator: `Create` (item with `PK=EVENT#<id>`, `SK=META`, `GSI1PK=GEO#<geo.Encode(lat,lng,4)>`, `GSI1SK=<startsAt>#<id>`, `GSI2PK=ORG#<sub>`, `GSI2SK=<startsAt>#<id>`, `status=published`, `imageKeys=[]`, timestamps; `PutItem` `attribute_not_exists(PK)`), `Replace` (`GetItem`; not found / `deleted` → `ErrNotFound`; other owner → `ErrForbidden`; keep `id/organizerId/status/imageKeys/createdAt`, recompute GSI keys, `PutItem` with condition `organizerId = :sub AND #status = :published`, `ErrConditionFailed` → `ErrNotFound`), `Delete` (same checks, conditional `DeleteItem`), `ListMine(sub, limit, cursor)` (one `Query` on `GSI2`, ascending; cursor = base64url JSON of `PK, SK, GSI2PK, GSI2SK`; reject malformed cursor or `GSI2PK ≠ ORG#<sub>` with a validation error). Item ↔ `Event` via `attributevalue`; GSI attributes never in `Event`; empty `prices`/`menu`/`imageKeys` returned as `[]`. Service tests: create item keys, replace recomputes keys and keeps fields, race wrapper store mutating the item between read and write (owner changed / deleted / removed) → `ErrNotFound` without overwrite, delete then delete → not found, list ordering/isolation/pagination across 5 items with limit 2, foreign/garbage cursor rejected.
  - area: backend
  - covers: AC-1, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-11, AC-14
  - agent: implementer
  - files: backend/go.mod, backend/go.sum, backend/internal/event/service.go, store.go, cursor.go, service_test.go
- [x] **T-6** `internal/event` handlers (needs T-5): `Register(mux, store, userPoolID, adminPoolID, opts...)` with `POST /events`, `PUT /events/{id}`, `DELETE /events/{id}`, `GET /me/events`. Per request: claims + non-empty `sub` else 401 `UNAUTHORIZED`; `auth.RoleOf` ≠ `RoleCreator` → 403 `FORBIDDEN` "creator role required"; `http.MaxBytesReader` 32 KB, decode errors / too large → 400 `VALIDATION_ERROR`; `limit` parse (default 20, 1–100); map service errors (`ErrNotFound` → 404 `EVENT_NOT_FOUND`, `ErrForbidden` → 403, validation → 400, else 500 `INTERNAL` without details); 201/200/204 (no body)/200 `{items, nextCursor}`. Handler tests with `httptest`, `auth.WithClaims`, fixed clock/IDs and a recording store: every AC scenario from plan "Test strategy" AC-1…AC-14 at the HTTP level, incl. 401/403 matrix over all four routes (viewer, admin token with `creator`, unknown issuer), body > 32 KB, server-owned fields ignored on POST and PUT, and the recording store asserting only `GetItem`/`PutItem`/`DeleteItem`/keyed `Query`.
  - area: backend
  - covers: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-9, AC-10, AC-11, AC-12, AC-13, AC-14, AC-15
  - agent: implementer
  - files: backend/internal/event/handler.go, handler_test.go
- [x] **T-7** Wire into `cmd/api/main.go` (needs T-6): `event.Register(mux, store, userPoolID, adminPoolID)` in `newHandler`. Test through `newHandler` in `main_test.go`: creator token POST → GET `/me/events` → PUT → DELETE round trip on the in-memory fake; `PUT /events/{id}` without token → 401 (and `GET /events/{id}` is not handled by this feature: JSON 405 `METHOD_NOT_ALLOWED` without GET in `Allow` until 006, because PUT/DELETE share the path); captured request log contains no title, description or address. Run the full quality gate and report its output.
  - area: backend
  - covers: AC-15, AC-16
  - agent: implementer
  - files: backend/cmd/api/main.go, backend/cmd/api/main_test.go
- [ ] **T-8** (DEFERRED 2026-11-27 by owner; run before or with 002 T-14) (human, needs a deployed `dev-<name>` stage or DynamoDB Local; optional before T-V1) Smoke test against real DynamoDB: as a creator create an event, list `/me/events`, replace it, delete it; a viewer token gets 403; replacing someone else's event gets 403. Confirms reserved word `status`, condition expressions and `attributevalue` empty lists behave like the fake. Record the steps and results (no tokens, no e-mails) in the task report. Can run together with 002 T-14.
  - area: test
  - covers: AC-1, AC-5, AC-8, AC-9, AC-13
  - agent: human (reviewer reads the results)
  - files: -
- [x] **T-9** Docs: in `spec/CONVENTIONS.md` §3 add a line that an organizer delete (004) is a hard delete, while the admin delete (009) stays a soft delete, and add a changelog row (2026-11-27, feature 004: owner hard delete; `DeleteItem` with condition in the `ddb` Store). Announce in the team chat (shared file).
  - area: docs
  - covers: AC-9
  - agent: scribe
  - files: spec/CONVENTIONS.md

- [x] **T-10** (review follow-up) Harden the `/me/events` cursor (`backend/internal/event/cursor.go`): besides `GSI2PK == ORG#<sub>`, require `PK == EVENT#<id>`, `SK == META` and `GSI2SK` ending in `#<id>` with the same id, so a hand-crafted cursor gives 400 `VALIDATION_ERROR` instead of a DynamoDB ValidationException (500). Tests for each mismatch in `service_test.go` / `handler_test.go`.
  - area: backend
  - covers: AC-11, AC-14
  - agent: implementer
  - files: backend/internal/event/cursor.go, service_test.go (or a new cursor_test.go)
- [x] **T-11** (review follow-up) Note for 007/009 in `plan.md` Risks: `Replace` is a full `PutItem` rebuilt from `Event` and its condition covers only owner + status. An `imageKeys` change (007) between read and write would be lost, and attributes not modelled in `Event` are dropped. When 007 lands, either switch `Replace` to `UpdateItem` with `SET` or add an `updatedAt = :old` condition (optimistic locking).
  - area: docs
  - covers: AC-8
  - agent: scribe
  - files: spec/features/004-events-crud/plan.md

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 004`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture, Security, Scalability & Load Testing)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
