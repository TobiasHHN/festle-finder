---
id: 010
title: Observability – logs with retention, alarms, budget alert
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-27
---

# 010 – Observability – logs with retention, alarms, budget alert

## Problem / Goal
The API runs as one Lambda behind an HTTP API (003) and already writes one JSON log line per request (003 AC-5, CONVENTIONS §2). Nothing tells us yet when it fails, nothing records requests that API Gateway rejects before they reach the Lambda (authorizer `401`, throttling), and nothing stops a forgotten resource from running up costs. This feature adds the CloudWatch setup from ARCHITECTURE §5: API Gateway access logs, the same log retention on every log group, alarms on Lambda and API errors with e-mail notification, and an account-wide AWS Budgets alert. Outcome: in `prod`, the team gets an e-mail within about 5 minutes of an API error or an unexpected cost, and idle cost stays inside NFR-1.

## User stories
- As an **engineer on call** (the team), I want an e-mail when the prod API returns 5xx or the Lambda errors, throttles or slows down, so that I notice problems before users report them.
- As an **engineer**, I want every request, including the ones the JWT authorizer rejects, in a JSON access log, so that I can debug `401`/`403` and latency issues.
- As the **team**, I want a budget alert on the AWS account, so that a forgotten resource or a runaway load test doesn't produce a surprise bill.

## Decisions (agreed with the owner, 2026-11-27)
| Topic | Decision | Why |
|---|---|---|
| Which stages get alarms | `prod` by default. `dev-<name>` only when switched on (`enable_alarms = true`) | Alarms cost ~$0.10 each per month beyond the 10 free per account. 5 alarms × 5 stages would put NFR-1 at risk |
| Notification | One SNS topic per stage with alarms, e-mail subscription from the variable `alert_email` (never committed) | SNS e-mail is free at this volume. No customer-managed KMS key (it would cost $1/month) |
| Budget | Once per account in `infra/bootstrap`, $5/month, e-mail at 80 % actual and 100 % forecasted spend | AWS Budgets work per account. The first 2 budgets are free. Bootstrap runs once per account |
| Log retention | 14 days for all log groups, every stage | Matches ARCHITECTURE §3. Keeps log storage cost flat |

## Acceptance criteria
Unless stated otherwise, the ACs are proven offline with `terraform test` (mocked AWS provider, no credentials) in `infra/tests/` and `infra/bootstrap/tests/`. "API deployed" means `image_digest` is set (the `api` module exists, `infra/main.tf`).

**Logs**
- **AC-1** (Lambda log retention): Given any stage with the API deployed, then the Lambda log group `/aws/lambda/partyfinder-<stage>-api` exists with `retention_in_days = 14`. The value comes from one shared setting (local or variable), not a literal repeated per log group.
- **AC-2** (API access log group): Given any stage with the API deployed, then a log group `/aws/apigateway/partyfinder-<stage>-api` exists with `retention_in_days = 14`.
- **AC-3** (access logging on): Given AC-2, then the HTTP API stage `$default` has `access_log_settings` with `destination_arn` = that log group's ARN and a `format` that is valid JSON with exactly these keys: `requestId` (`$context.requestId`), `requestTime`, `routeKey`, `status`, `responseLatency`, `integrationLatency`, `integrationError` (`$context.integrationErrorMessage`), `authorizerError` (`$context.authorizer.error`), `responseLength`. It does **not** contain the source IP, user agent, `Authorization` header, query string or any JWT claims (privacy, CONVENTIONS §2: no e-mail, no personal data beyond `sub` in the app log).
- **AC-4** (app log unchanged): Given the Go backend, then the existing request log line (003 AC-5) still has `requestId`, `route`, `status`, `latencyMs`, `userId` and nothing new is required from handlers. `go test ./...` stays green. (Regression only, no backend change is planned.)

**Alarms**
- **AC-5** (stage switch): Given `stage = prod` and `enable_alarms` not set, then the alarms of AC-7 and the SNS topic of AC-8 are created. Given `stage = dev-<name>` and `enable_alarms` not set, then none of them are created. Given `enable_alarms = true` on a dev stage, they are created. Given `enable_alarms = false` on prod, they are not.
- **AC-6** (no API, no alarms): Given `image_digest = null` (API not deployed), then no alarms and no SNS topic are created, whatever `enable_alarms` says, and `terraform plan` does not fail.
- **AC-7** (the alarms): Given alarms are enabled and the API is deployed, then exactly these CloudWatch metric alarms exist, all with a 300 s period, `alarm_actions` and `ok_actions` = the SNS topic of AC-8, and `treat_missing_data = notBreaching` (an idle, scaled-to-zero API sends no data and must not alarm):

  | Name | Namespace / metric | Dimensions | Statistic | Condition |
  |---|---|---|---|---|
  | `partyfinder-<stage>-lambda-errors` | `AWS/Lambda` `Errors` | `FunctionName` | Sum | ≥ 1 in 1 of 1 periods |
  | `partyfinder-<stage>-lambda-throttles` | `AWS/Lambda` `Throttles` | `FunctionName` | Sum | ≥ 1 in 1 of 1 periods |
  | `partyfinder-<stage>-lambda-duration-p95` | `AWS/Lambda` `Duration` | `FunctionName` | p95 | ≥ 3000 ms in 3 of 3 periods |
  | `partyfinder-<stage>-api-5xx` | `AWS/ApiGateway` `5xx` | `ApiId`, `Stage = $default` | Sum | ≥ 1 in 1 of 1 periods |

  Each alarm has an `alarm_description` saying what to look at first (which log group).
- **AC-8** (SNS topic): Given alarms are enabled, then an SNS topic `partyfinder-<stage>-alerts` exists. Given `alert_email` is set, then exactly one subscription with `protocol = email` and that endpoint exists. Given `alert_email` is null, no subscription exists and the alarms still exist (visible in the console only). The topic policy only allows the own account to publish (no `Principal: "*"` without a `aws:SourceAccount` condition).
- **AC-9** (e-mail input validation): Given `alert_email` is set to a value that is not an e-mail address (regex `^[^@\s]+@[^@\s]+\.[^@\s]+$`), then `terraform plan` fails with a validation error.

**Budget**
- **AC-10** (budget): Given `infra/bootstrap` is applied, then one AWS Budgets budget `partyfinder-monthly` exists with `budget_type = COST`, `time_unit = MONTHLY`, `limit_amount = 5`, `limit_unit = USD`, and two notifications to the e-mail in `budget_email`: `ACTUAL` > 80 % and `FORECASTED` > 100 %.
- **AC-11** (budget e-mail required): Given `budget_email` is missing or not an e-mail address, then `terraform plan` in `infra/bootstrap` fails with a validation error. The existing bootstrap resources (state bucket) are unchanged by this feature (the plan shows only the budget being added).

**Hygiene**
- **AC-12** (no e-mail in git): Given the repo, then `.gitignore` ignores `*.tfvars` (except `*.tfvars.example`), and the e-mail addresses are passed only via `-var` or an untracked `.tfvars`. No e-mail address appears in committed `.tf` files or tests (tests use `alerts@example.com`).
- **AC-13** (no new IAM for the Lambda): Given the Lambda role, then this feature adds no new policy or action to it (CLAUDE.md rule 3). HTTP API access logging uses the API Gateway service-linked role, so no account-level CloudWatch role is created.
- **AC-14** (manual smoke test, deferred to the Phase 2 smoke session, ROADMAP): Given `prod` or a dev stage with `enable_alarms = true` and a confirmed e-mail subscription, when a request to a route produces a 5xx (or `aws cloudwatch set-alarm-state --state-value ALARM` is run on one alarm), then an e-mail arrives within ~5 minutes, and a request to `/health` shows up as one JSON line in the access log group.

## API contract
No new or changed routes.

## Data model / access patterns
No DynamoDB changes.

## Infrastructure (contract for the plan)
| Where | New / changed | Inputs |
|---|---|---|
| `infra/variables.tf` | `enable_alarms` (bool, default `null` = `stage == "prod"`), `alert_email` (string, default `null`, validated, sensitive) | via `-var` / untracked tfvars |
| `infra/modules/api` | access log group + `access_log_settings`; retention from one setting; outputs needed for alarms (function name, API id) | existing |
| new `infra/modules/monitoring` (or inside `api`, decided in plan) | SNS topic + optional e-mail subscription, 4 alarms; created only when alarms are enabled and the API exists | function name, API id, `alert_email` |
| `infra/bootstrap` | `aws_budgets_budget` + variable `budget_email` (required, validated) | via `-var` |

## Non-functional
- **Security:** no new Lambda permissions. Access logs contain no IP, user agent, tokens or claims. E-mail addresses stay out of git and are marked `sensitive`. SNS topic is publishable by the own account only.
- **Performance:** no effect on request latency. Access logging is asynchronous in API Gateway.
- **Cost / scale-to-zero:** no hourly resources. Log ingestion $0.63/GB and storage $0.0315/GB-month in eu-central-1, capped by the 14-day retention (cents at our volume). Alarms: 4 in prod, inside the 10-alarm free tier; dev stages are 0 by default. SNS e-mail: first 1,000 free. Budgets: first 2 free. Idle cost impact ≈ $0, NFR-1 holds.

## Out of scope
- CloudWatch dashboards (beyond 3 free ones they cost $3/month each; could come later as a free one).
- Log metric filters, Logs Insights saved queries, X-Ray tracing.
- Lambda JSON log format for platform lines (`START`/`REPORT`): the app line is already JSON.
- Alarms on DynamoDB, CloudFront, Cognito or S3.
- Chat/Slack notifications, paging, on-call rotation.
- Per-stage budgets or cost allocation tags beyond the existing `owner`/stage tags.

## Open questions
- [ ] Whose e-mail goes into `alert_email` for prod and `budget_email` for the account? A shared team address or one person? (owner: Tobias Kuder, decide in the weekly sync)
- [ ] Is the Duration p95 threshold (3000 ms, 3 × 5 min) right, given container cold starts? Re-check after the load test (012). (owner: Tobias Kuder)

## README impact
- [ ] Architecture – CloudWatch/SNS/Budgets box confirmed in the diagram, no change in data flow.
- [x] Infrastructure as Code – new variables `enable_alarms`, `alert_email` (stage) and `budget_email` (bootstrap), monitoring resources in Terraform.
- [x] Security – access logs without personal data, e-mails outside git, no new Lambda IAM.
- [x] Monitoring – log groups and 14-day retention, access log format, the 4 alarms with thresholds, SNS e-mail, $5 budget.
- [ ] User Experience – none.
- [ ] Scalability & Load Testing – Duration p95 and throttles alarms are what the load test (012) watches.
- [x] Pricing – monitoring cost lines (logs, alarms, SNS, Budgets) for the idle vs. load model (013).
