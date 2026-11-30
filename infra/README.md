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

## Prerequisites

- Terraform >= 1.10
- Short-lived AWS credentials: `aws login` or SSO. Never use access keys.

## One-time bootstrap

```bash
cd infra/bootstrap
terraform init
terraform apply -var budget_email=<address>
terraform output -raw state_bucket_name
```

`budget_email` is required. It can also be set with `TF_VAR_budget_email`. It receives the monthly cost budget alerts.

Only one engineer does this per account. The bootstrap state is local (`infra/bootstrap/terraform.tfstate`, git-ignored). Keep that file. If it is lost, re-import the bucket and its four resources (`aws_s3_bucket`, `aws_s3_bucket_versioning`, `aws_s3_bucket_server_side_encryption_configuration`, `aws_s3_bucket_public_access_block`) with `terraform import`. The bucket has `prevent_destroy`.

**Re-apply for the budget (feature 010).** The person who holds the existing bootstrap state runs the `apply` above once. The plan must show only `+ aws_budgets_budget.monthly`. The state bucket must show no changes. The budget `partyfinder-monthly` is USD 5 per month. It sends e-mail at 80 % of actual cost and at 100 % of forecasted cost. Source: `spec/features/010-observability/spec.md`.

## Per stage

Stage is `dev-<name>` (lowercase letters only, e.g. `dev-anna`) or `prod`. Only deploy your own `dev-<name>`.

```bash
cd infra
terraform init \
  -backend-config="bucket=partyfinder-tfstate-<account-id>" \
  -backend-config="key=partyfinder/dev-<name>.tfstate" \
  -backend-config="region=eu-central-1"

terraform plan -var stage=dev-<name> -var owner=<name>
terraform apply -var stage=dev-<name> -var owner=<name>
```

Optional alarm settings (feature 010). Add them to the plan and apply commands, or put them in the git-ignored `infra/terraform.tfvars` (see `terraform.tfvars.example`):

```bash
-var alert_email=<address> -var enable_alarms=true
```

`enable_alarms` defaults to on for `prod` and off for `dev-<name>`. `alert_email` is optional. Without it, the alarms exist but send no e-mail. Real addresses only go in `-var` or in `terraform.tfvars`, never in committed files.

Keep `key` and `-var stage` in sync. Terraform does not check that they match. To switch stages, run `terraform init -reconfigure` with the new `-backend-config` values.

## Outputs

| Output | Used by |
|---|---|
| `cloudfront_domain_name` | Site URL (014, 011) |
| `cloudfront_distribution_id` | Cache invalidation (011) |
| `site_bucket_name` | `aws s3 sync` target (011) |
| `default_tags` | Tags applied by the provider |
| `cognito_user_pool_id`, `cognito_admin_pool_id` | Lambda env vars `USER_POOL_ID`, `ADMIN_POOL_ID` (002, 003) |
| `cognito_user_pool_arn`, `cognito_admin_pool_arn` | IAM policies (002, 008) |
| `cognito_user_pool_issuer`, `cognito_admin_pool_issuer` | JWT authorizers (003) |
| `cognito_user_pool_client_id`, `cognito_user_pool_domain` | `EXPO_PUBLIC_COGNITO_USER_CLIENT_ID`, `EXPO_PUBLIC_COGNITO_USER_DOMAIN` (014) |
| `cognito_admin_pool_client_id`, `cognito_admin_pool_domain` | `EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID`, `EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN` (014) |
| `alerts_topic_arn` | SNS alerts topic. `null` when alarms are off (010) |
| `api_access_log_group` | API Gateway access log group name, `/aws/apigateway/partyfinder-<stage>-api`. `null` until `image_digest` is set (010) |

Smoke test after apply (AC-8). Both should return `200`. A direct request to the S3 bucket URL returns `403`.

```bash
curl -I https://$(terraform output -raw cloudfront_domain_name)/
curl -I https://$(terraform output -raw cloudfront_domain_name)/some/deep/link
```

## Monitoring smoke test (human only)

Manual check of the alarms and the API access log (feature 010, AC-14). It runs in the deferred Phase 2 smoke session, not in CI. Source: `spec/features/010-observability/plan.md`. Use `prod` only if it is named explicitly. Otherwise use your own `dev-<name>`.

1. Apply a stage with alarms. Alarms need the API to be deployed (`image_digest` set):

   ```bash
   cd infra
   terraform apply -var stage=dev-<name> -var owner=<name> -var enable_alarms=true -var alert_email=<address>
   ```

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
- The placeholder `index.html` is only the first upload. The Expo export replaces it with `aws s3 sync` (feature 011). Terraform ignores later content changes on that object.
- `*.tfstate*` and `.terraform/` are git-ignored. `.terraform.lock.hcl` is committed.
