---
id: 005
title: Event map and filter (public search GET /events + map/list/filter screen)
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-27
---

# 005 – Event map and filter

## Problem / Goal
Visitors want to see which events are happening near them without signing in (FR-3, FR-4, FR-5, FR-12). This feature adds two things. In the backend, it adds the public search `GET /events`, which uses the geohash strategy from ADR-004 (AP-1). In the Expo web app, it adds the start screen: a Leaflet map (ADR-003) and a date-sorted list of the same results, with filters for place, radius, date range and type. Outcome: an anonymous user opens the web app and sees upcoming events within 25 km of their position (or a fallback center) on the map and in the list, and can narrow them down with filters.

One spec on purpose (team decision 2026-11-27): backend and frontend share one contract. The frontend part can start against mocks (CONVENTIONS mock rule) while the backend part is being built.

## User stories
- As an **anonymous user or visitor**, I want to see events around my position on a map so that I find something to do nearby.
- As an **anonymous user or visitor**, I want to filter by place, radius, date and type so that I only see events that fit.
- As an **anonymous user or visitor**, I want a list of the same results sorted by date so that I can compare events quickly, also on a phone.
- As a **creator**, I want my published events to show up in the public search right away so that visitors find them.

## Acceptance criteria

### Backend – `GET /events` (public search, `backend/internal/event` or a new `internal/search` package, decided in plan)

- **AC-1** (public, no auth): Given a request without an `Authorization` header, when `GET /events?lat=47.66&lng=9.17` is called, then it returns `200` `{ "items": [...], "nextCursor": ... }`. A request with a valid or invalid token gets the same result (the route has no authorizer, and the handler ignores claims).
- **AC-2** (radius + defaults): Given published events at 10 km, 24 km and 30 km from (lat, lng), when `GET /events?lat=&lng=` is called without `radiusKm`, then only the events at 10 km and 24 km are returned (default radius 25 km, exact haversine distance, an event exactly at the radius counts). With `radiusKm=50`, all three are returned.
- **AC-3** (past events hidden): Given events with `startsAt` before now and after now, when `GET /events` is called without `from`, then only events with `startsAt >= now` are returned (FR-12, CONVENTIONS §3 "Past events").
- **AC-4** (date range): Given `from` and/or `to` (ISO-8601 UTC), when `GET /events` is called, then only events with `from <= startsAt <= to` are returned. A missing `to` means no upper bound. An explicit `from` in the past is allowed (lets the client show "today" including events that started earlier today).
- **AC-5** (type filter): Given `type=club` or a comma-separated list `type=party,club`, when `GET /events` is called, then only events whose `type` is in that list are returned. An empty or missing `type` means all types.
- **AC-6** (city filter): Given `city=konstanz`, when `GET /events` is called, then only events whose `address.city` equals `Konstanz` case-insensitively (trimmed; full match, no substring) are returned. `city` only filters results inside the search circle and never moves the circle (no geocoding, Q-5).
- **AC-7** (filters combine): Given radius, date range, type and city at the same time, when `GET /events` is called, then an event is returned only if it matches all of them (FR-4).
- **AC-8** (sort + shape): Given matching events, then `items` are sorted by `startsAt` ascending, ties by `id` ascending. Each item has the event fields from GeneralSpecs §3 (`id`, `title`, `description?`, `type`, `startsAt`, `endsAt?`, `address`, `location`, `prices`, `menu`, `imageKeys`, `createdAt`, `updatedAt`) plus `distanceKm` (number, 1 decimal). It does **not** contain `organizerId`, `status` or any `PK`/`SK`/`GSI*` attribute (no internal IDs in the public API).
- **AC-9** (deleted events): Given an event soft-deleted by an admin (009, GSI1 keys removed) and an event hard-deleted by its owner (004), when `GET /events` is called, then neither is returned.
- **AC-10** (cell edges): Given a search circle that crosses geohash-4 cell borders, and an event inside the circle that lies in a neighbouring cell from the center, when `GET /events` is called, then the event is returned. Every precision-4 cell intersecting the circle's bounding box is queried.
- **AC-11** (pagination): Given more matching events than `limit`, when `GET /events?...&limit=2` is called and then repeated with the returned `cursor` and the same other parameters, then every matching event is returned exactly once, in the AC-8 order, across all pages, and the last page has `nextCursor: null`. `limit` defaults to 20, max 100 (CONVENTIONS §2). The cursor is opaque.
- **AC-12** (validation): Given a missing or non-numeric `lat`/`lng`, `lat` outside −90..90, `lng` outside −180..180, `radiusKm` not a number or outside (0, 50], `from`/`to` not ISO-8601, `from > to`, an unknown `type` value, `city` longer than 100 chars, `limit` outside 1–100, or a malformed cursor or one that doesn't belong to these search parameters, when `GET /events` is called, then it returns `400` `VALIDATION_ERROR` naming the first invalid parameter, and no `Query` is sent.
- **AC-13** (bounded fan-out): Given a valid search, then the handler sends at most one `Query` per page step per intersecting cell to GSI1, using `GSI1PK = GEO#<cell>` and `GSI1SK BETWEEN <from> AND <to>`, with the cells queried in parallel. If more than 64 cells intersect (only possible near the poles), it returns `400` `VALIDATION_ERROR` (`radiusKm: search area too large`). The number of items read per request is capped (exact cap set in plan), so one request can never read a whole partition without limit.
- **AC-14** (no Scan, logging): Given any request to `GET /events`, then the store is called only with `Query` on GSI1 (no `Scan`, no `GetItem` per result), and the request log line has the CONVENTIONS fields with an empty `userId` and no query parameters (no location in logs).
- **AC-15** (quality gate, backend): Given `backend/`, when `gofmt -l .`, `go vet ./...` and `go test ./...` run, then all are clean/green. Handler and search logic are tested against the in-memory store with table-driven tests that cover AC-1..AC-14.

### Frontend – start screen (`frontend/app/index.tsx`, `frontend/src/features/map/`, `frontend/src/api/`)

- **AC-16** (API client + mock): Given `frontend/src/api/`, then there is one typed function `searchEvents(params)` that calls `GET /events` without a token and returns `{ items: PublicEvent[], nextCursor: string | null }`. With `EXPO_PUBLIC_USE_MOCKS=true`, it returns data from `frontend/src/api/mocks/events.json` (public shape from AC-8, incl. `distanceKm`, without `organizerId`/`status`), filtered by type, city and date like the backend, so the screen can be developed without the backend.
- **AC-17** (start position): Given the start screen opens, when the browser grants geolocation, then the search center is the user's position. When geolocation is denied, unavailable or takes longer than 5 s, then the search center is the fixed fallback center (Konstanz, 47.6603 / 9.1758), and a short German hint says that the location is not available. In both cases the first search runs with radius 25 km and `from` = start of today (local time, sent as UTC).
- **AC-18** (map): Given search results on web, then the map (react-leaflet in `src/features/map/Map.web.tsx`, ADR-003) shows one marker per loaded event and a marker or circle for the search center. Tiles come from `EXPO_PUBLIC_MAP_TILE_URL` (default OSM standard tiles) and the attribution `© OpenStreetMap contributors` is visible. Leaflet is imported only in `*.web.tsx` files.
- **AC-19** (search here): Given the user moved the map, when they press "Hier suchen", then the search runs again with the current map center as the new center, keeping all other filters.
- **AC-20** (list): Given search results, then a list shows the same events sorted by date, each with title, type (German label), local date/time, city and `distanceKm`. When `nextCursor` is not null, a "Mehr laden" button loads the next page and appends it to list and map.
- **AC-21** (filters): Given the filter area, then the user can set radius (5, 10, 25, 50 km), a date range (presets "Heute", "Dieses Wochenende", "Alle kommenden" and a custom from/to), one or more event types (all six enum values, German labels) and a city text. Changing a filter runs a new search from the first page. Filters combine (FR-4).
- **AC-22** (map/list on small screens): Given a screen width below 768 px, then the user switches between "Karte" and "Liste" with a toggle. At 768 px and above, map and list are both visible. Works in phone and desktop browsers (NFR-6).
- **AC-23** (open details): Given a marker popup or a list item, when the user taps it, then the app navigates to `/events/{id}` (the details screen is feature 006).
- **AC-24** (states): Given a search, then a loading indicator shows while it runs, "Keine Veranstaltungen gefunden" shows for an empty result, and an error message with a "Erneut versuchen" button shows if the request fails. All UI text is German (Q-9).
- **AC-25** (no login needed, header kept): Given an anonymous user, then the whole start screen works without signing in. The existing sign-in / account / admin links from feature 002 stay reachable from the start screen.
- **AC-26** (native placeholder): Given a native build, then `src/features/map/Map.tsx` renders a placeholder and the list still works (no react-leaflet import on native).
- **AC-27** (quality gate, frontend): Given `frontend/`, when `npm run typecheck` and `npm test` run, then both are green. Component tests cover AC-16, AC-17, AC-19..AC-21, AC-23, AC-24 with a mocked API client and mocked geolocation. `npx expo export --platform web` succeeds and `npm run check:build && npm run check:secrets` pass.

## API contract

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| GET | `/events?lat=&lng=&radiusKm=&from=&to=&type=&city=&limit=&cursor=` | none (public) | 200 | 400, 500 |

Query parameters:

| Param | Required | Rule |
|---|---|---|
| `lat`, `lng` | yes | decimal degrees, −90..90 / −180..180 |
| `radiusKm` | no | default 25, `0 < radiusKm <= 50` |
| `from` | no | ISO-8601 UTC, default now |
| `to` | no | ISO-8601 UTC, default no upper bound, `from <= to` |
| `type` | no | comma-separated subset of `party,festival,concert,street_fest,club,other` |
| `city` | no | ≤ 100 chars, full case-insensitive match on `address.city` |
| `limit` | no | default 20, 1–100 |
| `cursor` | no | opaque, from the previous response, only valid with the same other parameters |

Response `200`:
```json
{
  "items": [
    {
      "id": "01JH8K3M5Q7R9T1V2W4X6Y8Z0A",
      "title": "Sommerfest am Bodensee",
      "description": "Live-Musik, Grill und Feuerwerk.",
      "type": "street_fest",
      "startsAt": "2027-07-17T16:00:00Z",
      "endsAt": "2027-07-17T23:00:00Z",
      "address": { "street": "Seestraße 1", "zip": "88045", "city": "Friedrichshafen", "country": "DE" },
      "location": { "lat": 47.6503, "lng": 9.4797 },
      "prices": [{ "label": "Eintritt", "amount": 500, "currency": "EUR" }],
      "menu": [{ "name": "Bratwurst", "price": { "amount": 350, "currency": "EUR" } }],
      "imageKeys": [],
      "distanceKm": 22.4,
      "createdAt": "2026-11-01T10:00:00Z",
      "updatedAt": "2026-11-01T10:00:00Z"
    }
  ],
  "nextCursor": null
}
```
Error `400`: `{ "error": { "code": "VALIDATION_ERROR", "message": "radiusKm: must be between 0 and 50" } }`

## Data model / access patterns
| Access pattern | Operation | PK | SK | Index |
|---|---|---|---|---|
| AP-1 events near (lat, lng, radius) between dates | `Query` per intersecting geohash-4 cell, in parallel | `GSI1PK = GEO#<geohash4>` | `GSI1SK BETWEEN <from> AND <to>~` (`<startsAt>#<id>`) | GSI1 (projection ALL) |

No new items or attributes. 004 already writes `GSI1PK`/`GSI1SK` on create and replace, and 009 removes them on soft delete. `backend/internal/platform/geo` already has `Encode`; cell enumeration for a bounding box and haversine are added in this feature. Use `Query`, never `Scan`. Distance, type and city are filtered in Lambda (ADR-004).

## Non-functional
- **Security:** public read-only route, no authorizer (CONVENTIONS §2). The response contains no `organizerId`, `status` or key attributes (AC-8). All parameters are validated server-side before any DynamoDB call (AC-12). Fan-out and read volume per request are capped (AC-13), so one request can't cause large read costs. No location data in logs (AC-14). The OSM tile usage policy applies (attribution shown, ADR-003). There is no map API key in the bundle.
- **Performance:** target p95 < 500 ms for a 25 km search with ≤ 12 cells on a warm Lambda. Cell queries run in parallel. This is measured in feature 012 (NFR-4: ≥ 100 concurrent users on this route).
- **Cost / scale-to-zero:** only per-request costs: Lambda, HTTP API, DynamoDB on-demand reads (6–12 small `Query` calls per 25 km search). No new resources, nothing billed per hour. OSM tiles cost nothing.

## Out of scope
- Event details screen and image URLs (006). Marker and list taps only navigate to `/events/{id}`.
- Geocoding or address search. City is a text filter only (Q-5).
- Showing events that already started but haven't ended when `from` = now. The client covers "today" by sending `from` = start of today (AC-17).
- Marker clustering (ADR-003 follow-up, only if needed).
- Native map (react-native-maps). Native only gets a placeholder (NFR-6).
- Caching of search results (CloudFront/API cache).
- Infra changes. The route `GET /events` (no authorizer), GSI1 and the Lambda's `dynamodb:Query` permission on `index/*` already exist.

## Open questions
- [ ] Cursor design: ADR-004 describes the cursor as "the per-cell `LastEvaluatedKey` values". With filtering in Lambda and a merge across cells, a keyset cursor on the last returned `<startsAt>#<id>` (plus a hash of the search parameters) may be simpler and still gives exactly-once (AC-11). Decide in plan, and update ADR-004 if it changes. (owner: Tobias Kuder)
- [ ] Fallback center: Konstanz (47.6603 / 9.1758) fixed in code, or configurable via an `EXPO_PUBLIC_DEFAULT_CENTER` env var? (owner: TBD, Stream C)
- [ ] ADR-003 (Leaflet + OSM) is still `proposed`. Set it to `accepted` in the sync before implementing AC-18. (owner: team)
- [ ] CONVENTIONS §2: document that `type` accepts a comma-separated list, that `distanceKm` is in the response, and that `organizerId`/`status` are not in public responses (changelog entry once approved). (owner: Tobias Kuder)

## README impact
- [x] Architecture – public search path: HTTP API (no authorizer) → Go Lambda → parallel GSI1 geohash queries (ADR-004).
- [ ] Infrastructure as Code – no change (route and index already exist).
- [x] Security – public read-only route with server-side validation, capped fan-out, no internal IDs or location in logs/responses.
- [ ] Monitoring – no change (covered by 010 access logs and alarms).
- [x] User Experience – start screen: map with markers, "Hier suchen", list sorted by date, filters (radius, date, type, city), screenshots on phone and desktop.
- [x] Scalability & Load Testing – the geohash fan-out spreads load across partitions; `GET /events` is the route hit by the 012 load test.
- [ ] Pricing – no new resources; the per-search read cost (cells × RCU) is an input to 013.
