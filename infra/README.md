# infra

Terraform for Party Radar on AWS. Tool choice: ADR-001. Scope: `spec/features/001-infra-skeleton/spec.md`.

## What's here

| Path | What | State |
|---|---|---|
| `bootstrap/` | Creates the state bucket `partyfinder-tfstate-<account-id>`. Run once per AWS account. | Local, git-ignored |
| `infra/` (this root) | Stage root. Calls `modules/web`. One state per stage, key `partyfinder/<stage>.tfstate`, `use_lockfile = true`. | S3 backend |
| `modules/web/` | Private S3 site bucket, CloudFront with OAC on the default `*.cloudfront.net` domain (ADR-006), placeholder `index.html`. | Stage |
| `modules/auth/` | Cognito user pool (viewer, creator) and admin pool. | Stage |
| `modules/data/` | DynamoDB table and private image bucket. | Stage |
| `modules/ecr/` | ECR repository for the API container image. | Stage |
| `modules/api/` | Lambda from the container image, API Gateway HTTP API with JWT authorizers, Lambda and access log groups (retention `log_retention_days`). Created when `image_digest` is set. | Stage |
| `modules/monitoring/` | SNS alerts topic, optional e-mail subscription, 4 CloudWatch alarms (Lambda errors, throttles, duration p95, API 5xx). Created only when alarms are enabled **and** the API is deployed (`image_digest` set). Source: `spec/features/010-observability/spec.md`. | Stage |
| `tests/`, `bootstrap/tests/` | Offline `terraform test` suites, mocked AWS provider. | - |

`emulator-app/` (feature 018) is the local root for the AWS Emulator. `scripts/local/app-infra.sh` assembles it under `.emulator/` together with a copy of `modules/api`. It is not a valid root on its own and is never deployed.

## Prerequisites

- Terraform >= 1.10
- AWS CLI, `jq`, `git`
- Short-lived AWS credentials: `aws login` or SSO. Never use access keys.
- Docker, running (the image build uses `docker buildx`, `linux/arm64`)
- GNU Make (3.81 compatible) for the root `Makefile`
- Node/npm (web build, `frontend/`) and Go (backend quality gates, `backend/`)

The deploy scripts check these tools and the AWS session before they change anything (`scripts/deploy/lib.sh`).

## One-time bootstrap

```bash
cd infra/bootstrap
terraform init
terraform apply -var budget_email=<address>
terraform output -raw state_bucket_name
```

`budget_email` is required. It can also be set with `TF_VAR_budget_email`. It receives the monthly cost budget alerts.

Only one engineer does this per account. Everyone else starts at `aws login`, then `make deploy` (below). The bootstrap state is local (`infra/bootstrap/terraform.tfstate`, git-ignored). Keep that file. If it is lost, re-import the bucket and its four resources (`aws_s3_bucket`, `aws_s3_bucket_versioning`, `aws_s3_bucket_server_side_encryption_configuration`, `aws_s3_bucket_public_access_block`) with `terraform import`. The bucket has `prevent_destroy`.

**Re-apply for the budget (feature 010).** The person who holds the existing bootstrap state runs the `apply` above once. The plan must show only `+ aws_budgets_budget.monthly`. The state bucket must show no changes. The budget `partyfinder-monthly` is USD 5 per month. It sends e-mail at 80 % of actual cost and at 100 % of forecasted cost. Source: `spec/features/010-observability/spec.md`.

## Per stage

Stage is `dev-<name>` (lowercase letters only, e.g. `dev-anna`) or `prod`. Only deploy your own `dev-<name>`. Source of the scripts: `scripts/deploy/` (feature 011, `spec/features/011-deploy-scripts/spec.md`).

### Deploy with make

Run from the repo root.

```bash
make help                      # list targets
make check                     # quality gates only
make plan STAGE=dev-<name>     # validate + plan, no changes
make deploy STAGE=dev-<name>   # full deploy
```

`make deploy` runs these steps and stops at the first failure:

1. Quality gates (`make check`): gofmt, `go vet`, `go test`, frontend `npm ci`, typecheck and tests, `terraform fmt -check` and `validate`.
2. `terraform apply -target=module.ecr` (ECR repository only).
3. Docker build of `backend/` for `linux/arm64`, pushed to the stage's ECR repository. The tag is the first 12 characters of the `backend/` git tree hash. A dirty `backend/` gets `<hash>-dirty-<UTC timestamp>`. If the tag already exists in ECR, the build is skipped.
4. Read the pushed image digest, then `terraform apply -var image_digest=<digest>` for the full stack.
5. Web build: `npx expo export --platform web` with the `EXPO_PUBLIC_*` values read from this stage's Terraform outputs. Then the bundle check, `npm run check:build`, `npm run check:secrets`, upload to the site bucket, and a CloudFront invalidation of `/index.html`.

At the end it prints the `Site:` and `API:` URLs. It also prints a summary (stage, AWS account, region, steps) before the first Terraform call.

Partial targets:

| Target | What it runs | Use when |
|---|---|---|
| `make deploy-infra STAGE=…` | Terraform apply with the currently deployed `image_digest`. No gates, no build, no upload. | Only Terraform code changed |
| `make deploy-backend STAGE=…` | Steps 2–4 | Only `backend/` changed |
| `make deploy-frontend STAGE=…` | Step 5. Needs an API (`api_url` set), otherwise it stops and asks for `make deploy` or `make deploy-backend`. | Only `frontend/` changed |

Variables (set on the make command line or as environment variables):

| Variable | Default | Effect |
|---|---|---|
| `STAGE` | none, required | `dev-<name>` or `prod`. Wrong format fails before any AWS call. |
| `OWNER` | part after `dev-` (`team` on `prod`) | Passed as `-var owner`. |
| `ALERT_EMAIL` | unset | Passed as `-var alert_email` (feature 010). Without it the alarms send no e-mail. |
| `ENABLE_ALARMS` | Terraform default: on for `prod`, off for `dev-<name>` | Passed as `-var enable_alarms` when set (feature 010). |
| `SKIP_CHECKS` | unset | `1` skips the quality gates on `dev-*` with a warning. Ignored on `prod`, where the gates still run. |
| `CONFIRM` | unset | Must be `prod` for `prod` targets. Also needs a clean `main` equal to `origin/main`. |

Real addresses only go in the environment or in the git-ignored `infra/terraform.tfvars` (see `terraform.tfvars.example`), never in committed files.

`ALERT_EMAIL` and `ENABLE_ALARMS` are passed to Terraform only when they are set and non-empty (`tf_vars` in `scripts/deploy/lib.sh`). A later `make deploy`, `make deploy-infra` or `make deploy-backend` run without them resets them to the Terraform defaults: the e-mail subscription is removed, and alarms go back to the stage default (on for `prod`, off for `dev-<name>`). To keep them, copy `infra/terraform.tfvars.example` to `infra/terraform.tfvars`, uncomment `alert_email` and/or `enable_alarms`, and set the values there. Terraform loads that file automatically because the scripts run with `-chdir=infra`. A `-var` on the command line overrides it.

**Prod:** `STAGE=prod` runs only from a clean `main` that equals `origin/main`, with `CONFIRM=prod`. Terraform asks for confirmation before it applies. `dev-*` applies run with `-auto-approve`.

```bash
make deploy STAGE=prod CONFIRM=prod
```

**First deploy of a fresh stage** works with `make deploy STAGE=dev-<name>`. A stage applied before feature 011 has an API but no `image_digest` output. `make plan` and `make deploy-infra` stop with a message. Run `make deploy-backend STAGE=dev-<name>` once. After that, the other targets work.

> **WARNING:** A raw `terraform apply` without `-var image_digest=<deployed digest>` removes the API. The `modules/api` module exists only when `image_digest` is set, so the Lambda, API Gateway and their log groups are destroyed. Use `make deploy-infra STAGE=…`. It reads the digest from the `image_digest` output.

### Manual / debugging (raw Terraform)

Use these only to debug. Pass the digest from `terraform output -raw image_digest` on every apply. Otherwise see the warning above.

```bash
cd infra
terraform init -reconfigure \
  -backend-config="bucket=partyfinder-tfstate-<account-id>" \
  -backend-config="key=partyfinder/dev-<name>.tfstate" \
  -backend-config="region=eu-central-1"

terraform plan -var stage=dev-<name> -var owner=<name> -var image_digest=<deployed digest>
terraform apply -var stage=dev-<name> -var owner=<name> -var image_digest=<deployed digest>
```

Keep `key` and `-var stage` in sync. Terraform does not check that they match. To switch stages, run `terraform init -reconfigure` with the new `-backend-config` values. The deploy scripts always re-initialise with `-reconfigure`, so a leftover `.terraform/` from another stage is not reused.

### Teardown (human only, dev stages)

There is no `make` target for teardown. A human runs `terraform destroy` for their own `dev-<name>` stage after the raw init above:

```bash
cd infra
terraform destroy -var stage=dev-<name> -var owner=<name>
```

## Outputs

| Output | Used by |
|---|---|
| `image_digest` | Digest of the deployed API image. `null` until the API is deployed. Read by the deploy scripts (011): `make deploy-infra` and `make plan` keep this image. |
| `api_url` | `EXPO_PUBLIC_API_URL` and the `API:` line of `make deploy` (011). `null` until `image_digest` is set. |
| `ecr_repository_url` | Push target of `make deploy-backend` (011) |
| `cloudfront_domain_name` | Site URL (014). Printed as `Site:` by `make deploy` (011) |
| `cloudfront_distribution_id` | Cache invalidation by `make deploy-frontend` (011) |
| `site_bucket_name` | Upload target of `make deploy-frontend` (`aws s3 sync`, 011) |
| `default_tags` | Tags applied by the provider |
| `cognito_user_pool_id`, `cognito_admin_pool_id` | Lambda env vars `USER_POOL_ID`, `ADMIN_POOL_ID` (002, 003) |
| `cognito_user_pool_arn`, `cognito_admin_pool_arn` | IAM policies (002, 008) |
| `cognito_user_pool_issuer`, `cognito_admin_pool_issuer` | JWT authorizers (003) |
| `cognito_user_pool_client_id`, `cognito_user_pool_domain` | `EXPO_PUBLIC_COGNITO_USER_CLIENT_ID`, `EXPO_PUBLIC_COGNITO_USER_DOMAIN` (014). Read by `make deploy-frontend` (011) |
| `cognito_admin_pool_client_id`, `cognito_admin_pool_domain` | `EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID`, `EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN` (014). Read by `make deploy-frontend` (011) |
| `alerts_topic_arn` | SNS alerts topic. `null` when alarms are off (010) |
| `api_access_log_group` | API Gateway access log group name, `/aws/apigateway/partyfinder-<stage>-api`. `null` until `image_digest` is set (010) |

Smoke test after apply (AC-8). Both should return `200`. A direct request to the S3 bucket URL returns `403`.

```bash
curl -I https://$(terraform output -raw cloudfront_domain_name)/
curl -I https://$(terraform output -raw cloudfront_domain_name)/some/deep/link
```

## Monitoring smoke test (human only)

Manual check of the alarms and the API access log (feature 010, AC-14). It runs in the deferred Phase 2 smoke session, not in CI. Source: `spec/features/010-observability/plan.md`. Use `prod` only if it is named explicitly. Otherwise use your own `dev-<name>`.

1. Apply a stage with alarms. Alarms need the API to be deployed (`image_digest` set). `make deploy-infra` keeps the deployed image:

   ```bash
   make deploy-infra STAGE=dev-<name> ENABLE_ALARMS=true ALERT_EMAIL=<address>
   ```

   Keep the setting across deploys: put `alert_email` and `enable_alarms` in `infra/terraform.tfvars` (see Variables above). Otherwise the next deploy without these env vars removes the subscription.

2. Confirm the SNS subscription. AWS sends a "Subscription Confirmation" e-mail to `<address>`. Open the link in it. Until then the subscription is `PendingConfirmation` and no alarm e-mail is delivered.

3. Force an alarm into `ALARM`. The alarm returns to `OK` on its next evaluation (within about 5 minutes). The `OK` transition also goes to the topic, so a second e-mail can arrive.

   ```bash
   aws cloudwatch set-alarm-state --alarm-name partyfinder-<stage>-api-5xx --state-value ALARM --state-reason test
   ```

   An e-mail with the alarm name should arrive within about 5 minutes.

4. Send one request and find its access log line:

   ```bash
   curl <api_url>/health
   aws logs tail /aws/apigateway/partyfinder-<stage>-api --since 10m
   ```

   `<api_url>` is the output `api_url`. The log group must contain at least one JSON line for the request. The line has the fields from the access log format (`requestId`, `requestTime`, `routeKey`, `status`, `responseLatency`, `integrationLatency`, `integrationError`, `authorizerError`, `responseLength`). It has no IP address, user agent or token.

## Tests (offline)

No AWS credentials needed. The provider is mocked.

```bash
make test-scripts   # offline tests of scripts/deploy/*.sh (stubbed aws, terraform, docker, npm, npx, go, git)
cd infra && terraform init -backend=false && terraform fmt -check -recursive && terraform validate && terraform test
cd infra/bootstrap && terraform init -backend=false && terraform fmt -check -recursive && terraform validate && terraform test
```

## Create an admin user (human only)

Admins live in the Admin Pool (feature 002). The pool has no self sign-up, so an admin is created by hand. The pool ID is the Terraform output `cognito_admin_pool_id` (added by feature 002, T-3).

```bash
cd infra
aws cognito-idp admin-create-user \
  --user-pool-id <cognito_admin_pool_id output> \
  --username <email> \
  --user-attributes Name=email,Value=<email> Name=email_verified,Value=true
```

- Cognito sends a temporary password by e-mail.
- At the first sign-in on `/admin/login`, the admin sets a new password and sets up TOTP (an authenticator app). MFA is mandatory. SMS is not used.
- Never create admins from code. Only do this against your own `dev-<name>` stage, unless `prod` is explicitly named.

## Rules

- Never deploy, apply or destroy someone else's stage or `prod` without asking (CLAUDE.md rule 5).
- `dev-*` site buckets use `force_destroy`, so destroy empties them. `prod` does not, so destroy fails while objects exist.
- The placeholder `index.html` is only the first upload. The Expo export is uploaded by `make deploy` or `make deploy-frontend` (`aws s3 sync`, feature 011). Terraform ignores later content changes on that object.
- `*.tfstate*` and `.terraform/` are git-ignored. `.terraform.lock.hcl` is committed.
