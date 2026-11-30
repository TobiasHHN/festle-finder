---
id: 015
title: Admin and organizer screens – organizer request, event management, profile, admin approval and moderation
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-27
---

# 015 – Admin and organizer screens

## Problem / Goal
The backend for every write flow exists (004 events CRUD, 007 image upload, 008 creator approval, 009 admin moderation, 016 profiles), but the Expo web app can only browse (005, 006) and sign in (002). Without screens, FR-7, FR-8, FR-9, FR-10 and FR-11 do not work end-to-end, so milestone M3 (feature freeze) is blocked. This feature adds the remaining screens to the same Expo app: a visitor creates their profile and requests the organizer role, an approved organizer manages their own events (form with map pin, prices, menu, images), and an admin approves or rejects requests under the hidden `/admin` route and deletes any event from the details screen. Outcome: every FR in `GeneralSpecs.md` can be done in the web app, against mocks (`EXPO_PUBLIC_USE_MOCKS=true`) and against a deployed stage.

Frontend only. No backend, API or Terraform change: all routes already exist (CONVENTIONS §2 route map). Two AC blocks: **A – user and organizer** (`/account`, `/organizer/*`) and **B – admin** (`/admin`, details delete button). The blocks touch different folders and can be implemented in parallel.

**Dependencies:** 014 (done), 002 (auth, `refreshSession`), 004, 007, 008, 009, 016 (code merged, unit tests green; deployed-stage smoke tests run together before M2, see ROADMAP), 005 (Leaflet map component), 006 (details screen, image URL helper).

## User stories
- As a **visitor**, I want to enter my first and last name once after my first sign-in so that the platform knows who I am (016).
- As a **visitor**, I want to request the organizer role and see whether it is pending, approved or rejected (FR-7).
- As an **organizer**, I want to see all my events (upcoming, past, removed by an admin) in one list so that I can manage them.
- As an **organizer**, I want to create and edit an event with title, type, date/time, address, map pin, prices and menu, and add up to 5 images (FR-9, FR-10).
- As an **organizer**, I want to delete my own event after a confirmation (FR-9).
- As an **admin**, I want a list of pending organizer requests where I approve or reject each one (FR-8).
- As an **admin**, I want a delete button on any event's details page so that I can remove inappropriate events (FR-11).

## Acceptance criteria
"Mock mode" = `EXPO_PUBLIC_USE_MOCKS=true`. All UI text is German (Q-9); code and identifiers are English. Every screen works on phone and desktop widths (single column, max content width on desktop, NFR-6) and uses the shared theme from 005 (`src/features/map/theme.ts`, or a shared theme module if the plan moves it). The UI only hides actions; the backend enforces all rules (NFR-3, CLAUDE.md rule 1).

### Shared – API client (`frontend/src/api/`)

- **AC-1** (write methods): Given `src/api/client.ts`, then the internal request function supports `GET`, `POST`, `PUT` and `DELETE` with a JSON body (`Content-Type: application/json`) and treats `204` as success without a body. User routes send the User Pool token and `/admin/*` routes the Admin Pool token (as today). Error bodies become `ApiError(status, code, message)` as today.
- **AC-2** (typed route functions): Given `src/api/`, then there is exactly one typed function per route used by this feature: `getMyProfile` (`GET /me/profile`), `createProfile` (`POST /users`), `getMyOrganizerRequest` (`GET /me/organizer-request`), `createOrganizerRequest` (`POST /organizer-requests`), `listMyEvents` (`GET /me/events`, `limit`/`cursor`), `createEvent` (`POST /events`), `updateEvent` (`PUT /events/{id}`), `deleteEvent` (`DELETE /events/{id}`), `requestUpload` (`POST /uploads`), `uploadToS3` (multipart `POST` to the presigned `url`, not our API), `listOrganizerRequests` (`GET /admin/organizer-requests`, `status`/`limit`/`cursor`), `approveOrganizerRequest`, `rejectOrganizerRequest` (`POST /admin/organizer-requests/{userId}/approve|reject`), `adminDeleteEvent` (`DELETE /admin/events/{id}`). Types match the 004, 007, 008, 009 and 016 response shapes (`OrganizerEvent` with `organizerId`, `status`, optional `deletedAt`; `OrganizerRequest`; `Profile`; `UploadTicket`).
- **AC-3** (S3 upload): Given an `UploadTicket` from `requestUpload`, when `uploadToS3(ticket, file)` runs, then it sends one `multipart/form-data` `POST` to `ticket.url` with every entry of `ticket.fields` first and the file as the **last** field named `file`, sends no `Authorization` header, and resolves on `204`. Any other status rejects with `ApiError(status, 'UPLOAD_FAILED', …)`.
- **AC-4** (mock mode): Given mock mode, then every function from AC-2 works without network calls against an in-memory mock store seeded from the existing mock files (`me-events.json`, `organizer-request.json`, `admin-organizer-requests.json`, `upload.json`, plus a new `profile.json`). Writes change the store for the running session (create/edit/delete event, create request, approve/reject, admin delete, create profile), and the mock enforces the same status codes for the cases the UI handles (e.g. `409 REQUEST_PENDING`, `404 PROFILE_NOT_FOUND`, `404 EVENT_NOT_FOUND`). `uploadToS3` resolves without network in mock mode. No real tokens, keys or bucket names are added.

### Block A – user and organizer (`app/account.tsx`, `app/organizer/*`, `src/features/organizer/`, `src/features/profile/`)

**Profile (016)**
- **AC-5** (profile prompt): Given a signed-in User Pool user, when `/account` opens and `GET /me/profile` returns `404 PROFILE_NOT_FOUND`, then a form "Profil anlegen" with "Vorname" and "Nachname" is shown instead of the rest of the account content.
- **AC-6** (profile create): Given the profile form, when the user submits valid names (trimmed, 1–50 chars each, no control characters), then the app calls `POST /users` once, and on `201` or `200` shows the account page with "Hallo <Vorname> <Nachname>". Invalid input shows a German message next to the field and sends no request; a `400` from the server shows its message.
- **AC-7** (profile shown): Given a profile exists, when `/account` opens, then it shows the name, the role ("Besucher" or "Organisator", from `GET /me` groups as today) and a "Abmelden" button. The raw `sub`/groups debug lines from 002 may stay below in a smaller "Technische Details" section.

**Organizer request (008)**
- **AC-8** (request status on account): Given a visitor (no `creator` group) with a profile, then `/account` calls `GET /me/organizer-request` and shows: on `404` a button "Veranstalter werden"; on `pending` "Deine Anfrage wird geprüft (seit <Datum>)"; on `rejected` "Deine Anfrage wurde abgelehnt" plus "Erneut anfragen"; on `approved` see AC-10.
- **AC-9** (request form): Given "Veranstalter werden" or "Erneut anfragen", when the form at `/organizer/request` is shown, then it has "Anzeigename" (pre-filled with "<Vorname> <Nachname>" from the profile), "Kontakt-E-Mail" and "Notiz (optional)" with a live counter up to 500. Client checks mirror 008 AC-2 (display name 1–100, plausible e-mail ≤ 254, note ≤ 500). On submit it calls `POST /organizer-requests`; on `201` it returns to `/account` showing the pending state. `409 REQUEST_PENDING` and `409 ALREADY_APPROVED` show a matching German message and the current status; `400` shows the server message.
- **AC-10** (approval → token refresh, ADR-005): Given `GET /me/organizer-request` returns `approved` but `GET /me` groups do not contain `creator`, when `/account` loads, then the app calls `refreshSession()` **once**, re-fetches `GET /me`, and shows "Du bist jetzt Veranstalter" with a link "Meine Veranstaltungen". If the group is still missing after the refresh, it shows "Bitte melde dich ab und wieder an" instead of looping.

**My events (004, 009)**
- **AC-11** (organizer guard): Given a user who is signed out, or signed in without `creator` (from `GET /me`), when they open any `/organizer/events*` route, then the screen shows "Nur für freigeschaltete Veranstalter" with a link to `/account` and makes no organizer API call. Creators see a link "Meine Veranstaltungen" on `/account` and in the start screen header.
- **AC-12** (list): Given a creator, when `/organizer/events` opens, then it calls `GET /me/events` and lists the events in API order (by `startsAt`) with title, local date/time (005 formatter), city and a status label: "Veröffentlicht", "Vergangen" (published and `startsAt` in the past) or "Von einem Admin entfernt am <Datum>" (`status = deleted`, `deletedAt`). If `nextCursor` is set, a "Mehr laden" button loads the next page and appends it. An empty list shows "Noch keine Veranstaltungen" and the "Neue Veranstaltung" button.
- **AC-13** (row actions): Given a published event in the list, then it has "Ansehen" (`/events/{id}`), "Bearbeiten" (`/organizer/events/{id}/edit`) and "Löschen". A deleted event has none of these actions.
- **AC-14** (owner delete): Given "Löschen", when the user confirms the in-app dialog "Veranstaltung „<Titel>“ wirklich löschen? Bilder werden ebenfalls gelöscht.", then the app calls `DELETE /events/{id}` and on `204` removes the row. Cancel sends nothing. `404` removes the row and shows "Die Veranstaltung existiert nicht mehr"; other errors keep the row and show an error message.

**Event form (004)**
- **AC-15** (fields): Given `/organizer/events/new` or `/organizer/events/{id}/edit`, then the form has: Titel, Beschreibung (multiline), Art (the 6 types with the German labels from 005), Beginn and optional Ende (local date and time, sent as UTC ISO-8601), Adresse (Straße, PLZ, Ort, Land, default "DE"), Standort (AC-16), Preise (AC-17), Speisekarte (AC-17).
- **AC-16** (map pin): Given the Standort section, then it shows the Leaflet map from 005 (web) and two number fields "Breitengrad"/"Längengrad". Clicking the map sets the pin and fills both fields; editing the fields moves the pin. With no pin set, the map centers on the 005 start position. On non-web platforms only the number fields are shown.
- **AC-17** (prices + menu): Given the Preise section, then the user can add and remove rows of label + amount in euros (input `10,50` → `1050` cents, currency `EUR`), up to 20 rows. Given the Speisekarte section, then rows of name + optional price, up to 100 rows. Empty lists are sent as `[]`.
- **AC-18** (client validation): Given invalid input per the 004 validation table (required fields, lengths, `endsAt ≥ startsAt`, lat/lng ranges, amounts 0…100 000,00 €, and on create `startsAt` not in the past), when the user presses "Speichern", then the first invalid field shows a German message and no request is sent. A `400 VALIDATION_ERROR` from the server is shown at the top of the form with its message.
- **AC-19** (create): Given a valid new event, when "Speichern" is pressed, then the app calls `POST /events` once (button disabled while saving) and on `201` navigates to `/organizer/events/{id}/edit` with the note "Gespeichert. Du kannst jetzt Bilder hinzufügen." (images need an existing event, 007 AC-13).
- **AC-20** (edit): Given `/organizer/events/{id}/edit`, then the form loads the event via `GET /events/{id}` (006) and pre-fills every field, including `imageKeys`. "Speichern" sends `PUT /events/{id}` with the full body **and** the current `imageKeys` list, and on `200` shows "Gespeichert". `404` shows "Veranstaltung nicht gefunden" with a link to `/organizer/events`; `403` shows "Das ist nicht deine Veranstaltung".

**Images (007)**
- **AC-21** (add image): Given the edit form with fewer than 5 images, when the user picks a file ("Bild hinzufügen", web file picker accepting `image/jpeg, image/png, image/webp`), then the app rejects other types and files > 5 MB with a German message and no request; otherwise it calls `POST /uploads` with `contentType` and `size`, uploads with `uploadToS3`, and appends the returned `key` to the image list with a progress/"Lädt hoch …" state. The new key is only stored on the event after "Speichern" (AC-20). A failed upload shows an error and leaves the list unchanged.
- **AC-22** (manage images): Given images in the edit form, then each shows a preview (CloudFront URL from the 006 helper for stored keys, local preview for new uploads; filename text if no `EXPO_PUBLIC_CLOUDFRONT_DOMAIN` is set) with "Nach vorne", "Nach hinten" and "Entfernen". The first image is labeled "Titelbild". With 5 images, "Bild hinzufügen" is disabled. Removing only changes the list; the backend deletes removed objects after "Speichern" (007 AC-15), which the form explains in a short hint.
- **AC-23** (unsaved changes): Given the edit form has unsaved changes (fields or images), when the user navigates away via the in-app "Zurück" link, then a confirmation "Ungespeicherte Änderungen verwerfen?" is shown.

### Block B – admin (`app/admin/*`, `src/features/admin/`, details screen)

- **AC-24** (admin guard + entry): Given no admin session, when `/admin` or any `/admin/*` screen except `/admin/login` and `/admin/auth/callback` opens, then it redirects to `/admin/login`. After a successful admin sign-in (002 AC-18), `/admin/login` leads to `/admin`. No link to `/admin` appears in the user UI (hidden route, Q-8); in mock mode the existing "Als Admin" button stays.
- **AC-25** (dashboard): Given an admin session, then `/admin` shows the title "Administration", the admin `sub` from `GET /admin/me`, an "Abmelden" button (admin session only), the organizer request list (AC-26) and a link "Veranstaltungen moderieren" to `/` with the hint that events are deleted from their details page.
- **AC-26** (request list): Given `/admin`, then it calls `GET /admin/organizer-requests?status=pending` and shows each request (oldest first) with display name, contact e-mail, note, and request date. A filter "Offen / Freigegeben / Abgelehnt" switches the `status` parameter. "Mehr laden" follows `nextCursor`. Empty: "Keine offenen Anfragen".
- **AC-27** (approve/reject): Given a pending request, when the admin presses "Freigeben" or "Ablehnen" and confirms, then the app calls the matching route once (both buttons of that row disabled while it runs), and on `200` removes the row from the pending list with the message "Freigegeben" / "Abgelehnt". `409 REQUEST_NOT_PENDING` removes the row and shows "Wurde bereits entschieden"; `404 USER_NOT_FOUND` / `ORGANIZER_REQUEST_NOT_FOUND` shows "Benutzer oder Anfrage nicht gefunden"; `500` keeps the row and shows "Fehler, bitte erneut versuchen" (008 AC-11 allows retry).
- **AC-28** (delete on details): Given an admin session, when the 006 details screen `/events/{id}` is shown, then it has a button "Veranstaltung löschen (Admin)". Without an admin session the button is not rendered. On confirm ("Veranstaltung „<Titel>“ für alle Nutzer entfernen?") the app calls `DELETE /admin/events/{id}`; on `204` it navigates to `/` with the notice "Veranstaltung entfernt"; `404` shows "Die Veranstaltung existiert nicht mehr"; other errors keep the page and show an error message.
- **AC-29** (session expiry): Given any admin or organizer call returns `401`, then the screen shows "Sitzung abgelaufen" with "Erneut anmelden" (admin → `/admin/login`, user → user sign-in) instead of a generic error.

### Quality
- **AC-30** (tests): Given `frontend/`, when `npm run typecheck` and `npm test` run, then both are green. Unit/component tests with a mocked API client cover AC-1..AC-29: client methods and `uploadToS3` field order (with mocked `fetch`), mock store behavior, money/date conversion, form validation, guards, the refresh-once logic (AC-10), list states and every handled error code.
- **AC-31** (build + secrets): Given `npx expo export --platform web`, then it succeeds, and `npm run check:build && npm run check:secrets` pass. No token, refresh token, presign field or personal data (name, e-mail, note) is written to `console` or to `localStorage`.
- **AC-32** (end-to-end in mock mode): Given mock mode, when a tester signs in as visitor → creates the profile → requests the organizer role, then as admin approves it, then as organizer creates an event, edits it, adds an image key and deletes it, then as admin deletes another event from its details page, then every step works without a backend. The steps and screenshots go to the README User Experience section.
- **AC-33** (end-to-end on a stage): Given a deployed `dev-<name>` stage, when the AC-32 flow runs with real Cognito users (admin with MFA) and a real image upload, then it succeeds (runs with the deferred smoke tests, ROADMAP Phase 2 note, and is the M3 check).

## API contract
No new or changed routes. This feature consumes:

| Method | Path | Auth | Defined in | Used by |
|---|---|---|---|---|
| GET | `/me` | user | 002/003 | AC-7, AC-10, AC-11 |
| GET / POST | `/me/profile`, `/users` | user | 016 | AC-5..AC-7 |
| GET | `/me/organizer-request` | user | 008 | AC-8, AC-10 |
| POST | `/organizer-requests` | viewer | 008 | AC-9 |
| GET | `/me/events?limit=&cursor=` | creator | 004/009 | AC-12 |
| POST | `/events` | creator | 004 | AC-19 |
| GET | `/events/{id}` | public | 006 | AC-20, AC-28 |
| PUT / DELETE | `/events/{id}` | creator (owner) | 004/007 | AC-14, AC-20 |
| POST | `/uploads` + S3 presigned POST | creator | 007 | AC-21 |
| GET | `/admin/me` | admin | 002 | AC-25 |
| GET | `/admin/organizer-requests?status=&limit=&cursor=` | admin | 008 | AC-26 |
| POST | `/admin/organizer-requests/{userId}/approve` \| `/reject` | admin | 008 | AC-27 |
| DELETE | `/admin/events/{id}` | admin | 009 | AC-28 |

Request/response shapes are those of the defining specs. The event form body is the 004 request body; `PUT` adds `imageKeys` (007 AC-10).

New frontend routes (Expo Router): `/organizer/request`, `/organizer/events`, `/organizer/events/new`, `/organizer/events/[id]/edit`, `/admin` (index). `/account`, `/admin/login` and `/events/[id]` are extended.

## Data model / access patterns
None new. The screens trigger the existing access patterns through the API: AP-2 (event by id, edit pre-fill), AP-3 (my events), AP-4 (requests by status), AP-5 (own request), plus the 016 profile `GetItem`/`PutItem`. No `Scan`.

## Non-functional
- **Security:** authorization stays in the backend (NFR-3); guards and hidden buttons are UX only. Admin and user sessions stay separate (002): admin calls use only the Admin Pool token, user calls only the User Pool token. The admin route is not linked from the user UI. Destructive actions (owner delete, admin delete, approve/reject) need an in-app confirmation. Personal data from requests (contact, note) is shown only on admin screens and to the owner and never logged. Uploads go directly to S3 with the presigned policy (007); the app never sees AWS credentials beyond the presign fields and does not log them.
- **Performance:** the request and event lists page with `limit=20`. Images are not resized on the client (see Out of scope); the 5 MB limit is checked before requesting a presign. The Leaflet map in the form is loaded only on web (`*.web.tsx`, ADR-003).
- **Cost / scale-to-zero:** no new AWS resources. Only per-request costs of existing routes, plus S3 PUT/storage for uploaded images. Static web build stays on S3 + CloudFront.

## Out of scope
- Any backend, API, IaC or IAM change.
- Client-side image resizing/compression, cropping, drag-and-drop reordering (buttons only), and cleaning up uploads that were never saved to an event (orphans, accepted in 007).
- Editing or deleting the profile (016 has no route), revoking `creator`, admin notes or rejection reasons, e-mail notifications.
- An admin event list/search route (009 out of scope); admins find events through the public map and details.
- Restoring admin-deleted events; editing events with `status = deleted`.
- Showing the organizer's name on public events.
- Native iOS/Android image picking and map pin (web first, NFR-6); native gets the number fields only.
- Fully German Cognito Hosted UI pages (002 open question).

## Open questions
- [x] **File picker:** plain `<input type="file">` in a `*.web.tsx` component vs. `expo-image-picker` (new dependency, also works on native). Decide in `/spec-plan`. Default: web file input, no new dependency. (owner: Tobias Kuder) **Resolved 2026-11-27 (plan):** web file input in `ImagePicker.web.tsx`, no new dependency.
- [x] **Date/time input:** native `<input type="datetime-local">` on web vs. separate date + time text fields. Decide in `/spec-plan`. Default: `datetime-local` on web, text fields with format hint elsewhere. (owner: Tobias Kuder) **Resolved 2026-11-27 (plan):** `datetime-local` on web, `TT.MM.JJJJ HH:MM` text field on native, pure conversion helpers.
- [x] **Shared theme:** the theme lives in `src/features/map/theme.ts`. Move it to `src/theme.ts` (small shared change, announce it) or import it from the map feature? Decide in `/spec-plan`. (owner: Tobias Kuder) **Resolved 2026-11-27 (plan):** keep it in `map/theme.ts` and import cross-feature (as 006); move later.
- [ ] Reviewer still to be named. (owner: Tobias Kuder)

## README impact
- [ ] Architecture – none (no new components; screens use existing routes).
- [ ] Infrastructure as Code – none.
- [x] Security – role-based UI on top of backend enforcement (NFR-3), separate admin session on a hidden route, token refresh after approval (ADR-005), confirmations for destructive actions, direct-to-S3 uploads.
- [ ] Monitoring – none.
- [x] User Experience – profile, organizer request, my-events list, event form with map pin, prices, menu and images, admin approval queue and moderation; mock-mode walkthrough (AC-32) with screenshots.
- [ ] Scalability & Load Testing – none.
- [ ] Pricing – none (no new resources; image storage already covered by 007).
