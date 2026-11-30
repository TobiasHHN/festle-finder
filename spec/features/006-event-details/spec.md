---
id: 006
title: Event details (public GET /events/{id} + details screen)
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-27
---

# 006 – Event details

## Problem / Goal
From the map or list (005), visitors want to see everything about an event without signing in: description, date/time, address, prices, menu and images (FR-6). This feature adds the public route `GET /events/{id}` (AP-2) in the backend. In the Expo web app it adds the details screen at `/events/{id}`, which the 005 links already point to. Outcome: an anonymous user taps an event on the map or in the list, or opens a shared link, and sees the complete event page. Deleted events show a clear "not found" page.

One spec for backend and frontend, as in 005: they share one contract, and the frontend part can start against mocks (CONVENTIONS mock rule).

## User stories
- As an **anonymous user or visitor**, I want to open an event and see its address, date/time, prices, menu, images and description so that I can decide whether to go.
- As an **anonymous user or visitor**, I want to open a shared link to an event directly so that I can send events to friends.
- As a **creator**, I want my event's images and details to appear exactly as I entered them so that visitors get correct information.
- As an **admin**, I want an event I deleted to no longer be reachable via its details link so that moderation is effective (009 AC-10).

## Acceptance criteria

### Backend – `GET /events/{id}` (`backend/internal/event`)

- **AC-1** (public, no auth): Given a published event, when `GET /events/{id}` is called without an `Authorization` header, then it returns `200` with the event. A request with a valid or invalid token gets the same result (the route has no authorizer in `infra/modules/api/routes.tf`, and the handler ignores claims).
- **AC-2** (shape): Given a published event, then the response body is a single object with the event fields from GeneralSpecs §3: `id`, `title`, `description?`, `type`, `startsAt`, `endsAt?`, `address`, `location`, `prices`, `menu`, `imageKeys`, `createdAt`, `updatedAt`. `prices`, `menu` and `imageKeys` are always arrays (`[]` when empty). It does **not** contain `organizerId`, `status`, `deletedAt`, `deletedBy`, `distanceKm` or any `PK`/`SK`/`GSI*` attribute (same public rules as 005 AC-8, CONVENTIONS §2).
- **AC-3** (not found): Given an id that is a valid ULID but has no item, when `GET /events/{id}` is called, then it returns `404` `EVENT_NOT_FOUND`.
- **AC-4** (deleted events): Given an event soft-deleted by an admin (009: `status=deleted`, the item still exists) and an event hard-deleted by its owner (004), when `GET /events/{id}` is called for either, then it returns `404` `EVENT_NOT_FOUND` (009 AC-10). The response does not reveal that the event existed.
- **AC-5** (past events): Given a published event whose `startsAt` is in the past, when `GET /events/{id}` is called, then it returns `200` with the event. FR-12 hides past events only from map/list (005), not from direct links.
- **AC-6** (id validation): Given an id that is not a valid ULID (Crockford base32, 26 chars, same check as `DELETE /admin/events/{id}` in 009), when `GET /events/{id}` is called, then it returns `400` `VALIDATION_ERROR` (`id: invalid event id`) and no DynamoDB request is sent.
- **AC-7** (single GetItem, logging): Given any valid request, then the store is called with exactly one `GetItem` on `EVENT#<id>` / `META` (no `Query`, no `Scan`). The request log line has the CONVENTIONS fields with an empty `userId`.
- **AC-8** (routing): Given the router, then `GET /events/{id}` is handled by the new public handler, while `PUT` and `DELETE /events/{id}` (004) and `GET /events` (005) keep their behavior. The existing router test that expects `405` for `GET /events/{id}` is updated.
- **AC-9** (quality gate, backend): Given `backend/`, when `gofmt -l .`, `go vet ./...` and `go test ./...` run, then all are clean/green. Handler and service are tested against the in-memory store with table-driven tests that cover AC-1..AC-8.

### Frontend – details screen (`frontend/app/events/[id].tsx`, `frontend/src/features/details/`, `frontend/src/api/`)

- **AC-10** (API client + mock): Given `frontend/src/api/`, then there is one typed function `getEvent(id)` that calls `GET /events/{id}` without a token and returns an `EventDetails` (the AC-2 shape). On `404` it throws `ApiError` with code `EVENT_NOT_FOUND`. With `EXPO_PUBLIC_USE_MOCKS=true`, it returns the matching event from the mock data (same ids as `mocks/events.json`, AC-2 shape without `distanceKm`), and it throws the `404` error for an unknown id.
- **AC-11** (image base URL config): Given `frontend/src/config.ts`, then it reads the optional `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` (host only, e.g. `d123.cloudfront.net`, no scheme, no trailing slash), documented in `frontend/.env.example`. The image URL for a key is `https://<EXPO_PUBLIC_CLOUDFRONT_DOMAIN>/<key>` (007 AC-20, ARCHITECTURE §2.6, no extra `/images/` prefix because the key already starts with `images/`). The backend is not changed for this.
- **AC-12** (content): Given a loaded event, then the screen shows: the title, the type (German label, same labels as 005), the local start date/time and, if set, the end date/time (de-DE, same formatter as 005), the address as plain text (street, zip city, country), and the description with its line breaks kept.
- **AC-13** (prices + menu): Given an event with prices and/or menu items, then the screen shows a "Preise" section with one row per price (`label` and amount formatted as de-DE currency, e.g. `10,50 €`) and a "Speisekarte" section with one row per item (`name` and, if set, its price). A section with an empty list is not shown.
- **AC-14** (images): Given an event with 1–5 `imageKeys` and a configured `EXPO_PUBLIC_CLOUDFRONT_DOMAIN`, then the screen shows all images in the stored order with the AC-11 URLs, each with a German `alt`/accessibility label (e.g. "Bild 1 von 3 – <title>"). With no images, or when `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` is not set, no image section and no broken image is shown.
- **AC-15** (navigation + deep link): Given a 005 list item or map popup, when the user taps it, then `/events/{id}` opens the details screen (005 AC-23). The screen has a "Zurück zur Übersicht" link to `/`. Opening `/events/{id}` directly in the browser (shared link, reload) loads the same screen (CloudFront SPA fallback from 001). On web, the document title is the event title.
- **AC-16** (states): Given the screen loads, then a loading indicator shows while the request runs. On `404` or `400` it shows "Veranstaltung nicht gefunden" with the link back to `/`. On any other error it shows an error message with an "Erneut versuchen" button that repeats the request. All UI text is German (Q-9).
- **AC-17** (no login, layout): Given an anonymous user, then the details screen works without signing in. It is readable on phone and desktop widths (single column, max content width on desktop, images scale to the column width) (NFR-6).
- **AC-18** (quality gate, frontend): Given `frontend/`, when `npm run typecheck` and `npm test` run, then both are green. Component/unit tests cover AC-10..AC-16 with a mocked API client. `npx expo export --platform web` succeeds and `npm run check:build && npm run check:secrets` pass.

## API contract

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| GET | `/events/{id}` | none (public) | 200 | 400 `VALIDATION_ERROR`, 404 `EVENT_NOT_FOUND`, 500 |

Request: no body, no query parameters.

Response `200`:
```json
{
  "id": "01JH8K3M5Q7R9T1V2W4X6Y8Z0A",
  "title": "Sommernachtsparty am See",
  "description": "Open Air mit DJs.\nEinlass ab 19 Uhr.",
  "type": "party",
  "startsAt": "2026-12-12T19:00:00Z",
  "endsAt": "2026-12-13T02:00:00Z",
  "address": { "street": "Seestraße 1", "zip": "78464", "city": "Konstanz", "country": "DE" },
  "location": { "lat": 47.6603, "lng": 9.1758 },
  "prices": [{ "label": "Eintritt", "amount": 1050, "currency": "EUR" }],
  "menu": [{ "name": "Bratwurst", "price": { "amount": 450, "currency": "EUR" } }, { "name": "Wasser" }],
  "imageKeys": ["images/<sub>/01JH8K4A1B2C3D4E5F6G7H8J9K.webp"],
  "createdAt": "2026-11-27T10:00:00Z",
  "updatedAt": "2026-11-27T10:00:00Z"
}
```

Response `404`:
```json
{ "error": { "code": "EVENT_NOT_FOUND", "message": "event not found" } }
```

## Data model / access patterns
| Access pattern | Operation | PK | SK | Index |
|---|---|---|---|---|
| AP-2: event by id | GetItem | `EVENT#<id>` | `META` | - |

No new attributes or items. A returned item with `status != published` is treated as not found (AC-4). No `Query`, no `Scan`.

## Non-functional
- **Security:** public route on purpose (GeneralSpecs §6). Only public fields leave the API (AC-2); no `organizerId`, no audit fields. Soft-deleted events are indistinguishable from missing ones (AC-4). The id is validated before any DynamoDB call (AC-6). Images are served only through CloudFront with OAC from the private image bucket (007, 001); the frontend never gets bucket URLs. `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` is not a secret.
- **Performance:** one `GetItem` per request (single-digit ms); response well below 10 KB (≤ 2000-char description, ≤ 5 image keys). Images are cached by CloudFront.
- **Cost / scale-to-zero:** only per-request costs (API Gateway, Lambda, one DynamoDB read, CloudFront image traffic). No new resources, no new Terraform (the public route `GET /events/{id}` already exists in `infra/modules/api/routes.tf`).

## Out of scope
- Showing the organizer's name or contact (016 profile). The public response stays without organizer data.
- A map on the details page, routing/directions, "add to calendar", share buttons.
- Returning full image URLs from the backend; the frontend builds them (AC-11).
- Passing `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` from `terraform output cloudfront_domain_name` into the build automatically (deploy scripts, 011). Until then it is set by hand in `.env`.
- Image thumbnails/resizing, lightbox or carousel.
- Edit/delete buttons for the owner or admin on this screen (015).
- Native builds beyond "the screen renders" (web first, NFR-6).

## Open questions
- [x] Mock images: with `EXPO_PUBLIC_USE_MOCKS=true` there is no CloudFront domain, so AC-14 shows no images in mock mode. Is that enough for development, or should the plan add a local placeholder image source for mocks (no images committed to git, CLAUDE.md §7)? (owner: Tobias Kuder) **Resolved 2026-11-27 (plan):** no placeholder images; mock mode shows no image section, tests inject a domain.

## README impact
- [x] Architecture – public `GET /events/{id}` with a single `GetItem` (AP-2); image URLs built from the CloudFront domain.
- [ ] Infrastructure as Code – none.
- [x] Security – public route returns only public fields; soft-deleted events return 404; images only via CloudFront OAC.
- [ ] Monitoring – none.
- [x] User Experience – details screen (description, date/time, address, prices, menu, images), deep links, German UI; screenshot.
- [ ] Scalability & Load Testing – none (details is one `GetItem`; the load test targets search, NFR-4).
- [ ] Pricing – none.
