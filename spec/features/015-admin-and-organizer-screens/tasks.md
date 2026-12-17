---
id: 015
plan: ./plan.md
---

# 015 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).
Tasks marked with disjoint files may run in parallel.

All paths are relative to `frontend/`. Quality gate after every implementer task: `cd frontend && npm run typecheck && npm test` (existing 005/006/002 tests must stay green). UI text German, code English. No `console.*`, no `localStorage`, no images committed (CLAUDE.md §7).

## Parallelism
- **Shared slice:** T-1 → T-2 → T-3 run one after the other (all edit `src/api/client.ts`). T-4 and T-5 touch other files and can run in parallel with T-1..T-3. T-6 needs T-4 + T-5.
- **After the shared slice (T-1..T-6 done):** Block A (T-7..T-16) and Block B (T-17..T-19) run in parallel; their files are disjoint.
- **Inside Block A:** T-7, T-8, T-10, T-11, T-12, T-13, T-15 are disjoint and may run in parallel. T-9 needs T-7 + T-8. T-14 needs T-12 + T-13. T-16 needs T-14 + T-15.
- **Inside Block B:** T-17 → T-18 (both edit `AdminDashboard.tsx`). T-19 is disjoint and may run in parallel with T-17/T-18.

## Shared slice

- [x] **T-1** API client: write methods and typed route functions. Extend `request` to `GET|POST|PUT|DELETE` with optional JSON `body` (`Content-Type: application/json`), `204`/empty `2xx` → `undefined`, unchanged token split (`/admin/*` → admin provider) and error mapping. Add the types from plan "API / handler changes" (`Profile`, `ProfileInput`, `OrganizerRequest`, `OrganizerRequestStatus`, `OrganizerRequestInput`, `OrganizerEvent`, `EventInput`, `EventUpdate`, `UploadTicket`) and the 13 route functions (all of AC-2 except `uploadToS3`), path segments encoded. Mock mode for the new functions may temporarily return `undefined` (T-3 adds the store). Tests with mocked `fetch` (pattern of `client.test.ts`); existing client tests unchanged and green.
  - area: frontend
  - covers: AC-1, AC-2
  - agent: implementer
  - files: `src/api/client.ts`, `src/api/types.ts`, `src/api/__tests__/client.write.test.ts`

- [x] **T-2** `uploadToS3(ticket, file)`: `FormData` with all `ticket.fields` in order, `file` last; `POST ticket.url` without `Authorization` and without a manual `Content-Type`; `204` resolves, other status → `ApiError(status, 'UPLOAD_FAILED', …)`, network failure → `NETWORK_ERROR`; mock mode resolves without `fetch`. Unit test inspects the `FormData` entry order.
  - area: frontend
  - covers: AC-3
  - agent: implementer
  - files: `src/api/client.ts`, `src/api/__tests__/uploadToS3.test.ts`

- [x] **T-3** Mock store + method/path dispatch table. New `src/api/mocks/store.ts` (seeded from `me-events.json`, `organizer-request.json`, `admin-organizer-requests.json`, `upload.json`, `events.json`, new `profile.json`; `resetMockStore()`), behaviour exactly as in plan "mocks/store.ts" (profile `404`→`201`→`200`; own request lifecycle incl. `409 REQUEST_PENDING`/`ALREADY_APPROVED`, re-request after reject, new own request appears in admin pending list; approve of own request → `setMockRole('creator')`; `409 REQUEST_NOT_PENDING`; event create/replace/delete with valid 26-char mock ULIDs; `GET /events/{id}` checks own events first; admin delete hides the event from `getEvent` and `searchEvents`; fresh upload key per call). Replace the `mocks` record + regex special case in `client.ts` with a `{method, pattern, handler}` table; unknown route in mock mode → `ApiError(404, 'NOT_FOUND', …)`. Existing `getEvent`/`searchEvents` mock tests stay green.
  - area: frontend
  - covers: AC-4
  - agent: implementer
  - files: `src/api/mocks/store.ts`, `src/api/mocks/profile.json`, `src/api/client.ts`, `src/api/mocks/getEvent.ts`, `src/api/mocks/searchEvents.ts`, `src/api/mocks/__tests__/store.test.ts`

- [x] **T-4** Shared UI primitives (parallel with T-1..T-3): `Button` (primary/secondary/danger, disabled, loading), `TextField` (label, error, multiline, optional counter), `Notice` (info/success/error, `status`/`alert` role), `ConfirmDialog` (react-native `Modal`, title, message, confirm/cancel), `SessionExpired` (pool `user` → `signIn('user')`, pool `admin` → `router.replace('/admin/login')`), helper `isUnauthorized(e)`. Theme from `src/features/map/theme.ts`, touch targets ≥ `MIN_TOUCH_TARGET`. Component tests for each.
  - area: frontend
  - covers: AC-29 (and the confirmation dialogs used by AC-14, AC-23, AC-27, AC-28)
  - agent: implementer
  - files: `src/ui/{Button,TextField,Notice,ConfirmDialog,SessionExpired}.tsx`, `src/ui/errors.ts`, `src/ui/__tests__/*.test.tsx`

- [x] **T-5** `useRole()` hook (parallel with T-1..T-4): calls `getMe()` when `user.status === 'signedIn'`, returns `{ status: 'loading'|'ready'|'signedOut'|'error', role: 'viewer'|'creator'|null, reload() }`; role from API groups (no token decoding); `401` → status `error` with an `unauthorized` flag. Unit tests with mocked `getMe`/`useAuth`.
  - area: frontend
  - covers: AC-11 (role source), AC-10 (reload)
  - agent: implementer
  - files: `src/features/auth/useRole.ts`, `src/features/auth/__tests__/useRole.test.ts`

- [x] **T-6** Start screen header (needs T-4, T-5): "Meine Veranstaltungen" link → `/organizer/events` when `useRole().role === 'creator'`; `?notice=event-deleted` shows a dismissible `Notice` "Veranstaltung entfernt". Test with mocked `useRole`/`useLocalSearchParams` and a stubbed `SearchScreen`.
  - area: frontend
  - covers: AC-11, AC-28
  - agent: implementer
  - files: `app/index.tsx`, `__tests__/index.test.tsx`

## Block A – profile and organizer

- [x] **T-7** Profile: `validateName()` (trim, 1–50 runes, no control chars), `useProfile()` (`loading|missing|ready|error`, `create(input)`), `ProfileForm` ("Profil anlegen", Vorname/Nachname, field errors, no request on invalid input, server `400` message, `201`/`200` → `onCreated(profile)`). Unit + component tests.
  - area: frontend
  - covers: AC-5, AC-6
  - agent: implementer
  - files: `src/features/profile/{validate.ts,useProfile.ts,ProfileForm.tsx}`, `src/features/profile/__tests__/*`

- [x] **T-8** Organizer status: `useOrganizerStatus()` (request `404` → `none`, `pending(createdAt)`, `rejected`, `approved`; approved + no `creator` → `refreshSession()` exactly once via ref, then `useRole().reload()`; still missing → `needsRelogin`; creator → `creator`) and `OrganizerStatus` component with the AC-8/AC-10 texts and buttons (→ `/organizer/request`, "Meine Veranstaltungen"). Tests prove the single refresh and no loop.
  - area: frontend
  - covers: AC-8, AC-10
  - agent: implementer
  - files: `src/features/organizer/{useOrganizerStatus.ts,OrganizerStatus.tsx}`, `src/features/organizer/__tests__/{useOrganizerStatus.test.ts,OrganizerStatus.test.tsx}`

- [x] **T-9** Account screen rewrite (needs T-7, T-8): signed out as today; signed in → `ProfileForm` when profile missing, else "Hallo <Vorname> <Nachname>", role, `OrganizerStatus`, "Meine Veranstaltungen" for creators, "Abmelden", collapsed "Technische Details" (`sub`, groups); `401` → `SessionExpired`. Update the existing account test.
  - area: frontend
  - covers: AC-5, AC-6, AC-7, AC-8, AC-10, AC-29
  - agent: implementer
  - files: `app/account.tsx`, `__tests__/account.test.tsx`

- [x] **T-10** Organizer request form: `validateRequest()` (display name 1–100, e-mail per 008 AC-2 ≤ 254, note ≤ 500), `RequestForm` (pre-fill display name from `getMyProfile()`, note counter, client errors, submit once, `201` → `router.replace('/account')`, `409 REQUEST_PENDING`/`ALREADY_APPROVED` and `400` messages) and route `app/organizer/request.tsx` (signed-in users only, else sign-in prompt). Tests.
  - area: frontend
  - covers: AC-9
  - agent: implementer
  - files: `src/features/organizer/{validateRequest.ts,RequestForm.tsx}`, `app/organizer/request.tsx`, `src/features/organizer/__tests__/{validateRequest.test.ts,RequestForm.test.tsx}`

- [x] **T-11** Creator guard + my events: `CreatorGuard` (signed out / non-creator → "Nur für freigeschaltete Veranstalter" + link `/account`, children not mounted), `statusLabel(event, now)`, `useMyEvents()` (paging `limit=20`, "Mehr laden" appends), `MyEventsScreen` (empty state + "Neue Veranstaltung", row actions for published only, owner delete via `ConfirmDialog` → `deleteEvent`; `204`/`404` remove row, other error keeps it; `401` → `SessionExpired`), route `app/organizer/events/index.tsx`. Tests.
  - area: frontend
  - covers: AC-11, AC-12, AC-13, AC-14, AC-29
  - agent: implementer
  - files: `src/features/organizer/{CreatorGuard.tsx,statusLabel.ts,useMyEvents.ts,MyEventsScreen.tsx}`, `app/organizer/events/index.tsx`, `src/features/organizer/__tests__/{CreatorGuard.test.tsx,statusLabel.test.ts,MyEventsScreen.test.tsx}`

- [x] **T-12** Event form pure helpers: `money.ts` (`parseEuro`, `formatEuroInput`, bounds 0…10 000 000 cents, max 2 decimals), `datetime.ts` (`isoToLocalInput`, `localInputToIso`, native `TT.MM.JJJJ HH:MM` parse/format; DST test case), `eventForm.ts` (`FormState`, `emptyForm`, `fromEvent`, `toInput`, `validateForm(state, {mode, now})` per the 004 validation table, first invalid field in form order, past `startsAt` only rejected on create, lists → `[]`, ≤ 20 prices, ≤ 100 menu items). Unit tests only.
  - area: frontend
  - covers: AC-17, AC-18, AC-20 (pre-fill round trip)
  - agent: implementer
  - files: `src/features/organizer/{money.ts,datetime.ts,eventForm.ts}`, `src/features/organizer/__tests__/{money.test.ts,datetime.test.ts,eventForm.test.ts}`

- [x] **T-13** Form inputs with platform split: `DateTimeField.web.tsx` (`<input type="datetime-local">`) + `DateTimeField.tsx` (TextInput with format hint); `LocationPicker.web.tsx` (own `MapContainer`, tile URL from config, one `Marker`, `useMapEvents({click})` → `onChange` via pure `pinFromClick` rounding to 6 decimals, center on value or `useStartPosition().center`, Leaflet CSS like `Map.web.tsx:22`) + `LocationPicker.tsx` (native: renders nothing). Tests: `pinFromClick` unit test; `LocationPicker.web` with `react-leaflet` mocked (click calls `onChange`); native files do not import leaflet.
  - area: frontend
  - covers: AC-15, AC-16
  - agent: implementer
  - files: `src/features/organizer/{DateTimeField.tsx,DateTimeField.web.tsx,LocationPicker.tsx,LocationPicker.web.tsx,pin.ts}`, `src/features/organizer/__tests__/{pin.test.ts,LocationPicker.test.tsx}`

- [x] **T-14** `EventForm` + create/edit routes (needs T-12, T-13): all sections (Titel, Beschreibung, Art chips, Beginn/Ende, Adresse with country `DE`, Standort map + lat/lng fields, Preise ≤ 20 rows, Speisekarte ≤ 100 rows), client validation with first-field error + focus, server `400` in a top `Notice`, save disabled while saving, dirty tracking + "Zurück" confirm (AC-23). Routes inside `CreatorGuard`: `app/organizer/events/new.tsx` (`createEvent` once → `router.replace('/organizer/events/<id>/edit?created=1')`, notice "Gespeichert. Du kannst jetzt Bilder hinzufügen.") and `app/organizer/events/[id]/edit.tsx` (pre-fill from `getEvent`, `updateEvent` with full body + current `imageKeys`, "Gespeichert", `404`/`403` texts, `401` → `SessionExpired`). Images section left as a placeholder slot for T-16. Tests.
  - area: frontend
  - covers: AC-15, AC-17, AC-18, AC-19, AC-20, AC-23, AC-29
  - agent: implementer
  - files: `src/features/organizer/EventForm.tsx`, `app/organizer/events/new.tsx`, `app/organizer/events/[id]/edit.tsx`, `src/features/organizer/__tests__/EventForm.test.tsx`, `__tests__/organizer-event-routes.test.tsx`

- [x] **T-15** Image components (parallel with T-12..T-14): `checkFile()` (3 MIME types, ≤ 5 242 880 bytes), `useImageUpload()` (`requestUpload` → `uploadToS3` → key; uploading state; web object-URL preview, revoked on remove/unmount), `moveImage`/`removeImage`, `ImagePicker.web.tsx` (hidden `<input type="file" accept=…>` + "Bild hinzufügen") + `ImagePicker.tsx` (native hint text), `ImageList` ("Titelbild" on first, "Nach vorne"/"Nach hinten"/"Entfernen", preview from local URL → `imageUrl(cloudfrontDomain, key)` → filename text, add disabled at 5, deletion hint). Tests.
  - area: frontend
  - covers: AC-21, AC-22
  - agent: implementer
  - files: `src/features/organizer/{images.ts,useImageUpload.ts,ImagePicker.tsx,ImagePicker.web.tsx,ImageList.tsx}`, `src/features/organizer/__tests__/{images.test.ts,useImageUpload.test.ts,ImageList.test.tsx}`

- [x] **T-16** Wire images into the edit form (needs T-14, T-15): `ImageList` + `ImagePicker` in the edit route's images slot (not on create), image changes mark the form dirty, `PUT` sends the reordered list, failed upload shows an error and leaves the list unchanged. Extend the edit route test.
  - area: frontend
  - covers: AC-20, AC-21, AC-22, AC-23
  - agent: implementer
  - files: `src/features/organizer/EventForm.tsx`, `app/organizer/events/[id]/edit.tsx`, `__tests__/organizer-event-routes.test.tsx`

## Block B – admin

- [x] **T-17** Admin guard + dashboard shell: `AdminGuard` (`admin.status === 'signedOut'` → `<Redirect href="/admin/login" />`), `app/admin/login.tsx` signed in → `<Redirect href="/admin" />` (remove the old `AdminProfile`), `AdminDashboard` ("Administration", `getAdminMe().sub`, "Abmelden" → `signOut('admin')`, link "Veranstaltungen moderieren" → `/` + hint, slot for the request list), route `app/admin/index.tsx`. No `/admin` link in the user UI. Tests.
  - area: frontend
  - covers: AC-24, AC-25
  - agent: implementer
  - files: `src/features/admin/{AdminGuard.tsx,AdminDashboard.tsx}`, `app/admin/index.tsx`, `app/admin/login.tsx`, `src/features/admin/__tests__/{AdminGuard.test.tsx,AdminDashboard.test.tsx}`, `__tests__/admin-login.test.tsx`

- [x] **T-18** Organizer request list (needs T-17): `useOrganizerRequests(status)` (paging, reload on status change), `RequestList` (filter Offen/Freigegeben/Abgelehnt, fields display name/contact/note/date, empty text, "Mehr laden", per-row busy, approve/reject via `ConfirmDialog`, outcomes `200`/`409 REQUEST_NOT_PENDING`/`404`/`500` per plan, decided rows read-only, `401` → `SessionExpired` admin), mounted in `AdminDashboard`. Tests.
  - area: frontend
  - covers: AC-26, AC-27, AC-29
  - agent: implementer
  - files: `src/features/admin/{useOrganizerRequests.ts,RequestList.tsx,AdminDashboard.tsx}`, `src/features/admin/__tests__/RequestList.test.tsx`

- [x] **T-19** Admin delete on details (parallel with T-17/T-18): optional `renderActions?: (event) => ReactNode` on `EventDetailsScreen`, rendered after the header in the ready state only (existing 006 tests unchanged); `AdminDeleteButton` (confirm "Veranstaltung „<Titel>“ für alle Nutzer entfernen?" → `adminDeleteEvent`, `204` → `router.replace('/?notice=event-deleted')`, `404` / other error notices, `401` → `SessionExpired` admin); `app/events/[id].tsx` passes `renderActions` only when `useAuth().admin.status === 'signedIn'`. Tests.
  - area: frontend
  - covers: AC-28, AC-29
  - agent: implementer
  - files: `src/features/details/EventDetailsScreen.tsx`, `src/features/admin/AdminDeleteButton.tsx`, `app/events/[id].tsx`, `src/features/admin/__tests__/AdminDeleteButton.test.tsx`, `__tests__/event-route.test.tsx`

## Quality and end-to-end

- [x] **T-20** Quality gate + hygiene test (needs all of T-1..T-19): add a unit test that the request and upload paths call no `console.*` and no `localStorage`; run `npm run typecheck`, `npm test`, `npx expo export --platform web`, `npm run check:build`, `npm run check:secrets`; fix only what fails. Report the outputs.
  - area: test
  - covers: AC-30, AC-31
  - agent: implementer
  - files: `src/api/__tests__/hygiene.test.ts` (+ fixes where the gate fails)

- [x] **T-21** Mock-mode walkthrough (manual, human with the orchestrator): `EXPO_PUBLIC_USE_MOCKS=true npx expo start --web`, run the AC-32 flow (visitor → profile → request → admin approves → organizer creates, edits, adds image key, deletes → admin deletes an event on its details page). Record the steps and result in the README User Experience section; screenshots are taken by the human and not committed by Claude (CLAUDE.md §7).
  - area: test
  - covers: AC-32
  - agent: reviewer (checks the steps) + human
  - files: none (notes go into T-V2)

- [ ] **T-22** Stage smoke test (manual, deferred with the Phase 2 smoke tests, M3 check): same flow on the human's own `dev-<name>` stage with real Cognito users (admin with TOTP) and a real image upload. No deploy without the human asking (CLAUDE.md rule 5).
  - area: test
  - covers: AC-33
  - agent: human (reviewer records the result)
  - files: none

- [x] **T-23** Bug found with feature 018 (2026-12-17): links lose their style on web, e.g. "Neue Veranstaltung" is white text without a background. Expo Router's `<Link asChild>` merges `style` as an object, so a style function on the child is dropped. Affected: `LinkButton`, `TextLink`, the rows of the event list and the back link of the details screen. Use one shared pressable link that keeps hover, pressed and focus styles. Test: the rendered link has the background and the touch target size of a button.
  - area: frontend
  - covers: -
  - agent: implementer
  - files: frontend/src/ui/LinkPressable.tsx (new), LinkButton.tsx, TextLink.tsx, frontend/src/ui/__tests__/*, frontend/src/features/map/EventList.tsx, frontend/src/features/details/EventDetailsScreen.tsx

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 015`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Security, User Experience)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
