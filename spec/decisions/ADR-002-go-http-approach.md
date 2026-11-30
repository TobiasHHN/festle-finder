---
id: ADR-002
title: Go HTTP approach: Lambda Web Adapter + net/http
status: proposed   # proposed | accepted | superseded
date: 2026-11-03
deciders: Philipp Storz (proposal), team to confirm
superseded-by:
---

# ADR-002 – Go HTTP approach: Lambda Web Adapter + net/http

## Context
The backend is one Go Lambda ("Lambdalith") deployed from a container image in ECR, behind API Gateway HTTP API with JWT authorizers (`CLAUDE.md` §2, `spec/CONVENTIONS.md` §2). The Go code must run locally and be testable without AWS (`spec/CONVENTIONS.md` §4). Related: ADR-001 (ECR image is built by the deploy script), feature 003 (backend skeleton).

## Options considered
1. **AWS Lambda Web Adapter + net/http** – chosen
   - Pros: the binary is a plain HTTP server. `go run ./cmd/api` works locally. Handlers are tested with `httptest`. No Lambda event types in handler code.
   - Cons: an extension is added to the image. It adds cold-start overhead. JWT claims arrive as a header and must be parsed.
2. **aws-lambda-go + aws-lambda-go-api-proxy** – rejected
   - Pros: direct Lambda handler. No extension in the image.
   - Cons: code depends on Lambda and API Gateway event types. Local serving needs the proxy path as well.

## Decision
Use AWS Lambda Web Adapter with `net/http`.

- The Go binary is a plain HTTP server on port 8080. It uses the Go 1.23+ (CONVENTIONS §4) `http.ServeMux` method and path patterns.
- The adapter is added as an extension in the Dockerfile: `COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:<pinned version> /lambda-adapter /opt/extensions/lambda-adapter`.
- Base image: `public.ecr.aws/lambda/provided:al2023` or distroless, arm64.

## Consequences
- Positive: `go run ./cmd/api` works locally. Handlers are tested with `httptest`. Routes are plain `net/http` patterns.
- Negative / trade-offs:
  - JWT claims from the API Gateway authorizer arrive in the `x-amzn-request-context` header (JSON). `internal/platform/auth` parses it. Locally, a test helper injects that header.
  - The extension adds a small cold-start overhead. This is measured in feature 012.
  - Authorization checks stay in the handlers (`CLAUDE.md` §3, rule 1).
- Follow-ups:
  - Pin the adapter version in the Dockerfile.
  - Measure cold start in feature 012 (`loadtest/`).
