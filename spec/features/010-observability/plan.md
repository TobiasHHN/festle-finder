---
id: 010
spec: ./spec.md
---

# 010 – Plan

## Approach
Terraform only. No backend or frontend code changes (ARCHITECTURE §5 "CloudWatch").
1. **Logs:** the `api` module gets a variable `log_retention_days` (default 14). Both the existing Lambda log group and a new API Gateway access log group use it. The `$default` HTTP API stage gets `access_log_settings` with a `jsonencode`d format (AC-1..AC-3).
2. **Alarms:** a new module `infra/modules/monitoring` with one SNS topic, an optional e-mail subscription, an explicit topic policy and the 4 metric alarms from AC-7. The root calls it with `count`: it exists only when alarms are enabled **and** the API is deployed (AC-5, AC-6).
3. **Switch:** root variables `enable_alarms` (bool, nullable) and `alert_email` (string, nullable, sensitive, validated). `local.alarms_enabled = coalesce(var.enable_alarms, var.stage == "prod")`.
4. **Budget:** `infra/bootstrap` gets `aws_budgets_budget.monthly` and a required, validated, sensitive variable `budget_email` (AC-10, AC-11).
5. **Hygiene:** `.gitignore` ignores `*.tfvars`, with an `infra/terraform.tfvars.example`. Docs (`infra/README.md`, CLAUDE.md §8) show the new `-var`s.

Everything is checked offline with `terraform test` (mocked provider), like 001/002/007.

## Affected components
- [x] `infra/` – `modules/api` (access log, retention variable), new `modules/monitoring`, root `main.tf`/`variables.tf`/`outputs.tf`, `bootstrap/` (budget), tests, `README.md`, `terraform.tfvars.example`
- [ ] `backend/` – none (AC-4 is a regression run of `go test ./...`)
- [ ] `frontend/` – none
- [ ] `loadtest/` – none (012 later watches the Duration/Throttles alarms)
- [x] repo root – `.gitignore` (`*.tfvars`, `!*.tfvars.example`), `CLAUDE.md` §8 (bootstrap command with `budget_email`, stage `-var alert_email` / `enable_alarms`)

## IaC changes

### `infra/modules/api`
- `variables.tf`: `log_retention_days` (number, default `14`, validation: one of the CloudWatch-allowed values `1,3,5,7,14,30,60,90,…`; at least `contains([1,3,5,7,14,30,60,90,120,150,180,365], var.log_retention_days)`).
- `main.tf`:
  - `aws_cloudwatch_log_group.api`: `retention_in_days = var.log_retention_days` (replaces the literal 14, AC-1). Name unchanged → no replacement in AWS.
  - new `aws_cloudwatch_log_group.access`: name `/aws/apigateway/${local.function_name}`, `retention_in_days = var.log_retention_days` (AC-2).
  - `aws_apigatewayv2_stage.default`: add
    ```hcl
    access_log_settings {
      destination_arn = aws_cloudwatch_log_group.access.arn
      format = jsonencode({
        requestId          = "$context.requestId"
        requestTime        = "$context.requestTime"
        routeKey           = "$context.routeKey"
        status             = "$context.status"
        responseLatency    = "$context.responseLatency"
        integrationLatency = "$context.integrationLatency"
        integrationError   = "$context.integrationErrorMessage"
        authorizerError    = "$context.authorizer.error"
        responseLength     = "$context.responseLength"
      })
    }
    ```
    No `$context.identity.sourceIp`, user agent or claims (AC-3). HTTP APIs write access logs through the API Gateway service-linked role, so **no** `aws_api_gateway_account` / CloudWatch role is created (AC-13).
- `outputs.tf`: add `access_log_group_name`, `log_group_name` (for docs/smoke test). `function_name` and `api_id` already exist.

### new `infra/modules/monitoring`
- Inputs: `name_prefix`, `function_name`, `api_id`, `alert_email` (string, nullable, `sensitive = true`), `region`, `account_id`.
- `aws_sns_topic.alerts`: name `${name_prefix}-alerts`. No KMS (a customer-managed key costs $1/month; the AWS-managed `aws/sns` key cannot be used by CloudWatch alarms).
- `aws_sns_topic_policy.alerts`: written with `jsonencode` (not `aws_iam_policy_document`, so the mocked tests need no `override_data`). Two statements:
  1. `cloudwatch.amazonaws.com` → `sns:Publish` on the topic, condition `StringEquals aws:SourceAccount = <account_id>` and `ArnLike aws:SourceArn = arn:aws:cloudwatch:<region>:<account_id>:alarm:${name_prefix}-*`.
  2. `arn:aws:iam::<account_id>:root` → topic owner actions (`sns:GetTopicAttributes`, `sns:SetTopicAttributes`, `sns:Subscribe`, `sns:ListSubscriptionsByTopic`, `sns:Publish`, `sns:DeleteTopic`) on the topic. No `Principal: "*"` (AC-8).
- `aws_sns_topic_subscription.email`: `count = nonsensitive(var.alert_email != null) ? 1 : 0`, `protocol = "email"`, `endpoint = var.alert_email`. (`nonsensitive` is needed because a sensitive value cannot drive `count`. The boolean "is set" leaks nothing.)
- 4 × `aws_cloudwatch_metric_alarm` (AC-7), common: `period = 300`, `treat_missing_data = "notBreaching"`, `alarm_actions = ok_actions = [topic arn]`, `comparison_operator = "GreaterThanOrEqualToThreshold"`, `alarm_description` names the log group to check first:

  | Resource | metric / namespace | stat | threshold | eval / datapoints |
  |---|---|---|---|---|
  | `lambda_errors` → `${name_prefix}-lambda-errors` | `Errors` / `AWS/Lambda`, `FunctionName` | `statistic = "Sum"` | 1 | 1 / 1 |
  | `lambda_throttles` → `${name_prefix}-lambda-throttles` | `Throttles` / `AWS/Lambda` | `Sum` | 1 | 1 / 1 |
  | `lambda_duration_p95` → `${name_prefix}-lambda-duration-p95` | `Duration` / `AWS/Lambda` | `extended_statistic = "p95"` | 3000 | 3 / 3 |
  | `api_5xx` → `${name_prefix}-api-5xx` | `5xx` / `AWS/ApiGateway`, `ApiId`, `Stage = "$default"` | `Sum` | 1 | 1 / 1 |
- Outputs: `topic_arn`, `alarm_names` (list).

### root `infra/`
- `variables.tf`:
  - `enable_alarms` (bool, default `null`, description: null = on for prod, off for dev).
  - `alert_email` (string, default `null`, `sensitive = true`, validation `var.alert_email == null || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))`, AC-9).
- `main.tf`:
  - `locals { log_retention_days = 14; alarms_enabled = coalesce(var.enable_alarms, var.stage == "prod") }`.
  - `module "api"`: pass `log_retention_days = local.log_retention_days`.
  - `data "aws_caller_identity" "current" {}` (for the topic policy).
  - `module "monitoring"`: `count = local.alarms_enabled && var.image_digest != null ? 1 : 0`, inputs from `module.api[0]` (`function_name`, `api_id`), `alert_email`, `region = var.region`, `account_id`.
- `outputs.tf`: `alerts_topic_arn = one(module.monitoring[*].topic_arn)` (null when off), `api_access_log_group = one(module.api[*].access_log_group_name)`.
- `terraform.tfvars.example`: `# alert_email = "team@example.com"`, `# enable_alarms = true`.

### `infra/bootstrap`
- new `variables.tf`: `budget_email` (string, **no default**, `sensitive = true`, same regex validation, AC-11).
- `main.tf`: `aws_budgets_budget.monthly`: `name = "partyfinder-monthly"`, `budget_type = "COST"`, `time_unit = "MONTHLY"`, `limit_amount = "5"`, `limit_unit = "USD"`, two `notification` blocks: (`ACTUAL`, `GREATER_THAN`, `80`, `PERCENTAGE`) and (`FORECASTED`, `GREATER_THAN`, `100`, `PERCENTAGE`), `subscriber_email_addresses = [var.budget_email]` (AC-10). State bucket resources untouched.
- `outputs.tf`: `budget_name`.

## API / handler changes
None. The app request log line (003 AC-5) is unchanged; AC-4 is a regression run.

## Frontend changes
None.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| Lambda role | **no change** (AC-13) | – |
| `cloudwatch.amazonaws.com` (SNS topic policy) | `sns:Publish` | `partyfinder-<stage>-alerts`, only from alarms `partyfinder-<stage>-*` in the own account |
| Own account root (SNS topic policy) | topic owner actions (listed above) | `partyfinder-<stage>-alerts` |
| API Gateway (service-linked role, AWS-managed) | writes access logs | `/aws/apigateway/partyfinder-<stage>-api` |

Also: e-mail inputs `sensitive` and regex-validated, never in committed files (AC-12). Access log format has no IP, user agent, token or claims (AC-3).

## Observability
- **Logs:** Lambda `/aws/lambda/partyfinder-<stage>-api` (app JSON line from 003: `requestId`, `route`, `status`, `latencyMs`, `userId`) and API Gateway `/aws/apigateway/partyfinder-<stage>-api` (JSON, fields of AC-3). Both 14 days.
- **Metrics:** built-in only (`AWS/Lambda`, `AWS/ApiGateway`). No custom metrics or metric filters.
- **Alarms:** the 4 alarms of AC-7 → SNS `partyfinder-<stage>-alerts` → e-mail. Prod by default, dev opt-in. Budget `partyfinder-monthly` $5 (account).

## Test strategy
All Terraform tests run offline: `cd infra && terraform init -backend=false && terraform test` and `cd infra/bootstrap && terraform init -backend=false && terraform test`. New file `infra/tests/monitoring.tftest.hcl` (same mock setup as `api.tftest.hcl`, plus mocks for `aws_cloudwatch_log_group.arn`, `aws_sns_topic.arn`, `aws_apigatewayv2_api.id`).

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | `api.tftest.hcl` runs `api_dev`/`api_prod`: assert `aws_cloudwatch_log_group.api.retention_in_days == 14` and name; new run `api_retention_variable` with `log_retention_days = 30` asserts both log groups use 30 (proves one shared setting); invalid value (e.g. `13`) → `expect_failures = [var.log_retention_days]` | `terraform test` (infra) |
| AC-2 | `api.tftest.hcl` `api_dev`: assert `aws_cloudwatch_log_group.access.name == "/aws/apigateway/partyfinder-dev-x-api"` and retention 14 | `terraform test` |
| AC-3 | `api.tftest.hcl` `api_dev`: assert `destination_arn == aws_cloudwatch_log_group.access.arn`; `toset(keys(jsondecode(...format))) == toset([9 keys])`; assert the format string contains none of `sourceIp`, `userAgent`, `claims`, `authorization` (`strcontains`, case-insensitive via `lower`) | `terraform test` |
| AC-4 | regression: existing logging tests in `backend/internal/platform/logging/logging_test.go` | `cd backend && gofmt -l . && go vet ./... && go test ./...` |
| AC-5 | `monitoring.tftest.hcl` root runs (all with `image_digest`): `root_prod_default` → `length(module.monitoring) == 1`; `root_dev_default` → `0`; `root_dev_enabled` (`enable_alarms = true`) → `1`; `root_prod_disabled` (`enable_alarms = false`) → `0` | `terraform test` |
| AC-6 | `monitoring.tftest.hcl` `root_prod_without_digest` and `root_dev_enabled_without_digest` → `length(module.monitoring) == 0`, `output.alerts_topic_arn == null`, apply succeeds | `terraform test` |
| AC-7 | `monitoring.tftest.hcl` module run `monitoring_alarms`: per alarm assert name, namespace, metric, dimensions, `statistic`/`extended_statistic`, threshold, `period == 300`, `evaluation_periods`, `datapoints_to_alarm`, `comparison_operator`, `treat_missing_data == "notBreaching"`, `alarm_actions == ok_actions == [topic arn]`, `alarm_description != ""`; `length(output.alarm_names) == 4` | `terraform test` |
| AC-8 | `monitoring.tftest.hcl` `monitoring_with_email` (`alerts@example.com`) → topic name, `length(aws_sns_topic_subscription.email) == 1`, protocol `email`; `monitoring_without_email` → `0` subscriptions, 4 alarms still present; topic policy: `jsondecode(policy)` has no statement with `Principal == "*"`, the CloudWatch statement has `aws:SourceAccount` | `terraform test` |
| AC-9 | `monitoring.tftest.hcl` `root_invalid_alert_email` (`alert_email = "not-an-email"`) → `command = plan`, `expect_failures = [var.alert_email]` | `terraform test` |
| AC-10 | `bootstrap/tests/bootstrap.tftest.hcl` new run `budget`: assert name, type, time unit, `limit_amount == "5"` (provider may normalize to `"5.0"`: compare with `tonumber`), unit, 2 notifications with the given type/threshold/operator and subscriber `alerts@example.com` | `terraform test` (bootstrap) |
| AC-11 | `bootstrap.tftest.hcl` `budget_email_invalid` → `expect_failures = [var.budget_email]`; existing `state_bucket` run gets `budget_email = "alerts@example.com"` and still passes unchanged (bucket asserts untouched). Missing variable: checked by reviewer with `terraform plan` in a scratch init (`terraform test` cannot express "missing required var") | `terraform test` (bootstrap) + reviewer |
| AC-12 | reviewer: `git check-ignore -v infra/terraform.tfvars` matches, `git check-ignore infra/terraform.tfvars.example` does not; `git grep -nE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}" -- infra` returns only `example.com` addresses | shell (reviewer) |
| AC-13 | reviewer: `git diff` on `infra/modules/api/main.tf` adds no `aws_iam_role_policy*`; `git grep -n "aws_api_gateway_account" -- infra` is empty; existing IAM asserts in `api.tftest.hcl` stay green | shell + `terraform test` |
| AC-14 | manual smoke test, deferred to the Phase 2 smoke session (ROADMAP, decided 2026-11-27): steps written into `infra/README.md` ("Monitoring smoke test": confirm subscription, `aws cloudwatch set-alarm-state --alarm-name partyfinder-<stage>-api-5xx --state-value ALARM --state-reason test`, check e-mail; `curl <api>/health`, check access log line) | manual, human only |

Also: `terraform fmt -check -recursive` and `terraform validate` (in `infra/` and `infra/bootstrap/`) must pass.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A sensitive `alert_email` can't drive `count` | High (Terraform rejects it) | Plan fails | `nonsensitive(var.alert_email != null)` (only the boolean is exposed) |
| Mocked provider returns non-JSON for `aws_iam_policy_document` | Medium | Tests need overrides | Topic policy via `jsonencode` |
| Budget `limit_amount` normalized (`"5"` vs `"5.0"`) | Medium | Test flaps, perpetual diff | Compare with `tonumber` in tests. If the real provider shows a diff, use `"5.0"` |
| Bootstrap now needs `-var budget_email=…` | Certain | Re-apply needed by whoever owns the bootstrap state | Docs in `infra/README.md` + CLAUDE.md §8. Plan must show only `+ aws_budgets_budget` (AC-11) |
| Email subscription stays `PendingConfirmation` | Medium | No alert mails | Smoke test step 1: confirm the e-mail. Documented |
| Alarm cost if many dev stages opt in | Low | NFR-1 | Off by default on dev. 4 alarms per stage; free tier is 10 per account |
| Duration p95 ≥ 3 s false alarms from container cold starts | Low–medium | Noise | 3 of 3 periods needed. Re-tune after 012 (open question in spec) |
| FORECASTED notification needs some history | Certain early on | No forecast alert in the first weeks | ACTUAL 80 % covers it |

## ADRs needed
None. The stage switch, SNS e-mail, budget placement and retention were decided in the spec (Decisions table, 2026-11-27). No new Lambda IAM, no hourly-billed resources (alarms are billed per alarm-month and stay in the free tier for prod).
