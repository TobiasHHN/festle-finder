# Cloud Computing

## Architecture

> TODO: overview diagram and ADR links from `spec/architecture/` and `spec/decisions/` are missing (features 001 and 003 are not done yet)

### Frontend hosting (feature 014)

The Expo web app is exported to static files with `npx expo export --platform web` (`web.output = "single"`, see `frontend/app.json`). The export is about 1.2 MB, and the JS bundles have content hashes in their file names. The files are served from the private S3 site bucket through CloudFront with OAC (feature 001).

- **Deep links:** CloudFront maps 403 and 404 responses to `/index.html` (status 200). Expo Router then renders `app/+not-found.tsx` for unknown paths.
- **API calls** go cross-origin from the CloudFront domain to the API Gateway HTTP API. CORS is set on the HTTP API: `allow_origins` is the stage's CloudFront domain, plus `http://localhost:8081` on `dev-*` stages.
- **No `/api/*` CloudFront behavior:** the 403/404 → `/index.html` mapping would hide API errors behind that behavior, so it was rejected.
- **Configuration** comes only from build-time `EXPO_PUBLIC_*` variables. They are public and contain no secrets.

> TODO: the CORS settings are specified but not yet in Terraform (`api` module, features 003 and 011)

Sources: [spec/features/014-expo-skeleton/spec.md](spec/features/014-expo-skeleton/spec.md) (CORS decision), [spec/architecture/ARCHITECTURE.md](spec/architecture/ARCHITECTURE.md) §4.

## Infrastructure as Code

> TODO: IaC stacks from `infra/` and deploy scripts from feature 011 (features 001, 011)

## Security

> TODO: Cognito pools and groups, IAM policies, OAC, presigned uploads, admin approval (features 002, 007, 008, 009)

## Monitoring

> TODO: CloudWatch log groups and retention, alarms, budget alert (feature 010)

## User Experience

> TODO: screenshots, map, filters, event details and admin/organizer screens are missing (features 005, 006, 015 are not done yet)

### App skeleton (feature 014)

Web-first Expo app (Expo SDK 58, Expo Router, TypeScript strict). Source: [spec/features/014-expo-skeleton/spec.md](spec/features/014-expo-skeleton/spec.md), `frontend/`.

| Screen | Behaviour |
|---|---|
| `/` | Title "Party Radar". Shows "Lade …", then "API erreichbar" when `GET /health` returns 200, or "API nicht erreichbar (<code>)" with the button "Erneut versuchen" on failure |
| any unknown path | "Seite nicht gefunden" with a link "Zur Startseite" to `/` |

The UI text is German.

**Mock mode:** with `EXPO_PUBLIC_USE_MOCKS=true`, the API client answers `getHealth()` and `getMe()` from the JSON files in `frontend/src/api/mocks/`, without calling `fetch`. The frontend runs without the backend.

**Run locally** (commands from [CLAUDE.md](CLAUDE.md) §8):

```bash
cd frontend && npm ci && npm run typecheck && npm test   # quality gate
cd frontend && EXPO_PUBLIC_USE_MOCKS=true npx expo start --web   # dev against mock data
cd frontend && EXPO_PUBLIC_API_URL=<api-url> npx expo export --platform web   # static build into dist/
cd frontend && npm run check:build && npm run check:secrets   # hashed assets present, no secrets
```

**Tests:** 27 Jest tests in 4 suites (`jest-expo`, `@testing-library/react-native`). They run offline, with `fetch` mocked. The build check (`npm run check:build`) and the no-secrets check (`npm run check:secrets`) run after the export.

**Environment variables** (from [frontend/.env.example](frontend/.env.example); only `EXPO_PUBLIC_*` values reach the bundle):

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `EXPO_PUBLIC_API_URL` | yes, unless mock mode is on | – | Base URL of the API Gateway HTTP API |
| `EXPO_PUBLIC_USE_MOCKS` | no | `false` | `"true"` serves data from the in-app mocks |
| `EXPO_PUBLIC_MAP_TILE_URL` | no | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Map tile URL template (ADR-003) |

## Scalability & Load Testing

> TODO: `loadtest/` scripts and results vs NFR-4, scale-to-zero argument (feature 012)

## Pricing

> TODO: monthly cost model idle vs. load and AWS Pricing Calculator estimate (feature 013)

262164 Aktuelle Kapitel Software Engineering
