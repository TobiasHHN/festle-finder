---
id: 016
plan: ./plan.md
---

# 016 – Tasks

Agents: `implementer` (writes code), `explorer`, `reviewer`, `scribe`. T-1 and T-2 touch disjoint files and may run in parallel. T-3 needs T-1 and T-2. T-4 needs T-3. T-5 needs T-4.

- [x] **T-1** `platform/config`: optional `ADMIN_POOL_ID` (empty allowed), with test
  - area: backend
  - covers: AC-8, AC-11
  - agent: implementer
  - files: backend/internal/platform/config/config.go, config_test.go
- [x] **T-2** `platform/auth`: `Claims.IssuedByPool(poolID)` (true when `iss` ends with `/<poolID>`, false for empty pool ID or empty issuer), table-driven test
  - area: backend
  - covers: AC-8, AC-11
  - agent: implementer
  - files: backend/internal/platform/auth/auth.go, auth_test.go
- [x] **T-3** `internal/profile` create path: `Profile` type, input validation (trim, non-empty, ≤ 50 runes, no control chars), store + service `Create` (conditional `PutItem` `attribute_not_exists(PK)`, `GetItem` on `ErrConditionFailed`, injectable clock), handler `POST /users` (auth 401, admin issuer 403, 1 KB body limit, unknown fields ignored, 201/200), `Register(mux, store, adminPoolID)`. Tests: AC-1, AC-2 (incl. concurrent `-race` test), AC-3, AC-4, AC-7 and AC-8 for this route
  - area: backend
  - covers: AC-1, AC-2, AC-3, AC-4, AC-7, AC-8, AC-10
  - agent: implementer
  - files: backend/internal/profile/profile.go, validate.go, store.go, service.go, handler.go, handler_test.go, service_test.go
- [x] **T-4** `internal/profile` read path: service `Get`, handler `GET /me/profile` (401, 403 admin issuer, 404 `PROFILE_NOT_FOUND`), tests for AC-5, AC-6, AC-7, AC-8 and AC-9 (profiles A and B), recording store asserting only `GetItem`/`PutItem` are used
  - area: backend
  - covers: AC-5, AC-6, AC-7, AC-8, AC-9, AC-10
  - agent: implementer
  - files: backend/internal/profile/service.go, handler.go, handler_test.go
- [x] **T-5** Wire into `cmd/api/main.go`: `newHandler` takes the admin pool ID, calls `profile.Register`, drops `_ = store`; `main` passes `cfg.AdminPoolID`. Test through `newHandler`: POST then GET round trip on the in-memory fake, and captured request log contains no first name, last name or e-mail. Run the full quality gate
  - area: backend
  - covers: AC-10, AC-11
  - agent: implementer
  - files: backend/cmd/api/main.go, main_test.go
- [ ] **T-6** Document `ADMIN_POOL_ID` and the two routes in `CLAUDE.md` §8 only if a new command or env is needed for local runs (otherwise skip), and tick tasks in this file
  - area: docs
  - covers: -
  - agent: scribe
  - files: CLAUDE.md (optional), spec/features/016-user-profiles/tasks.md

## Coverage check
AC-1 T-3 · AC-2 T-3 · AC-3 T-3 · AC-4 T-3 · AC-5 T-4 · AC-6 T-4 · AC-7 T-3, T-4 · AC-8 T-1, T-2, T-3, T-4 · AC-9 T-4 · AC-10 T-3, T-4, T-5 · AC-11 T-1, T-2, T-5

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 016`; every AC passes with test evidence)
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
