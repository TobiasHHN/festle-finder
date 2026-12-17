---
id: 017
title: AWS Emulator tests – run the backend against AWS Emulator and record which services work
owner: Tobias Kuder
reviewer: team (read and agreed 2026-12-16)
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-12-16
---

# 017 – AWS Emulator tests

## Problem / Goal
Backend tests use fakes, so real DynamoDB, S3 and Cognito behavior is only seen after a deploy. [AWS Emulator](https://github.com/aws/aws-emulator) (free, released 2026-11-11, no AWS account needed) emulates AWS APIs locally. This feature starts it with one command, runs the Go API against it, and checks every AWS service of our architecture. Outcome: a repeatable local integration test, and hands-on experience with what the emulator can and cannot do.

It **complements** the smoke tests on a real `dev-<name>` stage and never replaces them. A pass on the emulator is not evidence that another feature's AWS-based AC is met.

## Background (as of 2026-12-16, from AWS docs and repo; not yet tried by us)
- There is no prebuilt image; AWS documents a Dockerfile that installs an RPM. Default endpoint: `https://127.0.0.1:9297`, with a self-signed CA regenerated on each start. State is in memory only.
- Lambda: `CreateFunction` works, but an open issue says a synchronous `Invoke` does not run the code. The Go API therefore runs as a local process next to the emulator.
- IAM policies are not evaluated as on AWS. AWS does not recommend it for security tests and has not tested it under load.
- We found no documentation on Terraform, S3 presigned POST, CloudFront OAC or Budgets support. AC-12 finds out.

## User stories
- As an **engineer**, I want to run the API against emulated AWS services so that I find integration errors before deploying.
- As the **team**, we want to know which parts of our architecture the emulator covers so that we know what still needs a real stage.

## Acceptance criteria

**Start and stop**
- **AC-1** (start): Given Docker is running, when the start command runs, then it builds the image if needed, starts the emulator, waits until its health endpoint answers, and prints the endpoint. A second run does not start a second container.
- **AC-2** (local only): Given the emulator is running, then its port is published on `127.0.0.1` only and telemetry is off.
- **AC-3** (preflight): Given Docker is not running, a required tool is missing or the port is in use, when the start command runs, then it exits non-zero with a message naming the problem.
- **AC-4** (stop): Given the emulator is running, when the stop command runs, then only the container started by this feature is removed.

**Never touch real AWS**
- **AC-5** (guard): Given any script or test of this feature, when it is about to make its first AWS call, then it aborts unless the endpoint is a loopback address and `sts get-caller-identity` returns account `000000000000`.
- **AC-6** (no real credentials): Given real AWS credentials or a profile are set in the shell, when any command of this feature runs, then only the emulator's generated credentials are used, and the caller's shell and `~/.aws/config` and `~/.aws/credentials` stay unchanged.

**Backend integration tests**
- **AC-7** (resources): Given a fresh emulator, when the setup runs, then the table, image bucket, both user pools and the `creator` group exist. A test fails if the table's keys or GSIs differ from `infra/modules/data/main.tf`.
- **AC-8** (events): Given the API runs against the emulator, when the tests create, read, list, search, update and delete an event over HTTP, then status codes and bodies match specs 004, 005 and 006, including a search across several geohash cells, cursor pagination, and 403 for a creator who does not own the event.
- **AC-9** (other data flows): Given the same setup, when the tests run the profile (016), organizer request and approval (008) and admin delete (009) flows, then the responses match those specs; after approval the user is in the `creator` group of the emulated pool, and after an admin delete the event is gone from search but its item is kept.
- **AC-10** (images): Given a form from `POST /uploads`, when the test posts a file with the form's fields to the emulator's S3 endpoint, then the object exists, and deleting the event removes it. A file above the signed size is rejected.
- **AC-11** (separate from unit tests): Given no emulator and no Docker, when `go test ./...` or `make check` runs, then it passes without trying to reach the emulator. The emulator tests need their own command, which fails (not skips) if the emulator is unreachable.

**Service check**
- **AC-12** (probes): Given a running emulator, when the service check runs, then it tries at least one operation on each item below, continues after failures, and prints one result per item: `works`, `partial`, `not supported` or `not tested`, with the observed evidence (status or error).
  - DynamoDB, S3, presigned POST, Cognito user pools (sign-in, token, JWKS), Cognito Hosted UI
  - API Gateway HTTP API call with JWT authorizer, Lambda container image (create and invoke), ECR
  - CloudFront with OAC, IAM enforcement (a denied action), CloudWatch Logs and alarms, SNS, Budgets
  - Terraform: `apply` of our modules with **local** state in a temporary directory, never the S3 state backend
- **AC-13** (honest results): Given an AC-8 to AC-10 test fails because of the emulator and not our code, then it is marked as a known emulator gap with a reason and evidence, and stays visible in the test output. Backend code is not changed to work around an emulator gap.

**Documentation**
- **AC-14**: removed on 2026-12-16 (see Changes).
- **AC-15** (docs): Given the feature is done, then CLAUDE.md §8 lists the commands and the README mentions the local tests in a few lines, stating that tests on real AWS are still required.
- **AC-16** (Windows): Given Windows 11 with Docker Desktop and Git Bash, when the documented commands run, then everything works without `make` or `jq`. `make` targets are only shortcuts. (manual)

## API contract
None. No new or changed routes. The backend reads identity from the `x-amzn-request-context` header, which API Gateway normally sets; tests set this header themselves with the emulated pool's issuer and the user's `sub`.

## Data model / access patterns
No new patterns. The tests exercise AP-1 to AP-5 from `CONVENTIONS.md`.

## Non-functional
- **Security:** guard in AC-5/AC-6; only generated test users and data; emulator credentials and CA are never committed. TLS verification stays on (the emulator's CA is passed to the clients). Passing here proves nothing about IAM or JWT validation on AWS.
- **Performance:** no target. The emulator is not used for load tests (012).
- **Cost / scale-to-zero:** no AWS resources and no emulator fee, so 0 €.

## Out of scope
- A written evaluation report.
- Running the Expo app in the browser against the emulator (018).
- Replacing the deferred smoke tests on a real stage (ROADMAP Phase 2).
- Load tests, security tests, CI.
- Comparing other emulators (LocalStack, DynamoDB Local).
- Deploying to or reading from a real AWS account.

## Open questions
- [ ] **Version pinning:** AWS's Dockerfile uses a `latest` download URL. Is there a versioned URL, so that results are reproducible? If not, the version is printed at start. (owner: Tobias Kuder, plan)
- [ ] **Table setup:** use our Terraform `data` module if it works against the emulator, otherwise create the table via CLI/SDK. (owner: Tobias Kuder, plan)
- [x] **Reviewer:** read and agreed by the team (2026-12-16, confirmed by the owner).

## Changes
- 2026-12-16: AC-14 (written report) removed and AC-12, AC-13, AC-15 adjusted to match. Reason: the goal is to gain experience with the emulator, not to document an evaluation (decided by the owner for the team).

## README impact
- [ ] Architecture – none.
- [x] Infrastructure as Code – local test environment, and whether our Terraform modules apply against the emulator.
- [x] Security – one line: what the emulator cannot verify (IAM), so it is tested on a real stage.
- [ ] Monitoring – none.
- [ ] User Experience – none.
- [ ] Scalability & Load Testing – none; the emulator is not used for load tests.
- [x] Pricing – one line: local integration tests cost nothing.
