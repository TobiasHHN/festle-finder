---
id: 009
title: Admin moderation – admins soft-delete any event
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-27
---

# 009 – Admin moderation – admins soft-delete any event

## Problem / Goal
The brief requires that admins can delete events ("Admin: Löschen von Veranstaltungen", FR-11), for example spam, offensive or fake events. Today only the owning organizer can delete an event (004). This feature adds `DELETE /admin/events/{id}` for Admin Pool users. It is a **soft delete** (CONVENTIONS §3): the event gets `status = deleted`, leaves the public search (its GSI1 keys are removed, so it drops out of the sparse index), and stays in the table with its images for audit (007 AC-19). Outcome: an admin can take down any event with one call, the organizer can still see that their event was removed, and nothing is lost.

## User stories
- As an **admin**, I want to delete any event so that inappropriate or fake events disappear from the map and list.
- As an **admin**, I want the delete to be recorded (who, when) so that moderation is traceable.
- As a **creator**, I want to see in my event list that an admin removed my event, so that I'm not left wondering where it went.

## Acceptance criteria
Tests run offline (`go test ./...`, `httptest`, in-memory fake `Store` from 003, fake image deleter from 007, injectable clock). "Admin token" = Admin Pool issuer (`auth.RoleOf`); "viewer/creator token" = User Pool issuer.

**Delete**
- **AC-1** (soft delete): Given a `published` event E (any owner, past or upcoming), when an admin calls `DELETE /admin/events/{E}`, then it returns `204` with no body, and the item `EVENT#<E>` / `META` still exists with `status = deleted`, `deletedBy` = admin `sub`, `deletedAt` = `updatedAt` = now (ISO-8601 UTC). All other event fields (`title`, …, `imageKeys`, `organizerId`, `createdAt`) are unchanged.
- **AC-2** (out of search): Given AC-1 happened, then the item no longer has the attributes `GSI1PK` and `GSI1SK` (sparse geo index, ADR-004), so a GSI1 `Query` for its geohash cell no longer returns it. `GSI2PK` / `GSI2SK` are **kept**.
- **AC-3** (one conditional write): Given any delete request, then the store is called with exactly one `UpdateItem` on `EVENT#<id>` / `META` with the condition `attribute_exists(PK) AND #status = :published` (no prior `GetItem`). It does not call `DeleteItem`, `PutItem` or `Scan`.
- **AC-4** (not found): Given no event with `{id}`, or an event with `status = deleted`, when an admin calls `DELETE /admin/events/{id}`, then the failed condition returns `404` `EVENT_NOT_FOUND` and the item is unchanged (a second delete keeps the first `deletedBy` / `deletedAt`, and no item is created).
- **AC-5** (images kept, 007 AC-19): Given an event with `imageKeys`, when an admin deletes it, then the image deleter is **not** called and `imageKeys` stays on the item.
- **AC-6** (invalid id): Given `{id}` is not a valid ULID, when the route is called, then it returns `400` `VALIDATION_ERROR` and the store is not called.

**Authorization**
- **AC-7** (wrong role): Given a User Pool token (with or without group `creator`, including the event's owner) or a token from an unknown issuer, when `DELETE /admin/events/{id}` reaches the handler, then it returns `403` `FORBIDDEN` and the store is not called. Given no claims, the handler returns `401` `UNAUTHORIZED` (in AWS the Admin Pool authorizer already rejects a missing token with `401`).
- **AC-8** (owner routes unaffected): Given an admin-deleted event, when its owner calls `PUT` or `DELETE /events/{id}`, then it returns `404` `EVENT_NOT_FOUND` (already 004 AC-7; covered here by a regression test on an item produced by AC-1).

**Visibility after delete**
- **AC-9** (organizer sees it): Given an admin-deleted event owned by creator C, when C calls `GET /me/events`, then the event is in the list with `status = "deleted"` and `deletedAt` set (004 AC-10). `deletedBy` is **not** returned in any response.
- **AC-10** (public routes): Given an admin-deleted event, then it is not returned by public event search (005, guaranteed by AC-2) and `GET /events/{id}` (006) returns `404` `EVENT_NOT_FOUND`. This AC is a constraint on 005/006 and is checked there.

**Ops**
- **AC-11** (logging): Given any request of this feature, then exactly one JSON request log line is written with `requestId`, `route`, `status`, `latencyMs`, `userId` (= admin `sub`), plus `eventId` on success. No event body fields are logged.
- **AC-12** (no infra change): Given `infra/`, when `terraform test` runs offline, then no new resource, route or IAM permission was added. The route is served by the existing `ANY /admin/{proxy+}` route with the Admin Pool authorizer, and the Lambda role already has `dynamodb:UpdateItem` on the table.

## API contract

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| DELETE | `/admin/events/{id}` | admin (Admin Pool) | 204 | 400, 401, 403, 404, 500 |

Request: no body (any body is ignored).
Response: `204`, no body.
Errors: CONVENTIONS §2 shape, e.g. `{ "error": { "code": "EVENT_NOT_FOUND", "message": "event not found" } }`.

Event response shape (`GET /me/events`, 004) gets one new optional field:
```json
{ "id": "01J…", "status": "deleted", "deletedAt": "2026-11-27T18:00:00Z", "…": "all other 004 fields unchanged" }
```
`deletedAt` is omitted for `published` events. Mock data for 015: one deleted event in `frontend/src/api/mocks/my-events.json` (or the 004 mock file of that list).

## Data model / access patterns
| Access pattern | Operation | PK | SK | Index |
|---|---|---|---|---|
| Admin soft-deletes an event (AP-2 key) | UpdateItem `SET #status = :deleted, deletedBy = :sub, deletedAt = :now, updatedAt = :now REMOVE GSI1PK, GSI1SK`, condition `attribute_exists(PK) AND #status = :published` | `EVENT#<id>` | `META` | - |

New attributes on the event item: `deletedBy` (admin `sub`, stored only), `deletedAt` (ISO-8601). No new entity, index or access pattern. Use Query, never Scan.

The in-memory fake `Store` (`internal/platform/ddb/memory.go`) must support the `REMOVE` clause and the condition above, if it doesn't already (shared file, small change, announce it, CLAUDE.md §7).

## Non-functional
- **Security:** the route is under `/admin/*` (Admin Pool authorizer), and the handler checks the issuer/role itself, so a User Pool token is rejected even if it reaches the handler (CLAUDE.md rule 1, NFR-3). The admin `sub` comes only from the token. `deletedBy` is not exposed to organizers. No new IAM permission; no S3 delete on this path.
- **Performance:** one `UpdateItem` per request. Target p95 < 200 ms warm on the dev stage.
- **Cost / scale-to-zero:** existing Lambda, HTTP API and on-demand table only. No new resources. Negligible cost.

## Out of scope
- Admin screens (search, details, delete button, confirmation): feature 015.
- Admin listing or audit view of events (e.g. `GET /admin/events?status=deleted`); the admin finds events through the public search/details (005/006).
- Restoring a deleted event, hard delete or purge by admin, deleting the images of admin-deleted events.
- A delete reason, notifying the organizer (e-mail), banning an organizer or revoking `creator`.

## Open questions
- [x] Re-delete of an already deleted event → `404 EVENT_NOT_FOUND` (decided 2026-11-27).
- [x] No request body / no reason; audit = `deletedBy` + `deletedAt` (decided 2026-11-27).
- [x] No admin list route in 009 (decided 2026-11-27).

## README impact
- [x] Architecture – admin soft delete: `status = deleted`, GSI1 keys removed (sparse index), item and images kept for audit.
- [ ] Infrastructure as Code – no change; served by the existing `/admin/{proxy+}` route with the Admin Pool authorizer.
- [x] Security – admin-only moderation route, issuer check in the handler, audit fields (`deletedBy`, `deletedAt`), no new IAM permission.
- [ ] Monitoring – –
- [ ] User Experience – (delete button comes with 015)
- [ ] Scalability & Load Testing – –
- [ ] Pricing – –
