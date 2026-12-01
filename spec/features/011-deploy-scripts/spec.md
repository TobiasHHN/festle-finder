---
id: 011
title: Deploy scripts – scripted manual build & deploy (Makefile), per-engineer dev stages
owner: Philipp Storz
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-12-01
---

# 011 – Deploy scripts

## Problem / Goal
Today a deploy is a sequence of raw commands (`terraform init` with backend config, `terraform apply -target=module.ecr`, `docker build` + push, `terraform apply -var image_digest=…`, `expo export` with eight `EXPO_PUBLIC_*` values copied by hand from `terraform output`, `aws s3 sync`, CloudFront invalidation). The order matters (ARCHITECTURE §5, ADR-001), and mistakes are easy: a wrong state key writes to another engineer's stage, an `apply` without `image_digest` removes the API, a stale `.env` ships a build that points at the wrong pool. This feature wraps the whole sequence into one command per stage, `make deploy STAGE=dev-<name>`, plus partial targets, and guards `prod` so only reviewed code from `main` gets there. Outcome: every engineer deploys their own stage with one command (milestone M1), and the commands are evidence for the README "Infrastructure as Code" section.

## User stories
- As an **engineer**, I want `make deploy STAGE=dev-<name>` to bring my stage from nothing (or any state) to the current code, so that I don't need to remember the order of steps.
- As an **engineer**, I want partial targets (infra only, backend only, frontend only) so that a frontend change doesn't need a Docker build.
- As an **engineer**, I want the frontend build to get its config from my stage's Terraform outputs so that it never points at another stage.
- As the **team**, we want `prod` to be deployable only from a clean, pushed `main`, with an explicit confirmation, so that nobody ships unreviewed or local-only code.
- As the **graders**, we want a documented, reproducible deploy so that the IaC section of the README is backed by real commands.

## Acceptance criteria
All ACs are testable offline with stubbed `aws`, `terraform`, `docker`, `npm`/`npx` and `git` on `PATH` (no AWS credentials needed), plus a manual run against the owner's `dev-<name>` stage (deferred smoke session, ROADMAP Phase 2).

**Entry points and input validation**
- **AC-1** (targets): Given the repo root, when `make help` runs, then it lists at least `deploy`, `deploy-infra`, `deploy-backend`, `deploy-frontend`, `plan` and `check`, each with a one-line description.
- **AC-2** (stage validation): Given `STAGE` is missing or does not match `^(dev-[a-z]+|prod)$` (same rule as `infra/variables.tf`), when any deploy/plan target runs, then it exits non-zero with a message naming the expected format, before any AWS, Terraform or Docker call.
- **AC-3** (preflight): Given a required tool (`terraform`, `aws`, `docker`, `node`/`npm`, `go`, `git`) is missing, or `aws sts get-caller-identity` fails (no or expired credentials), when a deploy target runs, then it exits non-zero with a message naming the missing tool or telling the user to run `aws login`, before any change is made.
- **AC-4** (summary first): Given valid input, when a deploy target starts, then it prints the stage, AWS account ID, region (`eu-central-1`) and the steps it will run, before running them.

**Terraform state safety**
- **AC-5** (state per stage): Given any deploy/plan target for stage `S`, when Terraform is initialised, then it uses bucket `partyfinder-tfstate-<account-id>`, key `partyfinder/S.tfstate`, region `eu-central-1`, and re-initialises (`-reconfigure`) so that a `.terraform/` directory left over from another stage is never reused against the wrong key.
- **AC-6** (variables): Given stage `S`, when Terraform runs, then `-var stage=S` and `-var owner=<owner>` are always passed, where owner defaults to the part after `dev-` (e.g. `dev-anna` → `anna`) and can be overridden with `OWNER=…`; `ALERT_EMAIL` and `ENABLE_ALARMS`, when set, are passed as `-var alert_email`/`-var enable_alarms`.

**Full deploy order** (ARCHITECTURE §5, ADR-001)
- **AC-7** (order): Given a valid dev stage, when `make deploy STAGE=S` runs, then the steps run in this order and stop at the first failure (non-zero exit, later steps not run): (1) quality gates (AC-15), (2) `terraform apply -target=module.ecr`, (3) `docker build --platform linux/arm64` of `backend/` and push to the stage's ECR repository, (4) full `terraform apply -var image_digest=<pushed digest>`, (5) frontend build and upload (AC-11 … AC-13).
- **AC-8** (fresh stage): Given a stage with no Terraform state yet, when `make deploy STAGE=S` runs against AWS, then it completes and prints the site URL (`https://<cloudfront_domain_name>`) and the API URL; opening the site URL shows the Expo app, not the 001 placeholder page. (manual)
- **AC-9** (idempotent): Given a stage that was just deployed and no code changed, when `make deploy STAGE=S` runs again, then it succeeds, the image digest is unchanged, and `terraform apply` reports no infrastructure changes. (manual)

**Partial targets**
- **AC-10** (backend only): Given a deployed stage, when `make deploy-backend STAGE=S` runs, then it runs steps (2)–(4) of AC-7 only, and the Lambda afterwards runs the newly pushed image digest.
- **AC-11** (infra only keeps the API): Given a stage whose Lambda already runs digest `D`, when `make deploy-infra STAGE=S` runs, then `terraform apply` is called with `-var image_digest=D` (the currently deployed digest), so the API and Lambda are never destroyed by an infra-only deploy. Given a stage with no API yet, it applies without `image_digest`.
- **AC-12** (frontend config from outputs): Given a deployed stage, when `make deploy-frontend STAGE=S` runs, then `npx expo export --platform web` runs with `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_COGNITO_USER_DOMAIN`, `EXPO_PUBLIC_COGNITO_USER_CLIENT_ID`, `EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN`, `EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID` and `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` taken from `terraform output` of stage `S`, `EXPO_PUBLIC_USE_MOCKS=false`, and a local `frontend/.env` does not override them. Given `api_url` is null (API not deployed), it exits non-zero telling the user to run `make deploy` or `make deploy-backend` first.
- **AC-13** (frontend upload): Given a successful export, when uploading, then `npm run check:build` and `npm run check:secrets` must pass first (otherwise nothing is uploaded); hashed assets are uploaded before HTML files; hashed assets get `Cache-Control: public, max-age=31536000, immutable`, `*.html` gets `Cache-Control: no-cache`; files removed from the build are deleted from the site bucket (`--delete`); and finally a CloudFront invalidation for `/index.html` is created on `cloudfront_distribution_id` (ARCHITECTURE §4).

**Plan**
- **AC-14** (plan): Given a valid stage, when `make plan STAGE=S` runs, then it runs `terraform validate` and `terraform plan` for stage `S` with the currently deployed image digest (as in AC-11) and makes no changes (no apply, no Docker push, no S3 upload).

**Quality gates**
- **AC-15** (gates): Given `make check` (or step 1 of `make deploy`), then it runs the gates from CLAUDE.md §8: `gofmt -l` prints nothing, `go vet ./...`, `go test ./...` in `backend/`; `npm ci`, `npm run typecheck`, `npm test` in `frontend/`; `terraform fmt -check` and `terraform validate` in `infra/`. Any failure stops the deploy before step 2.
- **AC-16** (skip on dev only): Given `SKIP_CHECKS=1` and a `dev-*` stage, when `make deploy` runs, then step 1 is skipped with a visible warning. Given `SKIP_CHECKS=1` and `STAGE=prod`, then the gates still run (the flag is ignored with a message).

**Prod guard** (ROADMAP "Git": only code from `main` is deployed to `prod`)
- **AC-17** (prod preconditions): Given `STAGE=prod`, when any deploy target runs, then it refuses (non-zero exit, before any AWS change) unless all hold: the current branch is `main`; the working tree has no uncommitted or untracked changes (`git status --porcelain` is empty); after `git fetch`, `HEAD` equals `origin/main`; and `CONFIRM=prod` is passed. The message names every failed condition.
- **AC-18** (prod apply is interactive): Given `STAGE=prod` and all preconditions hold, when Terraform applies, then it runs without `-auto-approve` (the human confirms the plan). On `dev-*` stages, applies run with `-auto-approve`.

**Documentation**
- **AC-19** (docs): Given the feature is done, then CLAUDE.md §8 "Commands" and `infra/README.md` describe the `make` targets, required variables (`STAGE`, optional `OWNER`, `ALERT_EMAIL`, `ENABLE_ALARMS`, `SKIP_CHECKS`, `CONFIRM`) and the first-time setup (bootstrap once per account, `aws login`, Docker running), and the README "Infrastructure as Code" section shows the deploy flow.

## API contract
None. This feature adds no routes.

## Data model / access patterns
None. No DynamoDB items are read or written.

## Non-functional
- **Security:**
  - Uses only short-lived credentials from the caller's environment (`aws login` / SSO); no keys, passwords or e-mail addresses in scripts or in git (`ALERT_EMAIL` only via env var or git-ignored `terraform.tfvars`).
  - The `EXPO_PUBLIC_*` values are public by design (ARCHITECTURE §4); `check:secrets` still runs before upload.
  - Prod guard (AC-17/18). Per CLAUDE.md rule 5, the orchestrator and agents never run deploy targets unless the human asks in that session, and then only against the human's own `dev-<name>` stage unless they name `prod`.
  - No new IAM resources. The deploying engineer needs the permissions for Terraform, ECR push, S3 sync and CloudFront invalidation on their own account session.
- **Performance:** a frontend-only deploy must not build Docker; a backend-only deploy must not build the frontend. Docker builds use the layer cache.
- **Cost / scale-to-zero:** no new AWS resources. CloudFront invalidations: one path per deploy (first 1,000 paths/month free). ECR storage is bounded by the existing lifecycle policy (keep last 10 images, built in 002). Estimated cost impact: ~0.
- **Portability:** runs on macOS and Linux with GNU Make and bash (no GNU-only `sed`/`date` flags). Docker builds `linux/arm64` on both arm64 and amd64 hosts (buildx).

## Out of scope
- `make destroy` / teardown target (decided 2026-12-01 by the owner). Teardown stays raw `terraform destroy`, documented in `infra/README.md`, and is only run by a human.
- State bootstrap (`infra/bootstrap`, already exists; once per account, human only). 011 only documents it as a prerequisite.
- CI/CD pipelines (no CI by decision, ROADMAP "Git").
- Native iOS/Android builds (EAS).
- Changing Terraform modules, except possibly adding an output needed by AC-11 (e.g. the deployed image digest). Any such change is listed in `plan.md`.
- Deleting old images or stages.

## Open questions
- [x] **Owner tag for `prod`:** the default "part after `dev-`" does not exist for `prod`. Proposal: require `OWNER=…` for prod, or default to `team`. (owner: Philipp Storz, sync) **Resolved in plan.md (decision 5):** default `team`, `OWNER=…` overrides.
- [x] **Where to read the deployed digest for AC-11:** a new Terraform output `image_digest` (state-based, offline-testable) vs. `aws lambda get-function` (live). Proposal: Terraform output; decide in `plan.md`. (owner: Philipp Storz) **Resolved in plan.md (decision 4):** new Terraform output `image_digest`.
- [x] **Invalidation scope:** ARCHITECTURE §4 says `/index.html` only. Expo Router's static export may also produce other `*.html` files (e.g. `+not-found.html`); they get `no-cache`, so no invalidation needed. Confirm during planning by inspecting `frontend/dist/`. (owner: Philipp Storz) **Resolved in plan.md (decision 7):** `app.json` has `web.output: "single"`, so `/index.html` only.
- [ ] **Reviewer:** second engineer to read the spec before approval. (owner: team, sync)

## README impact
- [ ] Architecture – deploy order (ECR → image → apply with digest → web upload + invalidation) as implemented.
- [x] Infrastructure as Code – `make` targets, per-stage state, deploy flow, prod guard; how a new engineer gets their own `dev-<name>` stage.
- [ ] Security – short-lived credentials only, prod guard, `check:secrets` before upload (one line).
- [ ] Monitoring – none.
- [ ] User Experience – none.
- [ ] Scalability & Load Testing – none (012 uses `make deploy STAGE=dev-loadtest`).
- [ ] Pricing – none (no new resources).
