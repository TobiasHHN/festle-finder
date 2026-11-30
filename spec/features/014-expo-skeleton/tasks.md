---
id: 014
plan: ./plan.md
---

# 014 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).
Tasks with disjoint files may run in parallel.

**Order / parallelism:** T-1 comes first (everything depends on the scaffold). After that, T-2, T-3 and T-6 touch disjoint files and can run in parallel. T-4 needs T-2 and T-3. T-5 needs T-4. T-7 comes last because it runs the build and edits CLAUDE.md.

- [x] **T-1** Scaffold `frontend/`:
  - Run `npx create-expo-app@latest frontend --template blank-typescript`.
  - Add `expo-router`, `react-dom`, `react-native-web`, `@expo/metro-runtime` with `npx expo install`, so the versions match the SDK. Add `jest-expo`, `jest`, `@testing-library/react-native` and `@types/jest` the same way, as dev dependencies.
  - `package.json`: set `"main": "expo-router/entry"`, add the scripts `test` (jest) and `typecheck` (`tsc --noEmit`), and set the jest preset to `jest-expo`.
  - `app.json`: set `scheme`, `web.output = "single"`, `web.bundler = "metro"`, and `plugins: ["expo-router"]`.
  - `tsconfig.json`: `strict: true`.
  - Remove the template's `App.tsx` and `index.ts`. Create a minimal `app/_layout.tsx` (Stack) and a placeholder `app/index.tsx`.
  - `.gitignore`: `node_modules/`, `.expo/`, `dist/`, `.env`, `.env*.local`.
  - Commit `package-lock.json`.
  - Done when `npm ci`, `npm run typecheck` and `npm test -- --passWithNoTests` are green.
  - area: frontend
  - covers: AC-1
  - agent: implementer
  - files: frontend/package.json, frontend/package-lock.json, frontend/app.json, frontend/tsconfig.json, frontend/.gitignore, frontend/app/_layout.tsx, frontend/app/index.tsx (placeholder)
- [x] **T-2** Config module:
  - `src/config.ts` has a pure `parseConfig({ apiUrl, useMocks, mapTileUrl })` and an exported `config` built from **static** reads of `process.env.EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_USE_MOCKS` and `EXPO_PUBLIC_MAP_TILE_URL`.
  - `parseConfig` removes the trailing slash from `apiUrl`, sets `useMocks` only for the exact string `"true"`, and defaults the tile URL to OSM. When mocks are off and `apiUrl` is empty, it throws an error that names `EXPO_PUBLIC_API_URL`.
  - `.env.example` lists all three variables.
  - `src/config.test.ts` covers these cases, plus a test that scans `app/` and `src/` (except `config.ts`) for `process.env.EXPO_PUBLIC` and expects no hits.
  - area: frontend
  - covers: AC-3
  - agent: implementer (after T-1)
  - files: frontend/src/config.ts, frontend/src/config.test.ts, frontend/.env.example
- [x] **T-3** API client + mocks:
  - Write `src/api/types.ts` (`Health`, `Me`, `ApiErrorBody`), `src/api/mocks/health.json` and `me.json` (exact 003 shapes), and `src/api/client.ts`.
  - The client provides `ApiError(status, code, message)`, `setTokenProvider(fn | null)`, `configureClient(cfg)` (the default comes from `config`), an internal `request<T>(path)`, `getHealth()` and `getMe()`.
  - Mock mode answers from the JSON files and never calls `fetch`. Real mode sends `Accept: application/json`, adds a Bearer header when the provider returns a token, and parses the CONVENTIONS error body. Any other non-2xx body gives `UNKNOWN`, and a rejected fetch gives `NETWORK_ERROR` (status 0).
  - `src/api/client.test.ts` mocks `global.fetch` and covers every case.
  - area: frontend
  - covers: AC-4, AC-5, AC-6
  - agent: implementer (after T-1; parallel with T-2 if it imports only the config *type*, otherwise after T-2)
  - files: frontend/src/api/client.ts, frontend/src/api/types.ts, frontend/src/api/mocks/health.json, frontend/src/api/mocks/me.json, frontend/src/api/client.test.ts
- [x] **T-4** Home screen:
  - `src/features/health/useHealth.ts` has the states `loading | ok | error(code)` and `retry()`.
  - `src/features/health/HealthStatus.tsx` shows "Party Radar", "Lade …", "API erreichbar", or "API nicht erreichbar (<code>)" with a `Pressable` "Erneut versuchen". It uses RN primitives only.
  - `app/index.tsx` renders `HealthStatus`.
  - `HealthStatus.test.tsx` mocks `getHealth` and covers: loading → ok; failure → error text with code; press retry → called twice and the success text appears.
  - area: frontend
  - covers: AC-7
  - agent: implementer (after T-3)
  - files: frontend/src/features/health/useHealth.ts, frontend/src/features/health/HealthStatus.tsx, frontend/src/features/health/HealthStatus.test.tsx, frontend/app/index.tsx
- [x] **T-5** Not-found route:
  - `app/+not-found.tsx` shows "Seite nicht gefunden" and a `<Link href="/">` with the text "Zur Startseite".
  - The test uses `renderRouter` from `expo-router/testing-library` at `/gibt-es-nicht` and asserts the text and the link. If `renderRouter` is incompatible with the installed versions, fall back to rendering the component directly and report this.
  - area: frontend
  - covers: AC-8
  - agent: implementer (after T-4, because both touch the router setup and tests)
  - files: frontend/app/+not-found.tsx, frontend/__tests__/not-found.test.tsx
- [x] **T-6** Check scripts:
  - `scripts/check-build.sh` exits 1 unless `dist/index.html` exists and at least one JS file under `dist/` has a hex hash of 8 or more characters in its name. Do not hard-code the `_expo` path.
  - `scripts/check-no-secrets.sh` greps `git ls-files frontend` and `frontend/dist` (if present) for `AKIA[0-9A-Z]{16}`, `aws_secret_access_key`, JWT-like `eyJ[A-Za-z0-9_-]{10,}\.`, and tracked `.env` files (except `.env.example`). It exits 1 on any hit and prints the matches.
  - Add the `npm` scripts `check:build` and `check:secrets`.
  - area: test
  - covers: AC-2, AC-9
  - agent: implementer (after T-1; parallel with T-2/T-3)
  - files: frontend/scripts/check-build.sh, frontend/scripts/check-no-secrets.sh, frontend/package.json (scripts only)
- [x] **T-7** Full gate and commands:
  - Run `npm ci && npm run typecheck && npm test`.
  - With `EXPO_PUBLIC_USE_MOCKS=true`, run `npx expo export --platform web`, then `npm run check:build` and `npm run check:secrets`. Report the output and the size of `dist/`.
  - Update CLAUDE.md §8 with the frontend commands: typecheck, test, export with env, and the checks.
  - area: frontend
  - covers: AC-1, AC-2, AC-9
  - agent: implementer (last)
  - files: CLAUDE.md

### Follow-ups from review (2026-11-19)
- [x] **T-8** Review fixes:
  - (a) **Blocker:** root `.gitignore` line `.env.*` ignores `frontend/.env.example`. Add `!.env.example` and confirm with `git check-ignore`.
  - (b) A missing `EXPO_PUBLIC_API_URL` currently shows up as code `UNKNOWN`. Make the client turn config errors into `ApiError(0, "CONFIG_ERROR", <message naming the variable>)`, so the home screen shows "API nicht erreichbar (CONFIG_ERROR)". Add a test.
  - area: frontend
  - covers: AC-3
  - agent: implementer
  - files: .gitignore, frontend/src/api/client.ts, frontend/src/api/client.test.ts
- [x] **T-9** Template leftovers. Decision of the owner, 2026-11-19: delete `frontend/LICENSE` (Expo's MIT licence) and `frontend/.claude/settings.json`. Keep `AGENTS.md` (note: it says `src/app/`, but this project uses `app/`), `expo-status-bar` and the assets.
  - area: frontend
  - covers: AC-1
  - agent: orchestrator (file deletion only)
  - files: frontend/LICENSE, frontend/.claude/settings.json

**Coverage:** AC-1 (T-1, T-7) · AC-2 (T-6, T-7) · AC-3 (T-2) · AC-4 (T-3) · AC-5 (T-3) · AC-6 (T-3) · AC-7 (T-4) · AC-8 (T-5) · AC-9 (T-6, T-7). All 9 ACs are covered.

## Final (mandatory)
- [x] **T-V1** Verify all ACs (run `/spec-verify 014`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [x] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture: static export + CORS decision; User Experience: run/mock mode/web build)
  - area: docs
  - covers: -
  - agent: scribe
- [x] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
