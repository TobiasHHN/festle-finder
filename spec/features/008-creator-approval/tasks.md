---
id: 008
plan: ./plan.md
---

# 008 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

Order and parallelism:
- **Wave 1 (parallel, disjoint files):** T-1 (`infra/`), T-2 (`platform/cognito` + `go.mod`), T-3 (`internal/orgreq` types + validation), T-4 (`frontend/src/api/mocks`).
- **Wave 2:** T-5 (needs T-2, T-3).
- **Wave 3:** T-6 (needs T-5).
- **Wave 4:** T-7 (needs T-6). T-8 (human) before or together with 004 T-8 / 002 T-14, then the final block.

T-1 changes a shared IaC module (`infra/modules/api`): small commit, announce in the team chat (CLAUDE.md §7).

- [x] **T-1** Infra: scoped Cognito permission for the Lambda. `infra/modules/api/variables.tf`: `user_pool_arn` (string, required). `infra/modules/api/main.tf`: new `aws_iam_role_policy "cognito"` on the existing Lambda role with exactly `cognito-idp:AdminAddUserToGroup` on `[var.user_pool_arn]`. `infra/main.tf`: pass `user_pool_arn = module.auth.user_pool_arn` to `module "api"`. Tests in `infra/tests/api.tftest.hcl`: the policy has exactly that one action and resource (mocked ARN), no `*` action/resource, admin pool ARN not used; the root run with digest still plans. Run `terraform fmt -check -recursive`, `terraform init -backend=false && terraform test` in `infra/`.
  - area: infra
  - covers: AC-16, AC-17
  - agent: implementer
  - files: infra/modules/api/variables.tf, infra/modules/api/main.tf, infra/main.tf, infra/tests/api.tftest.hcl
- [x] **T-2** `internal/platform/cognito`: `Client` with `AddToCreator(ctx, username string) error` calling `AdminAddUserToGroup` (`UserPoolId` from constructor, `GroupName = "creator"`), behind a small `API` interface for tests; `NewClient(ctx, region, userPoolID string) (*Client, error)` (loads AWS config, no network call); empty `userPoolID` → `AddToCreator` returns an error (fail closed); `UserNotFoundException` → `ErrUserNotFound`, other errors wrapped. Add `github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider` **pinned to a version compatible with `aws-sdk-go-v2 v1.36.3`**; the `go` directive must stay `1.23` and the other SDK versions unchanged. Tests with a stub API: pool ID, username and group sent; error mapping; empty pool ID.
  - area: backend
  - covers: AC-8, AC-11
  - agent: implementer
  - files: backend/internal/platform/cognito/client.go, client_test.go, backend/go.mod, backend/go.sum
- [x] **T-3** `internal/orgreq` types and validation: `Request` (JSON camelCase + `dynamodbav` tags: `userId, displayName, contact, note, status, createdAt, updatedAt, decidedBy, decidedAt`; `decidedBy`/`decidedAt` as `*string` so JSON shows `null`), status constants `pending|approved|rejected`, `Input{DisplayName, Contact, Note}` (client fields only), `Validate(in Input) (Input, error)`: trim; `displayName` 1–100 runes; `contact` required, ≤ 254, exactly one `@`, non-empty local part, domain with a dot and non-empty labels; `note` optional ≤ 500; control characters rejected (only `\n` in `note`); error `apierr.Validation("<field>: <reason>")`. Table-driven `validate_test.go` incl. a decode test that `userId`/`status`/`decidedBy` in the body never reach `Input`.
  - area: backend
  - covers: AC-2, AC-14
  - agent: implementer
  - files: backend/internal/orgreq/orgreq.go, validate.go, validate_test.go
- [x] **T-4** Frontend mock data in the exact response shape of spec 008: `frontend/src/api/mocks/organizer-request.json` (one `pending` request, `decidedBy`/`decidedAt` null) and `admin-organizer-requests.json` (`{ "items": [3 pending requests, oldest first], "nextCursor": null }`). German display names/notes, fake e-mails on `example.org`, UTC times with `Z`. Run the frontend gate.
  - area: frontend
  - covers: - (contract for 015)
  - agent: implementer
  - files: frontend/src/api/mocks/organizer-request.json, frontend/src/api/mocks/admin-organizer-requests.json
- [x] **T-5** `internal/orgreq` service (needs T-2, T-3): `NewService(store ddb.Store, groups GroupAdder, now func() time.Time)` with `GroupAdder interface{ AddToCreator(ctx, username string) error }`. `Create(sub, in)` (validated input; `PutItem` `attribute_not_exists(PK)`; on condition failure read: pending → `ErrPending`, approved → `ErrAlreadyApproved`, rejected → fresh pending item with condition `#status = :rejected`, retry mapping once on race); `GetMine(sub)` (`ErrNotFound`); `List(status, limit, cursor)` (one `Query` on GSI2 `ORGREQ#<status>`, ascending; cursor base64url JSON of `PK, SK, GSI2PK, GSI2SK`, rejected unless `GSI2PK = ORGREQ#<status>`, `SK = ORGREQ`, `PK = USER#<non-empty>`); `Approve(adminSub, userID)` (read → `ErrNotFound` / `ErrNotPending` without Cognito; `AddToCreator` → `cognito.ErrUserNotFound` passed through, others wrapped; `UpdateItem SET #status, decidedBy, decidedAt, updatedAt, GSI2PK` with condition `#status = :pending`, failure → `ErrNotPending`); `Reject` (same without Cognito). Service tests with fake store + fake `GroupAdder` (records calls, asserts the item is still `pending` at call time, configurable error): every service-level scenario of plan "Test strategy" AC-1, AC-3, AC-4, AC-6…AC-11 incl. concurrent first creates and the race wrapper for approve/reject.
  - area: backend
  - covers: AC-1, AC-3, AC-4, AC-6, AC-7, AC-8, AC-9, AC-10, AC-11, AC-14
  - agent: implementer
  - files: backend/internal/orgreq/service.go, cursor.go, service_test.go
- [x] **T-6** `internal/orgreq` handlers (needs T-5): `Register(mux, store, groups GroupAdder, userPoolID, adminPoolID string, opts ...Option)` (`WithClock`) with the 5 routes. Claims + `sub` else 401; role check before body: `POST /organizer-requests` creator → 409 `ALREADY_APPROVED`, viewer ok, else 403; `GET /me/organizer-request` viewer/creator else 403; admin routes `RoleAdmin` else 403. 4 KB body limit, decode errors → 400. `status`/`limit` parsing for the list. `userId` path value non-empty, ≤ 128, no `#`/control chars else 404. Error mapping per spec (`REQUEST_PENDING`, `ALREADY_APPROVED`, `ORGANIZER_REQUEST_NOT_FOUND`, `REQUEST_NOT_PENDING`, `USER_NOT_FOUND`, generic 500). No logging of body content. Handler tests (httptest, `auth.WithClaims`, recording store, fake `GroupAdder`) for AC-1…AC-15 at HTTP level incl. the 401/403 matrix over all 5 routes with zero store/Cognito calls.
  - area: backend
  - covers: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-11, AC-12, AC-13, AC-14, AC-15
  - agent: implementer
  - files: backend/internal/orgreq/handler.go, handler_test.go
- [x] **T-7** Wire into `cmd/api/main.go` (needs T-6): create `cognito.NewClient(ctx, cfg.AWSRegion, cfg.UserPoolID)` in `run`, pass it into `newHandler`, call `orgreq.Register`. Keep `newHandler` testable (inject a `GroupAdder`; tests pass a fake). `main_test.go`: viewer POST → `GET /me/organizer-request` → admin list → admin approve round trip through `newHandler` (fake adder called once); request log contains no displayName/contact/note. Run the full gate incl. `go test -race ./...` in Docker (`golang:1.23`) and report output.
  - area: backend
  - covers: AC-15, AC-17
  - agent: implementer
  - files: backend/cmd/api/main.go, backend/cmd/api/main_test.go
- [ ] **T-8** (DEFERRED 2026-11-27 by owner; run with 004 T-8 / 002 T-14) (human, needs a deployed `dev-<name>` stage) Smoke test against real Cognito/DynamoDB: as a fresh viewer send a request; as admin list pending and approve; confirm `aws cognito-idp admin-list-groups-for-user` shows `creator` for that user (username = sub); after sign-out/sign-in `/me` shows `creator`; reject a second test user's request. Record steps and results (no tokens, no e-mails). Can run with 004 T-8 / 002 T-14.
  - area: test
  - covers: AC-8, AC-9, AC-11, AC-16
  - agent: human (reviewer reads the results)
  - files: -

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 008`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture, Infrastructure as Code, Security)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
