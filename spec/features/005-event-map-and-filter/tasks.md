---
id: 005
plan: ./plan.md
---

# 005 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

Order and parallelism:
- **Wave 1 (parallel, disjoint files):**
  - Backend: T-1 (`backend/internal/platform/geo/*`), T-2 (`backend/internal/event/search_params*.go`), T-3 (`backend/internal/event/search_cursor*.go`).
  - Frontend: T-6 (`frontend/package.json` + lockfile, spike), T-7 (`frontend/src/api/*`), T-8 (`frontend/src/features/map/{constants,eventTypes,dateRange,useStartPosition}*`).
  - Docs: T-14 (`spec/decisions/ADR-004*`, `spec/CONVENTIONS.md`).
  - T-2 and T-3 are in the same Go package, so they compile together. Each must keep `go test ./internal/event/` green on its own (no shared new symbols except `searchParams`, which T-2 defines; T-3 uses only its own hash input struct or waits for T-2 if needed).
- **Wave 2:** T-4 (needs T-1, T-2, T-3), then T-5 (needs T-4). Frontend in parallel: T-9 (needs T-7, T-8), T-10 (needs T-6, T-8), T-11 (needs T-7, T-8). T-9, T-10 and T-11 have disjoint files.
- **Wave 3:** T-12 (needs T-9, T-10, T-11), then T-13 (frontend build gate + manual map check).
- **Team / human:** T-15 ADR-003 `accepted` (decision in the weekly sync, before T-10 is merged).
- **Deferred:** a smoke test of `GET /events` against a deployed stage runs in the M2 smoke-test session (ROADMAP, decided 2026-11-27). It does not block T-V1…T-V3.

Gates:
- Backend: `cd backend && gofmt -l . && go vet ./... && go test ./...` (`gofmt -l` prints nothing).
- Frontend: `cd frontend && npm run typecheck && npm test`.
- Build (T-6, T-13): `cd frontend && npx expo export --platform web && npm run check:build && npm run check:secrets`.
- **Never commit images** (CLAUDE.md §7). No marker icon assets. Use `CircleMarker`/`Circle` only.

## Backend

- [x] **T-1** Geo helpers in `backend/internal/platform/geo/geo.go`.
  - Add `CoverCells(lat, lng, radiusKm float64, precision int) []string`: bbox `lat ± r/111.32`, `lng ± r/(111.32·cos(lat))`, latitude clamped to [-90, 90]. Grid walk from the cell containing the SW corner to the NE corner, stepping by the cell size of the precision (precision 4: 0.17578125° lat, 0.3515625° lng). `Encode` the center of each cell. Deduplicate and sort.
  - Antimeridian: when the bbox crosses ±180, split into two longitude ranges and wrap.
  - Add `HaversineKm(lat1, lng1, lat2, lng2 float64) float64` (R = 6371.0088).
  - Update the package comment.
  - Table-driven tests in `geo_test.go`:
    - Konstanz at 25 km gives 6–12 cells, 50 km gives ≤ 40.
    - For centers at 47.66/9.17, at 0/0 and at a point right next to a cell border: sample points on the circle (every 10°, with a small inward epsilon) and check that each `Encode` is in the cover.
    - Antimeridian case (lng 179.9, 25 km) contains cells on both sides.
    - A near-pole case (lat 85, 50 km) returns > 64 cells, which the caller rejects.
    - Haversine: Konstanz to Friedrichshafen ≈ 23 km (±0.5), same point = 0.
  - Existing geo tests stay green.
  - area: backend
  - covers: AC-2, AC-10, AC-13
  - agent: implementer
  - files: backend/internal/platform/geo/geo.go, backend/internal/platform/geo/geo_test.go
- [x] **T-2** Search parameter parsing: `backend/internal/event/search_params.go`.
  - Define `type searchParams struct { lat, lng, radiusKm float64; from, to string /* TimeLayout, to "" = open */; fromExplicit bool; types []string /* sorted, deduped */; city string /* trimmed, lowercased */; limit int; cursor string /* raw */ }`.
  - Define `parseSearchParams(q url.Values, now time.Time) (searchParams, *apierr.Error)`. Check the rules in this order: `lat` (required, float, −90..90), `lng` (required, −180..180), `radiusKm` (default 25, `0 < r <= 50`), `from` (RFC3339 → UTC → `TimeLayout`, default `now` formatted), `to` (same, optional), `from <= to`, `type` (comma split, trim, drop empties, each in the enum), `city` (≤ 100 chars after trim), `limit` (default 20, 1–100).
  - Messages are `apierr.Validation("<param>: <reason>")`. NaN/Inf count as invalid.
  - Table-driven `search_params_test.go`: every valid default, every invalid case naming the right param, and normalization (`2027-01-01T10:00:00+01:00` → `2027-01-01T09:00:00Z`; `type=club, party,club` → `[club party]`; `city= Konstanz ` → `konstanz`).
  - area: backend
  - covers: AC-3, AC-4, AC-5, AC-6, AC-12
  - agent: implementer
  - files: backend/internal/event/search_params.go, backend/internal/event/search_params_test.go
- [x] **T-3** Search cursor: `backend/internal/event/search_cursor.go`.
  - `searchHash(lat, lng, radiusKm float64, from string, fromExplicit bool, to string, types []string, city string) string` returns the first 16 hex chars of `sha256` over the `|`-joined normalized values. Floats use `strconv.FormatFloat(v,'f',-1,64)`. `from` is included only if explicit.
  - `encodeSearchCursor(lastSK, hash string) string` returns `base64.RawURLEncoding` of `{"k":…,"h":…}`.
  - `decodeSearchCursor(cursor, hash string) (lastSK string, err *apierr.Error)` rejects bad base64/JSON, extra or missing keys, a `k` that does not match `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z#[0-9A-HJKMNP-TV-Z]{26}$`, and `h != hash`. Each rejection returns `apierr.Validation("cursor: invalid")`.
  - Table test `search_cursor_test.go`: round trip, every rejection case, defaulted `from` not in the hash (two different nows give the same hash), changed `city`/`type` order-independence (types are pre-sorted by the caller), changed radius → different hash.
  - The organizer cursor in `cursor.go` stays unchanged.
  - area: backend
  - covers: AC-11, AC-12
  - agent: implementer
  - files: backend/internal/event/search_cursor.go, backend/internal/event/search_cursor_test.go
- [x] **T-4** Search service + public DTO (needs T-1, T-2, T-3).
  - `public.go`: `PublicEvent` with exactly the AC-8 fields + `DistanceKm`, plus `toPublic(e Event, distKm float64) PublicEvent`. Fields are copied explicitly, nil slices become `[]`, distance is rounded to 1 decimal.
  - `search.go`: `(*Service).Search(ctx, p searchParams) ([]PublicEvent, *string, error)` exactly per plan.md "search.go":
    - Cover cells; more than 64 gives `apierr.Validation("radiusKm: search area too large")` with no query sent.
    - `lo` = `from` or `lastSK+" "`; `hi` = `(to or "9999-12-31T23:59:59Z")+"~"`.
    - Parallel per-cell `Query{Index:"GSI1", Key{PKName:"GSI1PK", PKValue:"GEO#"+cell, SKName:"GSI1SK", Sort: SortBetween lo..hi}, ScanForward:true, Limit:100}` with a page loop.
    - In-Lambda filters: haversine ≤ radius inclusive, type set, city `EqualFold`.
    - Per-cell stop at `limit+1` matches, at the end of the cell, or at the read cap.
    - Merge, sort by `GSI1SK`, trim to min truncated frontier, then take `limit`.
    - `nextCursor` rules from the plan. The first error cancels the other cell queries.
  - The read cap (default 200) is a `Service` field, so tests can set it small.
  - Tests in `search_test.go`, using the memory store + fixed clock and seeding via `Service.Create`/`toItem` with a controlled clock:
    - AC-2: radius 10/24/25/30 km, default and 50.
    - AC-3: past hidden.
    - AC-4: from/to inclusive incl. exactly at `to`; past explicit `from`.
    - AC-5: types.
    - AC-6: city equality, not substring, not outside circle.
    - AC-7: combined filters.
    - AC-8: order incl. same `startsAt` tie by id.
    - AC-9: admin soft delete via `AdminDelete` and owner delete via `Delete`, then absent.
    - AC-10: neighbour-cell event.
    - AC-11: 7 events over ≥ 3 cells with `limit=2`, follow cursors, each id once in order, last `next == nil`. Plus read cap 3 with dense data still exactly-once.
    - AC-13: a recording store sees exactly one `Query` per cell (small data), all `Index=="GSI1"` with `SortBetween`. A 50 km search at lat 85 → error and 0 calls.
  - area: backend
  - covers: AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-11, AC-13
  - agent: implementer
  - files: backend/internal/event/public.go, backend/internal/event/search.go, backend/internal/event/search_test.go
- [x] **T-5** Handler `GET /events` (needs T-4).
  - In `handler.go`, register `mux.HandleFunc("GET /events", h.search)`.
  - `h.search`: no claims or role check. It calls `parseSearchParams(r.URL.Query(), h.svc.now())`, decodes the cursor against `searchHash(...)`, then `svc.Search`, then `writeJSON(200, searchResponse{Items []PublicEvent "items", NextCursor *string "nextCursor"})` with `items` never `null`. It sets `logging.SetField(ctx, "resultCount", n)`. Errors go through the existing `writeErr`.
  - No change to `cmd/api/main.go` unless needed.
  - Tests in `search_handler_test.go`, reusing the `newEnv`/recording-store helpers from `handler_test.go`:
    - AC-1: no context header, a creator request-context header and a garbage header give the same 200 body.
    - AC-8: decode to `map[string]any`, key set exactly the allowed set + `distanceKm`, no `organizerId`/`status`/`PK`/`GSI1PK`.
    - AC-11: cursor round trip via HTTP; changed params with an old cursor → 400.
    - AC-12: a table of invalid query strings → 400 `VALIDATION_ERROR` naming the param, recording store 0 calls.
    - AC-14: only `Query` calls. The logging middleware wraps the mux with a captured slog handler, and the line has `route == "GET /events"`, `userId == ""`, and does not contain `lat`, `lng`, `city` or the query string.
  - Run the full backend gate.
  - area: backend
  - covers: AC-1, AC-8, AC-11, AC-12, AC-14, AC-15
  - agent: implementer
  - files: backend/internal/event/handler.go, backend/internal/event/search_handler_test.go

## Frontend

- [x] **T-6** Map dependencies + build spike. _(Done: leaflet 1.9.4, react-leaflet 5.0.0, @types/leaflet 1.9.23; Metro CSS import works. `check:secrets` failed on the pre-existing 007 mock `upload.json` (`AKIAMOCK…`), fixed in T-7.)_
  - `cd frontend && npm install leaflet react-leaflet@^5 && npm install -D @types/leaflet`.
  - Verify that a throwaway `import 'leaflet/dist/leaflet.css'` + `MapContainer` in a `.web.tsx` file bundles with `npx expo export --platform web` (Expo SDK 58 Metro). Do not commit the throwaway file.
  - If CSS import fails, document the fallback (CSS `<link>` in `app/+html.tsx`) in the task report.
  - `npm run typecheck && npm test` stay green. `npm run check:build && npm run check:secrets` pass.
  - Report exact installed versions.
  - area: frontend
  - covers: AC-18, AC-27
  - agent: implementer
  - files: frontend/package.json, frontend/package-lock.json
- [x] **T-7** API types, client options, search mock.
  - `types.ts`: `EventType`, `Address`, `GeoPoint`, `Money`, `Price`, `MenuItem`, `PublicEvent`, `EventSearchParams`, `Page<T>` (plan.md).
  - `client.ts`: `request<T>(method, path, opts?: { auth?: boolean; query?: Record<string, string | undefined> })`. `auth:false` never sets `Authorization`. The query is URL-encoded and undefined values are skipped. The mock map handlers receive the query.
  - Add `searchEvents(p): Promise<Page<PublicEvent>>` (`types` joined into `type=a,b`).
  - Reshape `mocks/events.json` to the public shape: no `organizerId`/`status`, 6–10 Bodensee events covering all 6 types, one past, one > 25 km from Konstanz.
  - New `mocks/searchEvents.ts`: filter (haversine radius default 25, `from` default now, `to`, types, city case-insensitive equality), sort `startsAt`, `id`, add `distanceKm` (1 decimal), index cursor paging.
  - Tests:
    - `client.test.ts`: query string; no `Authorization` header with a token provider set; existing routes unchanged.
    - `mocks/searchEvents.test.ts`: filters, public shape, paging.
  - area: frontend
  - covers: AC-16
  - agent: implementer
  - files: frontend/src/api/types.ts, frontend/src/api/client.ts, frontend/src/api/client.test.ts, frontend/src/api/mocks/events.json, frontend/src/api/mocks/searchEvents.ts, frontend/src/api/mocks/searchEvents.test.ts
- [x] **T-8** Map helpers (pure + geolocation hook).
  - `constants.ts`: `FALLBACK_CENTER`, `RADIUS_OPTIONS`, `DEFAULT_RADIUS`, `GEO_TIMEOUT_MS`, `WIDE_BREAKPOINT`.
  - `eventTypes.ts`: German labels + ordered list.
  - `dateRange.ts`: `presetRange('today' | 'weekend' | 'upcoming', now)` → `{ from, to? }` in UTC ISO from local boundaries per plan.md; `startOfTodayIso(now)`; `formatLocalDateTime(iso)` (de-DE); `formatDistance(km)` ("12,3 km").
  - `useStartPosition.ts`: `navigator.geolocation.getCurrentPosition` raced against `GEO_TIMEOUT_MS`. It returns `{ status: 'pending' | 'ready', center, source: 'geo' | 'fallback' }`, and falls back when geolocation is missing, denied, errors or times out.
  - Tests in `src/features/map/__tests__/`:
    - `dateRange.test.ts` with fixed dates: weekday, Saturday, Sunday, DST boundary.
    - `useStartPosition.test.ts` with mocked `navigator.geolocation` + fake timers: success, deny, missing, 5 s timeout.
  - area: frontend
  - covers: AC-17, AC-20, AC-21
  - agent: implementer
  - files: frontend/src/features/map/constants.ts, frontend/src/features/map/eventTypes.ts, frontend/src/features/map/dateRange.ts, frontend/src/features/map/useStartPosition.ts, frontend/src/features/map/__tests__/dateRange.test.ts, frontend/src/features/map/__tests__/useStartPosition.test.ts
- [x] **T-9** Search state hook (needs T-7, T-8).
  - `useEventSearch.ts`: state `{ center, radiusKm, range, types, city, items, nextCursor, status }`.
  - Setters for center and each filter reset to page 1 and search.
  - `loadMore()` appends the next page. `retry()` repeats the last search.
  - Stale responses are ignored via a request counter. City input is debounced by 400 ms.
  - Initial search: the start position center, radius 25, `from = startOfTodayIso(now)`.
  - Test `__tests__/useEventSearch.test.ts` with a mocked `searchEvents` + fake timers: initial params, filter change → new first-page call with combined params, loadMore appends, stale response ignored, error → status `error`, retry.
  - area: frontend
  - covers: AC-17, AC-19, AC-20, AC-21, AC-24
  - agent: implementer
  - files: frontend/src/features/map/useEventSearch.ts, frontend/src/features/map/__tests__/useEventSearch.test.ts
- [x] **T-10** Map components (needs T-6, T-8).
  - `Map.types.ts`: `MapProps`.
  - `Map.web.tsx`: react-leaflet `MapContainer`, `TileLayer` with `getConfig().mapTileUrl` and attribution `© OpenStreetMap contributors`, `Circle` for the radius, `CircleMarker` + `Popup` (title, local date, "Details" → `onOpen(id)`). Track `moveend` and show a "Hier suchen" button after a move → `onSearchHere(center)`. Recenter when the `center` prop changes. `import 'leaflet/dist/leaflet.css'` goes here only.
  - `Map.tsx`: native placeholder "Karte ist nur in der Web-Version verfügbar", no leaflet import.
  - Test `__tests__/Map.test.tsx` (Jest = native platform): placeholder renders, and leaflet is not required (`jest.mock('leaflet', () => { throw new Error('leaflet loaded') })`).
  - `npm run typecheck` covers `Map.web.tsx`.
  - area: frontend
  - covers: AC-18, AC-19, AC-23, AC-26
  - agent: implementer
  - files: frontend/src/features/map/Map.types.ts, frontend/src/features/map/Map.web.tsx, frontend/src/features/map/Map.tsx, frontend/src/features/map/__tests__/Map.test.tsx
- [x] **T-11** Filter bar + event list (needs T-7, T-8).
  - `FilterBar.tsx`:
    - Radius chips 5/10/25/50.
    - Date preset chips "Heute", "Dieses Wochenende", "Alle kommenden" + "Zeitraum" with from/to `TextInput` (`YYYY-MM-DD`, UX validation message).
    - Multi-select type chips (German labels), city `TextInput`.
    - Controlled props + `onChange` callbacks.
  - `EventList.tsx`:
    - Rows show title, type label, local date/time, city, `formatDistance`. Pressing a row → `onOpen(id)`.
    - "Mehr laden" only when `hasMore`.
    - States: loading indicator, "Keine Veranstaltungen gefunden", error + "Erneut versuchen".
    - Accessible roles/labels.
  - Tests in `__tests__/FilterBar.test.tsx` and `__tests__/EventList.test.tsx`: each control calls the right callback with the right value; row content; "Mehr laden" visibility; press → `onOpen`; the three states.
  - area: frontend
  - covers: AC-20, AC-21, AC-23, AC-24
  - agent: implementer
  - files: frontend/src/features/map/FilterBar.tsx, frontend/src/features/map/EventList.tsx, frontend/src/features/map/__tests__/FilterBar.test.tsx, frontend/src/features/map/__tests__/EventList.test.tsx
- [x] **T-12** Search screen + start route (needs T-9, T-10, T-11).
  - `SearchScreen.tsx`:
    - Composes `useStartPosition` + `useEventSearch` + `FilterBar` + `Map` + `EventList`.
    - Location hint "Standort nicht verfügbar – es wird Konstanz angezeigt." when `source === 'fallback'`.
    - `useWindowDimensions`: below 768 px a "Karte"/"Liste" toggle, otherwise side by side.
    - `onOpen` → `router.push('/events/' + id)`.
  - `app/index.tsx`: keep `SignInArea` (account, sign-out, admin, mock role buttons) as a compact header, render `SearchScreen` below. `HealthStatus` becomes a small header line or is dropped.
  - Tests:
    - `__tests__/SearchScreen.test.tsx` with mocked `searchEvents`, `navigator.geolocation`, expo-router and `useWindowDimensions`:
      - AC-17: fallback hint + first call with radius 25 and start-of-today `from`.
      - AC-19: the placeholder map mock calls `onSearchHere` → new lat/lng, same filters.
      - AC-21: a filter change → new search.
      - AC-22: 375 vs 1024 width.
      - AC-23: press → `router.push`.
      - AC-24: loading/empty/error/retry.
    - `frontend/__tests__/index.test.tsx`: anonymous render, search runs, sign-in/account links present (AC-25).
  - Existing `__tests__/*` stay green.
  - area: frontend
  - covers: AC-17, AC-19, AC-21, AC-22, AC-23, AC-24, AC-25
  - agent: implementer
  - files: frontend/src/features/map/SearchScreen.tsx, frontend/src/features/map/__tests__/SearchScreen.test.tsx, frontend/app/index.tsx, frontend/__tests__/index.test.tsx
- [x] **T-13** Frontend build gate + manual map check (needs T-12). _(Automated part PASSED in the 2026-11-27 review: typecheck, 182 tests, web export, check:build, check:secrets, leaflet only in `*.web.tsx`, no images. Manual browser check (mocks) passed by Tobias Kuder on 2026-11-27: location fallback, markers/circle/attribution, "Hier suchen", list, all filters, details links, phone/desktop layout, header, keyboard focus.)_
  - Run `npm run typecheck && npm test && npx expo export --platform web && npm run check:build && npm run check:secrets`.
  - Grep that `leaflet` is imported only in `*.web.tsx` (AC-18) and that no image files were added (`git status --porcelain | grep -Ei '\.(png|jpe?g|gif|webp|svg|ico)$'` is empty).
  - Manual: `EXPO_PUBLIC_USE_MOCKS=true npx expo start --web`, check markers, radius circle, attribution, "Hier suchen", toggle at phone width. Report the results. Screenshots stay local for the README and are not committed.
  - area: test
  - covers: AC-18, AC-22, AC-27
  - agent: reviewer
  - files: – (read-only)

## Docs

- [x] **T-14** ADR-004 amendment + CONVENTIONS.
  - `ADR-004`: under Decision, change the cursor to "keyset on the last returned `GSI1SK` + hash of the search parameters; per-cell read cap 200 items; upper bound `<to>~`". Add a dated note `2026-11-27, feature 005`. Status stays `accepted`.
  - `CONVENTIONS.md`:
    - §2: `type` accepts a comma-separated list; search items carry `distanceKm`; public responses contain no `organizerId`/`status`.
    - §3 AP-1: `SK BETWEEN <from> AND <to>~`, keyset cursor.
    - Changelog row `2026-11-27 | Feature 005: …`.
  - No other sections changed.
  - area: docs
  - covers: AC-5, AC-8, AC-11
  - agent: scribe
  - files: spec/decisions/ADR-004-geo-query-strategy.md, spec/CONVENTIONS.md
- [ ] **T-15** ADR-003 → `accepted` (**team decision in the weekly sync, the human sets it**). Afterwards, scribe updates `spec/decisions/README.md` row and `spec/architecture/ARCHITECTURE.md` (the line stating ADR-003 is proposed).
  - area: docs
  - covers: AC-18
  - agent: scribe (after the human's confirmation)
  - files: spec/decisions/ADR-003-expo-map-library.md, spec/decisions/README.md, spec/architecture/ARCHITECTURE.md

## Follow-ups from review (2026-11-27)

- [x] **T-16** Web Interface Guidelines fixes from the review.
  - Must-fix:
    - `FilterBar` date inputs: no `inputMode="numeric"` (phones have no "-"), example placeholder `2027-07-17…`, `onSubmitEditing` applies, labels linked via `accessibilityLabelledBy`.
    - `SearchScreen`: keep `FilterBar` mounted when collapsed (hide via style) so custom range state survives.
    - Hardcoded colors (`Map.web.tsx`, `FilterBar.tsx`, `EventList.tsx`) → theme tokens.
  - Nice-to-have:
    - Chip groups get radio/checkbox semantics + group label.
    - City input: `spellCheck={false}`, `enterKeyHint="search"`.
    - Popup "Details" link gets a 44 px target.
    - Karte/Liste toggle grouped.
    - `<main>` landmark on the start screen.
  - area: frontend
  - covers: AC-21, AC-22, AC-23
  - agent: implementer
  - files: frontend/src/features/map/FilterBar.tsx, SearchScreen.tsx, EventList.tsx, Map.web.tsx, theme.ts, related tests, frontend/app/index.tsx
- [x] **T-17** Document the per-cell read cap (worst case 64 × 200 items, typical 6–12 × ≤ 200) in ADR-004 Consequences as an input for 012/013.
  - area: docs
  - covers: AC-13
  - agent: scribe
  - files: spec/decisions/ADR-004-geo-query-strategy.md

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 005`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture, Security, User Experience, Scalability & Load Testing)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe

## AC coverage
| AC | Tasks |
|---|---|
| AC-1 | T-5 |
| AC-2 | T-1, T-4 |
| AC-3 | T-2, T-4 |
| AC-4 | T-2, T-4 |
| AC-5 | T-2, T-4, T-14 |
| AC-6 | T-2, T-4 |
| AC-7 | T-4 |
| AC-8 | T-4, T-5, T-14 |
| AC-9 | T-4 |
| AC-10 | T-1, T-4 |
| AC-11 | T-3, T-4, T-5, T-14 |
| AC-12 | T-2, T-3, T-5 |
| AC-13 | T-1, T-4 |
| AC-14 | T-5 |
| AC-15 | T-5 |
| AC-16 | T-7 |
| AC-17 | T-8, T-9, T-12 |
| AC-18 | T-6, T-10, T-13, T-15 |
| AC-19 | T-9, T-10, T-12 |
| AC-20 | T-8, T-9, T-11 |
| AC-21 | T-8, T-9, T-11, T-12 |
| AC-22 | T-12, T-13 |
| AC-23 | T-10, T-11, T-12 |
| AC-24 | T-9, T-11, T-12 |
| AC-25 | T-12 |
| AC-26 | T-10 |
| AC-27 | T-6, T-13 |
