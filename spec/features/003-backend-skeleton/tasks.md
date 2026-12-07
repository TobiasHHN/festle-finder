---
id: 003
plan: ./plan.md
---

# 003 – Tasks

Agents: `implementer` (writes code), `explorer`, `reviewer`, `scribe`. Tasks with disjoint files may run in parallel (T-2..T-5 after T-1).

- [x] **T-1** Init Go module `partyfinder/backend` (Go 1.23), `.gitignore` additions if needed, `internal/platform/config` (TABLE_NAME required, PORT default 8080, DYNAMODB_ENDPOINT optional) with tests
  - area: backend
  - covers: AC-7, AC-10
  - agent: implementer
  - files: backend/go.mod, backend/internal/platform/config/*
- [x] **T-2** `internal/platform/apierr`: error type, JSON writer, NotFound/MethodNotAllowed handlers, with tests
  - area: backend
  - covers: AC-5
  - agent: implementer
  - files: backend/internal/platform/apierr/*
- [x] **T-3** `internal/platform/auth`: claims from `x-amzn-request-context`, group parsing (array/string/missing), test header helper, with tests
  - area: backend
  - covers: AC-4
  - agent: implementer
  - files: backend/internal/platform/auth/*
- [x] **T-4** `internal/platform/logging`: slog JSON request-log middleware + recover middleware (500 `INTERNAL`), with tests
  - area: backend
  - covers: AC-5, AC-6
  - agent: implementer (after T-2, uses apierr)
  - files: backend/internal/platform/logging/*
- [x] **T-5** `internal/platform/ddb`: `Store` interface, SDK v2 implementation, in-memory fake, with tests
  - area: backend
  - covers: AC-8
  - agent: implementer
  - files: backend/internal/platform/ddb/*, backend/go.mod, backend/go.sum
- [x] **T-6** `internal/health` and `internal/me` handlers with tests
  - area: backend
  - covers: AC-1, AC-2, AC-3
  - agent: implementer (after T-2, T-3)
  - files: backend/internal/health/*, backend/internal/me/*
- [x] **T-7** `cmd/api/main.go`: wiring, router with fallbacks, graceful shutdown, router test (404/405/panic)
  - area: backend
  - covers: AC-5, AC-7
  - agent: implementer (after T-1..T-6)
  - files: backend/cmd/api/*
- [x] **T-8** `Dockerfile` (arm64, pinned Lambda Web Adapter, readiness `/health`), `.dockerignore`, update CLAUDE.md §8 backend commands
  - area: backend
  - covers: AC-9
  - agent: implementer
  - files: backend/Dockerfile, backend/.dockerignore, CLAUDE.md

- [x] **T-9** Follow-up from the 011 smoke run (2026-12-01): Lambda failed with `Runtime.InvalidEntrypoint`. With base `public.ecr.aws/lambda/provided:al2023`, `CMD ["/var/task/api"]` is only passed as a handler name to `/lambda-entrypoint.sh`, which looks for a non-existent runtime `bootstrap`. Replace with `ENTRYPOINT ["/var/task/api"]` (Lambda Web Adapter pattern: the app is the process, the adapter extension proxies to :8080). Update the Dockerfile snippet in ARCHITECTURE §3 to match.
  - area: backend
  - covers: AC-9
  - agent: implementer
  - files: backend/Dockerfile, spec/architecture/ARCHITECTURE.md

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 003`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact"
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
