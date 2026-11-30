---
id: 014
spec: ./spec.md
---

# 014 – Plan

## Approach
New Expo project in `frontend/` (latest Expo SDK, TypeScript strict, Expo Router), web first (ARCHITECTURE §4, NFR-6). Scaffold it with `npx create-expo-app@latest frontend --template blank-typescript`, then add Expo Router and the web dependencies with `npx expo install` so the versions match the SDK. Do not hand-pin versions. `app.json` sets `web.output = "single"` and `web.bundler = "metro"`, so the export is a static SPA. Unknown paths reach the app through the 001 CloudFront 403/404 → `/index.html` mapping, and Expo Router then shows `+not-found`.

Layout (CONVENTIONS §4):
```
frontend/
  package.json  app.json  tsconfig.json  babel.config.js (only if the template needs it)  jest config in package.json
  .env.example  .gitignore
  app/_layout.tsx            # Stack, no header customisation yet
  app/index.tsx              # renders <HealthStatus/>
  app/+not-found.tsx         # "Seite nicht gefunden" + <Link href="/">
  src/config.ts              # parseConfig(env) (pure) + config (static process.env reads)
  src/api/client.ts          # request(), ApiError, setTokenProvider, getHealth, getMe
  src/api/types.ts           # Health, Me, ApiErrorBody
  src/api/mocks/health.json  me.json
  src/features/health/HealthStatus.tsx  useHealth.ts
  scripts/check-no-secrets.sh
```

Key implementation points:
- **Env inlining:** Expo only inlines `process.env.EXPO_PUBLIC_X` when it is read with that exact static syntax (no destructuring, no `process.env[key]`). So `config.ts` reads the three variables statically and passes them to the pure `parseConfig({ apiUrl, useMocks, mapTileUrl })`, which the tests call directly. `parseConfig` removes trailing slashes from `apiUrl`, sets `useMocks` only for the exact string `"true"`, applies the OSM default tile URL, and throws `Error("EXPO_PUBLIC_API_URL is not set ...")` when mocks are off and the URL is empty.
- **Client:** `request<T>(path, init?)`. In mock mode it returns the mock JSON from a `path → json` map and never calls `fetch`. Otherwise it calls `fetch(apiUrl + path)` with `Accept: application/json`, and with `Authorization: Bearer <t>` when `tokenProvider` returns a non-null token. On 2xx it returns `json as T`. On non-2xx it parses `{error:{code,message}}` into `ApiError(status, code, message)`, or `code "UNKNOWN"` if the body has a different shape. A rejected fetch becomes `ApiError(0, "NETWORK_ERROR", …)`. `setTokenProvider(fn | null)` is a module-level hook, which is where 002 plugs in. The client receives the config through a small `configureClient(cfg)` / default import, so the tests can switch mock mode without env tricks.
- **Home screen:** `useHealth()` has the states `loading | ok | error(code)` and a `retry()`. `HealthStatus` shows "Party Radar" plus "Lade …", "API erreichbar", or "API nicht erreichbar (<code>)" with a `Pressable` "Erneut versuchen". Only RN primitives, no UI library.
- **Mocks** use the exact 003 shapes: `{"status":"ok"}` and `{"sub":"mock-sub","groups":["viewer"],"issuer":"https://cognito-idp.eu-central-1.amazonaws.com/mock"}`.

## Affected components
- [ ] `infra/` – none. The CORS block goes into the future `api` module (003/011), with the values from the spec.
- [ ] `backend/` – none
- [x] `frontend/` – the new project above
- [ ] `loadtest/` – none
- [x] docs – CLAUDE.md §8 frontend commands; on approval ARCHITECTURE §4 CORS and the CONVENTIONS changelog (spec open question 2)

## IaC changes
None. Static files are hosted by 001 and uploaded by 011.

## API / handler changes
None. The app consumes `GET /health` and `GET /me` (003).

## Frontend changes
See Approach. There is no role-based UI and no auth yet.

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| – | – | No new AWS principals or permissions |

- The bundle contains only `EXPO_PUBLIC_*` values (API URL and tile URL, both public).
- `.gitignore` covers `.env`, `.env*.local`, `dist/`, `node_modules/` and `.expo/`.
- `scripts/check-no-secrets.sh` greps git-tracked files under `frontend/` and `dist/` for AWS key patterns (`AKIA[0-9A-Z]{16}`, `aws_secret_access_key`), `.env` files and JWT-like strings (`eyJ[A-Za-z0-9_-]{10,}\.`), and exits 1 on any hit.
- CORS: the contract is in the spec. Local dev uses mock mode or the deployed dev-stage API, which has `localhost:8081` in its allowed origins. There is no CORS in the Go server (spec open question 1, resolved this way).
- The token is never logged.

## Observability
- **Logs:** none (client only). Errors are shown in the UI, nothing is sent anywhere.
- **Metrics / alarms:** none (010 covers the API and CloudFront).

## Test strategy
Jest with the `jest-expo` preset and `@testing-library/react-native`. Router tests use `renderRouter` from `expo-router/testing-library`. `fetch` is mocked with `jest.fn()`, so there is no network.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | quality gate: `tsc` strict + jest suite; layout check by review | `cd frontend && npm ci && npx tsc --noEmit && npm test` |
| AC-2 | build check: export, then assert `dist/index.html` exists and `dist/_expo/static/js/web/*-<hash>.js` exists (`scripts/check-build.sh`) | `cd frontend && npx expo export --platform web && ./scripts/check-build.sh` |
| AC-3 | unit `src/config.test.ts`: trailing slash, useMocks only for `"true"`, tile default/override, throws with the variable name; grep test that no other `src/`/`app/` file reads `process.env.EXPO_PUBLIC` | `npm test` |
| AC-4 | unit `src/api/client.test.ts`: URL + Accept header, 2xx typed body, 404 with error body → ApiError code, non-JSON 500 → `UNKNOWN`, fetch reject → `NETWORK_ERROR` | `npm test` |
| AC-5 | unit `client.test.ts`: provider → Bearer header; no provider / `null` → no header | `npm test` |
| AC-6 | unit `client.test.ts`: mock mode returns health.json/me.json, `fetch` not called | `npm test` |
| AC-7 | component `src/features/health/HealthStatus.test.tsx`: loading → "API erreichbar"; failure → "API nicht erreichbar" + code; press "Erneut versuchen" → second call | `npm test` |
| AC-8 | router `app/not-found.test.tsx`: `renderRouter` at `/gibt-es-nicht` → "Seite nicht gefunden" + link to `/`; manual check on CloudFront after 011 | `npm test` |
| AC-9 | `scripts/check-no-secrets.sh` over tracked files + `dist/`; `.gitignore` entries | `cd frontend && ./scripts/check-no-secrets.sh` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A newer Expo SDK changes templates or the web export path (`_expo/static/...`) | medium | low | Use `npx expo install`. `check-build.sh` matches any hashed JS under `dist/` and does not hard-code the path |
| `jest-expo` / `expo-router/testing-library` version mismatch | medium | medium | Install with `npx expo install jest-expo`. If `renderRouter` breaks, test `+not-found` as a plain component and verify routing manually |
| Env vars not inlined because of a non-static access | medium | high | Static reads only in `config.ts`, plus a grep test (AC-3) |
| CORS not configured when the api module lands | medium | high (M1 broken) | Values are fixed in the spec and in ARCHITECTURE §4; 011 checks them |
| OSM tile policy (later, 005) | low | low | Tile URL is configurable (ADR-003) |

## ADRs needed
- None. CORS is decided in the spec (option 1, ARCHITECTURE §4). The map library is ADR-003, which the team still has to set to `accepted`.
