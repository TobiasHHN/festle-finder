---
id: ADR-006
title: Custom domain: CloudFront default domain
status: proposed   # proposed | accepted | superseded
date: 2026-11-03
deciders: Philipp Storz (proposal), team to confirm
superseded-by:
---

# ADR-006 – Custom domain: CloudFront default domain

## Context
The web build is served from S3 through CloudFront (OAC) (`CLAUDE.md` §2). A custom domain would need DNS and an ACM certificate in `us-east-1` for CloudFront (`spec/CONVENTIONS.md` §1). NFR-1 requires idle cost below 1 € per month, excluding the domain (`spec/GeneralSpecs.md`). Related: ADR-001 (the web stack is in `infra/`).

## Options considered
1. **CloudFront default domain (`*.cloudfront.net`)** – chosen
   - Pros: no extra cost. No ACM or DNS setup.
   - Cons: the URL is the generated CloudFront hostname, not a branded domain.
2. **Route 53 + ACM custom domain** – rejected
   - Pros: branded URL.
   - Cons: hosted zone and DNS setup. ACM certificate in `us-east-1`. Extra stack resources to maintain.

## Decision
Use the `*.cloudfront.net` domain for all stages.

## Consequences
- Positive: $0 extra. No ACM or DNS setup. Fits NFR-1 (scale to zero).
- Negative / trade-offs: the app URL is not branded.
- Follow-ups: a custom domain can be added later without a redesign (alias and ACM certificate in `us-east-1`).
