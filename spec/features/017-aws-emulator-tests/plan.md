---
id: 017
spec: ./spec.md
---

# 017 – Plan

## Approach
AWS Emulator runs in a Docker container built from a pinned package version. Bash scripts start it, create our resources and stop it. The unchanged Go API runs as a local process against it, and Go tests behind the build tag `emulator` call it over HTTP. A separate script probes each AWS service of ARCHITECTURE.md and prints a result table. No production code and no deployed Terraform module changes.

### What we tried first (2026-12-16, emulator 1.0.1289, Windows 11, Docker Desktop)
A throwaway trial, not a substitute for the ACs. It was run by hand with the AWS CLI, our API binary and a copy of `infra/`.

| Item | Observed |
|---|---|
| Our API: profile, organizer request + approval, events, search with cursor, 403 for non-owner, admin delete | Expected status codes; the user was in the `creator` group afterwards |
| Presigned POST | Exact size 204, one byte more 400 `EntityTooLarge`. Deletion of the object by the API was not conclusively checked |
| Terraform | Cognito pools, group and domains, DynamoDB table, ECR and OAC were created. **S3 buckets failed**: the provider calls S3 Control at `000000000000.127.0.0.1`, which does not resolve. The bucket itself existed. Resources depending on it were not reached (CloudFront distribution, app clients) |
| Lambda | A Node.js zip function **was executed** |
| HTTP API + JWT authorizer + Lambda | Worked: 200 with valid token and claims passed on, 401 without or with a manipulated token |
| Cognito tokens | Sign-in and JWKS worked. `iss` is `https://127.0.0.1:9297/<poolId>`, not the AWS issuer URL |
| Hosted UI | `/oauth2/authorize` answered 302; the login itself was not tried |
| Budgets, SNS, Logs, alarms | Simple calls succeeded; behavior not checked |
| Not tried | Lambda container image, push to ECR, CloudFront delivery, IAM denial |

**Difference from the spec:** its Background section says Lambda code is not run, based on an open issue. That is outdated for 1.0.1289. The ACs stay valid: the API still runs as a local process, because container-image Lambdas are unproven and a local process is faster to debug. AC-12 probes the Lambda path.

### Key decisions
1. **Pinned version** (resolves open question 1): versioned package URLs exist. The Dockerfile pins `1.0.1289` and checks a SHA-256 per architecture. The implementer takes the hash from a package whose GPG signature was verified as described in the AWS docs.
2. **Resources** (resolves open question 2): a small test root `infra/emulator/` calls our real `auth` and `data` modules with placeholder inputs and **local state**. It is applied with `-target=module.auth -target=module.data.aws_dynamodb_table.main`, so pools and table come from the production definitions. The bucket is created with the AWS CLI because of the S3 Control problem.
3. **API as a separate process:** the tests build and start `cmd/api` with environment variables only, so the real configuration path is tested. `AWS_ENDPOINT_URL` and `AWS_CA_BUNDLE` are read by the SDK; `DYNAMODB_ENDPOINT` is not needed.
4. **Identity:** tests set `x-amzn-request-context` themselves. The user's `sub` comes from the emulated pool. The backend compares only the pool ID at the end of the issuer, so both issuer forms work.
5. **Upload URL:** the API returns the AWS host. The test posts the unchanged fields to `https://127.0.0.1:<port>/<bucket>/`; the signature does not cover the host.
6. **Own preflight:** `preflight` in `scripts/deploy/lib.sh` needs real credentials and `jq`, so it is not reused.
7. **Probes use the AWS CLI** instead of Go, which avoids adding many SDK modules to `go.mod`.

## Affected components
- [x] `scripts/` – `scripts/emulator/*`, offline tests in `scripts/tests/`
- [x] `infra/` – test root `infra/emulator/` only; existing modules and root unchanged
- [x] `backend/` – tests only, in `backend/emulatortest/`
- [ ] `frontend/` – none
- [ ] `loadtest/` – none
- [x] Shared files – `Makefile`, `.gitignore`, new `.gitattributes`, `CLAUDE.md` §8, `README.md` (announce in the team chat)

```
scripts/emulator/
  Dockerfile        pinned package, checksum, telemetry off, non-root user
  lib.sh            names, ports, isolated AWS environment, guard, preflight
  up.sh             build, start, wait for health, create resources
  down.sh           remove our container and its state
  test.sh           go vet + go test with -tags emulator
  probe.sh          service check, prints the result table
infra/emulator/     main.tf, outputs.tf, versions.tf, .terraform.lock.hcl
backend/emulatortest/
  main_test.go      guard, build and start the API, helpers, known gaps
  resources_test.go, events_test.go, flows_test.go, uploads_test.go
scripts/tests/test_emulator_*.sh   offline tests with stubbed CLIs
.emulator/          git-ignored: emulator credentials and CA, Terraform state, env file, API log
```

## Commands

| Make target | Without make | Does |
|---|---|---|
| `make emulator-up` | `bash scripts/emulator/up.sh` | Preflight, build if needed, start, wait, guard, resources |
| `make emulator-test` | `bash scripts/emulator/test.sh` | Guard, integration tests |
| `make emulator-probe` | `bash scripts/emulator/probe.sh` | Guard, service check, result table |
| `make emulator-down` | `bash scripts/emulator/down.sh` | Remove container and local state |

- **Container:** name `partyfinder-emulator`, memory limit 2 GB as in the AWS docs. `EMULATOR_PORT` (default 9297) is the main port; the next 20 ports are for resources with their own endpoint, such as HTTP APIs and the ECR registry. All are published on `127.0.0.1` only. Inside the container the emulator must bind `0.0.0.0`.
- **Second `up`:** if the container is healthy, it is reused and missing resources are added.
- **State:** the emulator loses everything when it stops, so `up.sh` deletes old Terraform state before starting a new container.

## IaC changes
None in deployed stacks. `infra/emulator/` has no S3 backend, uses stage name `dev-emulator`, and its provider has the loopback endpoint and `allowed_account_ids = ["000000000000"]` set in code. A direct `terraform apply` there therefore cannot reach a real account. No hourly resources.

## API / handler changes
None. `service/sts` moves from an indirect to a direct dependency in `backend/go.mod` (same version) for the guard in the Go tests.

## Frontend changes
None.

## Security & IAM (least privilege)
No AWS principals or policies change.

- **Isolated environment:** `lib.sh` unsets `AWS_PROFILE` and all `AWS_*` key variables, then points config, credentials, CA and endpoint to `.emulator/`. This happens inside the script processes, so the caller's shell and `~/.aws` stay unchanged.
- **Guard:** scripts and Go tests both check for a loopback endpoint and account `000000000000` before any other AWS call.
- **Container:** non-root, read-only root file system, all capabilities dropped, no bind mounts (they fail on Docker Desktop for Windows); `up.sh` copies credentials, config and CA out with `docker exec`. The emulator does not isolate function code, so probes run only our own code.
- **TLS:** verification stays on, using the emulator's CA.

## Observability
- **Logs:** API output goes to `.emulator/api.log`; emulator output via `docker logs`. Failing tests print the path.
- **Metrics / alarms:** none.

## Known gaps (AC-13)
A `knownGap(t, id, reason)` helper runs the check anyway and prints `KNOWN GAP <id>` with the observed error instead of failing. If the check unexpectedly passes, the test fails, so that outdated entries are removed. Before adding one, the implementer must show that the request is valid according to the AWS docs. The list starts empty.

## Test strategy
"Offline" means stubbed CLIs through `make test-scripts` or `bash scripts/tests/run.sh`. "Emulator" means `bash scripts/emulator/test.sh`.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Offline `test_emulator_up.sh`: build, run, health and resource order; second run starts no container. Plus one real start | Offline + manual |
| AC-2 | Offline: every `-p` argument starts with `127.0.0.1:`, telemetry off. Real: `docker port` and startup log | Offline + manual |
| AC-3 | Offline `test_emulator_preflight.sh`: Docker down, missing tool, port in use | Offline |
| AC-4 | Offline `test_emulator_down.sh`: only our container name is removed | Offline |
| AC-5 | Offline `test_emulator_guard.sh`: foreign account or non-loopback endpoint aborts with no further AWS call. Go unit cases for the guard function | Offline + Emulator |
| AC-6 | Offline: fake real credentials and a profile are set; stubs see only the isolated values, `~/.aws` fixture unchanged | Offline |
| AC-7 | `resources_test.go`: table keys, GSIs, projection, bucket, pools and group. The table comes from `infra/modules/data`, so a schema change there fails this test | Emulator |
| AC-8 | `events_test.go`: create, read, list, search over several cells, cursor, update, delete, 403 | Emulator |
| AC-9 | `flows_test.go`: profile, request and approval with group membership, admin delete with item kept | Emulator |
| AC-10 | `uploads_test.go`: upload, oversize rejected, object gone (`HeadObject` 404) after event deletion | Emulator |
| AC-11 | `make check` with the emulator stopped; offline test that `test.sh` exits non-zero when it is unreachable | `make check` + Offline |
| AC-12 | Offline `test_emulator_probe.sh`: continues after a failure, one row per item. Real run gives the table | Offline + `probe.sh` |
| AC-13 | Unit cases for `knownGap`; reviewer checks that gaps are visible in the test output | Emulator + review |
| AC-15 | Review of CLAUDE.md §8 and README | Review |
| AC-16 | Full run in Git Bash on Windows with `make` and `jq` absent | Manual |

**Probe rules:** `works` needs an observed effect, not just a 200 on create. Examples: a Lambda returns its result, a denied IAM action returns `AccessDenied`, a CloudFront URL delivers the object. Create-only success counts as `partial`. The Terraform probe applies a temporary copy of the full root with local state and the same provider restrictions as `infra/emulator/`. The container-image probe builds our backend image for the host architecture, pushes it to the emulated ECR and calls `/health` through the HTTP API.

## Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R-1 | A command reaches a real AWS account | low | high | Guard in scripts and tests, fixed endpoint and allowed account in the test root, isolated credentials |
| R-2 | A pass is mistaken for proof on real AWS | medium | high | Stated in spec, CLAUDE.md and README; deferred smoke tests stay mandatory |
| R-3 | Emulator behavior changes with each release | high | medium | Pinned version and checksum; upgrades are deliberate and re-run all checks |
| R-4 | Scripts get CRLF line endings on Windows (current checkout has them) | high | medium | `.gitattributes` with LF for shell scripts, stubs, Dockerfile, Makefile and Go files (with CRLF, `gofmt -l` fails `make check` on Windows) |
| R-5 | The pinned package is removed from AWS's server | low | medium | Version and checksum are documented; move to a newer one |
| R-6 | Large image (about 2.5 GB) and a slow first build | high | low | Documented; later starts use the cached image |
| R-7 | The service check takes too long to build | medium | medium | Simple evidence per item; `not tested` with a reason is a valid result |
| R-8 | Real token issuer differs from the emulator's | high | low | Noted in this plan; the probe uses the emulator's issuer for its authorizer |

## ADRs needed
None. The emulator is a local test tool and does not change the architecture.

## Effect on 018
The emulated HTTP API with JWT authorizer worked in the trial. 018 may therefore not need its own token-checking gateway. Review the 018 draft after the AC-12 results and before approving it.
