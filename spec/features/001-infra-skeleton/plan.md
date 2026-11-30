---
id: 001
spec: ./spec.md
---

# 001 – Plan

## Approach
Two Terraform roots under `infra/` (ADR-001, ARCHITECTURE §5):
1. `infra/bootstrap/` – run once per AWS account with **local** state (git-ignored). Creates the state bucket `partyfinder-tfstate-<account-id>`.
2. `infra/` – the stage root. S3 backend with partial config (`bucket`, `key=partyfinder/<stage>.tfstate`, `region` passed via `-backend-config`), `use_lockfile = true`. Calls `module "web"`. Later features add their own modules (`auth`, `data`, `api`, `ecr`) here; no empty stubs now.

Tests use Terraform's native `terraform test` with `mock_provider "aws"` and `command = plan`, so they run offline without AWS credentials. Locally: `terraform init -backend=false`.

## Affected components
- [x] `infra/` – bootstrap root, stage root, `modules/web`, tests, short README
- [ ] `backend/` – none
- [ ] `frontend/` – none
- [ ] `loadtest/` – none

## IaC changes
```
infra/
  bootstrap/  versions.tf main.tf outputs.tf tests/bootstrap.tftest.hcl
  versions.tf      # required_version >= 1.10, hashicorp/aws ~> 6.0
  providers.tf     # region eu-central-1, default_tags {project, stage, owner}
  backend.tf       # backend "s3" { use_lockfile = true }
  variables.tf     # stage (validated: ^(dev-[a-z]+|prod)$), owner
  main.tf          # module "web" { name_prefix = "partyfinder-${var.stage}" }
  outputs.tf       # cloudfront_domain_name, cloudfront_distribution_id, site_bucket_name
  .terraform.lock.hcl
  modules/web/     main.tf variables.tf outputs.tf placeholder/index.html
  tests/web.tftest.hcl
  README.md
```
`modules/web` resources:
- `aws_s3_bucket` `<prefix>-site`, `force_destroy = true` for dev stages only (`stage != prod`) so `terraform destroy` works on dev.
- `aws_s3_bucket_public_access_block` (all true), `aws_s3_bucket_ownership_controls` (BucketOwnerEnforced), `aws_s3_bucket_server_side_encryption_configuration` (AES256).
- `aws_cloudfront_origin_access_control` `<prefix>-site-oac` (s3, sigv4, always).
- `aws_cloudfront_distribution`: S3 origin with OAC, `default_root_object = index.html`, `redirect-to-https`, GET/HEAD, compress, managed `CachingOptimized` policy (id `658327ea-f89d-4fab-a63d-7e88639e58f6`, hard-coded to keep the plan offline-testable), custom errors 403/404 → `/index.html` 200, `PriceClass_100`, `cloudfront_default_certificate = true`, no geo restriction, comment `<prefix>-site`.
- `aws_s3_bucket_policy` from `aws_iam_policy_document`: principal `cloudfront.amazonaws.com`, `s3:GetObject` on `<bucket arn>/*`, `StringEquals AWS:SourceArn = <distribution arn>`.
- `aws_s3_object` `index.html` from `placeholder/index.html`, `content_type = text/html`, `cache_control = no-cache`, `lifecycle { ignore_changes = [source, etag, content_type, cache_control] }`.

All of it scales to zero (S3 + CloudFront only).

## API / handler changes
None.

## Frontend changes
None. The placeholder is replaced by the Expo export via `aws s3 sync` in 011.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| `cloudfront.amazonaws.com` (condition `AWS:SourceArn` = this distribution) | `s3:GetObject` | `arn:aws:s3:::partyfinder-<stage>-site/*` |

No IAM roles in this feature. Engineers apply with their own short-lived SSO credentials. HTTPS enforced by redirect. State bucket: versioned, encrypted, private, `prevent_destroy`.

## Observability
- **Logs:** none yet (CloudFront access logs out of scope; 010 decides).
- **Metrics:** CloudFront default metrics (free).
- **Alarms:** none (010).

## Test strategy
| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | plan test, `infra/bootstrap/tests/bootstrap.tftest.hcl` (mocked `aws_caller_identity`) | `cd infra/bootstrap && terraform init && terraform test` |
| AC-2 | plan tests with `expect_failures = [var.stage]` for bad values, success for `dev-anna`/`prod`, `infra/tests/web.tftest.hcl` | `cd infra && terraform init -backend=false && terraform test` |
| AC-3 | plan test: bucket/OAC names, provider default tags (asserted via `var` → `local.tags` used in provider) | same |
| AC-4 | plan test: public access block, ownership, SSE, policy JSON (principal, action, resource, SourceArn) | same |
| AC-5 | plan test: OAC fields, distribution fields, error responses | same |
| AC-6 | plan test: `aws_s3_object` key, content_type, cache_control | same |
| AC-7 | plan test: outputs exist / non-null | same |
| AC-8 | manual: `curl -I` against the applied stage (see spec) | after `terraform apply` by the owner |

Plus `terraform fmt -check -recursive` and `terraform validate` in both roots.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Mock provider returns random strings for ARNs, so policy-ARN asserts are weak | high | low | Use `override_resource` for the distribution ARN and assert the policy references it |
| Lifecycle `ignore_changes` hides real placeholder edits | low | low | Placeholder only matters on a fresh stage |
| `force_destroy` on prod deletes the site | low | medium | Only enabled when `stage != prod` |
| ADR-001/006 rejected by team | low | medium | Spec notes it; rework only `infra/` |

## ADRs needed
- None new. Relies on ADR-001 (Terraform) and ADR-006 (default domain), both `proposed`.

## Known test limitations (from review, 2026-11-03)
`terraform test` cannot see `lifecycle` blocks or the provider's `default_tags`, and the mocked provider returns random policy JSON. These parts are proven by code review in `/spec-verify`:
- AC-1 `prevent_destroy`: `infra/bootstrap/main.tf` (`lifecycle` on `aws_s3_bucket.state`).
- AC-3 provider tags: `infra/providers.tf` uses `local.tags`, which the test asserts via `output.default_tags`. AC-8 confirms the real tags after apply.
- AC-4 rendered policy JSON: the test asserts the `aws_iam_policy_document` inputs instead.
- AC-6 `ignore_changes`: `infra/modules/web/main.tf` (`lifecycle` on `aws_s3_object.index`).
- Root wiring `force_destroy = var.stage != "prod"`: `infra/main.tf`; the module behaviour for both values is tested.
