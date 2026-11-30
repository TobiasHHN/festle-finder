---
id: 001
title: Infra skeleton – Terraform project, S3 + CloudFront hosting, stages
owner: Philipp Storz
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-03
---

# 001 – Infra skeleton – Terraform project, S3 + CloudFront hosting, stages

> Approved by the owner on 2026-11-03 to unblock Phase 1. The team re-reads it in the next sync; changes after that follow the normal rule (team agreement, reason noted here).

## Problem / Goal
Every later stack (003 api/ecr, 002 auth, 004 data) needs a Terraform project to plug into, and the Expo web build (014) needs a place to be served from. This feature creates the Terraform root in `infra/` (ADR-001), a one-time bootstrap for the state bucket, per-stage state, and the `web` module: a private S3 bucket behind CloudFront with OAC on the default `*.cloudfront.net` domain (ADR-006), serving a placeholder page. Outcome: each engineer can plan (and later apply) their own `dev-<name>` stage, and nothing in it is billed per hour.

## User stories
- As an **engineer**, I want one Terraform project with a stage variable so that I can deploy my own `dev-<name>` stage without touching anyone else's.
- As a **visitor**, I want the website served over HTTPS from CloudFront so that the app loads fast and securely.
- As the **team**, we want the hosting to cost nothing when idle so that we meet NFR-1.

## Acceptance criteria
AC-1 to AC-7 are proven by `terraform test` (mocked AWS provider, `command = plan`). AC-8 is a manual check after the owner applies a stage.

- **AC-1** (state bootstrap): Given `infra/bootstrap`, when it is planned, then it creates exactly one S3 bucket `partyfinder-tfstate-<account-id>` with versioning enabled, server-side encryption (AES256), all four Block Public Access flags `true`, and `prevent_destroy`.
- **AC-2** (stage variable): Given the root module, when `stage` is not `prod` and not `dev-<lowercase letters>` (e.g. `Dev-Anna`, `test`, `dev-`), then the plan fails on variable validation; when it is `dev-anna` or `prod`, the plan succeeds.
- **AC-3** (naming and tags): Given `stage=dev-anna`, when planned, then every named resource is called `partyfinder-dev-anna-<resource>`, and the provider's `default_tags` set `project=partyfinder`, `stage=dev-anna`, `owner=<owner>`.
- **AC-4** (private site bucket): Given the `web` module, when planned, then the site bucket has all four Block Public Access flags `true`, object ownership `BucketOwnerEnforced`, SSE (AES256), and a bucket policy that allows only the principal `cloudfront.amazonaws.com` to `s3:GetObject` on `<bucket>/*`, with condition `AWS:SourceArn` equal to this stage's distribution ARN.
- **AC-5** (CloudFront): Given the `web` module, when planned, then the distribution uses an Origin Access Control (`s3`, `sigv4`, `always`), `viewer_protocol_policy = redirect-to-https`, `default_root_object = index.html`, custom error responses for 403 and 404 that return `/index.html` with status 200, `PriceClass_100`, the default CloudFront certificate (no alias, ADR-006), and the managed `CachingOptimized` cache policy.
- **AC-6** (placeholder page): Given a fresh stage, when planned, then an object `index.html` ("Party Radar – hello world") is uploaded with `Content-Type: text/html` and `Cache-Control: no-cache`, and Terraform ignores later content changes so the frontend upload (011) is not reverted.
- **AC-7** (outputs): Given the root module, when planned, then it exposes the outputs `cloudfront_domain_name`, `cloudfront_distribution_id` and `site_bucket_name` (used by 011 and 014).
- **AC-8** (manual, after apply): Given a stage the owner applied, when `curl -I https://<cloudfront_domain_name>/` and `https://<cloudfront_domain_name>/some/deep/link` are called, then both return 200 with the placeholder page; a request straight to the S3 bucket URL returns 403.

## API contract
None. This feature has no API routes.

## Data model / access patterns
None. No DynamoDB in this feature.

## Non-functional
- **Security:** both buckets private (Block Public Access); site content only through CloudFront OAC, bucket policy scoped to the distribution ARN; HTTPS only. State bucket versioned and encrypted. No credentials in the repo; `aws login` / SSO only. `*.tfstate*` and `.terraform/` git-ignored, `.terraform.lock.hcl` committed.
- **Performance:** CloudFront edge caching (`CachingOptimized`); `index.html` is `no-cache` so deploys show up at once.
- **Cost / scale-to-zero:** only S3 (per GB) and CloudFront (per request/GB). No hourly resources. Idle cost: a few cents per stage. `PriceClass_100` (EU/US edges) keeps request prices at the lowest tier.

## Out of scope
- Deploy scripts / `make deploy` (011); this feature only documents the raw Terraform commands.
- Image bucket and the `/images/*` behavior (004/007), API, ECR, Cognito, DynamoDB (002, 003, 004).
- Custom domain (ADR-006), WAF, CloudFront access logs (010 if needed).
- Actually applying a stage in the session that implements this spec (the owner applies; AC-8 is checked in `/spec-verify`).

## Open questions
- [ ] ADR-001 and ADR-006 are still `proposed`. This spec follows them; if the team rejects them, this spec changes. (owner: Philipp Storz)

## README impact
- [x] Architecture – web hosting: private S3 + CloudFront OAC, default domain (ADR-006)
- [x] Infrastructure as Code – Terraform layout, bootstrap, per-stage state, `terraform test`
- [x] Security – private buckets, OAC with SourceArn-scoped bucket policy, HTTPS redirect, encrypted versioned state
- [ ] Monitoring – n/a
- [ ] User Experience – n/a
- [ ] Scalability & Load Testing – n/a
- [x] Pricing – idle cost of hosting is per GB/request only
