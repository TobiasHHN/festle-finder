---
id: 010
plan: ./plan.md
---

# 010 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

Order and parallelism:
- **Wave 1 (parallel, disjoint files):** T-1 (`infra/modules/api/*` + `infra/tests/api.tftest.hcl`), T-2 (new `infra/modules/monitoring/*` + new `infra/tests/monitoring.tftest.hcl`, module runs only), T-4 (`infra/bootstrap/*`).
- **Wave 2:** T-3 (needs T-1, T-2; root `main.tf`/`variables.tf`/`outputs.tf`, appends root runs to `infra/tests/monitoring.tftest.hcl`).
- **Wave 3:** T-5 (needs T-3, T-4; `.gitignore`, `infra/terraform.tfvars.example`, `infra/README.md`, `CLAUDE.md` §8), then T-6 (read-only checks).
- **Later (human):** T-7 smoke test in the deferred M2 session (ROADMAP, decided 2026-11-27). It does not block T-V1…T-V3 for the offline ACs.

Gate for every infra task (offline, no credentials): `cd infra && terraform fmt -check -recursive && terraform init -backend=false && terraform validate && terraform test` and, for bootstrap, the same in `infra/bootstrap`. All existing runs must stay green.

T-1 and T-3 change shared IaC files (`modules/api`, root): small commits, announce in the team chat (CLAUDE.md §7).

- [x] **T-1** API module: retention variable + access logs. In `infra/modules/api`: add variable `log_retention_days` (number, default `14`, validation `contains([1,3,5,7,14,30,60,90,120,150,180,365], var.log_retention_days)`). Set `aws_cloudwatch_log_group.api.retention_in_days = var.log_retention_days` (name unchanged). Add `aws_cloudwatch_log_group.access` named `/aws/apigateway/${local.function_name}` with the same retention. Add `access_log_settings` to `aws_apigatewayv2_stage.default` with `destination_arn` = the access log group ARN and the `jsonencode`d format from plan.md (exactly the 9 keys: `requestId`, `requestTime`, `routeKey`, `status`, `responseLatency`, `integrationLatency`, `integrationError`, `authorizerError`, `responseLength`). No IAM changes, no `aws_api_gateway_account`. Outputs `log_group_name`, `access_log_group_name`. Tests in `infra/tests/api.tftest.hcl` (add `aws_cloudwatch_log_group` mock with an `arn` default if needed): in `api_dev`/`api_prod` assert Lambda log group retention 14, access log group name + retention 14, `destination_arn`, `toset(keys(jsondecode(format)))` equals the 9 keys, and `lower(format)` contains none of `sourceip`, `useragent`, `claims`, `authorization`; new run `api_retention_variable` (`log_retention_days = 30`) asserts both groups use 30; new run `api_retention_invalid` (`13`) with `expect_failures = [var.log_retention_days]`.
  - area: infra
  - covers: AC-1, AC-2, AC-3, AC-13
  - agent: implementer
  - files: infra/modules/api/main.tf, infra/modules/api/variables.tf, infra/modules/api/outputs.tf, infra/tests/api.tftest.hcl
- [x] **T-2** Monitoring module. Create `infra/modules/monitoring/{main.tf,variables.tf,outputs.tf}` as in plan.md: inputs `name_prefix`, `function_name`, `api_id`, `alert_email` (nullable, `sensitive = true`), `region`, `account_id`. `aws_sns_topic.alerts` (`${name_prefix}-alerts`, no KMS). `aws_sns_topic_policy.alerts` via `jsonencode` with the 2 statements from plan.md (CloudWatch service with `aws:SourceAccount` + `aws:SourceArn` condition; account root with owner actions; no `Principal: "*"`). `aws_sns_topic_subscription.email` with `count = nonsensitive(var.alert_email != null) ? 1 : 0`, protocol `email`. The 4 `aws_cloudwatch_metric_alarm`s exactly per the plan table (period 300, `treat_missing_data = "notBreaching"`, `alarm_actions` = `ok_actions` = topic ARN, `GreaterThanOrEqualToThreshold`, `alarm_description` naming the log group; Duration uses `extended_statistic = "p95"`, 3/3; API 5xx dimensions `ApiId` + `Stage = "$default"`). Outputs `topic_arn`, `alarm_names`. New test file `infra/tests/monitoring.tftest.hcl` (mock provider like `api.tftest.hcl`, `aws_sns_topic` mock with `arn` default), module runs only: `monitoring_alarms` (all alarm attributes, 4 names), `monitoring_with_email` (`alerts@example.com` → 1 subscription, protocol email, topic name), `monitoring_without_email` (0 subscriptions, 4 alarms), topic policy asserts on `jsondecode(policy)` (no statement with `Principal == "*"`, CloudWatch statement has `aws:SourceAccount`).
  - area: infra
  - covers: AC-7, AC-8
  - agent: implementer
  - files: infra/modules/monitoring/main.tf, infra/modules/monitoring/variables.tf, infra/modules/monitoring/outputs.tf, infra/tests/monitoring.tftest.hcl
- [x] **T-3** Root wiring + stage switch (needs T-1, T-2). In `infra/variables.tf` add `enable_alarms` (bool, default `null`) and `alert_email` (string, default `null`, `sensitive = true`, regex validation from plan.md). In `infra/main.tf`: locals `log_retention_days = 14`, `alarms_enabled = coalesce(var.enable_alarms, var.stage == "prod")`; pass `log_retention_days` to `module.api`; add `data "aws_caller_identity" "current"`; add `module "monitoring"` with `count = local.alarms_enabled && var.image_digest != null ? 1 : 0` and inputs from `module.api[0]`. In `infra/outputs.tf` add `alerts_topic_arn = one(module.monitoring[*].topic_arn)` and `api_access_log_group = one(module.api[*].access_log_group_name)`. Append root runs to `infra/tests/monitoring.tftest.hcl` (copy the `override_data` for `module.web.data.aws_iam_policy_document.site` from `api.tftest.hcl`): `root_prod_default` → 1 monitoring module; `root_dev_default` → 0; `root_dev_enabled` → 1; `root_prod_disabled` → 0 (all with `image_digest`); `root_prod_without_digest` and `root_dev_enabled_without_digest` → 0 and `output.alerts_topic_arn == null`; `root_invalid_alert_email` (`command = plan`, `expect_failures = [var.alert_email]`). Existing root runs in `api.tftest.hcl`, `data.tftest.hcl`, `auth.tftest.hcl`, `web.tftest.hcl` must stay green (prod runs with digest now also create the monitoring module).
  - area: infra
  - covers: AC-1, AC-5, AC-6, AC-9
  - agent: implementer
  - files: infra/main.tf, infra/variables.tf, infra/outputs.tf, infra/tests/monitoring.tftest.hcl
- [x] **T-4** Budget in bootstrap. New `infra/bootstrap/variables.tf` with `budget_email` (string, no default, `sensitive = true`, regex validation). In `infra/bootstrap/main.tf` add `aws_budgets_budget.monthly` per plan.md (`partyfinder-monthly`, COST, MONTHLY, `"5"` USD, notifications ACTUAL > 80 % and FORECASTED > 100 %, `subscriber_email_addresses = [var.budget_email]`). State bucket resources untouched. Output `budget_name` in `infra/bootstrap/outputs.tf`. Tests in `infra/bootstrap/tests/bootstrap.tftest.hcl`: add `budget_email = "alerts@example.com"` to the existing `state_bucket` run (its asserts unchanged); new run `budget` (name, type, unit, `tonumber(limit_amount) == 5`, `limit_unit`, both notifications incl. subscriber); new run `budget_email_invalid` with `expect_failures = [var.budget_email]`.
  - area: infra
  - covers: AC-10, AC-11
  - agent: implementer
  - files: infra/bootstrap/variables.tf, infra/bootstrap/main.tf, infra/bootstrap/outputs.tf, infra/bootstrap/tests/bootstrap.tftest.hcl
- [x] **T-5** Hygiene and docs (needs T-3, T-4). `.gitignore`: add `*.tfvars` and `!*.tfvars.example`. New `infra/terraform.tfvars.example` with commented `alert_email = "team@example.com"` and `enable_alarms = true`. `infra/README.md`: bootstrap command now with `-var budget_email=<address>` (re-apply note: plan must show only `+ aws_budgets_budget`), stage commands with optional `-var alert_email=…` / `-var enable_alarms=true`, new outputs `alerts_topic_arn`, `api_access_log_group`, modules table incl. `monitoring`, and a "Monitoring smoke test" section with the AC-14 steps from plan.md. `CLAUDE.md` §8: bootstrap line with `-var budget_email=<address>`, note on `alert_email` / `enable_alarms`. No real e-mail addresses anywhere (only `example.com`).
  - area: docs
  - covers: AC-12, AC-14 (steps documented)
  - agent: scribe
  - files: .gitignore, infra/terraform.tfvars.example, infra/README.md, CLAUDE.md
- [x] **T-6** Read-only checks. Run both Terraform gates and `cd backend && gofmt -l . && go vet ./... && go test ./...` (AC-4 regression). AC-12: `git check-ignore -v infra/terraform.tfvars` matches, `git check-ignore infra/terraform.tfvars.example` does not; `git grep -nE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}" -- infra` shows only `example.com`. AC-13: `git diff` adds no `aws_iam_role_policy*` to `infra/modules/api`, `git grep -n aws_api_gateway_account -- infra` is empty. AC-11 (missing var): in a scratch copy, `terraform plan` in `infra/bootstrap` without `budget_email` fails non-interactively (`-input=false`). Report pass/fail per AC.
  - area: test
  - covers: AC-4, AC-11, AC-12, AC-13
  - agent: reviewer
  - files: – (read-only)
- [ ] **T-7** Manual smoke test (human, deferred to the Phase 2 smoke session). Re-apply bootstrap with `budget_email` (plan shows only the budget), deploy a stage with alarms (`prod` or own `dev-<name>` with `enable_alarms=true` and `alert_email`), confirm the SNS subscription mail, run `aws cloudwatch set-alarm-state --alarm-name partyfinder-<stage>-api-5xx --state-value ALARM --state-reason test`, check the e-mail within ~5 min; `curl <api_url>/health` and find one JSON line in `/aws/apigateway/partyfinder-<stage>-api`.
  - area: test
  - covers: AC-14
  - agent: – (human; the reviewer only reads the results)
  - files: –

## Coverage
| AC | Tasks |
|---|---|
| AC-1 | T-1, T-3 |
| AC-2 | T-1 |
| AC-3 | T-1 |
| AC-4 | T-6 |
| AC-5 | T-3 |
| AC-6 | T-3 |
| AC-7 | T-2 |
| AC-8 | T-2 |
| AC-9 | T-3 |
| AC-10 | T-4 |
| AC-11 | T-4, T-6 |
| AC-12 | T-5, T-6 |
| AC-13 | T-1, T-6 |
| AC-14 | T-5, T-7 |

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 010`; every AC passes with test evidence; AC-14 marked "deferred to M2 smoke session")
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Infrastructure as Code, Security, Monitoring, Pricing)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
