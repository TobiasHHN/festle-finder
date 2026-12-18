# CLAUDE.md – Party Radar (PartyFinder)

Cloud Computing project, 4 engineers. Event platform: organizers (Veranstalter) publish events, users find nearby events on a map and filter them by location, date and type. Details: `spec/GeneralSpecs.md`.

**This repo uses spec-driven development. No code without an approved spec.**

---

## 1. Sources of truth (read these first)

| What | Where |
|---|---|
| Product spec: roles, domain model, FR/NFR, open questions | `spec/GeneralSpecs.md` |
| Build order, phases, milestones, streams | `spec/ROADMAP.md` |
| Shared contracts: stages, API rules, route map, DynamoDB model, code layout | `spec/CONVENTIONS.md` |
| AWS architecture (binding) | `spec/architecture/ARCHITECTURE.md`, `spec/architecture/aws-architecture.drawio(.png)` |
| Architecture decisions | `spec/decisions/ADR-NNN-*.md` (index: `spec/decisions/README.md`) |
| Features | `spec/features/NNN-slug/{spec,plan,tasks}.md` (index: `spec/features/README.md`) |
| Templates | `spec/_templates/` |
| Graded documentation | `README.md` |

If code and spec disagree, the spec wins. Fix the spec first (agreed with the team), then the code.
Feature specs must not contradict `GeneralSpecs.md` or `CONVENTIONS.md`. If they need to, change those files first.

## 2. Stack (fixed)

- **Infra:** AWS, serverless, **scale to zero**. No VPC, NAT Gateway, ALB, ECS/Fargate, or provisioned capacity. Anything billed per hour needs an ADR.
- **Backend:** **Go**, one Lambda ("Lambdalith") from a **container image** in ECR, behind **API Gateway HTTP API** with JWT authorizers.
- **Frontend:** **Expo** (React Native). The web build (`npx expo export --platform web`) is hosted on S3 + CloudFront (OAC).
- **Auth:** 3 roles in 2 Cognito pools:
  - User Pool, no group (role `viewer`): browse events (free for users)
  - User Pool, group `creator`: organizer, creates/edits own events. **Must be approved by an admin** before getting the group.
  - Admin Pool (no self sign-up, MFA): approves organizers, deletes events, `/admin/*` routes.
- **Data:** DynamoDB on-demand, single-table, designed from access patterns (`Query`, never `Scan`).
- **Images:** S3 private bucket, presigned POST upload, served via CloudFront `/images/*`.
- **Observability:** CloudWatch logs (JSON, with retention), alarms, budget alert.
- Open choices (IaC tool, map library, geo-query strategy, …) are tracked as ADRs in `spec/decisions/README.md`. Don't decide them in code.

### Repo layout (target)
```
spec/        specs, ADRs, architecture (source of truth)
infra/       IaC (stacks: Auth, Data, Api, Web)
backend/     Go service + Dockerfile (Lambda Web Adapter or aws-lambda-go, see ADR)
frontend/    Expo app
loadtest/    load-test scripts + results (feeds README "Scalability & Load Testing")
.claude/     subagents + slash commands for this workflow
```

## 3. Non-negotiable rules

1. **Authorization lives in the backend.** API Gateway only validates tokens. Every handler checks `cognito:groups` / token issuer.
2. **Stateless Lambda.** All state goes in DynamoDB or S3. Config comes from env vars.
3. **Least-privilege IAM.** No `*` actions or resources unless an ADR justifies it.
4. **No secrets in git.** Use short-lived credentials (`aws login` / SSO), never long-lived access keys.
5. **Never run `deploy` / `destroy` / `aws ... delete-*`** without the human explicitly asking in that session. Even then, only against the human's own `dev-<name>` stage unless they name `prod`. There is no CI: deploys are manual via scripts (feature 011).
6. Every feature ships with tests that prove its acceptance criteria.

---

## 4. Spec-driven workflow

```
/spec-new ─▶ spec.md (draft) ─▶ team agrees (weekly sync) ─▶ approved
   ─▶ /spec-plan ─▶ plan.md (+ ADRs)
   ─▶ /spec-tasks ─▶ tasks.md
   ─▶ /spec-implement ─▶ code + tests
   ─▶ /spec-verify ─▶ AC table, README updated, status: done
```

| Phase | Command | Output | Gate |
|---|---|---|---|
| 1. Specify | `/spec-new <idea>` | `spec/features/NNN-slug/spec.md` (`status: draft`) | A second engineer has read it and the team agreed; the owner then sets `status: approved` |
| 2. Plan | `/spec-plan NNN` | `plan.md`, new ADRs if needed | Only for `approved` specs |
| 3. Tasks | `/spec-tasks NNN` | `tasks.md`, small tasks, each mapped to ACs | Every AC is covered by at least one task |
| 4. Implement | `/spec-implement NNN [T-n]` | code + tests, tasks ticked, `status: in-progress` | Tests green |
| 5. Verify | `/spec-verify NNN` | AC pass/fail table, README sections updated, `status: done` | All ACs pass |
| – | `/readme-sync` | README rebuilt from `done` specs + ADRs | Run before every milestone / submission |

Spec rules:
- Acceptance criteria are numbered (`AC-1`, …), testable, Given/When/Then.
- One spec covers one feature that one engineer can finish in roughly 1–3 days. Split bigger ones.
- Changing an `approved` spec needs the team's agreement again. Write down why in the spec.
- Phases and dependencies come from `spec/ROADMAP.md`. Don't start a feature whose dependencies aren't `done`, unless it can work against mocks (see `CONVENTIONS.md`).
- Every spec has a **README impact** section (see §6).

## 5. Model roles: Opus orchestrates, Sonnet/Haiku execute

The main session (**Opus**) is the **orchestrator only**. It reads specs, plans, splits work, delegates, reviews results, and talks to the human. **It does not write production code itself.**

| Subagent (`.claude/agents/`) | Model | Use for |
|---|---|---|
| `explorer` | Haiku | Read-only search: "where is X", "which handlers touch table Y", gathering context for a plan |
| `implementer` | Sonnet | Exactly one task from `tasks.md`: Go, Expo, IaC, tests |
| `reviewer` | Sonnet | Verify ACs, run tests, security/IAM/cost review. Read-only |
| `scribe` | Haiku | README sections, spec index/status updates, ADR write-ups |

Orchestration rules:
- Give each subagent a self-contained brief: feature ID, task ID, the ACs, the files involved, and what to report back.
- Run implementers **in parallel only when their tasks touch disjoint files**. Otherwise run them one after the other.
- The orchestrator checks each subagent's report (test output, AC coverage) before ticking a task. Trust, but verify with `reviewer`.
- Use Haiku for anything mechanical (search, doc edits, index updates). Use Sonnet when code or judgment is involved.
- Spec writing (`/spec-new`) and planning (`/spec-plan`) stay with the orchestrator. That's the judgment work, done together with the human.

## 6. README.md is graded: keep it filled

`README.md` has fixed sections that **must all be filled by the end of the project** to get full points. Never delete or rename these headers:

| README section | Evidence comes from | Feature(s) |
|---|---|---|
| Architecture | `spec/architecture/`, ADRs | 001, 003 |
| Infrastructure as Code | `infra/`, IaC ADR, deploy scripts | 001, 011 |
| Security | Cognito pools/groups, IAM, OAC, presigned uploads, admin approval | 002, 007, 008, 009 |
| Monitoring | CloudWatch logs, alarms, budget | 010 |
| User Experience | Expo app: map, filters, details, screenshots | 014, 005, 006, 015 |
| Scalability & Load Testing | `loadtest/` scripts + results, scale-to-zero argument | 012 |
| Pricing | cost model per month (idle vs. load), AWS Pricing Calculator | 013 |

- `/spec-verify` updates the sections listed in the spec's **README impact**.
- Run `/readme-sync` before each milestone. It reports which sections still have `> TODO:`.
- **Definition of Done for the project:** no `TODO` left in `README.md`.

## 7. Team of 4: ownership & git

Streams (each owner drives the specs in their area; phases and milestones in `spec/ROADMAP.md`):

| Stream | Owns | README sections |
|---|---|---|
| A – Platform | IaC, hosting, deploy scripts, stages (001, 011, 010 shared with D) | Infrastructure as Code, Architecture |
| B – Backend | Go API, DynamoDB, images (003, 004, 007) | Architecture |
| C – Frontend | Expo app, map, filters, details, admin/organizer screens (014, 005, 006, 015) | User Experience |
| D – Security & Ops | Cognito, admin flows, monitoring, load test, pricing (002, 008, 009, 010, 012, 013) | Security, Monitoring, Scalability, Pricing |

Fill in names in `spec/ROADMAP.md` and `spec/features/README.md` (`Owner` column).

Git conventions (no MRs, no CI):
- Trunk-based on `main`, or a short-lived `feat/NNN-slug` branch you merge yourself within 1–2 days.
- `git pull --rebase` before every push. Tests must pass locally before pushing.
- Claim a feature number by pushing its row in `spec/features/README.md` to `main` first (avoids number clashes between 4 people).
- Commit messages reference the feature: `feat(004): create event endpoint (AC-1, AC-2)`.
- Shared files (`CONVENTIONS.md`, router setup, IaC stacks): small commits, announced in the team chat.
- The orchestrator commits only when the human asks.
- **Never commit images.** Do not stage or commit image files (`*.png`, `*.jpg`, `*.jpeg`, `*.gif`, `*.webp`, `*.ico`, `*.svg`, …), even with `git add -A`. Always stage explicit paths or exclude images (e.g. `git add -A -- . ':(exclude)*.png' ':(exclude)*.jpg' ...`), then check `git diff --cached --name-only` for images before committing. This includes `frontend/assets/*`.

## 8. Commands

> Fill in when the tooling exists (features 001/003/011/014). Keep this section current. Claude reads it.

```bash
# backend
cd backend && gofmt -l . && go vet ./... && go test ./...   # quality gate (gofmt -l must print nothing)
cd backend && TABLE_NAME=<table> go run ./cmd/api            # local server on :8080; TABLE_NAME required
#   DYNAMODB_ENDPOINT=http://localhost:8000 (optional) points the client at DynamoDB Local instead of AWS
#   IMAGE_BUCKET=<bucket> (optional) enables POST /uploads and S3 image cleanup; without it POST /uploads returns 500
#   LISTEN_HOST=<address> (optional, local only, never on Lambda) listen address of the API; empty = all interfaces
docker build --platform linux/arm64 -t partyfinder-api backend/
# frontend (Expo SDK 58, feature 014). Config only via EXPO_PUBLIC_* (see frontend/.env.example)
#   EXPO_PUBLIC_IMAGE_BASE_URL=<url> (optional, local only, feature 018) replaces https://<EXPO_PUBLIC_CLOUDFRONT_DOMAIN> for images
cd frontend && npm ci && npm run typecheck && npm test        # quality gate
cd frontend && EXPO_PUBLIC_USE_MOCKS=true npx expo start --web # dev against mock data (no backend needed)
cd frontend && EXPO_PUBLIC_API_URL=<api-url> npx expo export --platform web   # static build -> dist/ (uploaded by 011)
cd frontend && npm run check:build && npm run check:secrets   # after export: hashed assets present, no secrets
# infra (Terraform, ADR-001) via make (feature 011). Stage: dev-<name> (lowercase) or prod. `make help` lists targets.
# first-time setup: bootstrap once per AWS account (human only, local state), `aws login` (short-lived credentials),
#   Docker running. Tools: terraform, aws, docker, node/npm, go, git, jq (checked by the scripts)
cd infra/bootstrap && terraform init && terraform apply -var budget_email=<address>
make check                                    # quality gates (gofmt, vet, tests, typecheck, terraform fmt/validate)
make plan STAGE=dev-<name>                    # validate + plan, no changes
make deploy STAGE=dev-<name>                  # gates, ECR, image build/push, apply with digest, web upload + invalidation
make deploy-infra STAGE=dev-<name>            # apply infra only, keeps the deployed image
make deploy-backend STAGE=dev-<name>          # ECR, image build/push, apply with digest
make deploy-frontend STAGE=dev-<name>         # web export, S3 upload, CloudFront invalidation
make test-scripts                             # offline tests of the deploy scripts (stubbed CLIs, no AWS)
#   optional: OWNER=<name> (default: part after dev-, `team` on prod), ALERT_EMAIL=<address>, ENABLE_ALARMS=true (feature 010),
#   SKIP_CHECKS=1 (dev only: skips the gates with a warning), CONFIRM=prod (prod only: clean `main` == `origin/main`;
#   prod applies are interactive). Real addresses only via env vars or git-ignored terraform.tfvars.
#   ALERT_EMAIL/ENABLE_ALARMS are passed only when set, so a later deploy without them resets them (see infra/README.md).
# agents never run deploy targets unless the human asks (rule 5)
# infra tests (offline, mocked provider, no credentials)
cd infra && terraform init -backend=false && terraform test
cd infra/bootstrap && terraform init -backend=false && terraform test
# local AWS Emulator, no AWS account (feature 017, spec/features/017-aws-emulator-tests/spec.md)
make emulator-up                              # bash scripts/emulator/up.sh: start container, create table, pools, group, bucket
make emulator-test                            # bash scripts/emulator/test.sh: Go tests -tags emulator, needs running emulator
make emulator-probe                           # bash scripts/emulator/probe.sh: service check table, needs running emulator
make emulator-down                            # bash scripts/emulator/down.sh: remove container and .emulator/
#   test.sh passes extra args to go test, e.g. bash scripts/emulator/test.sh -run TestEvents -v; probe.sh <filter> runs matching probes (e.g. compute), a full run takes about 7 min
#   prerequisites: Docker running, docker/aws/terraform/go/curl on PATH (emu_preflight in scripts/emulator/lib.sh); no AWS account, credentials, make or jq. First start builds a ~2.5 GB image
#   EMULATOR_PORT (default 9297) and the next 20 ports, bound to 127.0.0.1 only
#   State is in memory: everything is gone after emulator-down
#   Go tests carry build tag `emulator`: go test ./... and make check do not run them
#   pinned version 1.0.1289 (scripts/emulator/Dockerfile), on purpose (wins over the aws-emulator skill's "never pin" advice): upgrade deliberately, then rerun test and probe
#   known limits of 1.0.1289 (seen with probe.sh): container-image Lambdas are created but not invoked; docker push to the emulated ECR fails; full Terraform root stops at the S3 buckets
#   complements tests on real AWS, does not replace them: dev-stage smoke tests are still required before a feature counts as verified
# local app on the AWS Emulator, no AWS account (feature 018, spec/features/018-local-app-on-emulator/spec.md)
make local-up                                 # bash scripts/local/up.sh: emulator, API, proxy, Expo web, sample data
#   prints the app URL http://localhost:8081 and the test logins; runs until Ctrl+C, which stops what it started
#   about 4 minutes for a fresh start, not much less with a running emulator; logs in .emulator/app-<port>/
make local-test                               # bash scripts/local/test.sh: e2e checks, needs a running local-up
#   prerequisites: those of 017 plus Node and `npm ci` in frontend/; ports 8081 (fixed), LOCAL_PROXY_PORT 8082, LOCAL_API_PORT 8083, all on 127.0.0.1
#   differences from AWS: API runs outside Lambda and is called by the proxy, not by API Gateway; no CloudFront; no admin MFA; other token issuer
#   the proxy converts the group format and answers /logout itself
#   not a replacement for a dev stage: dev-stage smoke tests are still required
# load tests on a dev stage (feature 012, spec/features/012-load-testing/spec.md, loadtest/README.md). Never prod
#   prerequisites: k6 >= 1.0, Node 22, aws, jq, terraform, `aws login`; stage deployed with ENABLE_ALARMS=true
make loadtest-seed STAGE=dev-loadtest         # 240 LT-* events via POST /events; needs LOADTEST_ID_TOKEN (creator ID token) in the env, never echoed
make loadtest-stress STAGE=dev-loadtest       # k6 stress (~22 min) -> loadtest/results/<date>-stress[-HHMM]/; exit 99 = NFR-4 thresholds broken
make loadtest-spike STAGE=dev-loadtest        # k6 spike from an idle Lambda (15 min idle check); FORCE=1 skips the check
make loadtest-collect DIR=loadtest/results/<run>   # CloudWatch + Logs Insights -> metrics/alarms/coldstarts.json, summary.md
#   FROM=<ISO UTC> TO=<ISO UTC> (both or none): window collect into <run>/window-<FROM>_<TO>/ (scale-to-zero evidence)
#   run.sh exits 98 when the results scan finds an image, JWT, e-mail or account id (the file is deleted)
#   offline tests are part of make test-scripts; agents never run these targets against AWS unless the human asks (rule 5)
```
