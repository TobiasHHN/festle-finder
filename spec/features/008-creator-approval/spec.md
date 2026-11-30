---
id: 008
title: Creator approval – visitors request the organizer role, admins approve or reject
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-27
---

# 008 – Creator approval – visitors request the organizer role, admins approve or reject

## Problem / Goal
Only members of the Cognito group `creator` may publish events (004), and the brief requires that an admin approves every organizer (GeneralSpecs §0, FR-7, FR-8). Today nobody can get into `creator` except by hand in the AWS console. This feature adds the request/approval flow from ADR-005: a signed-in visitor sends one organizer request, an admin lists pending requests and approves or rejects them, and approval adds the user to `creator` via `AdminAddUserToGroup`. Outcome: the admin is the only way into `creator`, every decision is recorded (who, when), and the visitor can see the status of their request.

## User stories
- As a **viewer**, I want to request the organizer role with a display name, contact e-mail and a short note so that I can publish events after approval.
- As a **viewer**, I want to see whether my request is pending, approved or rejected so that I know when I can create events.
- As an **admin**, I want to list pending requests (oldest first) so that I can work through them.
- As an **admin**, I want to approve a request so that the user becomes an organizer, or reject it so that they don't.

## Acceptance criteria
Tests run offline (`go test ./...`, `httptest`, in-memory fake `Store` from 003, a fake Cognito group client, injectable clock). "Viewer token" = User Pool issuer without group `creator`; "admin token" = Admin Pool issuer (`auth.RoleOf`).

**Request (visitor)**
- **AC-1** (create request): Given a viewer token and a valid body `{displayName, contact, note?}`, when `POST /organizer-requests` is called and the user has no request, then it returns `201` with the request (`userId` = token `sub`, `status` = `pending`, `createdAt` = `updatedAt` = now) and one item `USER#<sub>` / `ORGREQ` is stored with `GSI2PK = ORGREQ#pending`, `GSI2SK = <createdAt>`.
- **AC-2** (validation): Given `displayName` missing/empty after trim/longer than 100, `contact` missing or not a plausible e-mail (one `@`, non-empty local and domain part with a dot, ≤ 254 chars), `note` longer than 500, control characters (only `\n` allowed in `note`), invalid JSON or a body > 4 KB, when `POST /organizer-requests` is called, then it returns `400` `VALIDATION_ERROR` and nothing is stored. Identity fields in the body (`userId`, `status`, `decidedBy`, …) are ignored.
- **AC-3** (no duplicates): Given the user already has a `pending` request, when `POST /organizer-requests` is called, then it returns `409` `REQUEST_PENDING` and the stored request is unchanged. Given the request is `approved`, it returns `409` `ALREADY_APPROVED`. Two concurrent first requests create exactly one item (conditional write).
- **AC-4** (retry after rejection): Given the user's request is `rejected`, when `POST /organizer-requests` is called with a valid body, then it returns `201`, the item is replaced by a new `pending` request (new `createdAt`, decision fields cleared) and it appears in the pending list again.
- **AC-5** (already creator): Given a User Pool token that already carries group `creator`, when `POST /organizer-requests` is called, then it returns `409` `ALREADY_APPROVED` and nothing is stored.
- **AC-6** (own status): Given a request exists for `sub`, when `GET /me/organizer-request` is called with a User Pool token (viewer or creator), then it returns `200` with that request. Given none exists, it returns `404` `ORGANIZER_REQUEST_NOT_FOUND`.

**Admin**
- **AC-7** (list): Given requests in several states, when an admin calls `GET /admin/organizer-requests?status=pending`, then it returns `200` `{ "items": [...], "nextCursor": ... }` with only requests in that state, oldest `createdAt` first, using one `Query` on GSI2 `ORGREQ#<status>`. `status` defaults to `pending` and accepts `pending|approved|rejected`; other values → `400`. Pagination as in CONVENTIONS §2 (`limit` default 20, max 100, opaque `cursor` bound to the queried status; invalid → `400`).
- **AC-8** (approve): Given a `pending` request of user U, when an admin calls `POST /admin/organizer-requests/{U}/approve`, then the backend calls `AdminAddUserToGroup(userPoolId, username = U, group = creator)` **before** updating the item, and then sets `status = approved`, `decidedBy` = admin `sub`, `decidedAt` = `updatedAt` = now, `GSI2PK = ORGREQ#approved` (conditional on `status = pending`). It returns `200` with the updated request.
- **AC-9** (reject): Given a `pending` request of user U, when an admin calls `POST /admin/organizer-requests/{U}/reject`, then the item gets `status = rejected`, `decidedBy`, `decidedAt`, `GSI2PK = ORGREQ#rejected` (conditional on `status = pending`), Cognito is **not** called, and it returns `200` with the updated request.
- **AC-10** (not pending / not found): Given no request for U, approve/reject return `404` `ORGANIZER_REQUEST_NOT_FOUND`. Given the request is already `approved` or `rejected` (also when it changes between read and write), they return `409` `REQUEST_NOT_PENDING` and nothing is changed; approve does not call Cognito in the "already decided" case found by the read.
- **AC-11** (Cognito failure): Given `AdminAddUserToGroup` fails, when approve is called, then it returns `500` `INTERNAL` (or `404` `USER_NOT_FOUND` if Cognito reports the user does not exist), the request stays `pending`, and a retry of approve is possible. If the item update fails after a successful Cognito call, a retry adds the group again (idempotent in Cognito) and completes the update.

**Authorization**
- **AC-12** (no token): Given a request without claims or without `sub`, when any route of this feature is called, then it returns `401` `UNAUTHORIZED`.
- **AC-13** (wrong role): `POST /organizer-requests` and `GET /me/organizer-request` reject Admin Pool and unknown-issuer tokens with `403` `FORBIDDEN`. All `/admin/organizer-requests*` routes reject User Pool tokens (also with group `creator`) and unknown issuers with `403` `FORBIDDEN`; neither the store nor Cognito is called.
- **AC-14** (isolation): A user can only create and read **their own** request (identity from the token `sub` only); there is no user route to read or change other users' requests.

**Quality**
- **AC-15** (no Scan, no PII in logs): Store calls are only `GetItem`, `PutItem`, `UpdateItem` and keyed `Query` (no `Scan`). The request log contains no `displayName`, `contact` or `note`.
- **AC-16** (IAM, infra): Given `infra/`, when `terraform test` runs offline, then the Lambda role has `cognito-idp:AdminAddUserToGroup` on the User Pool ARN only (no `*`, not the Admin Pool), and no other new permission or resource exists.
- **AC-17** (quality gate): `cd backend && gofmt -l . && go vet ./... && go test ./...` and `cd infra && terraform test` are clean/green.

## API contract

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| POST | `/organizer-requests` | viewer (User Pool, no `creator`) | 201 | 400, 401, 403, 409 |
| GET | `/me/organizer-request` | User Pool (viewer or creator) | 200 | 401, 403, 404 |
| GET | `/admin/organizer-requests?status=&limit=&cursor=` | admin | 200 | 400, 401, 403 |
| POST | `/admin/organizer-requests/{userId}/approve` | admin | 200 | 401, 403, 404, 409, 500 |
| POST | `/admin/organizer-requests/{userId}/reject` | admin | 200 | 401, 403, 404, 409 |

User routes use the User Pool authorizer, admin routes the Admin Pool authorizer. All are covered by the existing catch-alls (`ANY /{proxy+}`, `ANY /admin/{proxy+}`) in `infra/modules/api/routes.tf`. `GET /me/organizer-request` is **new** in the route map (CONVENTIONS §2 lists AP-5 but no route); the handler checks the role itself.

Request `POST /organizer-requests`:
```json
{ "displayName": "Seefest e.V.", "contact": "info@seefest.example", "note": "Wir organisieren seit 2015 das Sommerfest am See." }
```
Response (`201`, `200`), also the item shape in the admin list:
```json
{
  "userId": "6f1c0e2a-...-sub",
  "displayName": "Seefest e.V.",
  "contact": "info@seefest.example",
  "note": "Wir organisieren seit 2015 das Sommerfest am See.",
  "status": "pending",
  "createdAt": "2026-11-27T10:00:00Z",
  "updatedAt": "2026-11-27T10:00:00Z",
  "decidedBy": null,
  "decidedAt": null
}
```
Approve/reject take no body. Error codes: `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `REQUEST_PENDING`, `ALREADY_APPROVED`, `ORGANIZER_REQUEST_NOT_FOUND`, `REQUEST_NOT_PENDING`, `USER_NOT_FOUND`, `INTERNAL`.

Mock data: `frontend/src/api/mocks/organizer-request.json` (own request) and `admin-organizer-requests.json` (list) for 015.

## Data model / access patterns
| Access pattern | Operation | PK | SK | Index |
|---|---|---|---|---|
| Create request (first time) | PutItem, condition `attribute_not_exists(PK)` | `USER#<sub>` | `ORGREQ` | - |
| Re-request after rejection | PutItem, condition `#status = :rejected` | `USER#<sub>` | `ORGREQ` | - |
| Own request status – AP-5 | GetItem | `USER#<sub>` | `ORGREQ` | - |
| Requests by status – AP-4 | Query `GSI2PK = ORGREQ#<status>`, ascending | `ORGREQ#<status>` | `<createdAt>` | GSI2 |
| Approve / reject | GetItem, then UpdateItem `SET status, decidedBy, decidedAt, updatedAt, GSI2PK`, condition `#status = :pending` | `USER#<sub>` | `ORGREQ` | - |

Item `ORGREQ` (already in CONVENTIONS §3): `PK`, `SK`, `GSI2PK`, `GSI2SK`, `userId`, `displayName`, `contact`, `note`, `status`, `createdAt`, `updatedAt`, `decidedBy`, `decidedAt`. It shares the partition `USER#<sub>` with the 016 `PROFILE`. Never Scan.

Cognito username: the User Pool uses `username_attributes = ["email"]`, so the Cognito username is the user's `sub`; approve passes `userId` as `Username`.

## Non-functional
- **Security:** identity only from the validated token; role checks in every handler (viewer / User Pool / admin issuer, CLAUDE.md rule 1). The only way into `creator` is an admin approval. Lambda IAM gets exactly one new action, `cognito-idp:AdminAddUserToGroup`, on the User Pool ARN (ADR-005, ARCHITECTURE §5). `contact` and `note` are personal data: returned only to the owner and to admins, never logged. Body limit 4 KB.
- **Performance:** create = 1–2 DynamoDB calls; approve = 1 read + 1 Cognito call + 1 write; list = 1 `Query`.
- **Cost / scale-to-zero:** no new resources. Cognito admin API calls are free for this volume; DynamoDB on demand. Negligible cost.

## Out of scope
- Screens for the request and the admin approval (015), and forcing the token refresh in the app after approval (015; ADR-005 consequence).
- Revoking the `creator` role (`AdminRemoveUserFromGroup`), deleting requests, admin notes or rejection reasons.
- E-mail notifications to the user or to admins.
- Reading the user's Cognito e-mail automatically into `contact` (the user types it; GeneralSpecs §3).
- Admin event deletion (009).

## Open questions
Resolved 2026-11-27 (owner, proposals accepted):
- [x] ADR-005 (request + admin approval) accepted.
- [x] Route `GET /me/organizer-request` added to the route map in CONVENTIONS §2.
- [x] Re-request after rejection is allowed immediately (AC-4), no cool-down.
- [x] `contact` is typed by the user; the app may pre-fill it from the token (015).
- [x] Approve calls Cognito first, then updates DynamoDB (AC-8, AC-11).
- [ ] Reviewer still to be named. (owner: Tobias Kuder)

## README impact
- [x] Architecture – organizer approval flow (request item, GSI2 by status, Cognito group via `AdminAddUserToGroup`).
- [x] Infrastructure as Code – one scoped IAM statement for `cognito-idp:AdminAddUserToGroup` on the User Pool ARN.
- [x] Security – admin-only path into `creator`, issuer/role checks per route, least-privilege Cognito permission, personal data not logged.
- [ ] Monitoring – none.
- [ ] User Experience – none (screens come with 015; mock JSON only).
- [ ] Scalability & Load Testing – none.
- [ ] Pricing – none (no new billable resources).
