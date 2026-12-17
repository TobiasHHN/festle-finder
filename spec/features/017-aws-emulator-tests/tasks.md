---
id: 017
plan: ./plan.md
---

# 017 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

**Order / parallelism:**
- Start: **T-1** and **T-3** touch disjoint files and can run in parallel. T-2 follows T-1.
- T-4 needs T-2 and T-3. After T-4, **`scripts/emulator/lib.sh` and the `.emulator/env` format are frozen.**
- T-5 needs T-4. T-6, T-7 and T-8 need T-5. Their files are disjoint, but all of them use the one running emulator (and `main_test.go`), so **write them in parallel, run them one after the other**.
- T-9 needs T-4 and can run in parallel with T-5 to T-8. T-10 needs T-9.
- T-11 needs T-6 to T-10 and T-14. T-13 follows T-11. (T-12, the report, was removed; IDs stay stable.)

**Rules for every implementer task:**
- Bash with `set -euo pipefail`, variables quoted, no `jq`, works in Git Bash and with macOS tools.
- Offline tests never call real AWS or Docker. Before reporting, run `bash scripts/tests/run.sh` (scripts) or the backend gate from CLAUDE.md §8 (Go).
- Tasks marked **needs Docker** may start the local emulator. They never call AWS outside the guard in `lib.sh`, and never run a `deploy` target.
- Production code (`backend/cmd`, `backend/internal`, `infra/modules`, `infra/*.tf`) is not changed. If a test finds a bug there, report it instead of fixing it.

## Setup

- [x] **T-1** Line endings, ignore rule and pinned image:
  - `.gitattributes`: LF for `*.sh`, `scripts/tests/stubs/*`, `Makefile` and `Dockerfile`. Convert the existing working copies; `git diff` must show no content changes.
  - `.gitignore`: add `.emulator/`.
  - `scripts/emulator/Dockerfile`: emulator `1.0.1289`, SHA-256 check for x86_64 and aarch64, telemetry off, non-root user. Take both hashes from packages whose GPG signature was verified as in the AWS docs, and report the verification output.
  - Done when the image builds and `aws-emulator --version` in it prints 1.0.1289. **Needs Docker.**
  - area: infra
  - covers: AC-2, AC-16
  - agent: implementer
  - files: .gitattributes, .gitignore, scripts/emulator/Dockerfile
- [x] **T-2** `scripts/emulator/lib.sh` with offline tests:
  - Constants: container name, `EMULATOR_PORT` (default 9297) and the 20 following ports, paths in `.emulator/`.
  - `emu_env`: unset real AWS variables, point credentials, config, CA and endpoint to `.emulator/`.
  - `emu_guard`: abort unless the endpoint is loopback and the account is `000000000000`.
  - `emu_preflight`: required tools, Docker running, ports free unless our own container uses them.
  - Add a `curl` stub and, if needed, let the stubs log selected `AWS_*` values.
  - Tests: foreign account, non-loopback endpoint, real credentials in the shell, unchanged `~/.aws` fixture, Docker down, missing tool, port in use.
  - area: infra
  - covers: AC-3, AC-5, AC-6
  - agent: implementer
  - files: scripts/emulator/lib.sh, scripts/tests/stubs/*, scripts/tests/test_emulator_preflight.sh, scripts/tests/test_emulator_guard.sh
- [x] **T-3** Terraform test root `infra/emulator/`:
  - Calls `../modules/auth` and `../modules/data` with placeholder inputs and stage name `dev-emulator`. Local state, loopback endpoint (port as variable), `allowed_account_ids = ["000000000000"]`.
  - Outputs: table name, image bucket name, pool IDs, user pool client ID.
  - Done when `terraform fmt -check -recursive` in `infra/` passes and `terraform init` + `validate` pass in `infra/emulator/`. No apply in this task.
  - area: infra
  - covers: AC-5, AC-7
  - agent: implementer
  - files: infra/emulator/main.tf, outputs.tf, variables.tf, versions.tf, .terraform.lock.hcl
- [x] **T-4** `up.sh`, `down.sh` and Make targets, with offline tests:
  - `up.sh`: preflight, build if needed, start on `127.0.0.1` only, wait for health with a timeout, guard, targeted Terraform apply (plan, decision 2), create the bucket with the AWS CLI, write `.emulator/env`, print the endpoint. A healthy container is reused; old state is deleted before a new start.
  - `down.sh`: remove only our container, then `.emulator/`.
  - `Makefile`: `emulator-up`, `emulator-down`, `emulator-test`, `emulator-probe`. The last two dispatch to scripts from T-5 and T-9.
  - Done when the offline tests pass and a real `up`, second `up`, `docker port`, `down` work. Report the output. **Needs Docker.**
  - area: infra
  - covers: AC-1, AC-2, AC-4, AC-7
  - agent: implementer
  - files: scripts/emulator/up.sh, scripts/emulator/down.sh, Makefile, scripts/tests/test_emulator_up.sh, scripts/tests/test_emulator_down.sh

## Integration tests (build tag `emulator`)

- [x] **T-5** Test harness and resource tests:
  - `main_test.go`: guard in Go, build `cmd/api`, start it on a free port, wait for `/health`, stop it at the end. Helpers for claims (viewer, creator, admin), test users, HTTP calls and `knownGap`. Unit cases for the guard and `knownGap`.
  - `resources_test.go`: table keys, GSIs, projection, bucket, both pools, `creator` group.
  - `scripts/emulator/test.sh`: guard, `go vet -tags emulator`, `go test -tags emulator -count=1 ./emulatortest/...`. Exits non-zero if the emulator is unreachable.
  - `go.mod`: `service/sts` becomes a direct dependency, same version.
  - Done when `test.sh` passes with the emulator running and `go test ./...` passes with it stopped. **Needs Docker.**
  - area: test
  - covers: AC-5, AC-7, AC-11, AC-13
  - agent: implementer
  - files: backend/emulatortest/main_test.go, backend/emulatortest/resources_test.go, backend/go.mod, backend/go.sum, scripts/emulator/test.sh, scripts/tests/test_emulator_test.sh
- [x] **T-6** Event tests: create, read, `GET /me/events`, search across several geohash cells, cursor pagination, update, delete, 403 for a creator who is not the owner. **Needs Docker.**
  - area: test
  - covers: AC-8, AC-13
  - agent: implementer
  - files: backend/emulatortest/events_test.go
- [x] **T-7** Other data flows: profile create and read; organizer request, approval, membership in the `creator` group; admin delete with the event gone from search and details but its item still in the table. **Needs Docker.**
  - area: test
  - covers: AC-9, AC-13
  - agent: implementer
  - files: backend/emulatortest/flows_test.go
- [x] **T-8** Image tests: get a form from `POST /uploads`, post it to the emulator's S3 endpoint, check the object, reject an oversized file, attach the image to an event, delete the event, `HeadObject` returns 404. **Needs Docker.**
  - area: test
  - covers: AC-10, AC-13
  - agent: implementer
  - files: backend/emulatortest/uploads_test.go

## Service check

- [x] **T-9** Probe runner and the simpler probes, with offline tests:
  - `probe.sh`: guard, run every probe in its own subshell, continue after failures, print one row per item (`works`, `partial`, `not supported`, `not tested` + evidence). Results follow the probe rules in `plan.md`. Probes create their own resources with the prefix `probe-` and remove them where possible.
  - `probes/data.sh`: DynamoDB, S3, presigned POST. `probes/ops.sh`: CloudWatch Logs, alarms, SNS, Budgets. `probes/identity.sh`: Cognito sign-in, token, JWKS, Hosted UI login, IAM denial.
  - **Needs Docker** for the real run.
  - area: test
  - covers: AC-12
  - agent: implementer
  - files: scripts/emulator/probe.sh, scripts/emulator/probes/{data,ops,identity}.sh, scripts/tests/test_emulator_probe.sh
- [x] **T-10** Architecture probes:
  - `probes/compute.sh`: Lambda zip function; our backend image pushed to the emulated ECR, created as a Lambda and called at `/health` through an HTTP API; JWT authorizer with valid, missing and manipulated token.
  - `probes/edge.sh`: CloudFront with OAC delivers an S3 object.
  - `probes/terraform.sh`: apply a temporary copy of the full root with local state and the provider restrictions from T-3. Record which resources were created and which failed.
  - If a probe cannot be finished with reasonable effort, record `not tested` with the reason. **Needs Docker.**
  - area: test
  - covers: AC-12
  - agent: implementer
  - files: scripts/emulator/probes/{compute,edge,terraform}.sh

- [x] **T-14** (follow-up from the T-10 review) Probe temp directories: probes in `data.sh`, `ops.sh` and `identity.sh` replace the EXIT trap of `probe.sh`, so `PROBE_TMP` stays behind in `/tmp`. Let the parent process own and remove it, also after a crash or timeout. Add an offline test. Rename the IAM item, which now also checks an allowed call.
  - area: test
  - covers: AC-12
  - agent: implementer
  - files: scripts/emulator/probe.sh, scripts/emulator/probes/identity.sh (label only), scripts/tests/test_emulator_probe.sh

- [x] **T-15** (follow-up from the T-11 review) `test_emulator_probe.sh` is flaky: `PROBE_TIMEOUT=1` also hits the normal fake probes, because starting one takes more than 1 s on Windows. Use the short timeout only for the hanging probe and assert that the other items really gave their result.
  - area: test
  - covers: AC-12
  - agent: implementer
  - files: scripts/tests/test_emulator_probe.sh

- [x] **T-16** (follow-up from first use) `make` from PowerShell and cmd: plain `bash` resolves to WSL there. On Windows the Makefile finds the bash of Git for Windows itself.
  - area: infra
  - covers: AC-1, AC-16
  - agent: implementer
  - files: Makefile, scripts/tests/test_make.sh

## Run and document

- [x] **T-11** Full run from a clean state on Windows in Git Bash, without `make` and `jq`: `up`, `test`, `probe`, `down`. Also run `make check`'s steps (`bash scripts/deploy/check.sh`) with the emulator stopped. Report the result table and any known gaps. **Needs Docker.**
  - area: test
  - covers: AC-1, AC-2, AC-11, AC-16
  - agent: reviewer
  - files: none
- [x] **T-13** CLAUDE.md §8: the four commands with and without `make`, prerequisites, `EMULATOR_PORT`, and the note that real AWS tests are still required. The README part of AC-15 is done in T-V2.
  - area: docs
  - covers: AC-15
  - agent: scribe
  - files: CLAUDE.md

## AC coverage

| AC | Tasks | AC | Tasks |
|---|---|---|---|
| AC-1 | T-4, T-11, T-16 | AC-9 | T-7 |
| AC-2 | T-1, T-4, T-11 | AC-10 | T-8 |
| AC-3 | T-2 | AC-11 | T-5, T-11 |
| AC-4 | T-4 | AC-12 | T-9, T-10, T-14, T-15 |
| AC-5 | T-2, T-3, T-5 | AC-13 | T-5 to T-8 |
| AC-6 | T-2 | AC-14 | removed |
| AC-7 | T-3, T-4, T-5 | AC-15 | T-13, T-V2 |
| AC-8 | T-6 | AC-16 | T-1, T-11, T-16 |

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 017`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README sections listed in the spec's "README impact": Infrastructure as Code, Security, Pricing
  - area: docs
  - covers: AC-15
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
