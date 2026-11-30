---
id: 003
title: Backend skeleton – Go service, DynamoDB connection, /health, /me
owner: TBD
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-08
---

# 003 – Backend skeleton – Go service, DynamoDB connection, /health, /me

## Problem / Goal
All backend features (004, 007, 008, 009) need a common Go project to plug into. This feature creates `backend/`: a plain `net/http` server (ADR-002) with the shared platform code (config, JSON logging, error format, auth claims from `x-amzn-request-context`, DynamoDB client behind an interface), a container image for Lambda (Lambda Web Adapter), and the routes `GET /health` and `GET /me`. Outcome: `go run ./cmd/api` serves the API locally against DynamoDB (or a local fake), the image builds for arm64, and later features only add `internal/<feature>/` packages.

## User stories
- As an **engineer**, I want a backend skeleton with the platform packages so that I can add a feature by adding one package and one route registration.
- As an **engineer**, I want DynamoDB behind an interface so that I can test handlers without AWS.
- As an **operator**, I want a `/health` route and JSON request logs so that the Lambda Web Adapter knows when the service is ready and requests show up in CloudWatch.
- As a **viewer, creator or admin**, I want `GET /me` to return my identity and groups so that the app can verify login end to end (milestone M1).

## Acceptance criteria
Tests run offline (`go test ./...`, `httptest`, fake DynamoDB). AC-9 is a manual check.

- **AC-1** (health): Given the server is running, when `GET /health` is called without a token, then it returns `200` with `{ "status": "ok" }` and does not call DynamoDB.
- **AC-2** (me, valid claims): Given a request with an `x-amzn-request-context` header containing `authorizer.jwt.claims` with `sub`, `iss` and `cognito:groups` `["creator"]`, when `GET /me` is called, then it returns `200` with `{ "sub": "...", "groups": ["creator"], "issuer": "..." }`.
- **AC-3** (me, no claims): Given a request without the header or without `sub`, when `GET /me` is called, then it returns `401` with `{ "error": { "code": "UNAUTHORIZED", "message": "..." } }`.
- **AC-4** (group parsing): Given the claim `cognito:groups` as a JSON array (`["a","b"]`) or as the string form API Gateway produces (`"[a b]"`), when the claims are parsed, then both yield the groups `a`, `b`. A missing claim yields an empty list.
- **AC-5** (error format and unknown routes): Given an unknown path or a wrong method, when called, then the response is `404` / `405` in the error format of CONVENTIONS §2 (JSON, never plain text). A panic in a handler returns `500` `INTERNAL` without leaking details.
- **AC-6** (request log): Given any request, when it completes, then exactly one JSON line is written to stdout with `requestId`, `route`, `status`, `latencyMs` and `userId` (`sub` or empty), and no e-mail or token.
- **AC-7** (config): Given the environment variables `TABLE_NAME` (required), `PORT` (default `8080`) and `AWS_REGION`, when the service starts without `TABLE_NAME`, then it exits with a clear error before listening; with it set, the DynamoDB client is created once at startup and reused.
- **AC-8** (DynamoDB store interface): Given the `platform/ddb` package, when a feature needs the database, then it uses a `Store` interface with `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem` and `Query` (no `Scan`); an in-memory fake implements it for tests. The real implementation uses the AWS SDK for Go v2, table name from config, and an optional `DYNAMODB_ENDPOINT` for DynamoDB Local.
- **AC-9** (container image, manual): Given `docker build --platform linux/arm64 -t partyfinder-api backend/`, when the image is built and run with `docker run -p 8080:8080 -e TABLE_NAME=x partyfinder-api`, then `GET /health` returns 200; the Dockerfile contains the pinned Lambda Web Adapter extension and `AWS_LWA_READINESS_CHECK_PATH=/health`.
- **AC-10** (quality gate): Given `backend/`, when `gofmt -l .`, `go vet ./...` and `go test ./...` run, then all are clean/green.

## API contract

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| GET | `/health` | none | 200 | – |
| GET | `/me` | any signed-in user (User Pool or Admin Pool) | 200 | 401 |

`/health` response:
```json
{ "status": "ok" }
```
`/me` response:
```json
{ "sub": "7a1c...", "groups": ["viewer"], "issuer": "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_XXXX" }
```
Error (all routes):
```json
{ "error": { "code": "UNAUTHORIZED", "message": "missing or invalid identity" } }
```

> **Note (2026-11-25, feature 002):** `GET /me` is behind the User Pool JWT authorizer only (`users`). One HTTP API route can have only one authorizer, so Admin Pool tokens do not reach `/me`. Admins use `GET /admin/me` (behind the `admins` authorizer, feature 002, AC-8/AC-9). See `spec/features/002-auth/plan.md` R-2.

## Data model / access patterns
No new items or access patterns. This feature only provides the DynamoDB client and the `Store` interface for the single table `partyfinder-<stage>-table` (CONVENTIONS §3). The table itself is created by IaC (feature 004 / `data` module). `Query` takes index name, key condition, limit and start key, so AP-1…AP-5 can be built on it later.

## Non-functional
- **Security:** no authorization decisions beyond "is there a `sub`" here; the helpers `auth.FromRequest` and group checks are provided for later features (rule 1 in CLAUDE.md). Error responses never include stack traces or claim contents. No secrets: AWS credentials come from the Lambda role or the local profile.
- **Performance:** SDK client and router are created at startup, not per request. Image kept small (multi-stage build, static binary).
- **Cost / scale-to-zero:** one Lambda container, DynamoDB on-demand. Nothing billed per hour. IAM for the Lambda role (DynamoDB `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` on table and `index/*`) is defined in IaC, not here.

## Out of scope
- Terraform for ECR, Lambda, HTTP API, authorizers and the DynamoDB table (IaC features 001/011 and `data`/`api` modules), `make deploy` (011).
- Business endpoints (events 004/005/006, uploads 007, organizer requests 008, moderation 009).
- Verifying JWT signatures (done by API Gateway).
- Geo query logic (ADR-004, feature 005).

## Open questions
- [ ] ADR-002 (Lambda Web Adapter + `net/http`) is still `proposed`. This spec follows it. (owner: TBD)
- [ ] Table creation: the DynamoDB table and GSIs belong to which feature/module (`data` module in 004 or earlier)? Until then local development uses DynamoDB Local or the fake. (owner: TBD)
- [ ] Go module path (e.g. `github.com/<org>/partyfinder/backend`) and Lambda Web Adapter version to pin. (owner: TBD)
- [ ] Go is not installed on every dev machine; Go 1.23+ is required for the quality gate (AC-10). (owner: TBD)

## README impact
- [x] Architecture – Lambdalith in Go, `net/http` behind Lambda Web Adapter, DynamoDB behind an interface
- [ ] Infrastructure as Code – n/a (container build only)
- [x] Security – claims parsing from the authorizer context, error responses without internals
- [x] Monitoring – one JSON log line per request
- [ ] User Experience – n/a
- [ ] Scalability & Load Testing – n/a (cold start measured in 012)
- [ ] Pricing – n/a
