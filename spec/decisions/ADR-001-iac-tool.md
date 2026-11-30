---
id: ADR-001
title: IaC tool: Terraform
status: proposed   # proposed | accepted | superseded
date: 2026-11-03
deciders: Philipp Storz (proposal), team to confirm
superseded-by:
---

# ADR-001 – IaC tool: Terraform

## Context
The AWS stacks (Auth, Data, Api, Web, plus ECR) must be defined as code and deployed per stage (`dev-<name>`, `prod`, see `spec/CONVENTIONS.md` §1). Resources must scale to zero, so nothing is billed per hour (`spec/GeneralSpecs.md` NFR-1, `CLAUDE.md` §2). Four engineers deploy manually from a laptop with short-lived credentials. There is no CI. Related: `spec/CONVENTIONS.md` §4 (IaC row), feature 011 (deploy scripts), feature 012 (load test).

## Options considered
1. **Terraform (≥ 1.10, AWS provider)** – chosen
   - Pros: declarative HCL. `terraform plan` shows the change set before apply. S3 backend with native state locking (`use_lockfile`, Terraform 1.10+), so no lock table is needed.
   - Cons: a second language next to TypeScript and Go. State must be managed (bootstrap bucket, one key per stage).
2. **AWS CDK (TypeScript)** – rejected
   - Pros: same language as the Expo frontend. Typed constructs.
   - Cons: a synth step is needed before deploy and checks. Deployment and state go through CloudFormation.

## Decision
Use Terraform ≥ 1.10 with the AWS provider.

- One root module in `infra/`, plus modules `auth`, `data`, `api`, `web`, `ecr`.
- The stage is a variable: `-var stage=dev-<name>`.
- State is kept in an S3 backend with one key per stage (`partyfinder/<stage>.tfstate`) and native S3 locking (`use_lockfile = true`). No DynamoDB lock table. The state bucket is created once by a small bootstrap step.
- `.terraform.lock.hcl` is committed. `*.tfstate*` and `.terraform/` are git-ignored.

## Consequences
- Positive: one IaC tool for all stacks. Each stage has its own state key. No lock table to pay for.
- Negative / trade-offs:
  - Terraform does not build images. The deploy script (feature 011) runs `terraform apply -target=module.ecr` first, then `docker build --platform linux/arm64` and push, then a full `terraform apply -var image_digest=...`.
  - The frontend is uploaded with `aws s3 sync` and a CloudFront invalidation, both run by the script.
  - `terraform validate` and `terraform plan` replace "synth" in `/spec-verify`.
- Follow-ups:
  - Write the state bootstrap step and the deploy scripts (feature 011).
  - Update `spec/CONVENTIONS.md` §4 and `CLAUDE.md` §8.
