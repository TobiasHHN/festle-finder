---
id: 015
spec: ./spec.md
---

# 015 – Plan

## Approach
Frontend only (`frontend/`). No backend, infra or IAM change: every route already exists (CONVENTIONS §2), the image bucket CORS already allows `POST` from the CloudFront origin and `localhost:8081` (007 AC-22), and the admin route is a hidden Expo Router route in the same app (ARCHITECTURE "Admin UI", GeneralSpecs Q-8).

Three slices, in this order:

1. **Shared foundation** (blocks the other two): the API client learns `POST`/`PUT`/`DELETE` + JSON bodies + `204`, gets one typed function per route (spec AC-2), and the mock dispatch becomes a method+path table backed by an in-memory **mock store** (AC-4). Shared UI primitives (`src/ui/`: button, text field, confirm dialog, notice, session-expired view) and a `useRole()` hook (role from `GET /me`, used by guards and the header).
2. **Block A – user and organizer** (`src/features/profile/`, `src/features/organizer/`, `app/account.tsx`, `app/organizer/*`, header link in `app/index.tsx`).
3. **Block B – admin** (`src/features/admin/`, `app/admin/*`, admin delete button on `app/events/[id].tsx`).

Blocks A and B touch disjoint files after slice 1 and can be implemented in parallel. The only file both would want is `app/index.tsx` (A: "Meine Veranstaltungen" link; B: "Veranstaltung entfernt" notice); both edits go into slice 1 or are done sequentially (see tasks).

**Decisions for the spec's open questions** (no new dependency, so no ADR):
- **File picker:** plain `<input type="file" accept="image/jpeg,image/png,image/webp">` rendered from `ImagePicker.web.tsx`; `ImagePicker.tsx` (native) renders "Bilder können nur in der Web-Version hochgeladen werden" (spec out of scope). Same `*.web.tsx` split as the map (ADR-003). No `expo-image-picker`.
- **Date/time input:** `DateTimeField.web.tsx` renders `<input type="datetime-local">`; `DateTimeField.tsx` (native) is a `TextInput` with format `TT.MM.JJJJ HH:MM`. Conversion lives in pure helpers (`datetime.ts`), so tests don't depend on the DOM element.
- **Theme:** stays in `src/features/map/theme.ts` and is imported cross-feature, as 006 already does. Moving it is churn across 8 files for no functional gain; a later cleanup may move it to `src/lib/`. Labels (`map/eventTypes.ts`) and `formatLocalDateTime` (`map/dateRange.ts`) are reused the same way.

## Affected components
- [ ] `infra/` – none.
- [ ] `backend/` – none.
- [x] `frontend/` – `src/api/*` (client, types, mocks), `src/ui/*` (new), `src/features/auth/useRole.ts` (new), `src/features/profile/*` (new), `src/features/organizer/*` (new), `src/features/admin/*` (new), `src/features/details/EventDetailsScreen.tsx` (actions slot), routes `app/account.tsx`, `app/index.tsx`, `app/events/[id].tsx`, `app/admin/login.tsx`, `app/admin/index.tsx` (new), `app/organizer/**` (new) + tests.
- [ ] `loadtest/` – none.

## IaC changes
None. Scale-to-zero unchanged; no new resources. Uploads use the existing private image bucket and presigned POST (007).

## API / handler changes
None in the backend. Client-side contract work only:

- **`src/api/client.ts`**
  - `request<T>(method: 'GET'|'POST'|'PUT'|'DELETE', path, opts: { auth?: boolean; query?: Query; body?: unknown })`. With `body`: `JSON.stringify(body)` and header `Content-Type: application/json`. `204` (or empty body on `2xx`) resolves `undefined`. Token choice stays: `/admin/*` → admin provider, else user provider (`client.ts:72`). Error mapping unchanged (AC-1).
  - Mock dispatch: replace the `mocks` record + `/events/{id}` regex special case with a list of `{ method, pattern: RegExp, handler(match, { query, body }) }` resolved against the **mock store**. Unknown method/path in mock mode throws `ApiError(404, 'NOT_FOUND', …)` instead of returning `undefined`.
  - New exported functions (AC-2): `getMyProfile`, `createProfile`, `getMyOrganizerRequest`, `createOrganizerRequest`, `listMyEvents`, `createEvent`, `updateEvent`, `deleteEvent`, `requestUpload`, `uploadToS3`, `listOrganizerRequests`, `approveOrganizerRequest`, `rejectOrganizerRequest`, `adminDeleteEvent`. Path segments are `encodeURIComponent`-ed.
  - `uploadToS3(ticket, file: Blob & { name?: string })` (AC-3): builds `FormData`, appends every `ticket.fields` entry in object order, then `file` last; `fetch(ticket.url, { method: 'POST', body: form })` with **no** `Authorization` and no manual `Content-Type` (browser sets the boundary). `204` → resolve; else `ApiError(status, 'UPLOAD_FAILED', 'HTTP <status>')`; network failure → `ApiError(0, 'NETWORK_ERROR', …)`. Mock mode: resolve without network.
- **`src/api/types.ts`**: `Profile` (016), `OrganizerRequest` + `OrganizerRequestStatus` (008), `OrganizerRequestInput`, `OrganizerEvent` (= `EventDetails` + `organizerId`, `status: 'published'|'deleted'`, `deletedAt?`), `EventInput` (004 request body), `EventUpdate` (= `EventInput & { imageKeys: string[] }`), `UploadTicket` (007), `ProfileInput`.
- **`src/api/mocks/store.ts`** (new, AC-4): module-level state seeded from `me-events.json`, `organizer-request.json`, `admin-organizer-requests.json`, `upload.json`, `events.json` and new `profile.json`; `resetMockStore()` for tests. Behaviour:
  - Profile: `profileExists` flag (seed: absent, so the AC-5 prompt is visible in a demo); `POST /users` → `201` first time, `200` afterwards.
  - Own request: starts empty → `GET` `404`; `POST` → `201 pending` (shape from `organizer-request.json`, body fields applied), then `409 REQUEST_PENDING`; after `rejected` → `201` again; mock role `creator` → `409 ALREADY_APPROVED`. The new own request is also added to the admin pending list, so the admin can approve it.
  - Admin approve of the mock user's own request sets it `approved` and calls `setMockRole('creator')` (`auth/mock.ts:44`), so the AC-10/AC-32 flow works end to end in one browser tab. Other seeded requests just change status. Not pending → `409 REQUEST_NOT_PENDING`.
  - Events: own events from `me-events.json` (Page with cursor; mock paginates by `limit`). `POST /events` → new ULID-like id (`01MOCK…` + counter, valid Crockford 26 chars), `status: published`. `PUT` replaces; `DELETE` removes. Unknown id → `404 EVENT_NOT_FOUND`.
  - `GET /events/{id}` in mock mode checks own events first, then `getEventMock` (so the edit pre-fill works for `me-events.json` ids); admin-deleted ids → `404`. `searchEventsMock` filters admin-deleted ids out.
  - `POST /uploads` → `upload.json` with a fresh key under `images/<mock sub>/` per call.
- **`src/api/mocks/profile.json`** (new): `{ id, firstName: "Anna", lastName: "Beispiel", createdAt, updatedAt }` (016 shape).

## Frontend changes

### Shared (`src/ui/`, `src/features/auth/useRole.ts`)
- `Button` (primary / secondary / danger, `disabled`, `loading`), `TextField` (label, error text, `multiline`, `maxLength` counter option, `accessibilityLabel`), `Notice` (info/success/error banner, `role="status"`/`alert`), `ConfirmDialog` (react-native `Modal`, `transparent`, title, message, confirm/cancel labels, focus on confirm; works on react-native-web), `SessionExpired` (AC-29: "Sitzung abgelaufen" + "Erneut anmelden" → `signIn('user')` or `router.replace('/admin/login')`). Styles from `map/theme.ts`; touch targets ≥ `MIN_TOUCH_TARGET`.
- `useRole()`: when `user.status === 'signedIn'` calls `getMe()` and returns `{ status: 'loading'|'ready'|'signedOut'|'error', role: 'viewer'|'creator'|null, reload() }`. `reload()` refetches (used after the AC-10 refresh). Role is derived from the API groups, not from decoding the token (002 AC-14).
- `isUnauthorized(e)` helper: `e instanceof ApiError && e.status === 401` → screens render `SessionExpired`.

### Block A – profile and organizer
- **`src/features/profile/`**: `validateName()` (trim, 1–50 runes, no control chars), `useProfile()` (`loading | missing | ready(profile) | error`, `create(input)`), `ProfileForm.tsx` (AC-5, AC-6).
- **`app/account.tsx`** (rewritten): signed out → as today. Signed in → `useProfile`: `missing` → `ProfileForm`; `ready` → "Hallo <Vorname> <Nachname>", role, `OrganizerStatus` (below), "Meine Veranstaltungen" link for creators, "Abmelden", collapsed "Technische Details" with `sub`/groups (AC-7). The local `Button` is replaced by `src/ui/Button`.
- **`src/features/organizer/useOrganizerStatus.ts`** (AC-8, AC-10): loads `getMyOrganizerRequest()` (`404` → `none`) and `useRole()`. If request `approved` and role ≠ `creator` and a `refreshedRef` is false → set it, `await refreshSession()`, `role.reload()`. Still not creator → state `needsRelogin`. Returns `none | pending(createdAt) | rejected | approved | needsRelogin | creator`.
- **`OrganizerStatus.tsx`**: renders the AC-8/AC-10 texts and buttons; "Veranstalter werden" / "Erneut anfragen" → `/organizer/request`.
- **`RequestForm.tsx`** + **`app/organizer/request.tsx`** (AC-9): fields with client checks from `validateRequest()` (mirrors 008 AC-2: display name 1–100, e-mail regex = one `@`, non-empty local, domain with a dot, ≤ 254; note ≤ 500 with counter). Pre-fill display name from `getMyProfile()`. Success → `router.replace('/account')`. `409` codes → German message + reload status.
- **`CreatorGuard.tsx`** (AC-11): wraps every `/organizer/events*` screen; uses `useRole()`; non-creator → "Nur für freigeschaltete Veranstalter" + link `/account`; children (and their API calls) only mount for creators.
- **`MyEventsScreen.tsx`** + **`useMyEvents.ts`** + **`app/organizer/events/index.tsx`** (AC-12..AC-14): paged list (`limit=20`, "Mehr laden" appends), `statusLabel(event, now)` pure helper ("Veröffentlicht" / "Vergangen" / "Von einem Admin entfernt am <Datum>"), row actions for published only, owner delete via `ConfirmDialog` → `deleteEvent`; `204`/`404` remove the row.
- **Event form** (`EventForm.tsx`, `eventForm.ts`, `money.ts`, `datetime.ts`, `LocationPicker(.web).tsx`, `DateTimeField(.web).tsx`):
  - `eventForm.ts`: `FormState` (strings for inputs), `emptyForm()`, `fromEvent(event): FormState`, `toInput(state): EventInput`, `validateForm(state, { mode: 'create'|'edit', now }): { field, message } | null` mirroring the 004 validation table (AC-18), returning the **first** invalid field in form order.
  - `money.ts`: `parseEuro("10,50" | "10.50" | "10") → 1050 | null` (max 2 decimals, 0…10 000 000 cents), `formatEuroInput(1050) → "10,50"`.
  - `datetime.ts`: `isoToLocalInput(iso) → "YYYY-MM-DDTHH:mm"` (local time) and `localInputToIso(value) → UTC ISO 'Z' | null`; native variant parses `TT.MM.JJJJ HH:MM`.
  - `LocationPicker.web.tsx` (AC-16): own small Leaflet component (not the 005 `Map`, whose `MapController` refits bounds on every prop change): `MapContainer` + tile URL from `getConfig().mapTileUrl` + one `Marker` at the value + `useMapEvents({ click })` → `onChange({lat, lng})` rounded to 6 decimals; centers on the value or `useStartPosition().center`. Leaflet CSS via the same side-effect `require` as `Map.web.tsx:22`. `LocationPicker.tsx` (native) renders nothing. The two number fields live in `EventForm` on all platforms and drive the value.
  - `EventForm.tsx` (AC-15..AC-20, AC-23): sections Titel/Beschreibung/Art (chips from `EVENT_TYPES` + `EVENT_TYPE_LABELS`)/Beginn/Ende/Adresse (country default `DE`)/Standort/Preise (≤ 20 rows)/Speisekarte (≤ 100 rows)/Bilder (edit only). Save button disabled while saving; server `400` message in a top `Notice`; first invalid field gets its error text and focus. `dirty` flag (deep compare with the loaded state) → "Zurück" link opens `ConfirmDialog` (AC-23).
  - Routes: `app/organizer/events/new.tsx` (create → `router.replace('/organizer/events/<id>/edit?created=1')` → notice "Gespeichert. Du kannst jetzt Bilder hinzufügen.", AC-19) and `app/organizer/events/[id]/edit.tsx` (loads via `getEvent(id)`, `PUT` with full body + `imageKeys`, AC-20; `404`/`403` texts).
- **Images** (`ImagePicker(.web).tsx`, `ImageList.tsx`, `useImageUpload.ts`, AC-21, AC-22):
  - `checkFile(file) → message | null` (type in the 3 MIME types, `size ≤ 5 242 880`).
  - `useImageUpload().upload(file)`: `requestUpload({ contentType: file.type, size: file.size })` → `uploadToS3` → returns `key`; state `uploading` per file; on web keeps `URL.createObjectURL(file)` as preview (revoked on removal/unmount).
  - `ImageList`: order = array order; first = "Titelbild"; "Nach vorne"/"Nach hinten"/"Entfernen" are pure array ops (`moveImage`, `removeImage` helpers); preview from local object URL, else `imageUrl(cloudfrontDomain, key)` (006 helper), else filename text; "Bild hinzufügen" disabled at 5; hint "Entfernte Bilder werden beim Speichern endgültig gelöscht."
- **Header link** (`app/index.tsx`): when `useRole().role === 'creator'` show "Meine Veranstaltungen" → `/organizer/events` (AC-11).

### Block B – admin
- **`AdminGuard.tsx`** (AC-24): `admin.status === 'signedOut'` → `<Redirect href="/admin/login" />`; else children.
- **`app/admin/login.tsx`**: signed in → `<Redirect href="/admin" />` (the callback still goes to `/admin/login`, `admin/auth/callback.tsx:45`, so no change there). Signed out → as today.
- **`app/admin/index.tsx`** + **`AdminDashboard.tsx`** (AC-25): `AdminGuard` → title "Administration", `getAdminMe().sub`, "Abmelden" (`signOut('admin')`), `RequestList`, link "Veranstaltungen moderieren" → `/` with hint text.
- **`useOrganizerRequests(status)`** + **`RequestList.tsx`** (AC-26, AC-27): segmented filter Offen/Freigegeben/Abgelehnt (`pending|approved|rejected`), paging, per-row `busy` state, approve/reject via `ConfirmDialog`; outcome mapping: `200` → remove row (in pending view) + success notice; `409 REQUEST_NOT_PENDING` → remove + "Wurde bereits entschieden"; `404` (`USER_NOT_FOUND`, `ORGANIZER_REQUEST_NOT_FOUND`) → "Benutzer oder Anfrage nicht gefunden"; else keep row + "Fehler, bitte erneut versuchen". Decided rows show status and `decidedAt`, no buttons.
- **Details delete** (AC-28): `EventDetailsScreen` gets an optional prop `renderActions?: (event: EventDetails) => ReactNode`, rendered after the header in the `ready` state only (no auth dependency inside the details feature, so existing 006 tests stay unchanged). `app/events/[id].tsx` passes `renderActions` only when `useAuth().admin.status === 'signedIn'`, rendering `AdminDeleteButton` (`src/features/admin/`): confirm → `adminDeleteEvent(id)` → `router.replace('/?notice=event-deleted')`; `404` → "Die Veranstaltung existiert nicht mehr"; other errors → error notice.
- **`app/index.tsx`**: reads `useLocalSearchParams().notice`; `event-deleted` → `Notice` "Veranstaltung entfernt" (dismissible).

### Role-based UI is UX only
Guards hide screens and buttons; the backend re-checks every call (NFR-3). A user who forges the UI state still gets `403` from the API, which the screens show as an error.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| – | no IAM change | – |

- Tokens: user calls use only the User Pool token, `/admin/*` only the Admin Pool token (existing provider split, `client.ts:72`). `uploadToS3` sends no token to S3.
- Presign `fields` and personal data (names, contact, note) are never logged; no `console.*` in new code (AC-31 test greps the bundle via `check:secrets` and a unit test asserts `console.log` is not called in the upload path). No `localStorage` (existing tests assert this; new code uses only React state).
- Client validation mirrors the server rules for UX only (CONVENTIONS §2); server `400` messages are shown verbatim.
- `/admin` is not linked from the user UI; mock mode keeps the existing "Als Admin" button.
- CORS for the S3 upload is already configured by 007 (CloudFront origin, `localhost:8081` on dev). Expo dev server must run on port 8081 for local uploads against a stage.

## Observability
- **Logs:** none added in the frontend. Backend request logs (CONVENTIONS §2) already cover every route used.
- **Metrics / alarms:** unchanged (010). The new screens only add normal API traffic.

## Test strategy
All frontend tests: Jest (`jest-expo`) + `@testing-library/react-native`, run with `cd frontend && npm run typecheck && npm test`. API client is mocked in component tests (`jest.mock('.../api/client')`), `expo-router` mocked with `Link`, `Redirect`, `router`, `useLocalSearchParams`, `useAuth` mocked as in `__tests__/account.test.tsx`.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | unit: `src/api/__tests__/client.write.test.ts` – POST/PUT/DELETE send method, JSON body, `Content-Type`; `204` → `undefined`; admin path uses admin token; error body → `ApiError` | `npm test` |
| AC-2 | unit: same file – each new function hits the right method + path (encoded ids, query params) | `npm test` |
| AC-3 | unit: `src/api/__tests__/uploadToS3.test.ts` – `FormData` entry order (fields…, `file` last), no `Authorization`, `204` resolves, `403` → `UPLOAD_FAILED`, network error | `npm test` |
| AC-4 | unit: `src/api/mocks/__tests__/store.test.ts` – seeded reads, create/edit/delete event, request lifecycle (`201`, `409 REQUEST_PENDING`, re-request after reject, approve → `setMockRole('creator')`), admin delete → `getEvent` `404` + hidden from search, profile `404`→`201`→`200`, no `fetch` calls | `npm test` |
| AC-5, AC-6 | component: `src/features/profile/__tests__/ProfileForm.test.tsx` + `validate.test.ts` – prompt on `404`, invalid input no request, success shows greeting, server `400` | `npm test` |
| AC-7 | component: `__tests__/account.test.tsx` (updated) – name, role, sign-out, technical details | `npm test` |
| AC-8 | component: `src/features/organizer/__tests__/OrganizerStatus.test.tsx` – `404`/pending/rejected/approved texts and buttons | `npm test` |
| AC-9 | component: `RequestForm.test.tsx` + unit `validateRequest.test.ts` – pre-fill, counter, client errors, `201` → replace `/account`, both `409` codes, `400` | `npm test` |
| AC-10 | unit: `useOrganizerStatus.test.ts` – approved + no creator → `refreshSession` called exactly once, then creator → success text; still missing → `needsRelogin`, no second refresh | `npm test` |
| AC-11 | component: `CreatorGuard.test.tsx` – signed out / viewer see message and no organizer API call; creator sees children; `app/index` header link for creators (`__tests__/index.test.tsx`) | `npm test` |
| AC-12 | component: `MyEventsScreen.test.tsx` + unit `statusLabel.test.ts` – list order, 3 labels, "Mehr laden" appends, empty state | `npm test` |
| AC-13 | component: `MyEventsScreen.test.tsx` – actions only on published rows, link targets | `npm test` |
| AC-14 | component: `MyEventsScreen.test.tsx` – confirm → `deleteEvent`, cancel → none, `204`/`404` remove row, `500` keeps it | `npm test` |
| AC-15 | component: `EventForm.test.tsx` – all fields/sections rendered, German labels, country default | `npm test` |
| AC-16 | unit: `LocationPicker` value logic (`pinFromClick` rounding helper) + component: number fields update the value; `LocationPicker.web.tsx` tested with `react-leaflet` mocked (click handler calls `onChange`) | `npm test` |
| AC-17 | unit: `money.test.ts` (`parseEuro`, `formatEuroInput`, bounds) + component: add/remove rows, limits 20/100, empty lists → `[]` | `npm test` |
| AC-18 | unit: `eventForm.test.ts` – `validateForm` per 004 rule incl. `endsAt ≥ startsAt`, past `startsAt` only on create, first-invalid ordering; component: server `400` shown | `npm test` |
| AC-19 | component: `app/organizer/events/new` test – single `createEvent` call, button disabled while saving, `router.replace` to edit with notice | `npm test` |
| AC-20 | component: edit route test – pre-fill from `getEvent` (`fromEvent` round-trip unit test in `eventForm.test.ts`), `updateEvent` body contains `imageKeys`, `404`/`403` texts | `npm test` |
| AC-21 | unit: `checkFile` + `useImageUpload.test.ts` – wrong type / > 5 MB rejected without request, success appends key, failure leaves list | `npm test` |
| AC-22 | unit: `moveImage`/`removeImage` + component `ImageList.test.tsx` – Titelbild label, buttons, add disabled at 5, preview fallback to filename without domain | `npm test` |
| AC-23 | component: `EventForm.test.tsx` – dirty form + "Zurück" → confirm dialog; clean form navigates directly | `npm test` |
| AC-24 | component: `src/features/admin/__tests__/AdminGuard.test.tsx` + `__tests__/admin-login.test.tsx` – redirect to `/admin/login` when signed out, `/admin/login` → `/admin` when signed in | `npm test` |
| AC-25 | component: `AdminDashboard.test.tsx` – title, sub, sign-out (`signOut('admin')`), moderation link | `npm test` |
| AC-26 | component: `RequestList.test.tsx` – fields shown, status filter changes query, paging, empty text | `npm test` |
| AC-27 | component: `RequestList.test.tsx` – confirm → approve/reject once, busy state, `200`/`409`/`404`/`500` handling | `npm test` |
| AC-28 | component: `AdminDeleteButton.test.tsx` + `__tests__/event-route.test.tsx` – button only with admin session, confirm → `adminDeleteEvent`, `204` → replace `/?notice=event-deleted`, `404`/error texts; `EventDetailsScreen` renders `renderActions` only when ready (existing 006 tests unchanged) | `npm test` |
| AC-29 | component: `SessionExpired.test.tsx` + one `401` case each in `MyEventsScreen`, `RequestList` tests | `npm test` |
| AC-30 | quality gate: all of the above | `cd frontend && npm run typecheck && npm test` |
| AC-31 | build: `npx expo export --platform web` + `npm run check:build && npm run check:secrets`; unit test asserts no `console.*` / `localStorage` use in the upload and request paths | see command |
| AC-32 | manual: mock-mode walkthrough (`EXPO_PUBLIC_USE_MOCKS=true npx expo start --web`), steps into README User Experience; screenshots handled per Risks (no images committed by Claude) | manual |
| AC-33 | manual smoke test on `dev-<name>` with real Cognito users (admin TOTP) and a real image upload; run with the deferred Phase 2 smoke tests, M3 check | manual |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Client refactor (method table, mock dispatch) breaks 005/006 calls | Medium | High | Existing `client.test.ts`, `searchEvents`/`getEvent` mock tests must stay green unchanged; refactor is its own task, done first |
| `Modal` from react-native behaves differently on react-native-web (focus, scroll lock) | Medium | Low | `ConfirmDialog` is one component, tested in jest; checked manually in the browser during AC-32; fallback is an inline overlay `View` |
| `Map.web.tsx` / Leaflet has no jest coverage; the pin picker could break only in the browser | Medium | Medium | Click→value logic as a pure helper with unit tests; `react-leaflet` mocked in the component test; manual check in AC-32 |
| `datetime-local` timezone/DST errors (local ↔ UTC) | Medium | Medium | Pure `isoToLocalInput`/`localInputToIso` with tests incl. a DST date (`TZ=Europe/Berlin` in the test via fixed offsets) |
| Token refresh after approval still lacks `creator` (Cognito propagation) | Low | Medium | AC-10 refresh once, then "Bitte melde dich ab und wieder an"; no loop |
| S3 upload fails locally because of CORS (dev server not on `localhost:8081`) | Medium | Low | Documented in Security; mock mode needs no S3 |
| Mock ids in `me-events.json` vs `events.json` differ, so edit pre-fill fails in mock mode | High (if ignored) | Medium | Mock `GET /events/{id}` checks own events first (store) |
| `app/index.tsx` edited by both blocks | Medium | Low | Header link + notice done in one task (shared slice) |
| README screenshots are images, which CLAUDE.md §7 forbids committing | High | Low | Screenshots are taken but not committed by Claude; the human adds them or the README links to an external location (decided at `/spec-verify`) |
| Spec scope is large (33 ACs) for one engineer | Medium | Medium | Blocks A and B parallel after the shared slice; tasks small and AC-mapped |

## ADRs needed
- None. All decisions above avoid new dependencies or infrastructure. They reuse ADR-003 (Leaflet, `*.web.tsx` split), ADR-005 (refresh after approval) and ADR-007 (expo-auth-session sessions, unchanged).
- Note (not blocking): ADR-003 and ADR-007 are still `proposed` in `spec/decisions/README.md` although both are implemented (005, 002). Their owners should set them to `accepted` in the next sync.
