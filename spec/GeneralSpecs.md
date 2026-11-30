# General Specs – Party Radar

> Product-level spec. Every feature spec in `spec/features/` must be consistent with this file.
> Changes here are agreed by the whole team (note them in the changelog at the bottom).
> Related: `spec/architecture/ARCHITECTURE.md` (how), `spec/ROADMAP.md` (when), `spec/CONVENTIONS.md` (shared API + data rules).

## 0. Original brief (unchanged)

Die App „Party Radar“ solle eine Lösung bieten, bei der alle die gerne Veranstaltungen oder Feste besuchen zufriedengestellt werden. Die App soll eine Plattform bieten bei der Veranstalter ihr Fest oder Veranstaltung in der App eintragen können. Nutzer können alle Veranstaltungen in der Nähe auf einer Karte sehen. Es soll ein Filter für Ort, Datum und Art der Veranstaltung geben. Zudem soll es möglich sein weitere Informationen in der App über eine Veranstaltung zu erfahren, wie Adresse, Speisekarte oder Preise. Für Nutzer soll die App kostenfrei sein.

- Backend in Go
- Frontend: Expo
- Login with 3 user groups (2 Cognito pools)
- Admin: Veranstalter muss von Admin bestätigt werden
- Admin: Löschen von Veranstaltungen
- Infra: AWS (`spec/architecture/ARCHITECTURE.md`)

---

## 1. Goal

A free platform where organizers (Veranstalter) publish events and visitors find events near them on a map. It runs serverless on AWS and **scales to zero**, so it costs next to nothing when idle.

## 2. Roles

| Role | Cognito | How you get it | Can do |
|---|---|---|---|
| **Anonymous** | – | Nobody logs in | Browse map/list, filter, view event details |
| **Visitor** (`viewer`) | User Pool, **no group** (token without `creator`) | Self sign-up, nothing to assign (feature 002) | Same as anonymous + request the organizer role |
| **Organizer** (`creator`) | User Pool, group `creator` | Self sign-up → request organizer role → **admin approves** | Everything a visitor can + create/edit/delete **own** events, upload images |
| **Admin** | Admin Pool (separate) | Created manually, no self sign-up, MFA | Approve/reject organizer requests, delete **any** event |

## 3. Domain model

**Event** (Veranstaltung)

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string (ULID) | yes | server-generated |
| `title` | string ≤ 100 | yes | |
| `description` | string ≤ 2000 | no | |
| `type` | enum | yes | Fixed enum: `party`, `festival`, `concert`, `street_fest`, `club`, `other` (Q-3) |
| `startsAt`, `endsAt` | ISO-8601 datetime | yes / no | `endsAt` ≥ `startsAt` |
| `address` | street, zip, city, country | yes | shown in details |
| `location` | `{lat, lng}` | yes | Map pin set by the organizer. No geocoding; `address` is plain text (Q-5) |
| `prices` | list of `{label, amount, currency}` | no | `amount` in cents, e.g. `{"label": "Eintritt", "amount": 1050, "currency": "EUR"}` |
| `menu` | list of `{name, price?}` | no | Speisekarte. `price` uses the money format (CONVENTIONS §2) (Q-6) |
| `imageKeys` | list of S3 keys, max 5 | no | via presigned upload |
| `organizerId` | Cognito `sub` | yes | owner |
| `status` | `published` \| `deleted` | yes | admin delete = soft delete (audit) |
| `createdAt`, `updatedAt` | datetime | yes | |

**Organizer request**: `userId`, `displayName`, `contact` (e-mail), `note` (≤ 500 chars), `status` (`pending` | `approved` | `rejected`), `decidedBy`, `decidedAt`. See Q-7.

## 4. Functional requirements

| ID | Requirement | Role | Feature |
|---|---|---|---|
| FR-1 | Sign up, sign in, sign out (User Pool) | all users | 002 |
| FR-2 | Separate admin sign-in (Admin Pool) | admin | 002 |
| FR-3 | Map of events around my position (or a chosen place), default radius 25 km | anyone, no login | 005 |
| FR-4 | Filter by place (city / radius), date range and event type. Filters combine | anyone, no login | 005 |
| FR-5 | List view of the same results, sorted by date | anyone, no login | 005 |
| FR-6 | Event details: address, date/time, prices, menu, images, description | anyone, no login | 006 |
| FR-7 | Request organizer role | visitor | 008, 015 (UI) |
| FR-8 | Approve / reject organizer requests; approval adds the user to `creator` | admin | 008, 015 (UI) |
| FR-9 | Create, edit, delete own events | organizer | 004 |
| FR-10 | Upload up to 5 images per event | organizer | 007 |
| FR-11 | Delete any event | admin | 009, 015 (UI) |
| FR-12 | Past events are hidden from map/list by default | anyone | 005 |

## 5. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | **Scale to zero**: no resources billed per hour (see architecture). Idle cost < 1 €/month excluding the domain |
| NFR-2 | Free for users: no payment features |
| NFR-3 | Authorization is enforced in the backend for every route; the UI only hides buttons |
| NFR-4 | Load test (feature 012): ≥ 100 concurrent users on event search without errors |
| NFR-5 | Images: JPEG/PNG/WebP, ≤ 5 MB |
| NFR-6 | Web first: the Expo web build must work on phone and desktop browsers. Native iOS/Android only if time is left |

## 6. Decisions & open questions

**Decided:**
- Map, list and event details work **without login** (public API routes).
- **Web first** (S3/CloudFront). Native apps only if time is left.
- Event `type` is a fixed enum: `party`, `festival`, `concert`, `street_fest`, `club`, `other` (Q-3).
- Nearby search uses geohash cells on GSI1 (Q-4, ADR-004).
- `location` is a map pin set by the organizer. The address is plain text, with no geocoding (Q-5).
- The menu is a list of `{name, price?}`, where `price` uses the money format (Q-6).
- Organizer request: display name, contact e-mail and a note of ≤ 500 chars (Q-7).
- Admin UI: same Expo app, hidden `/admin` route, separate login against the Admin Pool. Built in feature 015 (Q-8).
- UI in German, code and docs in English (Q-9).
- Map: Leaflet + OpenStreetMap tiles on web (ADR-003).

**Open:**

_No open questions._

## 7. Out of scope

Ticket sales or payments, chat, social features (friends, comments, ratings), push notifications, recurring events, native app store releases.

## Changelog

| Date | Change |
|---|---|
| 2026-10-27 | Expanded original brief into roles, domain model, FR/NFR, open questions |
| 2026-10-27 | Decided: public browsing (Q-1), web first (Q-2). Geo query still TBD. Trimmed NFRs |
| 2026-11-03 | Resolved Q-3…Q-9 with defaults; geo = geohash (ADR-004); map library still open (ADR-003) |
| 2026-11-03 | Map library: Leaflet + OSM (ADR-003) |
| 2026-11-25 | Feature 002: visitor role = User Pool token without `creator`; no `viewer` group is assigned |
