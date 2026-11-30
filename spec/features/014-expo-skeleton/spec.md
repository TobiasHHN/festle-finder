---
id: 014
title: Expo skeleton – web-first app, env config, API client, web build
owner: Philipp Storz
reviewer: TBD
status: done   # -> done
created: 2026-11-19
---

# 014 – Expo skeleton – web-first app, env config, API client, web build

## Problem / Goal
Stream C needs a common Expo project to build features 005, 006, 015 and 002 (login) on. Feature 011 needs a static web build to upload to the S3 site bucket from 001. This feature creates `frontend/`: an Expo app (TypeScript strict, Expo Router, CONVENTIONS §4) that gets its config only from `EXPO_PUBLIC_*` variables, calls the API through a typed client with a mock mode, and exports to static files with `npx expo export --platform web`. The app has a single screen that shows whether the API is reachable (`GET /health`, feature 003). Outcome: the browser loads the app from CloudFront, and the app talks to the API. This is the frontend half of milestone M1.

## User stories
- As a **frontend engineer**, I want a working Expo project with a typed API client and mock data so that I can build 005/006/015 without waiting for the backend.
- As a **platform engineer (011)**, I want one command that builds static web files so that the deploy script can sync them to S3.
- As an **auth engineer (002)**, I want a hook point in the API client for the ID token so that login only has to provide a token.
- As a **visitor**, I want to open the web app and see that the service is reachable.

## Acceptance criteria
Automated tests run offline with Jest (`jest-expo`) and `@testing-library/react-native`. They need no network access and no AWS.

- **AC-1** (project and quality gate): Given `frontend/`, when `npm ci`, `npx tsc --noEmit` and `npm test` run, then all pass. `tsconfig.json` has `"strict": true`. Routing uses Expo Router: screens live in `app/`, feature code in `src/features/<feature>/`, the API client in `src/api/`.
- **AC-2** (web build): Given `frontend/`, when `npx expo export --platform web` runs, then `dist/` contains `index.html` and JS/CSS assets with a content hash in their file names. The output is static (web output `single`, no server functions), so it can be served from S3 + CloudFront (001) as is.
- **AC-3** (config): Given the build environment, when the app starts, then `src/config.ts` is the only module that reads `process.env.EXPO_PUBLIC_*`. It provides `apiUrl` (`EXPO_PUBLIC_API_URL`, trailing slash removed), `useMocks` (`EXPO_PUBLIC_USE_MOCKS === "true"`) and `mapTileUrl` (`EXPO_PUBLIC_MAP_TILE_URL`, default `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, ADR-003). If `useMocks` is false and `apiUrl` is empty, the config throws an error that names the missing variable. `frontend/.env.example` lists every variable. `.env` and `.env.*.local` are gitignored.
- **AC-4** (API client): Given `src/api/client.ts`, when a route function is called, then it sends the request to `<apiUrl><path>` with `Accept: application/json`. It returns the typed body on 2xx. On non-2xx it throws `ApiError { status, code, message }`, parsed from the error format in CONVENTIONS §2. A body that is not in that format, or a network failure, gives `code = "NETWORK_ERROR"` or `"UNKNOWN"`. There is one typed function per route: `getHealth()` → `{ status: "ok" }` and `getMe()` → `{ sub, groups, issuer }` (shapes from 003).
- **AC-5** (token hook): Given a token provider registered with `setTokenProvider(fn)`, when a route function is called, then the request carries `Authorization: Bearer <token>`. Without a provider, or when it returns `null`, no `Authorization` header is sent. Feature 002 plugs in here.
- **AC-6** (mock mode): Given `EXPO_PUBLIC_USE_MOCKS=true`, when `getHealth()` or `getMe()` is called, then the result comes from `src/api/mocks/health.json` / `me.json` (exact 003 shapes), and `fetch` is never called.
- **AC-7** (home screen): Given the app is opened at `/`, then it shows the title "Party Radar" and first a loading state. When `GET /health` returns 200, the screen shows "API erreichbar". When the call fails, it shows "API nicht erreichbar" with the error code, plus a button "Erneut versuchen" that repeats the call. The UI text is German (Q-9).
- **AC-8** (unknown routes): Given a path that does not exist (e.g. `/gibt-es-nicht`), when it is opened, then the Expo Router `+not-found` screen shows "Seite nicht gefunden" with a link to `/`. Together with the 001 mapping of 403/404 to `/index.html`, deep links therefore load the app instead of a CloudFront error.
- **AC-9** (no secrets): Given the repo and the `dist/` output, then they contain no AWS keys, tokens or `.env` files. Only `EXPO_PUBLIC_*` values, which are public by design, end up in the bundle.

## API contract
No new routes. The app consumes these routes from feature 003:

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| GET | `/health` | none | 200 `{ "status": "ok" }` | – |
| GET | `/me` | any signed-in user | 200 `{ "sub", "groups", "issuer" }` | 401 |

`getMe()` is only implemented and tested with mocks here. It is used by 002 once login exists.

### CORS (decision for ARCHITECTURE §4 "CORS")
The website (CloudFront domain) and the API (`execute-api` domain) have different origins. We use **CORS on the HTTP API** (option 1). We do not use a CloudFront `/api/*` behavior (option 2), because the 001 distribution maps every 403/404 to `/index.html` with status 200, which would also hide API errors behind that behavior.

| Setting | Value |
|---|---|
| `allow_origins` | `https://<cloudfront-domain>` of the same stage; on `dev-*` stages also `http://localhost:8081` (Expo dev server) |
| `allow_methods` | `GET, POST, PUT, DELETE, OPTIONS` |
| `allow_headers` | `Authorization, Content-Type` |
| `max_age` | 3600 |

The setting is implemented in the Terraform `api` module, which is built for 003/011. It is not part of this feature. 014 only fixes the contract and reads the API URL from `EXPO_PUBLIC_API_URL`.

## Data model / access patterns
None. This feature does not access DynamoDB.

## Non-functional
- **Security:** no secrets in the bundle (AC-9). The token goes only into the `Authorization` header and is never logged or kept in `localStorage` by this feature (002 decides token storage). Role-based UI comes later and is UX only (NFR-3).
- **Performance:** static assets come from the CloudFront edge. Hashed assets can be cached for a long time, while `index.html` is `no-cache` (001, ARCHITECTURE §4). The home screen makes one request.
- **Cost / scale-to-zero:** static files on S3 + CloudFront only, no new AWS resources. Idle cost is about $0 (NFR-1). Map tiles are not loaded yet (005).
- **Compatibility:** web first (NFR-6). The app must render on current mobile and desktop browsers. Native builds are not tested.

## Out of scope
- Login, sign-up and token storage (002). Only the `setTokenProvider` hook exists.
- Tabs or navigation beyond `/` and not-found, the map and the event list (005), event details (006), the admin route and organizer screens (015).
- The Leaflet map component. Only `mapTileUrl` is in the config.
- Uploading `dist/` to S3 and the CloudFront invalidation (011).
- CORS in Terraform (`api` module, 003/011) and CORS in the local Go server.
- Native iOS/Android builds and app store config.

## Open questions
- [x] Local development against `go run ./cmd/api` (localhost:8080) needs CORS in the Go server, or a dev proxy. Resolved in plan.md: use mock mode or the deployed dev-stage API for local frontend work; no CORS in the Go server. (owner: Philipp Storz)
- [x] On approval, record the CORS decision in ARCHITECTURE §4 and add a CONVENTIONS changelog entry (team agreement). Done 2026-11-19. (owner: Philipp Storz)
- [ ] Reviewer to be named. (owner: team)

## README impact
- [x] Architecture – static Expo web export on S3 + CloudFront, CORS on the HTTP API (option 1) and why.
- [ ] Infrastructure as Code – none (011 uploads the build).
- [ ] Security – none beyond "no secrets in the bundle", which 002 covers in the Security section.
- [ ] Monitoring – none.
- [x] User Experience – web-first Expo app, how to run it (`npx expo start`, mock mode), web build.
- [ ] Scalability & Load Testing – none.
- [ ] Pricing – none (static hosting is covered by 001).
