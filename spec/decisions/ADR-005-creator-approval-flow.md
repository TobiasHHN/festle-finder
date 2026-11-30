---
id: ADR-005
title: Creator approval flow: request + admin approval
status: accepted   # proposed | accepted | superseded
date: 2026-11-03
deciders: Philipp Storz (proposal), team to confirm
superseded-by:
---

# ADR-005 – Creator approval flow: request + admin approval

## Context
Only organizers (group `creator`) may create events. Organizers must be approved by an admin (`spec/GeneralSpecs.md` §0 brief, §2 roles, FR-7, FR-8). The `creator` group lives in the User Pool, and the Admin Pool has no self sign-up (`CLAUDE.md` §2). Related: feature 008 (organizer requests), feature 015 (admin UI), `spec/CONVENTIONS.md` §2 (route map).

## Options considered
1. **Request + admin approval** – chosen
   - Pros: an admin decides who gets `creator`. The approval is one backend call (`AdminAddUserToGroup`).
   - Cons: a manual step for every organizer. The user needs a token refresh after approval.
2. **Self-service creator sign-up** – rejected
   - Pros: no manual step. Users can publish at once.
   - Cons: conflicts with the requirement that an admin approves organizers.

## Decision
Use a request with admin approval.

- A viewer sends `POST /organizer-requests` with `displayName`, contact e-mail and `note`.
- An admin approves with `/admin/organizer-requests/{userId}/approve`. The Lambda calls `cognito-idp:AdminAddUserToGroup` (IAM scoped to the User Pool ARN only) and updates the request item.
- Reject only updates the request item.

## Consequences
- Positive: the admin is the only way into the `creator` group. The IAM permission is narrow.
- Negative / trade-offs:
  - The user gets the `creator` group only after the next token refresh. The app forces a refresh once it sees that the request is approved.
  - The Lambda role needs this one Cognito permission.
- Follow-ups:
  - Implement the flow in feature 008 and the admin screens in feature 015.
  - Add the scoped Cognito permission to the Lambda role in `infra/`.
