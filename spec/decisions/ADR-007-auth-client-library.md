---
id: ADR-007
title: Auth client library for Hosted UI + PKCE: expo-auth-session
status: proposed   # proposed | accepted | superseded
date: 2026-11-25
deciders: Tobias Kuder (proposal), team to confirm
superseded-by:
---

# ADR-007 – Auth client library for Hosted UI + PKCE: expo-auth-session

## Context
Feature 002 signs users in with the Cognito Hosted UI using Authorization Code + PKCE (S256). There are two pools with one public app client each (User Pool for visitors and organizers, Admin Pool for admins). The Expo app runs on web now (S3 + CloudFront, feature 001/014) and should run on native later (NFR-6). The team is four engineers on a course deadline, and the frontend bundle should stay small.

The app needs: build the authorize request, exchange the code, refresh tokens, and sign out via `/logout`. It also needs its own token storage (see Consequences).

Related: `spec/features/002-auth/spec.md` (AC-11, AC-15, AC-16, AC-18, AC-20), `spec/features/002-auth/plan.md` (R-5), `spec/architecture/ARCHITECTURE.md` §4.

## Options considered
1. **`expo-auth-session`** (+ `expo-crypto`, `expo-web-browser`) – chosen
   - Pros: part of the Expo SDK, so it matches the stack (CLAUDE.md §2). Supports PKCE and the Cognito endpoints through a discovery-style config. Works on web now and on native later. Small: it adds three Expo packages and no SDK on top.
   - Cons: we write the session store, the refresh logic and the callback handling ourselves. On web it needs a callback route and `WebBrowser.maybeCompleteAuthSession()` (plan R-5, to be proven by a spike in T-6).
2. **`oidc-client-ts`** – rejected
   - Pros: mature OIDC client with silent refresh and a session store. Works in the browser.
   - Cons: browser-only. Native would need a second solution, so we would maintain two auth paths.
3. **AWS Amplify Auth** (Hosted UI mode) – rejected
   - Pros: Cognito-specific, with a session store and refresh included.
   - Cons: a large bundle. It brings much more than we need (we do not use its data or storage features). Its Hosted UI config is awkward for two pools in one app.

## Decision
Use `expo-auth-session` with `expo-crypto` and `expo-web-browser` for the Cognito Hosted UI, Authorization Code + PKCE (S256), with one client and one session store per pool (`user`, `admin`).

The main reasons are that it is Expo-native, it works on web now and on native later, and it keeps the bundle small. The library does not decide where tokens live. That stays in our code (see Consequences).

## Consequences
- Positive:
  - One auth path for web and later native builds.
  - Small bundle and no second auth SDK.
  - Same PKCE flow for both pools. Only the domain and client ID differ.
- Negative / trade-offs:
  - Token storage is our code. ID and access tokens are kept in memory. The refresh token is kept in `sessionStorage` (cleared when the tab closes), never in `localStorage`. Tokens are never logged (AC-20).
  - Full-page redirect on web (no popup). The app needs callback routes `/auth/callback` (users) and `/admin/auth/callback` (admins). Both must be in the app client callback URLs in Terraform (plan, IaC changes).
  - The classic Hosted UI is English only on the Lite tier. A German Hosted UI would need Managed Login, which may need the Essentials tier (plan R-3, spec open question).
- Follow-ups:
  - Spike on the dev stage: `AuthRequest` with PKCE and full-page redirect under `web.output: "single"` (T-6).
  - Implement `session.ts` and `pkce.ts` in `frontend/src/features/auth/` (T-7, T-8).
  - Decide the German Hosted UI question (spec 002, open questions).
