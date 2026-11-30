---
id: 005
spec: ./spec.md
---

# 005 – Plan

## Approach
**Backend.** `GET /events` is added to the existing `internal/event` package, so it can reuse `fromItem`, `geoPrecision` and the error/JSON helpers. A search works in five steps:
1. Validate and normalize the parameters.
2. Compute every geohash-4 cell that intersects the bounding box of the circle (new `geo.CoverCells`).
3. Query GSI1 once per cell, all cells in parallel (`GSI1SK BETWEEN lo AND hi`).
4. Filter in Lambda by haversine distance, type and city.
5. Merge, sort by `GSI1SK` (= `startsAt#id`) and project to a public DTO without `organizerId`/`status`.

This is ADR-004 and ARCHITECTURE §2.7.

**Cursor (resolves spec open question 1).** The cursor is a keyset cursor on the last returned `GSI1SK` plus a hash of the search parameters. It is not ADR-004's "per-cell LastEvaluatedKey" map. The keyset cursor is smaller, stays the same size for any number of cells, and gives exactly-once directly: page n+1 queries `GSI1SK > lastSK` in every cell. ADR-004 gets an amendment line for this (no new ADR, the strategy itself is unchanged).

**Frontend.** The start screen `/` becomes the search screen. A `useEventSearch` hook holds center, filters, items and cursor, and calls the new `searchEvents` client function (no token, query string, mock branch). Map and list render the same items. The map is react-leaflet in `Map.web.tsx` (ADR-003) with `CircleMarker`s. That means no marker image assets, which matters because of the "never commit images" rule. Native gets a placeholder in `Map.tsx`. Geolocation uses `navigator.geolocation` directly (web first, so no `expo-location` dependency).

## Affected components
- [ ] `infra/` – **no change.** The route `GET /events` (`authorization_type = "NONE"`, `infra/modules/api/routes.tf`), GSI1 (projection ALL) and `dynamodb:Query` on `table/index/*` (`infra/modules/api/main.tf:60`) already exist.
- [x] `backend/` – `internal/platform/geo` (cell cover, haversine), `internal/event` (search service, cursor, validation, public DTO, route).
- [x] `frontend/` – `src/api` (client options, types, search mock, `events.json` reshaped), `src/features/map/*` (new), `app/index.tsx`, `package.json` (leaflet, react-leaflet, @types/leaflet).
- [ ] `loadtest/` – nothing now. 012 targets `GET /events`.
- [x] `spec/` – CONVENTIONS §2/§3 entries, ADR-004 amendment (cursor), ADR-003 status (team), ARCHITECTURE line on ADR-003 status.

## IaC changes
None. Scale-to-zero stays as it is: no new resources, only per-request Lambda/HTTP API/DynamoDB reads.

## API / handler changes

### `backend/internal/platform/geo`
- `CoverCells(lat, lng, radiusKm float64, precision int) []string` computes the bounding box `lat ± r/111.32`, `lng ± r/(111.32·cos lat)` and clamps latitude to ±90. Then it walks the precision grid. At precision 4 a cell is 0.17578125° in latitude and 0.3515625° in longitude: start at the cell containing the SW corner, step one cell size up to the NE corner, and `Encode` the center of each cell. Results are deduplicated and sorted. The bbox may cross the antimeridian (split into two longitude ranges and wrap). The caller enforces the 64-cell limit.
- `HaversineKm(lat1, lng1, lat2, lng2 float64) float64` uses an earth radius of 6371.0088 km.
- Tests: `geo_test.go` (table-driven). Known center at 25 km gives 6–12 cells. Every point on the circle's edge (sampled every 10°) has its `Encode` in the cover set. Antimeridian and pole cases. Haversine against known distances (Konstanz to Friedrichshafen ≈ 23 km, ±0.5).

### `backend/internal/event`
- **`search_params.go`** – `parseSearchParams(q url.Values, now time.Time) (searchParams, *apierr.Error)`. It checks the rules from the spec table in this order: `lat`, `lng`, `radiusKm`, `from`, `to`, `type`, `city`, `limit`, `cursor`. The first failure returns `apierr.Validation("<param>: <reason>")`. `from`/`to` are parsed with `time.RFC3339` and re-formatted to `TimeLayout` (UTC, second precision), so the string comparison against `GSI1SK` is correct. The default `from` is `now`. `type` is split on `,`, trimmed, checked against the enum, and deduplicated. `city` is trimmed and lowercased for matching. `fromExplicit` is kept for the cursor hash.
- **`search_cursor.go`** – the cursor is `base64.RawURLEncoding(JSON{"k": lastGSI1SK, "h": paramHash})`. `paramHash` is the first 16 hex chars of `sha256(lat|lng|radiusKm|fromIfExplicit|to|sortedTypes|city)`, with numbers formatted with `strconv.FormatFloat(v,'f',-1,64)`. A defaulted `from` (now) is left out, so page 2 still matches after time has passed. Decoding fails with `400 VALIDATION_ERROR "cursor: invalid"` if base64/JSON is bad, if `k` does not match `^<TimeLayout>#[0-9A-Z]{26}$`, or if `h` ≠ the hash of the current parameters.
- **`search.go`** – `(*Service).Search(ctx, p searchParams) (items []PublicEvent, next *string, err error)`:
  1. `cells := geo.CoverCells(p.lat, p.lng, p.radiusKm, geoPrecision)`. More than 64 cells gives `apierr.Validation("radiusKm: search area too large")` before any query is sent.
  2. `lo = from` or, with a cursor, `lastSK + " "` (space, 0x20, is smaller than every ULID char, so `lo` is the smallest key > `lastSK`). `hi = (to or "9999-12-31T23:59:59Z") + "~"` (`~` > `#`, so events starting exactly at `to` are included, spec AP-1). Items with `GSI1SK <= lastSK` are dropped again as a guard.
  3. Per cell, in a goroutine (`errgroup` or `sync.WaitGroup` plus a first-error, with context cancel): loop `Query{Index:"GSI1", PK GSI1PK=GEO#cell, SortBetween lo..hi, ScanForward:true, Limit:100}`. Run each item through `fromItem` and the filters (haversine ≤ radius, type ∈ set, `strings.EqualFold(trim(city))`). Stop when the cell has `limit+1` matches, when `LastKey == nil`, or when the cell has read **200 items** (read cap, AC-13). In that case the cell is *truncated* and its frontier is the last `GSI1SK` read.
  4. Merge all matches and sort by `GSI1SK`. If some cells were truncated, keep only matches with `GSI1SK <= min(frontier of truncated cells)`, so nothing beyond an unread gap is returned (exactly-once).
  5. Take the first `limit` items. Set `next` to the last returned `GSI1SK` if more matches remain, or if any cell had `LastKey != nil` or was truncated. Otherwise `next` is nil. Edge case: everything was filtered out but cells are truncated. Then items are empty and `next` is the min frontier, so the client can keep paging. This is bounded and correct, and it does not happen in practice at 200 items per cell.
  6. Worst case per request: 64 cells × 2 queries × 100 items. Typical 25 km search: 6–12 queries.
- **`public.go`** – `type PublicEvent struct` with exactly the AC-8 fields plus `DistanceKm float64 json:"distanceKm"` (`math.Round(d*10)/10`). `toPublic(e Event, d float64) PublicEvent` copies fields explicitly (no embedding, so `organizerId`/`status`/`deletedAt` can never leak). Nil slices become `[]`.
- **`handler.go`** – `mux.HandleFunc("GET /events", h.search)`. `h.search` never calls `auth.FromRequest`/`creator()` (AC-1). It calls `parseSearchParams(r.URL.Query(), h.svc.now())` and `svc.Search`, then `writeJSON(200, searchResponse{Items, NextCursor})`. `logging.SetField(ctx, "resultCount", n)` is the only extra log field (no parameters, AC-14).
- **AC-14 / `userId`:** the route has no authorizer, so API Gateway puts no JWT claims into `x-amzn-request-context`, and the logger's `userId` is empty by construction. No logger change. A test checks that the log line for `GET /events` has an empty `userId` and contains none of `lat`, `lng`, `city`.
- `cmd/api/main.go` – no change (`event.Register` already wires the package).

## Frontend changes
- **Dependencies:** `npm install leaflet react-leaflet@^5 @types/leaflet` (react-leaflet 5 supports React 19). No `expo-location`.
- **`src/api/types.ts`** – `EventType`, `Address`, `GeoPoint`, `Money`, `Price`, `MenuItem`, `PublicEvent` (AC-8 fields + `distanceKm`), `EventSearchParams` (`lat`, `lng`, `radiusKm?`, `from?`, `to?`, `types?: EventType[]`, `city?`, `limit?`, `cursor?`), `Page<T> = { items: T[]; nextCursor: string | null }`.
- **`src/api/client.ts`**:
  - `request<T>(method, path, opts?: { auth?: boolean; query?: Record<string, string | undefined> })`. `auth: false` never adds `Authorization`. `query` is URL-encoded, and undefined values are skipped.
  - The mock map gets a handler signature `(query) => unknown`.
  - `searchEvents(p): Promise<Page<PublicEvent>>` maps `types` to `type=a,b` and calls `GET /events` with `auth:false`.
  - Existing functions keep working unchanged.
- **`src/api/mocks/events.json`** – reshaped to the public shape (drop `organizerId`/`status`). 6–10 events around the Bodensee with all six types, one in the past, one > 25 km from Konstanz. `distanceKm` is not stored; the mock computes it.
- **`src/api/mocks/searchEvents.ts`** – filters `events.json` like the backend: haversine radius (default 25), `from` (default now), `to`, types, city (case-insensitive equality). It sorts by `startsAt`, `id`, adds `distanceKm` and pages with a simple index cursor.
- **`src/features/map/`**:
  - `constants.ts` – `FALLBACK_CENTER = { lat: 47.6603, lng: 9.1758 }` (Konstanz), `RADIUS_OPTIONS = [5,10,25,50]`, `DEFAULT_RADIUS = 25`, `GEO_TIMEOUT_MS = 5000`, `WIDE_BREAKPOINT = 768`. This resolves spec open question 2: a code constant, no env var.
  - `eventTypes.ts` – German labels (`party` → "Party", `festival` → "Festival", `concert` → "Konzert", `street_fest` → "Straßenfest", `club` → "Club", `other` → "Sonstiges").
  - `dateRange.ts` – pure functions: `presetRange('today' | 'weekend' | 'upcoming', now)` returns `{ from, to? }` as UTC ISO from local-time boundaries ("Heute" = start of today to end of today, "Dieses Wochenende" = Saturday 00:00 to Sunday 23:59:59 of the current or next weekend, or from now if it is already the weekend, "Alle kommenden" = start of today with no `to`), plus `formatLocalDateTime(iso)` (de-DE).
  - `useStartPosition.ts` – `navigator.geolocation.getCurrentPosition` with a 5 s timeout race. It returns `{ center, source: 'geo' | 'fallback' }`. The fallback is used when geolocation is missing, denied, errors or times out.
  - `useEventSearch.ts` – state `{ center, radiusKm, range, types, city, items, nextCursor, status: 'idle'|'loading'|'ready'|'error' }`. A change to center or a filter resets items and searches from the first page (stale responses are ignored via a request counter). `loadMore()` appends. `retry()` repeats the last search. City input is debounced by 400 ms.
  - `Map.types.ts` – `MapProps { center, radiusKm, events, onSearchHere(center), onOpen(id) }`.
  - `Map.web.tsx` – `MapContainer`, `TileLayer` (`getConfig().mapTileUrl`, attribution `© OpenStreetMap contributors`), `Circle` for the search radius, `CircleMarker` per event with a `Popup` (title, date, link "Details" → `onOpen`). A `useMapEvents` `moveend` tracks the current center. The button "Hier suchen" appears after a move and calls `onSearchHere`. `import 'leaflet/dist/leaflet.css'` is only here.
  - `Map.tsx` – native placeholder text ("Karte ist nur in der Web-Version verfügbar"), no leaflet import.
  - `FilterBar.tsx` – radius chips, date preset chips + custom from/to (`TextInput` with `YYYY-MM-DD`, validated client-side for UX), type chips (multi-select), city `TextInput`.
  - `EventList.tsx` – rows: title, type label, local date/time, city, `distanceKm` ("12,3 km"). Plus "Mehr laden" when `nextCursor`, loading/empty/error states with "Erneut versuchen".
  - `SearchScreen.tsx` – composes the hook, start position hint ("Standort nicht verfügbar – es wird Konstanz angezeigt."), FilterBar, and `useWindowDimensions`: below 768 px a "Karte"/"Liste" toggle, otherwise side by side. `onOpen` does `router.push('/events/' + id)`.
- **`app/index.tsx`** – keeps the existing `SignInArea` (account, sign-out, admin, mock role buttons) as a compact header and renders `SearchScreen` below. `HealthStatus` moves into the header as a small line, or is dropped from the start screen (decided by the implementer, not covered by an AC).
- Jest runs with the jest-expo default (native) platform, so `Map.tsx` (the placeholder) resolves in tests and leaflet is never loaded in Jest. `Map.web.tsx` is covered by `typecheck` and the web export.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| API Lambda role (existing, unchanged) | `dynamodb:Query` (already granted with Get/Put/Update/Delete) | `<table arn>`, `<table arn>/index/*` |

- The route has no authorizer (public read, CONVENTIONS §2). The handler ignores claims.
- All query parameters are validated before any DynamoDB call. The fan-out is capped (≤ 64 cells, ≤ 200 items read per cell) to protect read cost from crafted requests. The HTTP API default throttling applies.
- Public DTO with an explicit field copy: no `organizerId`, `status`, `deletedAt` or key attributes.
- CORS: `GET` from the CloudFront origin and `localhost:8081` already allowed (014). No credentials are needed.
- Frontend: `searchEvents` never sends a token. No map API key. The OSM attribution is shown.

## Observability
- **Logs:** the existing per-request JSON line (`requestId`, `route` = `GET /events`, `status`, `latencyMs`, `userId` empty) plus `resultCount`. No query parameters or location. Retention from 010.
- **Metrics:** built-in Lambda duration/errors and HTTP API latency/5xx (010). The fan-out latency is measured in 012.
- **Alarms:** none new. The 010 Lambda error and API 5xx alarms cover this route.

## Test strategy
Backend: `cd backend && gofmt -l . && go vet ./... && go test ./...`. Frontend: `cd frontend && npm run typecheck && npm test`. Build: `cd frontend && npx expo export --platform web && npm run check:build && npm run check:secrets`.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | handler test: `GET /events` without context header, with a creator request-context and with a garbage header → 200, identical body (`backend/internal/event/search_handler_test.go`) | `go test ./internal/event/` |
| AC-2 | service test: seed events at 10/24/30 km (and one exactly at 25 km), default and `radiusKm=50` (`search_test.go`); `geo_test.go` haversine | `go test ./internal/...` |
| AC-3 | service test with the fixed clock: past event excluded without `from` (`search_test.go`) | `go test ./internal/event/` |
| AC-4 | table test: `from`/`to` bounds inclusive, event exactly at `to` included (`~` suffix), past explicit `from` allowed (`search_test.go`) | same |
| AC-5 | table test: single type, comma list, empty `type` (`search_test.go`) | same |
| AC-6 | table test: `city=konstanz` / `KONSTANZ ` matches `Konstanz`, `konst` doesn't, city outside circle not returned (`search_test.go`) | same |
| AC-7 | combined filter case (`search_test.go`) | same |
| AC-8 | handler test decodes into `map[string]any`: sort order incl. tie on `startsAt` by id, keys exactly the allowed set, `distanceKm` 1 decimal, no `organizerId`/`status`/`PK`/`GSI1PK` (`search_handler_test.go`) | same |
| AC-9 | create → admin soft delete (009 service) and create → owner delete, then search → absent (`search_test.go`) | same |
| AC-10 | service test: center near a cell border, event in the neighbouring cell within radius → returned; `geo_test.go` cover contains every circle-edge cell | same |
| AC-11 | service test: 7 matching events over several cells, `limit=2`, follow cursors → each id exactly once, ordered, last `nextCursor` null; cursor with changed params → 400; truncated-cell case with a small read cap injected (`search_test.go`, `search_cursor_test.go`) | same |
| AC-12 | table test over every invalid parameter → 400 `VALIDATION_ERROR` naming the param, and the recording store saw 0 calls (`search_params_test.go`, `search_handler_test.go`) | same |
| AC-13 | recording store: one `Query` per cell for a normal search, all on `GSI1` with `SortBetween`; a near-pole 50 km search → 400 with 0 calls; read cap honoured (`search_test.go`) | same |
| AC-14 | recording store asserts only `Query` (no Scan/GetItem); log capture via the logging middleware: `userId` empty, no `lat`/`lng`/`city` in the line (`search_handler_test.go`) | same |
| AC-15 | quality gate | `cd backend && gofmt -l . && go vet ./... && go test ./...` |
| AC-16 | client test: `searchEvents` builds the query string (`type=party,club`), sends no `Authorization` even with a token provider set; mock mode filters and returns the public shape without `organizerId`/`status` (`src/api/client.test.ts`, `src/api/mocks/searchEvents.test.ts`) | `npm test` |
| AC-17 | hook/screen test with mocked `navigator.geolocation`: success → center = position; deny, missing and timeout (fake timers 5 s) → fallback + hint; first call has radius 25 and `from` = start of today (`src/features/map/__tests__/useStartPosition.test.ts`, `SearchScreen.test.tsx`) | `npm test` |
| AC-18 | `npm run typecheck` (Map.web.tsx), web export succeeds; manual check in the browser: markers, circle, attribution visible (screenshot for README) | `npx expo export --platform web` |
| AC-19 | screen test: the placeholder map mock calls `onSearchHere(newCenter)` → `searchEvents` called with the new lat/lng and the same filters (`SearchScreen.test.tsx`) | `npm test` |
| AC-20 | `EventList.test.tsx`: row content (German type label, local time, "12,3 km"), "Mehr laden" visible only with `nextCursor`, appends page 2 | `npm test` |
| AC-21 | `FilterBar.test.tsx` + `SearchScreen.test.tsx`: every filter change triggers a new first-page search with the combined params; `dateRange.test.ts` for presets (incl. weekend logic with a fixed `now`) | `npm test` |
| AC-22 | `SearchScreen.test.tsx` with mocked `useWindowDimensions` 375 vs 1024: toggle present / both visible | `npm test` |
| AC-23 | `EventList.test.tsx` / `SearchScreen.test.tsx`: press item → `router.push('/events/<id>')` (expo-router mocked) | `npm test` |
| AC-24 | `SearchScreen.test.tsx`: pending promise → loading indicator; empty → "Keine Veranstaltungen gefunden"; rejected → error + "Erneut versuchen" retries | `npm test` |
| AC-25 | `__tests__/index.test.tsx`: renders without a user, search runs, sign-in/account links present | `npm test` |
| AC-26 | `Map.test.tsx`: native placeholder renders; list still shown in `SearchScreen` test (Jest = native platform, no leaflet module loaded) | `npm test` |
| AC-27 | quality gate + build checks | `npm run typecheck && npm test && npx expo export --platform web && npm run check:build && npm run check:secrets` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Cell cover misses a cell at the edge (AC-10 bug, events silently missing) | med | high | Grid walk from the SW cell to the NE cell over the full bbox; property test sampling circle-edge points; antimeridian/pole tests |
| Keyset cursor deviates from ADR-004 text | high (by design) | low | Amend ADR-004 (one line + changelog), same PR as the docs task |
| Filter-in-Lambda reads many non-matching items in dense cells (type/city filters) | low (student data) | med | Read cap 200 per cell, truncation keeps correctness; measure in 012 |
| react-leaflet 5 / Leaflet CSS with Expo SDK 58 Metro web build | med | med | Early spike task: install, render one map, `expo export`; fallback: `<link>` to the CSS from unpkg in `+html.tsx` |
| Leaflet default marker icons need image assets (and the repo's no-images rule) | high if markers used | low | Use `CircleMarker`/`Circle` only, no icon images |
| `navigator.geolocation` blocked on non-HTTPS / localhost quirks | low | low | Fallback center + hint (AC-17); CloudFront serves HTTPS |
| ADR-003 still `proposed` | high | low | Team confirms in the sync before the map task; no alternative is planned |
| Clock skew between pages with default `from` | low | low | Defaulted `from` left out of the cursor hash; keyset lower bound makes `from` irrelevant after page 1 |

## ADRs needed
- [ ] No new ADR. **ADR-004 amendment**: cursor = keyset on the last returned `GSI1SK` + parameter hash (instead of per-cell `LastEvaluatedKey`); read cap per cell. Edit `spec/decisions/ADR-004-geo-query-strategy.md` (scribe).
- [ ] **ADR-003** → `accepted` once the team confirms (Leaflet + OSM, unchanged), and update `spec/decisions/README.md` + ARCHITECTURE line 294.
- [ ] **CONVENTIONS** (docs, not an ADR): §2 `type` accepts a comma-separated list, `distanceKm` in search items, public responses without `organizerId`/`status`; §3 AP-1 upper bound `<to>~`; changelog line.
