---
id: 004
title: Events CRUD – organizers create, edit and delete their own events
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-27
---

# 004 – Events CRUD – organizers create, edit and delete their own events

## Problem / Goal
Approved organizers (`creator`) have no way to publish events yet, and the map (005), details (006), image upload (007) and moderation (009) all need event items to work on. This feature adds the write side of the event domain (FR-9): an organizer creates, replaces and deletes **own** events, and lists them. Every event is stored once in the single table with the GSI1 geo keys (ADR-004) and GSI2 owner keys (CONVENTIONS §3), so 005 can search it and the organizer can list it without a `Scan`. Outcome: an approved organizer can manage their events through the API, and nobody else can change them.

## User stories
- As a **creator**, I want to create an event with title, type, date/time, address, map pin, prices and menu so that visitors find it on the map.
- As a **creator**, I want to edit my event so that I can fix mistakes or update times and prices.
- As a **creator**, I want to delete my event so that cancelled events disappear.
- As a **creator**, I want to list my own events (past and upcoming) so that I can manage them.
- As a **viewer**, I must not be able to create or change events, so that only approved organizers publish (FR-7/FR-8).

## Acceptance criteria
Tests run offline (`go test ./...`, `httptest`, in-memory fake `Store` from 003, injectable clock and ID generator). "Creator token" = User Pool issuer + group `creator` (`auth.RoleOf` = `creator`).

**Create**
- **AC-1** (create): Given a creator token and a valid body (see API contract), when `POST /events` is called, then it returns `201` with the full event: server-generated ULID `id`, `organizerId` = token `sub`, `status` = `published`, `imageKeys` = `[]`, `createdAt` = `updatedAt` = now (UTC). One item `EVENT#<id>` / `META` is stored with `GSI1PK = GEO#<geohash-4 of location>`, `GSI1SK = <startsAt>#<id>`, `GSI2PK = ORG#<sub>`, `GSI2SK = <startsAt>#<id>`.
- **AC-2** (server-owned fields): Given a body that contains `id`, `organizerId`, `status`, `imageKeys`, `createdAt`, `updatedAt` or any unknown field, when `POST /events` or `PUT /events/{id}` is called, then these fields are ignored and the server values are used. _(Changed by 007, agreed 2026-11-27: on `PUT` only, `imageKeys` is accepted and validated, see 007 AC-10..AC-12. `POST` still ignores it.)_
- **AC-3** (validation): Given a body that is not valid JSON, larger than 32 KB, or that breaks a rule in the validation table below, when `POST /events` or `PUT /events/{id}` is called, then it returns `400` `VALIDATION_ERROR` with a message naming the first invalid field, and nothing is written.
- **AC-4** (no past events): Given `startsAt` earlier than now, when `POST /events` is called, then it returns `400` `VALIDATION_ERROR`. (`PUT` allows a past `startsAt`, so an organizer can still fix a running or past event.)

**Update**
- **AC-5** (replace own event): Given an existing `published` event owned by the caller and a valid body, when `PUT /events/{id}` is called, then it returns `200` with the updated event. All client fields are replaced (full replacement, omitted optional fields are cleared). `id`, `organizerId`, `status`, `imageKeys` and `createdAt` are kept, `updatedAt` = now. _(Changed by 007, agreed 2026-11-27: `imageKeys` is replaced when present in the body and kept when omitted or `null`; removed images are deleted in S3, see 007 AC-10, AC-11, AC-15.)_ GSI1 and GSI2 keys are recomputed from the new `location` / `startsAt`.
- **AC-6** (not the owner): Given an event owned by another user, when the caller sends `PUT` or `DELETE /events/{id}`, then it returns `403` `FORBIDDEN` and the event is unchanged.
- **AC-7** (not found): Given no event with `{id}`, or an event with `status = deleted` (admin soft delete, 009), when `PUT` or `DELETE /events/{id}` is called, then it returns `404` `EVENT_NOT_FOUND`.
- **AC-8** (race safety): Given the event is deleted or changes owner/status between the read and the write, when `PUT /events/{id}` writes, then the write is conditional (`organizerId = :sub AND #status = published`) and a failed condition returns `404` `EVENT_NOT_FOUND` without overwriting.

**Delete**
- **AC-9** (delete own event): Given an existing `published` event owned by the caller, when `DELETE /events/{id}` is called, then it returns `204` with no body and the item is removed (conditional on `organizerId = :sub`). A following `PUT`/`DELETE` returns `404`. _(Extended by 007: the event's images are then deleted in S3, best effort, see 007 AC-16, AC-17.)_

**List own events**
- **AC-10** (my events): Given a creator with events, when `GET /me/events` is called, then it returns `200` `{ "items": [...], "nextCursor": ... }` with only the caller's events (past and upcoming, including admin-deleted ones with `status = deleted`), sorted by `startsAt` ascending, using one `Query` on GSI2 `ORG#<sub>`.
- **AC-11** (pagination): Given more events than `limit`, when `GET /me/events?limit=2` is called and then repeated with the returned `cursor`, then all events are returned exactly once across pages and the last page has `nextCursor: null`. `limit` defaults to 20, max 100. `limit` outside 1–100 or a malformed `cursor` returns `400` `VALIDATION_ERROR`.

**Authorization**
- **AC-12** (no token): Given a request without claims or without `sub`, when any route of this feature is called, then it returns `401` `UNAUTHORIZED`.
- **AC-13** (viewer and admin rejected): Given a User Pool token without group `creator`, or a token issued by the Admin Pool, or an unknown issuer, when any route of this feature is called, then it returns `403` `FORBIDDEN` and nothing is written. Admins delete events via `/admin/events/{id}` (009), not via these routes.
- **AC-14** (isolation): Given events of creators A and B, when A calls `GET /me/events`, then none of B's events are returned, and A cannot modify B's events (AC-6).

**Quality**
- **AC-15** (no Scan, no PII in logs): Given any request of this feature, then the store is only called with `GetItem`, `PutItem`, `DeleteItem` and `Query` with a key condition (no `Scan`), and the request log contains no event body fields beyond `route`, `status`, `userId`.
- **AC-16** (quality gate): Given `backend/`, when `gofmt -l .`, `go vet ./...` and `go test ./...` run, then all are clean/green.

### Validation rules (AC-3)
Strings are trimmed before checks; lengths count runes; control characters (except `\n` in `description`) are rejected.

| Field | Rule |
|---|---|
| `title` | required, 1–100 |
| `description` | optional, ≤ 2000 |
| `type` | required, one of `party`, `festival`, `concert`, `street_fest`, `club`, `other` |
| `startsAt` | required, ISO-8601 with timezone, stored and returned as UTC (`2026-11-14T20:00:00Z`) |
| `endsAt` | optional, same format, `endsAt ≥ startsAt` |
| `address.street`, `address.zip`, `address.city`, `address.country` | all required, 1–100 each |
| `location.lat` / `location.lng` | required numbers, lat −90…90, lng −180…180 |
| `prices` | optional, ≤ 20 entries; each `label` 1–50, `amount` integer 0…10 000 000 (cents), `currency` = `EUR` |
| `menu` | optional, ≤ 100 entries; each `name` 1–100, optional `price` = `{amount, currency}` with the same rules as above |

## API contract

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| POST | `/events` | creator | 201 | 400, 401, 403 |
| PUT | `/events/{id}` | creator (owner) | 200 | 400, 401, 403, 404 |
| DELETE | `/events/{id}` | creator (owner) | 204 | 401, 403, 404 |
| GET | `/me/events?limit=&cursor=` | creator | 200 | 400, 401, 403 |

All four routes use the **User Pool** authorizer. They are already covered by the `ANY /{proxy+}` catch-all route (`infra/modules/api/routes.tf`); `GET /events/{id}` stays public and belongs to 006. The handler checks the role itself (CLAUDE.md rule 1).

Request `POST /events` and `PUT /events/{id}`:
```json
{
  "title": "Sommerfest am See",
  "description": "Live-Musik und Grill.",
  "type": "street_fest",
  "startsAt": "2026-07-18T16:00:00Z",
  "endsAt": "2026-07-18T23:00:00Z",
  "address": { "street": "Seestraße 1", "zip": "88045", "city": "Friedrichshafen", "country": "DE" },
  "location": { "lat": 47.6503, "lng": 9.4797 },
  "prices": [ { "label": "Eintritt", "amount": 500, "currency": "EUR" } ],
  "menu": [ { "name": "Bratwurst", "price": { "amount": 350, "currency": "EUR" } }, { "name": "Wasser" } ]
}
```
Response (`201`, `200`) – the event as stored; also the item shape inside `GET /me/events`:
```json
{
  "id": "01JD3Y8Q6Z5V2K9M4T7N1R0HXA",
  "organizerId": "6f1c0e2a-...-sub",
  "status": "published",
  "title": "Sommerfest am See",
  "description": "Live-Musik und Grill.",
  "type": "street_fest",
  "startsAt": "2026-07-18T16:00:00Z",
  "endsAt": "2026-07-18T23:00:00Z",
  "address": { "street": "Seestraße 1", "zip": "88045", "city": "Friedrichshafen", "country": "DE" },
  "location": { "lat": 47.6503, "lng": 9.4797 },
  "prices": [ { "label": "Eintritt", "amount": 500, "currency": "EUR" } ],
  "menu": [ { "name": "Bratwurst", "price": { "amount": 350, "currency": "EUR" } }, { "name": "Wasser" } ],
  "imageKeys": [],
  "createdAt": "2026-11-27T10:00:00Z",
  "updatedAt": "2026-11-27T10:00:00Z"
}
```
Optional fields that are not set are returned as empty lists (`prices`, `menu`, `imageKeys`) or omitted (`description`, `endsAt`). Error codes: `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `EVENT_NOT_FOUND`.

Mock data: add `frontend/src/api/mocks/events.json` (list of events in this shape) and `me-events.json` so 005/006/015 can build against it (ROADMAP Phase 3).

## Data model / access patterns
| Access pattern | Operation | PK | SK | Index |
|---|---|---|---|---|
| Create event | PutItem, condition `attribute_not_exists(PK)` | `EVENT#<id>` | `META` | - |
| Load event for update/delete (owner + status check) – AP-2 | GetItem | `EVENT#<id>` | `META` | - |
| Replace event | PutItem, condition `organizerId = :sub AND #status = :published` | `EVENT#<id>` | `META` | - |
| Delete own event | DeleteItem, condition `organizerId = :sub AND #status = :published` | `EVENT#<id>` | `META` | - |
| My events – AP-3 | Query, `GSI2PK = ORG#<sub>`, ascending | `ORG#<sub>` | `<startsAt>#<id>` | GSI2 |
| (written for 005) Events near – AP-1 | – | `GEO#<geohash4>` | `<startsAt>#<id>` | GSI1 |

Item attributes: `PK`, `SK`, `GSI1PK`, `GSI1SK`, `GSI2PK`, `GSI2SK`, plus the event fields from the response (camelCase, `prices`/`menu`/`address`/`location` as maps/lists). The geohash is computed from `location` at precision 4 (ADR-004). No new GSI, no new table. Never Scan.

The ddb `Store` from 003 needs conditional `DeleteItem` (today it has no condition option) – a small shared change in `internal/platform/ddb`, to be announced (CLAUDE.md §7).

## Non-functional
- **Security:** identity and ownership come only from the token `sub`, never from the body (AC-2). Role check in the handler (`creator`, User Pool issuer), admin tokens rejected (AC-13). Ownership enforced by conditional writes, not just by a prior read (AC-8). Body limit 32 KB. Input fully validated server-side (CONVENTIONS §2).
- **Performance:** create = 1 write; update = 1 read + 1 write; delete = 1 read + 1 write; list = 1 `Query`. Target p95 < 300 ms warm on the dev stage.
- **Cost / scale-to-zero:** on-demand DynamoDB and the existing Lambda only, no new resources. The Lambda role already has `GetItem/PutItem/DeleteItem/Query` on the table and its indexes (002 T-21). Negligible cost.

## Out of scope
- Public read routes `GET /events` (search, 005) and `GET /events/{id}` (details, 006).
- Image upload and attaching `imageKeys` (007). This feature always stores `imageKeys = []` on create and keeps the existing value on update. _(Changed by 007: `PUT` now sets `imageKeys` when present.)_
- Admin delete / soft delete (009) and the organizer request + approval (008).
- Organizer screens in the app (015). Only the mock JSON files are part of this feature.
- Geocoding the address (decided: no, Q-5), recurring events, drafts / unpublished events, `PATCH` partial updates, optimistic locking between two tabs of the same organizer (last write wins).
- Showing the organizer's name on events (would read the 016 profile; can be added in 006).

## Open questions
Resolved 2026-11-27 (owner, proposals accepted):
- [x] Owner delete is a **hard delete** (`DeleteItem`). Only admin deletes (009) are soft deletes. Image cleanup in S3 is handled with 007 (owner delete deletes the images, 007 AC-16).
- [x] ADR-004 (geohash cells on GSI1) accepted, so the GSI1 key format above is binding.
- [x] Dependencies 002/003: code is on `main`, only their verify steps are open; implementation of 004 may start.
- [x] `PUT` with a past `startsAt` is allowed (AC-4).
- [x] Ownership mismatch returns `403` `FORBIDDEN` (CONVENTIONS §2).
- [x] Currency is fixed to `EUR`.
- [ ] Reviewer still to be named. (owner: Tobias Kuder)

## README impact
- [x] Architecture – event item with GSI1 (geohash) and GSI2 (owner) keys in the single-table design; Query-only access patterns.
- [ ] Infrastructure as Code – none (routes covered by the existing catch-all, no new resources).
- [x] Security – creator-only writes, ownership enforced by conditional writes, server-owned fields, full server-side validation.
- [ ] Monitoring – none.
- [ ] User Experience – none (screens come with 015; mock JSON only).
- [x] Scalability & Load Testing – geohash partitioning spreads writes and searches across partitions (ADR-004).
- [ ] Pricing – none.
