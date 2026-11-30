---
id: ADR-008
title: Image cleanup: Lambda may s3:DeleteObject on images/* (best effort)
status: proposed   # proposed | accepted | superseded
date: 2026-11-27
deciders: Tobias Kuder (proposal), team to confirm
superseded-by:
---

# ADR-008 – Image cleanup: Lambda may s3:DeleteObject on images/* (best effort)

## Context
Feature 007 lets organizers attach up to 5 images to an event with `PUT /events/{id}`. When an organizer removes an image from the list, or deletes their own event, the S3 objects must not stay behind (007 AC-15, AC-16). Otherwise storage grows with every edit and cost is no longer tied to live events (007 Non-functional, cost).

Rule 3 in `CLAUDE.md` says that no `*` actions or resources are allowed unless an ADR justifies them, and any new IAM action needs an ADR. `s3:DeleteObject` is a new action for the Lambda role. The Lambda role has `s3:PutObject` on `images/*` for signing presigned POSTs (ARCHITECTURE §5). It has no S3 read access and no `ListBucket`.

Related: `spec/features/007-image-upload/spec.md` (AC-15..AC-18, AC-19 for 009), `spec/features/007-image-upload/plan.md` (Security & IAM, Risks), `spec/architecture/ARCHITECTURE.md` §5.

## Options considered
1. **No cleanup, accept orphans** – chosen against
   - Pros: no new IAM action, no delete code, no delete path that can remove a wrong object.
   - Cons: every replaced or deleted image stays in S3 forever. Storage then grows with edits, not with live events, which conflicts with scale-to-zero cost (NFR-1).
2. **Best-effort `s3:DeleteObject` on `images/*` after the DynamoDB write** – chosen
   - Pros: removed and deleted images are cleaned up with one API call per key. The permission is limited to the `images/*` prefix of the image bucket. Each key is checked against the own prefix (`images/<organizerId>/`) before the call. A failed delete only logs a `warn` line and never fails the request (007 AC-17).
   - Cons: a new IAM action. Deletes run after the write and can fail, so some orphans remain. The Lambda can delete any object under `images/*`, so the prefix check in code is the second line of defence.
3. **Staging prefix with a lifecycle expiry, copy to `images/` on attach** – rejected
   - Pros: un-attached uploads expire by themselves. No delete permission is needed for the attach path.
   - Cons: needs `s3:GetObject` and `s3:PutObject` (copy) on the Lambda role, which widens the role more than option 2. It adds a copy step and more code to 004 and 007, and a second key lifecycle to test. Still leaves a delete path for replaced images, so it does not remove the need for `s3:DeleteObject`.

## Decision
Use option 2: the Lambda role gets `s3:DeleteObject` on `arn:aws:s3:::partyfinder-<stage>-images/images/*` only (ARCHITECTURE §5). Deletes run **after** a successful DynamoDB write (AC-15, AC-16), only for keys under `images/<organizerId>/` (AC-18), and best effort (AC-17). The main reason is that it removes orphans from edits and owner deletes with the smallest change to the IAM policy. Option 3 would need `GetObject` and a copy step for a benefit the team does not need (uploads that are never attached are accepted as orphans, see 007 Out of scope).

## Consequences
- Positive:
  - Removed images and images of deleted events are removed from S3, so storage follows live events.
  - The IAM change is one action on one prefix. There is still no `GetObject`, `ListBucket` or bucket-level resource for the Lambda (007 AC-23).
- Negative / trade-offs:
  - Uploads that are never attached to an event stay in S3 as orphans. The cost is cents, accepted in 007 Out of scope.
  - Admin soft delete (009) keeps the images for audit (007 AC-19). Those objects are not removed.
  - A failed S3 delete leaves an orphan. It is logged as `warn` (007 AC-17) and not retried.
  - Two concurrent edits of the same event can delete an image that the other request still references, because the pre-read is stale. This is rare (same organizer, two tabs) and documented in 007 plan Risks.
- Follow-ups:
  - Implement in 007 T-3 (IAM policy `s3-images`), T-7 (`platform/s3img`), T-10 (event service).
  - Test: 007 AC-15..AC-18 (offline), AC-23 (`infra/tests/api.tftest.hcl`).
  - Move to `accepted` once the team agrees and the 007 smoke batch (T-14) has run against a deployed stage.
  - If orphans become a cost problem, add an S3 lifecycle rule on a staging prefix (option 3 for never-attached uploads only). That would need a new ADR.
