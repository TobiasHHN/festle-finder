---
id: 006
plan: ./plan.md
---

# 006 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

Order and parallelism:
- **Wave 1 (parallel, disjoint files):**
  - Backend: T-1 (`backend/internal/event/public*.go`) and T-2 (`backend/internal/event/service*.go`). They are in the same Go package but add no shared new symbols. Each keeps `go test ./internal/event/` green on its own.
  - Frontend: T-5 (`frontend/src/config*`, `.env.example`), T-6 (`frontend/src/api/*`) and T-7 (`frontend/src/features/details/{format,imageUrls}*`).
- **Wave 2:** T-3 (needs T-1, T-2). Frontend in parallel: T-8 (needs T-6).
- **Wave 3:** T-9 (needs T-5, T-7, T-8), then T-10 (needs T-9), then T-11 (frontend build gate + manual layout check).
- Backend (T-1…T-3) and frontend (T-5…T-11) never touch the same files and can run fully in parallel.
- **Deferred:** a smoke test of `GET /events/{id}` and a deep link with images against a deployed stage runs in the M2 smoke-test session (ROADMAP, decided 2026-11-27). It does not block T-V1…T-V3.

Gates:
- Backend: `cd backend && gofmt -l . && go vet ./... && go test ./...` (`gofmt -l` prints nothing).
- Frontend: `cd frontend && npm run typecheck && npm test`.
- Build (T-11): `cd frontend && npx expo export --platform web && npm run check:build && npm run check:secrets`.
- **Never commit images** (CLAUDE.md §7). No placeholder image files, also not for mocks (plan: mock mode shows no image section).

## Backend

- [x] **T-1** Public details DTO in `backend/internal/event/public.go`.
  - Add `PublicEventDetails` with the spec AC-2 fields (`id`, `title`, `description,omitempty`, `type`, `startsAt`, `endsAt,omitempty`, `address`, `location`, `prices`, `menu`, `imageKeys`, `createdAt`, `updatedAt`).
  - Add `toPublicDetails(e Event) PublicEventDetails`: explicit field copy, nil `prices`/`menu`/`imageKeys` → `[]`.
  - Refactor `PublicEvent` to `struct { PublicEventDetails; DistanceKm float64 \`json:"distanceKm"\` }`. `toPublic` calls `toPublicDetails` and rounds the distance as before.
  - Test `public_test.go`: the JSON of `toPublicDetails` has exactly the AC-2 key set (no `organizerId`, `status`, `deletedAt`, `deletedBy`, `distanceKm`, `PK`/`SK`/`GSI*`), with empty lists as `[]` and `description`/`endsAt` omitted when empty. The JSON of `toPublic` still has the same key set plus `distanceKm`.
  - Done: all existing 005 search tests pass **unchanged** (refactor guard), new tests green.
  - area: backend
  - covers: AC-2
  - agent: implementer
  - files: `backend/internal/event/public.go`, `backend/internal/event/public_test.go` (new)
- [x] **T-2** `Service.GetPublic` in `backend/internal/event/service.go`.
  - `func (s *Service) GetPublic(ctx context.Context, id string) (Event, error)`: one `store.GetItem(ctx, eventPK(id), skMeta)`. `ddb.ErrNotFound` → `ErrNotFound`. `Status != StatusPublished` → `ErrNotFound`. No owner check, no time filter.
  - Tests in `service_test.go` (in-memory store): published → event; missing → `ErrNotFound`; soft-deleted via `SoftDelete` → `ErrNotFound`; owner-deleted via `Delete` → `ErrNotFound`; past `startsAt` (injected clock) → event; a counting store wrapper sees exactly 1 `GetItem` with `EVENT#<id>`/`META` and no `Query`/`Scan`.
  - area: backend
  - covers: AC-3, AC-4, AC-5, AC-7
  - agent: implementer
  - files: `backend/internal/event/service.go`, `backend/internal/event/service_test.go`
- [x] **T-3** Handler `GET /events/{id}` + routing (needs T-1, T-2).
  - New `backend/internal/event/details.go` with `func (h handler) get(w, r)`:
    1. `ulid.ParseStrict(r.PathValue("id"))`. If it fails → `400 VALIDATION_ERROR` "id: invalid event id".
    2. `logging.SetField(ctx, "eventId", id)`. Claims are not read.
    3. `svc.GetPublic` → `writeErr` or `writeJSON(200, toPublicDetails(e))`.
  - `handler.go` `Register`: add `mux.HandleFunc("GET /events/{id}", h.get)` and update the doc comment.
  - Tests in `details_test.go` (table-driven, in-memory store):
    - no claims / creator claims / admin claims → identical `200` body (AC-1)
    - body key set (AC-2)
    - unknown valid ULID → `404 EVENT_NOT_FOUND` (AC-3)
    - soft-deleted and owner-deleted → 404 with the same body (AC-4)
    - past event → 200 (AC-5)
    - invalid ids (`abc`, 25/27 chars, `I`/`L`/`O`/`U`) → 400 with 0 store calls (AC-6)
    - log line has `eventId` and an empty `userId` (AC-7, pattern from the 009 tests)
  - `backend/cmd/api/main_test.go` `TestEventRoutesAuthAndFallback`: replace the 405 assertion. `GET /events/abc` → 400 `VALIDATION_ERROR`; `GET /events/<valid ULID>` → 404 `EVENT_NOT_FOUND`; `PUT /events/abc` without claims stays 401. Existing `GET /events` search router tests stay green (AC-8).
  - Done: backend gate clean.
  - area: backend
  - covers: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9
  - agent: implementer
  - files: `backend/internal/event/details.go` (new), `backend/internal/event/details_test.go` (new), `backend/internal/event/handler.go`, `backend/cmd/api/main_test.go`
- [x] **T-4** Backend review (read-only, after T-3).
  - Run the backend gate. Check AC-1…AC-9 against the tests. Check that no stored field leaks (explicit copy only), that no store call happens before ID validation, and that the 005 JSON shape is unchanged.
  - area: test
  - covers: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9
  - agent: reviewer
  - files: – (read-only)

## Frontend

- [x] **T-5** Config `EXPO_PUBLIC_CLOUDFRONT_DOMAIN`.
  - `src/config.ts`: `AppConfig.cloudfrontDomain: string | null`. `parseConfig` gets `cloudfrontDomain?: string`: trim, strip a leading `https://`/`http://` and trailing `/`, empty → `null`. Never throws, in either mode. `getConfig` reads `process.env.EXPO_PUBLIC_CLOUDFRONT_DOMAIN` literally (static member access).
  - `.env.example`: a documented entry (host only, no scheme, placeholder `dxxxxxxxxxxxx.cloudfront.net`, value from `terraform output cloudfront_domain_name`, optional, without it no images are shown).
  - Tests (extend the existing config test): `d1.cloudfront.net`, `https://d1.cloudfront.net/`, `  ` and unset → `d1.cloudfront.net` / `null`. Existing config tests stay green. Every object that builds `AppConfig` in tests compiles (typecheck).
  - area: frontend
  - covers: AC-11
  - agent: implementer
  - files: `frontend/src/config.ts`, `frontend/.env.example`, existing config test file (e.g. `frontend/src/__tests__/config.test.ts`; locate it)
- [x] **T-6** API type, `getEvent(id)` and mock.
  - `src/api/types.ts`: `export type EventDetails = Omit<PublicEvent, 'distanceKm'>`.
  - `src/api/mocks/getEvent.ts`: `getEventMock(id)` looks up the id in `mocks/events.json` and returns it without `distanceKm`. An unknown id throws `new ApiError(404, 'EVENT_NOT_FOUND', 'event not found')`. Watch for the circular import `client.ts` ↔ mock: if needed, move `ApiError` into `src/api/errors.ts` and re-export it from `client.ts` so the existing imports keep working.
  - `src/api/client.ts`:
    - `getEvent(id)` → `request<EventDetails>('GET', \`/events/${encodeURIComponent(id)}\`, { auth: false })`.
    - Mock dispatch: before the exact-path lookup, match `^/events/([^/]+)$` → `getEventMock(decodeURIComponent(id))`. The exact `/events` search mock keeps working.
  - Tests:
    - fetch mock: URL `<apiUrl>/events/<id>`, no `Authorization` header even with a token provider set
    - a 404 error body → `ApiError` with code `EVENT_NOT_FOUND`
    - mock mode: a known id → details shape without `distanceKm`, an unknown id → 404 `ApiError`
    - `searchEvents` in mock mode still works
  - area: frontend
  - covers: AC-10
  - agent: implementer
  - files: `frontend/src/api/types.ts`, `frontend/src/api/client.ts`, `frontend/src/api/mocks/getEvent.ts` (new), `frontend/src/api/mocks/getEvent.test.ts` (new), existing client test file (locate it), optionally `frontend/src/api/errors.ts`
- [x] **T-7** Details helpers (pure functions).
  - `src/features/details/format.ts`:
    - `formatMoney({ amount, currency })`: `Intl.NumberFormat('de-DE', { style: 'currency', currency })` on `amount / 100`, so `1050 EUR` → `10,50 €`. Compare with normalised spaces, because Intl uses U+00A0.
    - `formatAddress(address)`: returns `[street, \`${zip} ${city}\`, country]`.
  - `src/features/details/imageUrls.ts`:
    - `imageUrl(domain, key)` → `https://${domain}/${key}`. Strip a leading `/` from the key, never add `images/`.
    - `imageUrls(domain | null, keys)` → `[]` for a `null` domain, otherwise the URLs in order.
  - Tests: `src/features/details/__tests__/format.test.ts` and `imageUrls.test.ts`.
  - area: frontend
  - covers: AC-11, AC-13
  - agent: implementer
  - files: `frontend/src/features/details/format.ts`, `frontend/src/features/details/imageUrls.ts`, `frontend/src/features/details/__tests__/format.test.ts`, `frontend/src/features/details/__tests__/imageUrls.test.ts` (all new)
- [x] **T-8** Hook `useEventDetails(id)` (needs T-6).
  - `src/features/details/useEventDetails.ts`:
    - State: `{ status: 'loading' } | { status: 'ready', event } | { status: 'notFound' } | { status: 'error', message }`, plus `retry()`.
    - `ApiError` with status 404 or 400 → `notFound`. Any other error → `error`.
    - A changed `id` or an unmount ignores late responses.
  - Test `__tests__/useEventDetails.test.ts` with a mocked `getEvent`:
    - loading → ready
    - 404 → notFound, 400 → notFound
    - 500 / network → error, then `retry()` calls `getEvent` again → ready
    - an id change ignores the stale response
  - area: frontend
  - covers: AC-16
  - agent: implementer
  - files: `frontend/src/features/details/useEventDetails.ts`, `frontend/src/features/details/__tests__/useEventDetails.test.ts` (new)
- [x] **T-9** `EventDetailsScreen` (needs T-5, T-7, T-8).
  - `src/features/details/EventDetailsScreen.tsx`, props `{ id: string }`. It uses `useEventDetails` and `getConfig().cloudfrontDomain`. Rendering order:
    1. "Zurück zur Übersicht" `Link href="/"`
    2. Title and German type label (`eventTypeLabel` from `features/map/eventTypes.ts`)
    3. Start, and end only when `endsAt` is set (`formatLocalDateTime` from `features/map/dateRange.ts`)
    4. Address lines
    5. Description (line breaks kept)
    6. Images: first image as a 16:9 hero above the header; images 2..n in a "Bilder" 2-column 4:3 grid. Labels "Bild i von n – <title>". No domain or no keys → neither hero nor gallery.
    7. "Preise" rows (label and `formatMoney`), hidden when empty
    8. "Speisekarte" rows (name and optional `formatMoney`), hidden when empty
  - States:
    - loading indicator
    - notFound: "Veranstaltung nicht gefunden" and the back link
    - error: an error text and an "Erneut versuchen" button that calls `retry()`
  - Layout: single column, `maxWidth` 720, centred, colours and typography from `features/map/theme.ts`. Everything works without a session.
  - Tests in `__tests__/EventDetailsScreen.test.tsx` (mocked `getEvent`, config via env + `resetConfigForTests`):
    - AC-12 content, end date absent when `endsAt` is unset
    - AC-13 `10,50 €` rows, menu item without a price, empty sections absent
    - AC-14 3 keys + domain → 3 images in order with correct `uri` and labels; no keys → no image section; keys + no domain → no image section
    - AC-16 the three states and retry
    - AC-17 renders with no token provider / no auth session
  - area: frontend
  - covers: AC-12, AC-13, AC-14, AC-16, AC-17
  - agent: implementer
  - files: `frontend/src/features/details/EventDetailsScreen.tsx`, `frontend/src/features/details/__tests__/EventDetailsScreen.test.tsx` (new)
- [x] **T-10** Route `app/events/[id].tsx` (needs T-9).
  - `useLocalSearchParams<{ id: string }>()` → `<EventDetailsScreen id={id} />`. When the event is loaded, `<Stack.Screen options={{ title: event.title }} />` sets the document title. To do that, pass an `onLoaded`/title callback from the screen, or render `Stack.Screen` inside the screen; pick the simplest. If `document.title` isn't set on web, fall back to a `.web` effect (plan risk).
  - Router test `frontend/__tests__/event-details-route.test.tsx` (`renderRouter` as in `not-found.test.tsx`, mock mode or mocked client):
    - initial URL `/events/<id from mocks/events.json>` renders the title (deep link)
    - back link `href="/"`
    - unknown id → "Veranstaltung nicht gefunden"
    - screen title option = event title
  - The existing 005 tests that assert `/events/{id}` links stay green.
  - area: frontend
  - covers: AC-15, AC-16
  - agent: implementer
  - files: `frontend/app/events/[id].tsx` (new), `frontend/__tests__/event-details-route.test.tsx` (new)
- [x] **T-12** Follow-up from the Web Interface Guidelines review and T-10 (before T-11).
  - `EventDetailsScreen.tsx`: long unbroken words/URLs in the title, description, row names and address must wrap instead of overflowing (web: `overflowWrap: 'anywhere'` / `wordBreak: 'break-word'`). Add a test with a 200-char unbroken title/description that renders without error (and asserts the wrap style is applied).
  - `event-details-route.test.tsx`: assert `document.title` = event title by forcing `Platform.OS = 'web'` in that test (the current assertion is skipped on the native Jest platform).
  - area: frontend
  - covers: AC-12, AC-15, AC-17
  - agent: implementer
  - files: `frontend/src/features/details/EventDetailsScreen.tsx`, `frontend/src/features/details/__tests__/EventDetailsScreen.test.tsx`, `frontend/__tests__/event-details-route.test.tsx`
- [x] **T-11** Frontend build gate + manual layout check (needs T-10).
  - Reviewer runs:
    - the frontend gate and the build gate (typecheck, all tests, `npx expo export --platform web`, `check:build`, `check:secrets`)
    - `git status`: no image files
  - Human (manual, mocks, `EXPO_PUBLIC_USE_MOCKS=true npx expo start --web`):
    - open an event from the list and from a map popup
    - reload `/events/<id>` directly
    - check phone width (< 768 px) and desktop width: single column, max width
    - check that a missing price, menu and images hide their sections
    - try an unknown id
    - check that the browser tab title is the event title
  - area: test
  - covers: AC-15, AC-17, AC-18
  - agent: reviewer (+ human for the manual check)
  - _(Automated part PASSED in the 2026-11-27 review: backend vet/test/gofmt (CRLF-stripped), frontend typecheck, 217 tests, web export, check:build, check:secrets, no images. Manual browser check (mocks) passed by Tobias Kuder on 2026-11-27: details page opens from list/map, deep link works.)_
  - files: – (read-only)

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 006`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture, Security, User Experience)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
