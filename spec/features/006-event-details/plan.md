---
id: 006
spec: ./spec.md
---

# 006 – Plan

## Approach
Two independent slices that share the contract in the spec (AC-2 shape). They touch disjoint files and can run in parallel.

1. **Backend** (`backend/internal/event`): a new public handler for `GET /events/{id}` in the existing event package, next to search (005). It validates the id with `ulid.ParseStrict` (same as `adminDelete`, 009), calls a new `Service.GetPublic`, which does one `GetItem` on `EVENT#<id>`/`META` and maps "missing" and "status != published" to `ErrNotFound`. The response is a new public details DTO. The 005 search DTO is refactored to embed it plus `distanceKm`, so both public shapes come from one place (ARCHITECTURE §3, CONVENTIONS §2 "public responses").
2. **Frontend** (`frontend/`): typed `getEvent(id)` + mock, the optional config value `EXPO_PUBLIC_CLOUDFRONT_DOMAIN`, and the screen `app/events/[id].tsx`, which renders `src/features/details/EventDetailsScreen.tsx`. Image URLs are built in the frontend as `https://<domain>/<key>` (007 AC-20, ARCHITECTURE §2.6). Date and type labels reuse the 005 helpers.

No infra change: `GET /events/{id}` already exists as a public route (`infra/modules/api/routes.tf:29-34`), CloudFront already serves `/images/*` from the image bucket (`infra/modules/web/main.tf:53-70`), and the Lambda role already has `dynamodb:GetItem`.

## Affected components
- [ ] `infra/` – none (route, CloudFront `/images/*` and IAM already in place).
- [x] `backend/` – `internal/event/{public.go, service.go, handler.go, details.go}` + tests; `cmd/api/main_test.go` (405 assertion → 400/404).
- [x] `frontend/` – `src/config.ts`, `.env.example`, `src/api/{types.ts, client.ts, mocks/getEvent.ts}`, `src/features/details/*`, `app/events/[id].tsx` + tests.
- [ ] `loadtest/` – none.

## IaC changes
None. Scale-to-zero is unchanged (no new resources).

## API / handler changes
- **`public.go`**
  - New `PublicEventDetails` struct with the AC-2 fields (`id`, `title`, `description,omitempty`, `type`, `startsAt`, `endsAt,omitempty`, `address`, `location`, `prices`, `menu`, `imageKeys`, `createdAt`, `updatedAt`).
  - New `toPublicDetails(e Event) PublicEventDetails`: explicit field copy, nil slices → `[]`.
  - `PublicEvent` becomes `struct { PublicEventDetails; DistanceKm float64 \`json:"distanceKm"\` }` (embedded, so `encoding/json` flattens it and the 005 wire shape stays identical). `toPublic` calls `toPublicDetails`. The existing 005 tests must stay green unchanged. They are the regression guard for the refactor.
- **`service.go`**: `func (s *Service) GetPublic(ctx, id string) (Event, error)`, one `store.GetItem(ctx, eventPK(id), skMeta)`. `ddb.ErrNotFound` → `ErrNotFound`. `e.Status != StatusPublished` → `ErrNotFound` (covers 009 soft delete). No owner check. No time filter (AC-5: past events are returned).
- **`details.go`** (new, keeps 006 in its own file): `func (h handler) get(w, r)`:
  1. `id := r.PathValue("id")`. If `ulid.ParseStrict(id)` fails → `400 VALIDATION_ERROR` "id: invalid event id" (no store call, AC-6).
  2. `logging.SetField(ctx, "eventId", id)`. Claims are not read (public, AC-1).
  3. `svc.GetPublic` → `writeErr` on error (`ErrNotFound` → `404 EVENT_NOT_FOUND`, the existing mapping) or `writeJSON(200, toPublicDetails(e))`.
- **`handler.go`**: `Register` adds `mux.HandleFunc("GET /events/{id}", h.get)`. The doc comment lists the new public route.
- **`cmd/api/main_test.go` (`TestEventRoutesAuthAndFallback`)**: replace the "405 for GET /events/abc" assertion. `GET /events/abc` → `400 VALIDATION_ERROR`; `GET /events/<valid ULID, not stored>` → `404 EVENT_NOT_FOUND`; `PUT /events/abc` without claims stays `401` (AC-8).

DynamoDB access: AP-2 only (`GetItem`). No `Query`, no `Scan`.

## Frontend changes
- **Config** (`src/config.ts`, only module that reads `process.env`, 014 AC-3):
  - `AppConfig.cloudfrontDomain: string | null` from `process.env.EXPO_PUBLIC_CLOUDFRONT_DOMAIN`.
  - Normalisation: trim, strip a leading `https://`/`http://` and trailing `/`. Empty → `null`.
  - Optional in every mode (it never throws).
  - `.env.example`: a documented entry, with a placeholder value only.
- **Types** (`src/api/types.ts`): `export type EventDetails = Omit<PublicEvent, 'distanceKm'>`.
- **Client** (`src/api/client.ts`):
  - `getEvent(id)` → `request<EventDetails>('GET', \`/events/${encodeURIComponent(id)}\`, { auth: false })`. On `404`, `request` already throws `ApiError(404, 'EVENT_NOT_FOUND', …)`.
  - The mock dispatch gets one pattern entry before the exact-path lookup: `^/events/([^/]+)$` → `getEventMock(id)`. The exact `/events` search mock keeps working.
  - Implemented: `ApiError` lives in `frontend/src/api/errors.ts` (moved to avoid the client ↔ mock circular import) and is re-exported from `client.ts`. Hooks import it from `api/errors`, so `instanceof` works with a mocked client.
- **Mock** (`src/api/mocks/getEvent.ts`): looks up the id in `mocks/events.json`, strips `distanceKm` and returns the details shape. For an unknown id it throws `new ApiError(404, 'EVENT_NOT_FOUND', 'event not found')`. Mock images: none. With mocks, `cloudfrontDomain` is normally unset, so the image section is hidden (spec AC-14). This resolves the open question: no placeholder images, nothing image-like committed. Tests inject a domain instead.
- **Feature code** (`src/features/details/`):
  - `format.ts`:
    - `formatMoney({amount, currency})`: `Intl.NumberFormat('de-DE', { style: 'currency', currency })` on `amount / 100`, giving `10,50 €`.
    - `formatAddress(address)`: returns lines `street`, `zip city`, `country`.
  - `imageUrls.ts`: `imageUrl(domain, key)` → `https://${domain}/${key}`. `imageUrls(domain | null, keys)` → `[]` when the domain is `null`.
  - `useEventDetails(id)`: state `loading | ready(event) | notFound | error`, plus `retry()`. `ApiError` with status `404` or `400` → `notFound`. Anything else → `error`. A new `id` cancels the old request (ignore late responses).
  - `EventDetailsScreen.tsx`: renders the screen, in this order:
    1. "Zurück zur Übersicht" link to `/`
    2. Title and type label (`eventTypeLabel` from `features/map/eventTypes.ts`)
    3. "Wann" fact row: start, and end if set (`formatLocalDateTime` from `features/map/dateRange.ts`)
    4. "Wo" fact row: address
    5. "Beschreibung" h2 section, hidden when empty (`Text` keeps `\n`)
    6. Images, implemented as follows (replaces the earlier "all images stacked, 4/3" design):
       - First image: 16:9 hero (radius 12) above the header (step 2).
       - Images 2..n: "Bilder" section as a 2-column 4:3 grid (`resizeMode="cover"`).
       - Stored order kept. `alt` and `accessibilityLabel` "Bild i von n – <title>".
       - No domain or no keys → neither hero nor gallery.
    7. "Preise" and "Speisekarte" lists, each hidden when empty

    Layout: single column, `maxWidth` 720, centred, colours and typography from `features/map/theme.ts`. Loading, not-found and error states use the same German texts as in the spec (AC-16). Long unbroken text wraps (`overflowWrap: 'anywhere'`, `wordBreak: 'break-word'`, T-12, Web Interface Guidelines review).
  - Cross-feature imports from `features/map` (labels, date formatter, theme) are fine for now. If 015 also needs them, a later refactor moves them to `src/lib/`. That refactor is not part of 006.
- **Route** (`app/events/[id].tsx`): `useLocalSearchParams<{ id: string }>()` → `<EventDetailsScreen id={id} />`. Expo Router 58 `Stack.Screen` title does NOT set `document.title` on web. The screen exposes `onTitle`, and `app/events/[id].tsx` sets `<Stack.Screen options.title>` plus a web-only effect that writes `document.title` (AC-15, the plan's fallback). Deep links work through the CloudFront SPA fallback from 001. Locally, Expo Router serves the route directly.
- No role-based UI. The screen is identical for anonymous users, visitors, creators and admins.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| API Lambda role (unchanged) | `dynamodb:GetItem` (already granted) | `table/partyfinder-<stage>-table` |
| CloudFront OAC (unchanged) | `s3:GetObject` | `<image bucket>/images/*`, this distribution only |

- No authorizer on `GET /events/{id}` (public, GeneralSpecs §6). The handler never reads claims.
- Input validation: strict ULID check before any DynamoDB call (AC-6). The path value goes into the key only after validation.
- Data exposure: the response comes from an explicit field copy (`toPublicDetails`), never from the stored `Event`. `organizerId`, `status`, `deletedAt`, `deletedBy` and keys can't leak. Soft-deleted events return the same 404 body as missing ones (AC-4).
- CORS: unchanged (the HTTP API `cors_configuration` from 014 covers `GET`).
- `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` is public. `npm run check:secrets` still runs after the export.

## Observability
- **Logs:** the existing request log middleware writes one JSON line per request (`requestId`, `route`, `status`, `latencyMs`, `userId` = empty). The handler adds `eventId` (an id, no personal data), as 009 does. Retention is unchanged (14 days, 010).
- **Metrics:** built-in Lambda and API Gateway metrics only.
- **Alarms:** none new. 404s are expected and don't count as 5xx. 010's API 5xx and Lambda error alarms cover failures.

## Test strategy
| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Unit, `backend/internal/event/details_test.go`: published event, no claims / valid creator claims / admin claims → identical `200` body | `cd backend && go test ./...` |
| AC-2 | Unit, `details_test.go`: decode the body into `map[string]any`; exact key set = AC-2 fields; no `organizerId`, `status`, `deletedAt`, `deletedBy`, `distanceKm`, `PK`/`SK`/`GSI*`; empty lists encode as `[]`. Plus `public_test` or the existing 005 search tests unchanged (refactor guard) | `go test ./...` |
| AC-3 | Unit, `details_test.go`: valid ULID not in store → `404 EVENT_NOT_FOUND` | `go test ./...` |
| AC-4 | Unit, `details_test.go`: item with `status=deleted` (written via `SoftDelete`) → 404, same body as AC-3; item removed via owner `Delete` → 404 | `go test ./...` |
| AC-5 | Unit, `details_test.go`: published event with `startsAt` before the injected clock's now → `200` | `go test ./...` |
| AC-6 | Unit, table-driven in `details_test.go`: `abc`, 25/27 chars, lowercase-invalid, `I`/`L`/`O`/`U` chars → `400 VALIDATION_ERROR` "id: invalid event id"; counting store wrapper records 0 calls | `go test ./...` |
| AC-7 | Unit, `details_test.go`: counting store wrapper asserts exactly 1 `GetItem(EVENT#<id>, META)` and 0 `Query`/`Scan`; `service_test.go` for `GetPublic`; log test asserts `eventId` field and empty `userId` (pattern from 009 tests) | `go test ./...` |
| AC-8 | Unit, `backend/cmd/api/main_test.go`: GET `/events/abc` → 400, GET `/events/<ULID>` → 404, PUT `/events/abc` without claims → 401; existing `GET /events` search tests still green | `go test ./...` |
| AC-9 | Quality gate | `cd backend && gofmt -l . && go vet ./... && go test ./...` |
| AC-10 | Unit, `frontend/src/api/__tests__/getEvent.test.ts` (or next to `client.test`): fetch mock → URL `<apiUrl>/events/<id>` with no `Authorization`, even when a token provider is set; 404 body → `ApiError` code `EVENT_NOT_FOUND`. `src/api/mocks/getEvent.test.ts`: known id → details shape without `distanceKm`; unknown id → 404 `ApiError`; `/events` search mock still dispatched | `cd frontend && npm test` |
| AC-11 | Unit, `src/config` test: `d1.cloudfront.net`, `https://d1.cloudfront.net/`, empty/unset → `d1.cloudfront.net` / `null`; never throws. `src/features/details/__tests__/imageUrls.test.ts`: `https://<domain>/images/...`, no double `images/`, `null` domain → `[]` | `npm test` |
| AC-12 | Component, `src/features/details/__tests__/EventDetailsScreen.test.tsx`: title, German type label, start/end via `formatLocalDateTime`, address lines, description with line break; no end when `endsAt` is absent; 200-char unbroken title/description renders and gets the wrap style (`overflowWrap`/`wordBreak`, T-12) | `npm test` |
| AC-13 | Component, same file: "Preise" rows with `10,50 €`; "Speisekarte" with and without price; both sections absent for empty lists. Unit `format.test.ts` for `formatMoney` | `npm test` |
| AC-14 | Component, same file: 3 keys + domain → 3 images with the right `uri` in order and labels "Bild 1 von 3 – …"; no keys → no image section; keys but `null` domain → no image section | `npm test` |
| AC-15 | Router test, `frontend/__tests__/event-details-route.test.tsx` (`renderRouter` as in `not-found.test.tsx`): initial URL `/events/<mock id>` renders the screen (deep link), back link `href="/"`, screen title = event title; `document.title` asserted with `Platform.OS` forced to `'web'` (T-12). Existing 005 tests (`EventList`, `SearchScreen`) already assert the `/events/{id}` links. Manual: open a deep link on the deployed CloudFront stage in the deferred smoke session | `npm test` |
| AC-16 | Component + hook, `src/features/details/__tests__/useEventDetails.test.ts` and the screen test: loading indicator; 404 and 400 → "Veranstaltung nicht gefunden" + link to `/`; 500/network → error text + "Erneut versuchen" calls the client again and then renders the event | `npm test` |
| AC-17 | Component: screen renders with no token provider / no session (anonymous). Manual check in the browser with mocks at phone width (< 768 px) and desktop width: single column, max width, images scale | `npm test`; manual `EXPO_PUBLIC_USE_MOCKS=true npx expo start --web` |
| AC-18 | Quality gate | `cd frontend && npm run typecheck && npm test && npx expo export --platform web && npm run check:build && npm run check:secrets` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Embedding `PublicEventDetails` in `PublicEvent` changes the 005 JSON (field order/omission) | low | medium (search clients break) | `encoding/json` flattens embedded structs. The 005 search shape tests run unchanged as a guard. If they fail, keep two explicit structs instead. |
| `GET /events/{id}` and `GET /events` patterns clash in `ServeMux` | low | medium | Go 1.22 patterns: `/events` and `/events/{id}` are distinct. Covered by AC-8 router tests. |
| Mock pattern entry shadows other `/events/...` paths later (e.g. 015) | low | low | Regex matches exactly one segment. New routes add their own entries before it. |
| RN `Image` `alt` / `aspectRatio` behave differently on web vs. tests | medium | low | Assert on `accessibilityLabel` and `source.uri` in tests. Visual check in the manual AC-17 run. |
| `Stack.Screen` title doesn't set `document.title` on web in Expo Router 58 | low | low | Fallback taken: the route sets `document.title` itself in a web-only effect. The route test forces `Platform.OS = 'web'` and asserts `document.title`. |
| `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` is forgotten on deployed builds, so no images show | medium | medium (AC-14 looks broken) | `.env.example` documents it. The deferred smoke session checks images. Wiring it from `terraform output cloudfront_domain_name` is a note for 011. |
| Real uploaded images (007) are large and slow on mobile | medium | low | Out of scope (no thumbnails). Note it for 012/013. CloudFront caches them. |

## ADRs needed
- None. Image URLs come from ARCHITECTURE §2.6 / 007 AC-20. The public route and the public-field rules come from CONVENTIONS §2. ID validation follows the existing 009 pattern.
