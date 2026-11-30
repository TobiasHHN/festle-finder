---
id: 003
spec: ./spec.md
---

# 003 – Plan

## Approach
Plain Go `net/http` server (ADR-002) in `backend/`, Go 1.23+ `http.ServeMux` patterns. Module path `partyfinder/backend` (local, can be renamed). Layout follows CONVENTIONS §4:

```
backend/
  go.mod
  Dockerfile  .dockerignore
  cmd/api/main.go                 # config, ddb client, router, graceful shutdown
  internal/platform/config/       # env parsing (TABLE_NAME, PORT, DYNAMODB_ENDPOINT)
  internal/platform/apierr/       # error type + JSON writer (CONVENTIONS §2)
  internal/platform/auth/         # claims from x-amzn-request-context, group parsing
  internal/platform/logging/      # request-log + recover middleware
  internal/platform/ddb/          # Store interface, SDK v2 impl, in-memory fake
  internal/health/                # GET /health
  internal/me/                    # GET /me
```
Each feature package exposes `Register(mux *http.ServeMux, ...)`. `cmd/api` wires them. SDK client and router are built once at startup (ARCHITECTURE §3.1).

## Affected components
- [ ] `infra/` – none (table, ECR, Lambda come with other features)
- [x] `backend/` – everything above
- [ ] `frontend/` – none
- [ ] `loadtest/` – none

## IaC changes
None.

## API / handler changes
- `GET /health` → `{"status":"ok"}`, no DynamoDB call.
- `GET /me` → claims from `x-amzn-request-context` JSON (`authorizer.jwt.claims`); `cognito:groups` accepted as JSON array or API Gateway string form `[a b]`. 401 without `sub`.
- Fallback handlers return the JSON error format for 404/405; recover middleware returns 500 `INTERNAL`.
- `ddb.Store` interface: `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` (index, key condition, limit, start key) using the SDK v2 `types`/`expression` packages. `ddb.NewClient(ctx, cfg)` uses `config.LoadDefaultConfig`, optional endpoint override. `ddb.NewMemory()` fake for tests.

## Frontend changes
None.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| Lambda role (defined in IaC, not here) | `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` | table + `index/*` |

No `Scan`. No credentials in code or image. Errors never echo claims or internals.

## Observability
- **Logs:** one JSON line per request via `log/slog` JSON handler on stdout: `requestId`, `route`, `status`, `latencyMs`, `userId`. `requestId` from the adapter/API GW context if present, else generated.
- **Metrics / alarms:** feature 010.

## Test strategy
| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | `internal/health/handler_test.go` (httptest, store call counter = 0) | `cd backend && go test ./...` |
| AC-2, AC-3 | `internal/me/handler_test.go` (table-driven, header injection helper) | same |
| AC-4 | `internal/platform/auth/claims_test.go` (array, string, missing) | same |
| AC-5 | `internal/platform/apierr/*_test.go` + router test in `cmd/api` (404, 405, panic → 500) | same |
| AC-6 | `internal/platform/logging/logging_test.go` (capture buffer, assert fields, no token) | same |
| AC-7 | `internal/platform/config/config_test.go` | same |
| AC-8 | `internal/platform/ddb/memory_test.go` (fake contract tests); SDK impl compile-checked against interface | same |
| AC-9 | manual: docker build/run (Docker daemon required) | `docker build --platform linux/arm64 -t partyfinder-api backend/` |
| AC-10 | gofmt/vet/test | `cd backend && gofmt -l . && go vet ./... && go test ./...` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Docker daemon not running → AC-9 unverified | high | low | Mark AC-9 manual; verify when Docker is up |
| Adapter version unpinned/wrong | med | med | Pin a concrete released tag in Dockerfile, noted in spec open questions |
| Table not yet provisioned | high | low | Fake store for tests; DynamoDB Local via `DYNAMODB_ENDPOINT` |

## ADRs needed
- [ ] None new. Follows ADR-002 (still `proposed`).
