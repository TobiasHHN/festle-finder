---
id: 011
spec: ./spec.md
---

# 011 – Plan

## Approach
A thin root `Makefile` (GNU Make 3.81 compatible: macOS ships 3.81, so no `.ONESHELL`, no `$(file)`) that only dispatches to bash scripts in `scripts/deploy/`. All logic lives in bash so it is testable with stubbed CLIs. Steps follow ARCHITECTURE §5 and ADR-001: ECR first, image build and push, full apply with the digest, then the web export, upload and invalidation.

Key decisions (made here, within the approved spec):
1. **Image tag = content tag, not digest.** The ECR repo is `IMMUTABLE` (`infra/modules/ecr/main.tf`), so a tag can't be pushed twice and a digest isn't a valid tag. Tag = `git rev-parse HEAD:backend` (tree hash of `backend/`, first 12 chars) when `backend/` has no uncommitted changes. If that tag already exists in ECR (`aws ecr describe-images`), the build is skipped and its digest reused. This makes AC-9 hold (unchanged code → same digest). With uncommitted backend changes the tag is `<treehash>-dirty-<UTC yyyymmddHHMMSS>` and is always built (dev only; prod requires a clean tree anyway).
2. **Digest source** is always `aws ecr describe-images --image-ids imageTag=<tag>` after push (works for both the build and the skip path), never parsed from Docker output.
3. **Build**: `docker buildx build --platform linux/arm64 --provenance=false --sbom=false --push -t <repo>:<tag> backend/`. Disabling attestations keeps a single-platform image manifest, which Lambda needs.
4. **Deployed digest for AC-11/AC-14**: new Terraform output `image_digest = var.image_digest` (state-based, offline-testable), read with `terraform output -json image_digest | jq -r '. // empty'`. Resolves the spec's open question.
5. **Owner for prod** defaults to `team`; `OWNER=…` overrides on any stage. Resolves the spec's open question.
6. **Frontend config**: the script exports all `EXPO_PUBLIC_*` values from `terraform output -json` in the environment of `npx expo export` (Expo's dotenv loading does not override variables already set in the process environment). As a hard guarantee for AC-12, after export the script greps `dist/` for the stage's `api_url` and user pool client ID and fails if either is missing, so a build pointing elsewhere is never uploaded.
7. **Upload passes** (app.json has `web.output: "single"`, so the export is `index.html` plus hashed files under `_expo/static/` and `assets/`): (a) `_expo/` and `assets/` with `Cache-Control: public, max-age=31536000, immutable`; (b) all other non-HTML files with `no-cache` (e.g. `favicon.ico`, not hashed); (c) `*.html` with `no-cache`; (d) a final `aws s3 sync --delete --size-only` that only removes stale objects; (e) `aws cloudfront create-invalidation --paths /index.html`. HTML goes last, so a new `index.html` never references assets that aren't uploaded yet.

## Affected components
- [x] `infra/` – one new output `image_digest` + test; `infra/README.md` deploy section rewritten around `make`.
- [ ] `backend/` – none (Dockerfile used as is).
- [ ] `frontend/` – none (uses `check:build`, `check:secrets` as is).
- [ ] `loadtest/` – none (012 will use `make deploy STAGE=dev-loadtest`).
- [x] repo root – `Makefile`, `scripts/deploy/*.sh`, `scripts/tests/`.
- [x] docs – CLAUDE.md §8, root `README.md` "Infrastructure as Code", ARCHITECTURE §5 corrections (see Risks R-5).

### File layout
```
Makefile                      # help, check, plan, deploy, deploy-infra, deploy-backend, deploy-frontend, test-scripts
scripts/deploy/
  lib.sh                      # log/die, validate_stage, preflight, account_id, resolve_owner, tf_init, tf_vars, tf_apply_flags,
                              # prod_guard, deployed_digest, tf_out
  check.sh                    # quality gates (AC-15/16)
  infra.sh                    # deploy-infra (AC-11)
  backend.sh                  # ECR apply, build/push, apply with digest (AC-7 steps 2-4, AC-10)
  frontend.sh                 # export with outputs, checks, upload, invalidation (AC-12/13)
  plan.sh                     # validate + plan (AC-14)
  deploy.sh                   # full order (AC-7), prints URLs (AC-8)
scripts/tests/
  run.sh                      # plain-bash test runner, no bats (not installed), exits non-zero on any failure
  stubs/{aws,terraform,docker,git,npm,npx,go,gofmt,node,jq?}   # log argv to $STUB_LOG, canned outputs via env vars
  test_*.sh                   # one file per AC group
```
`jq` is used for parsing Terraform JSON outputs; it is a preflight requirement (present on the team's macOS machines via Homebrew; Linux packages).

### Flow per target
| Target | Steps |
|---|---|
| `check` | `check.sh` |
| `plan STAGE=S` | validate stage → preflight → `tf_init S` → `terraform validate` → `terraform plan <tf_vars> [-var image_digest=<deployed>]` |
| `deploy-infra STAGE=S` | validate → preflight → prod_guard → `tf_init` → `terraform apply <flags> <tf_vars> [-var image_digest=<deployed>]` |
| `deploy-backend STAGE=S` | validate → preflight → prod_guard → `tf_init` → `apply -target=module.ecr` → ECR login → tag → (skip or build+push) → digest → full `apply -var image_digest=<new>` |
| `deploy-frontend STAGE=S` | validate → preflight → prod_guard → `tf_init` → read outputs (fail if `api_url` null) → `npm ci` → `expo export` → bundle grep → `check:build`, `check:secrets` → upload passes → invalidation |
| `deploy STAGE=S` | validate → preflight → prod_guard → summary → `check.sh` (unless dev + `SKIP_CHECKS=1`) → backend steps → frontend steps → print site URL + API URL |

`tf_init S`: `terraform -chdir=infra init -reconfigure -input=false -backend-config=bucket=partyfinder-tfstate-<account> -backend-config=key=partyfinder/S.tfstate -backend-config=region=eu-central-1`.
`tf_vars`: `-var stage=S -var owner=<owner>`, plus `-var alert_email=$ALERT_EMAIL` / `-var enable_alarms=$ENABLE_ALARMS` when set.
`tf_apply_flags`: `-input=false -auto-approve` on `dev-*`; no `-auto-approve` on `prod` (AC-18).
`prod_guard` (only when `S=prod`): branch `main`, `git status --porcelain` empty, `git fetch origin main` then `HEAD == origin/main`, `CONFIRM=prod`; collects all failures, prints each, exits 1.
`preflight`: `command -v` for terraform, aws, docker, node, npm, go, git, jq; `docker info` (daemon running) only for targets that build; `aws sts get-caller-identity` → account id, else "run `aws login`". `AWS_REGION=eu-central-1` is exported for all AWS CLI calls.

## IaC changes
- `infra/outputs.tf`: `output "image_digest" { description = "Digest of the deployed API image. null until the API is deployed. Read by the deploy scripts (011)."; value = var.image_digest }`.
- `infra/tests/api.tftest.hcl`: assert `output.image_digest` equals the input in the run with a digest, and is null in a run without.
- No new resources. Nothing billed per hour. ECR lifecycle (keep 10) already exists in `modules/ecr`.

## API / handler changes
None.

## Frontend changes
None in code. The script sets `EXPO_PUBLIC_USE_MOCKS=false`, `NODE_ENV=production` and the outputs mapping:

| Env var | Terraform output |
|---|---|
| `EXPO_PUBLIC_API_URL` | `api_url` |
| `EXPO_PUBLIC_COGNITO_USER_DOMAIN` | `cognito_user_pool_domain` (already full https URL) |
| `EXPO_PUBLIC_COGNITO_USER_CLIENT_ID` | `cognito_user_pool_client_id` |
| `EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN` | `cognito_admin_pool_domain` |
| `EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID` | `cognito_admin_pool_client_id` |
| `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` | `cloudfront_domain_name` (host only) |

## Security & IAM (least privilege)
No new IAM principals or policies. The scripts run as the engineer's short-lived session and need:

| Principal | Actions | Resources |
|---|---|---|
| Engineer's SSO/`aws login` session | Terraform apply (existing) | stage resources |
| same | `ecr:GetAuthorizationToken`, push actions, `ecr:DescribeImages` | `partyfinder-<stage>-api` repo |
| same | `s3:ListBucket`, `s3:PutObject`, `s3:DeleteObject` | `partyfinder-<stage>-site` bucket |
| same | `cloudfront:CreateInvalidation` | the stage's distribution |

Also: no secrets in scripts (`ALERT_EMAIL` only from env); `check:secrets` before upload; prod guard; scripts never echo credentials; `set -euo pipefail` everywhere; all variables quoted.

## Observability
- **Logs:** scripts print each step with a `==> [step n/N]` prefix and the final URLs; no AWS-side logging changes.
- **Metrics / Alarms:** none (010 owns them; `ALERT_EMAIL`/`ENABLE_ALARMS` pass-through only).

## Test strategy
Offline tests: `make test-scripts` (= `bash scripts/tests/run.sh`). Each test puts `scripts/tests/stubs` first on `PATH`, runs a target with `STUB_LOG` and outputs in a temp dir (scripts take `REPO_ROOT` from their own location; stubs never touch real files), and asserts on `$STUB_LOG` (ordered argv lines) and exit code. `bash -n` on all scripts; `shellcheck` if installed (not required).

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | `test_make.sh`: `make help` output contains all six targets | `make test-scripts` |
| AC-2 | `test_stage.sh`: missing / `DEV-anna` / `dev-anna1` / `staging` → exit ≠ 0, message names format, `$STUB_LOG` empty | same |
| AC-3 | `test_preflight.sh`: PATH without `docker` stub → names `docker`; `aws sts` stub failing → mentions `aws login`; no terraform call logged | same |
| AC-4 | `test_deploy.sh`: output contains stage, stubbed account id, `eu-central-1`, step list before first terraform call | same |
| AC-5 | `test_tf.sh`: init argv has `-reconfigure`, bucket `partyfinder-tfstate-<acct>`, key `partyfinder/dev-anna.tfstate`, region | same |
| AC-6 | `test_tf.sh`: `-var owner=anna` for `dev-anna`, `owner=team` for prod, `OWNER=x` override; `ALERT_EMAIL`/`ENABLE_ALARMS` pass-through only when set | same |
| AC-7 | `test_deploy.sh`: order check → ecr apply → buildx → full apply with stub digest → expo export → s3 sync → invalidation; failing stub at each step stops later steps | same |
| AC-8 | manual: `make deploy STAGE=dev-<owner>` on a fresh stage, open printed site URL (app, not placeholder), `curl <api>/health` | deferred smoke session |
| AC-9 | manual: second `make deploy` → "image exists, skipping build", same digest, apply "No changes". Offline part in `test_backend.sh`: tag exists in stub ECR → no buildx call, same digest passed | `make test-scripts` + smoke |
| AC-10 | `test_backend.sh`: `deploy-backend` logs no `npx`/`s3` calls; final apply has new digest | `make test-scripts` |
| AC-11 | `test_infra.sh`: output stub `image_digest=sha256:…` → apply has that var; null → apply without `image_digest`; plus `infra/tests/api.tftest.hcl` for the output | `make test-scripts`; `cd infra && terraform test` |
| AC-12 | `test_frontend.sh`: `npx` stub dumps its env → all six vars match stubbed outputs, `USE_MOCKS=false`; `api_url` null → exit ≠ 0 with hint, no `npx` call; bundle-grep failure stops upload. Manual: with a `frontend/.env` pointing elsewhere, the deployed bundle contains the stage's client ID | `make test-scripts` + smoke |
| AC-13 | `test_frontend.sh`: `check:build`/`check:secrets` before any `s3` call (failing stub → no s3 call); sync passes in order with the cache-control values; `--delete` pass; invalidation `/index.html` on stub distribution id last | `make test-scripts` |
| AC-14 | `test_plan.sh`: logs `validate`, `plan` with deployed digest; no `apply`, `docker`, `s3` | same |
| AC-15 | `test_check.sh`: logs gofmt/vet/test, npm ci/typecheck/test, terraform fmt -check/validate; `gofmt -l` stub printing a file → exit ≠ 0; deploy stops before ECR apply | same |
| AC-16 | `test_check.sh`: `SKIP_CHECKS=1 dev-anna` → warning, no gate calls; `SKIP_CHECKS=1 prod` (guard satisfied) → gates run, message printed | same |
| AC-17 | `test_prod.sh`: stub git per condition (branch, porcelain, HEAD≠origin, no CONFIRM) → exit ≠ 0, each failure named, no terraform apply/aws write; all satisfied → proceeds | same |
| AC-18 | `test_prod.sh` / `test_tf.sh`: prod apply argv lacks `-auto-approve`; dev has it | same |
| AC-19 | review: CLAUDE.md §8, `infra/README.md`, README "Infrastructure as Code" contain targets, vars, first-time setup | `reviewer` in `/spec-verify` |

Plus the existing gates stay green: `cd infra && terraform fmt -check -recursive && terraform validate && terraform test`.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| R-1: Expo's dotenv loading lets `frontend/.env` override the script's env | low | high (build points at wrong stage / mocks) | Post-export bundle grep for `api_url` and client ID (decision 6) fails the deploy; manual check in the smoke session |
| R-2: buildx attestations produce an OCI index Lambda rejects | medium | high (Lambda update fails) | `--provenance=false --sbom=false`; verified in the smoke session |
| R-3: `check:secrets` JWT-like regex false-positives on minified JS | medium | medium (frontend deploy blocked) | Fix the pattern in a small follow-up to 014's script if it triggers; never bypass via flag |
| R-4: `-target=module.ecr` on a fresh stage prints Terraform's "targeting" warning; engineers may find it alarming | high | low | Documented in `infra/README.md`; expected by ADR-001 |
| R-5: ARCHITECTURE §5 is out of date (says bootstrap and ECR lifecycle are 011, images "tagged with the digest", "S3 website bucket") | certain | low (docs drift) | Docs task: correct §5 to the plan's tagging scheme and private OAC bucket; announce in team chat (shared file) |
| R-6: macOS GNU Make 3.81 / BSD tools | medium | medium | Makefile only dispatches; scripts avoid GNU-only flags; `date -u +%Y%m%d%H%M%S` is portable |
| R-7: ADR-001 (Terraform) is still `proposed` although everything builds on it | — | low | Not 011's decision; flag for the sync to accept ADR-001 |
| R-8: Docker daemon not running | medium | low | `docker info` in preflight with a clear message, only for targets that build |
| R-9: concurrent deploys to the same stage | low | low | Terraform native S3 locking (`use_lockfile = true`) already blocks the second apply |

## ADRs needed
- None. The image tagging scheme and upload/cache rules are implementation details of ADR-001's deploy order, recorded here and in ARCHITECTURE §5 (R-5). ADR-001 should be moved to `accepted` in the sync (R-7).
