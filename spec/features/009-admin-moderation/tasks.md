---
id: 009
plan: ./plan.md
---

# 009 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

Order and parallelism:
- **Wave 1 (parallel, disjoint files):** T-1 (`internal/platform/logging`), T-2 (`internal/event/event.go` + new `event_json_test.go`), T-3 (`frontend/src/api/mocks/me-events.json`).
- **Wave 2:** T-4 (needs T-1, T-2; touches `internal/event/admin.go`, `admin_test.go`, `handler.go`).
- **Wave 3:** T-5 (needs T-4; `cmd/api/main_test.go`), then T-6 (read-only infra check).
- **Later (human):** T-7 smoke test in the deferred M2 session (ROADMAP, decided 2026-11-27). It does not block T-V1…T-V3 for the code-level ACs.

T-1 changes a shared package (`internal/platform/logging`): small commit, announce in the team chat (CLAUDE.md §7).

- [x] **T-1** Logging field hook (shared). In `backend/internal/platform/logging/logging.go`: add an attribute slice to the per-request `entry` and `func SetField(ctx context.Context, key, value string)`, which appends to it while the request runs. Without an entry in `ctx` it does nothing. `logging.Request` writes these fields into the **one** request line, after the existing fields. Calling `SetField` twice with the same key keeps the last value. Additive only: the existing fields and behavior stay unchanged. Tests in `logging_test.go`: a field shows up in the single line; no entry → no panic, no line; existing fields still present. Gate: `gofmt -l .` (empty, use `tr -d '\r'` on Windows), `go vet ./...`, `go test ./...` (the existing `cmd/api` log tests must stay green).
  - area: backend
  - covers: AC-11
  - agent: implementer
  - files: backend/internal/platform/logging/logging.go, backend/internal/platform/logging/logging_test.go
- [x] **T-2** Event audit fields. In `backend/internal/event/event.go`, add `DeletedAt string \`json:"deletedAt,omitempty" dynamodbav:"deletedAt,omitempty"\`` and `DeletedBy string \`json:"-" dynamodbav:"deletedBy,omitempty"\``. Make sure `fromItem` and `toItem` round-trip them; `toItem` uses `MarshalMap`, so no change is expected there. Tests (new file `internal/event/event_json_test.go`): JSON of a published event has no `deletedAt` key and never a `deletedBy` key; JSON of a deleted event has `deletedAt` and no `deletedBy`; item round-trip keeps both. Run the backend gate.
  - area: backend
  - covers: AC-9
  - agent: implementer
  - files: backend/internal/event/event.go, backend/internal/event/event_json_test.go
- [x] **T-3** Frontend mock. In `frontend/src/api/mocks/me-events.json`, add `"deletedAt": "<ISO-8601 UTC with Z, after createdAt>"` to the existing deleted event `01JH8K4A1C3D4E5F6G7H8J9K0M`. Its `updatedAt` must equal `deletedAt`. Nothing else changes. Run the frontend gate (`cd frontend && npm run typecheck && npm test`).
  - area: frontend
  - covers: AC-9 (contract for 015)
  - agent: implementer
  - files: frontend/src/api/mocks/me-events.json
- [x] **T-4** Admin soft delete: handler, service and route (needs T-1, T-2).
  - New file `backend/internal/event/admin.go`:
    - `func (s *Service) SoftDelete(ctx, adminSub, id string) error`: exactly one `store.UpdateItem("EVENT#"+id, "META", …)`. Expression `SET #status = :deleted, deletedBy = :sub, deletedAt = :now, updatedAt = :now REMOVE GSI1PK, GSI1SK`, condition `attribute_exists(PK) AND #status = :published`, names `{"#status":"status"}`. `now = s.now().UTC().Format(TimeLayout)`. `ddb.ErrConditionFailed` maps to `ErrNotFound`. It never calls `GetItem`/`PutItem`/`DeleteItem`/`deleteImages`.
    - Handler `adminDelete`:
      1. No claims or empty `sub` → 401 `UNAUTHORIZED`.
      2. `auth.RoleOf(...) != auth.RoleAdmin` → 403 `FORBIDDEN`.
      3. `ulid.ParseStrict(r.PathValue("id"))` fails → 400 `VALIDATION_ERROR`.
      4. `logging.SetField(ctx, "eventId", id)`.
      5. Call `SoftDelete`: success → 204 with no body; `ErrNotFound` → 404 `EVENT_NOT_FOUND`; any other error → 500 through the existing `writeErr`.
      The body is never read.
  - Register `DELETE /admin/events/{id}` in `event.Register` (`handler.go`).
  - Tests in `admin_test.go` use the fake store seeded via `toItem`, a recording store wrapper, a recording fake `ImageDeleter` and a fixed clock:
    - AC-1: other owner's event and a past event → 204, empty body, the 4 audit fields set, all other fields equal to the seed.
    - AC-2: no `GSI1PK`/`GSI1SK`, `GSI2*` kept, a GSI1 `Query` for the cell no longer returns it.
    - AC-3: exactly one `UpdateItem` with that condition and zero other calls.
    - AC-4: unknown ULID → 404 and no item created; second delete with the clock advanced → 404 and the first audit values kept.
    - AC-5: deleter has 0 calls and `imageKeys` is unchanged.
    - AC-6: table of invalid ids (`abc`, 25 chars, invalid Crockford chars, overflow `8ZZZZZZZZZZZZZZZZZZZZZZZZZ`) → 400 with 0 store calls.
    - AC-7: viewer, creator, creator = owner and unknown issuer → 403 with 0 store calls; no claims or empty `sub` → 401.
    - AC-8: after soft delete, the owner `PUT` and `DELETE /events/{id}` → 404 and the item is still `deleted`.
    - AC-9: owner `GET /me/events` returns the item with `status:"deleted"`, `deletedAt`, and no `deletedBy` key.
  - Run the backend gate.
  - area: backend
  - covers: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9
  - agent: implementer
  - files: backend/internal/event/admin.go, backend/internal/event/admin_test.go, backend/internal/event/handler.go
- [x] **T-5** Routed test through `newHandler` (needs T-4). Add `TestAdminEventDeleteRoutedAndLogged` to `backend/cmd/api/main_test.go`. Seed an event, then call `DELETE /admin/events/{id}` with admin claims and capture the log. Expect 204 and exactly one log line containing `route`, `status=204`, `userId` = admin sub and `eventId` = id, and no title or description of the event. The same route with creator claims → 403. Run the backend gate.
  - area: test
  - covers: AC-7, AC-11
  - agent: implementer
  - files: backend/cmd/api/main_test.go
- [x] **T-6** Infra no-change check (read-only). Confirm that `git diff --stat -- infra/` is empty for the 009 commits, and that `cd infra && terraform init -backend=false && terraform test` passes with the existing assertions: 5 DynamoDB actions including `UpdateItem`, and `admin_proxy` = `ANY /admin/{proxy+}` with the `admins` authorizer. Report back; don't edit anything.
  - area: test
  - covers: AC-12
  - agent: reviewer
  - files: – (read-only: infra/tests/api.tftest.hcl, infra/modules/api/)
- [ ] **T-7** (human, deferred to the M2 smoke-test session) On the own `dev-<name>` stage, with an admin token, call `DELETE /admin/events/{id}` on a test event. Check 204, that the item in DynamoDB has `status=deleted` and no GSI1 attributes, that the images are still in S3, that a second call returns 404, that a User Pool token gets 403, and that the CloudWatch request line contains `eventId`.
  - area: test
  - covers: AC-1, AC-2, AC-4, AC-5, AC-7, AC-11 (against real AWS)
  - agent: – (human)
  - files: –

AC-10 is a constraint on 005/006 and is checked there. AC-2 (T-4) shows the item leaves GSI1. When 006 is specified, its spec must include "`GET /events/{id}` on a deleted event → 404".

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 009`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture, Security)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
