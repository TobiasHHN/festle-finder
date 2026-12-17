---
id: 018
title: Local app on AWS Emulator – click through the Expo app without a deployed stage
owner: Tobias Kuder
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-12-16
---

# 018 – Local app on AWS Emulator

## Problem / Goal
With 017 the Go API runs against [AWS Emulator](https://github.com/aws/aws-emulator), but the web app cannot use it yet. This feature connects the app, so that all three roles can be clicked through in the browser with one command and no AWS account.

It complements, and does not replace, the tests on a real stage. Depends on 017.

### What we know (emulator 1.0.1289, the latest release on 2026-12-17)
From the 017 service check, the emulator's own issue records, and a trial on 2026-12-17 with our real `infra/modules/auth` and `infra/modules/api`, our Go API and scripted HTTP calls. Login and logout of all three roles in the real Expo app, plus an image upload sent from the browser, were then tried through a throwaway proxy in Chrome (login also in Edge). Firefox is still open:

| Observed | Consequence here |
|---|---|
| Both modules apply completely (29 resources). Only the Lambda package had to be replaced by a zip, in a temporary copy | Routes, authorizers and CORS come from the production module |
| The authorizers work with both pools: right pool 200; no token, manipulated token or other pool 401. CORS headers and preflight are correct | We do not write our own token check |
| Container-image Lambdas cannot be invoked. Function code and `HTTP_PROXY` integrations cannot reach anything outside the emulator; it never sends requests out, by design | API Gateway cannot call our API. The proxy asks the gateway first, then calls our API itself |
| Login page with PKCE, token refresh and new group membership work for the User Pool | The app's real login flow is used |
| The login page does not support MFA: "requires a further challenge that these pages do not serve" | The local Admin Pool runs without MFA. One CLI call after `terraform apply` switches it off; `infra/modules/auth` stays unchanged |
| Login page and S3 upload refuse requests with an `Origin` header, and the login page also refuses `Sec-Fetch-Site: same-site` or `cross-site` (403). Browsers send these headers on their own | The proxy removes `Origin` and all `Sec-*` headers for Cognito and S3 |
| Redirects and the login form point to the emulator's `https` address | The proxy replaces that address in the `Location` header and in the page. Both pools share one address, the emulator picks the pool by `client_id` |
| `/logout` answers 500 (two emulated services claim the path). Login sets a session cookie; if it stays, the next login silently signs in the previous user | The proxy answers `/logout` itself: it deletes the cookie and redirects, but only to the logout addresses of the app |
| The image bucket is private: unsigned reads get 403, signed reads 200. On AWS, CloudFront signs these requests | The proxy signs image reads with the emulator's credentials, only for `GET /images/*` |
| The gateway passes groups as the text `["creator"]`. Spec 003 (AC-4) documents `[creator]` for AWS, so our API answers 403 | The proxy converts the format; the backend stays unchanged |
| The emulator uses its own certificate, which Firefox rejects | The browser talks only to the proxy on `http://localhost` |

### Parts
```
Browser ─▶ Expo web (http://localhost:8081)
        └▶ local proxy (http://localhost)
             ├ API call: 1. emulated API Gateway ─▶ context function   (allowed? which claims?)
             │           2. our Go API, only if allowed ─▶ DynamoDB, S3, Cognito (emulated)
             ├ login:    emulated Cognito pages
             └ images:   emulated S3 (upload and display)
```
- **Local proxy:** the only address the browser uses besides the Expo server.
- **Context function:** a few lines of Node.js that take the place of our Lambda behind the emulated gateway. It returns the request context the gateway created; the proxy passes it on to our API, as the Lambda Web Adapter does on AWS.

New are only these two, the sample data and the start command.

## User stories
- As an **engineer**, I want to start the app, API and emulated AWS services with one command so that I can try a change end to end before deploying.
- As the **team**, we want to demo all three roles locally, without an AWS account.

## Acceptance criteria

**Start and stop**
- **AC-1** (one command): Given the prerequisites of 017 and Node are installed, when the start command runs in Git Bash or PowerShell, then emulator, API, proxy and Expo web server run, sample data is loaded, and the app URL and test logins are printed. Ctrl+C stops everything the command started. An emulator that was already running keeps running.
- **AC-2** (sample data): Given a fresh start, then there are events of several types, cities and future dates, at least one with an image, one pending organizer request, and one test user each for visitor, organizer and admin. Passwords are generated per start and not committed. A second start does not duplicate the data.

**Requests and tokens**
- **AC-3** (production routes): Given the app runs locally, then routes, authorizers and CORS settings come from `infra/modules/api`, not from a copy kept in the repo. Only the Lambda package is replaced. A changed route in the module applies locally after the next start.
- **AC-4** (tokens): Given a protected route, when the token is missing, manipulated, or from the wrong pool, then the response is the gateway's 401 and our API is not called. Given a valid token, then our API receives the claims in the format documented in spec 003, including the groups of an organizer.
- **AC-5** (no spoofing): Given a client sends its own `x-amzn-request-context` header, when the request reaches our API, then the header contains only what the emulated gateway supplied, on public routes too. If the gateway cannot be reached, the request fails and our API is not called.
- **AC-6** (CORS): Given the app runs on `http://localhost:8081`, when the browser calls the API, then preflight and actual requests succeed. A request from another origin gets no CORS permission.

**App in the browser** (manual, in Firefox and one Chromium browser)
- **AC-7** (anonymous): Given no login, when opening the app, then map, list, filters and event details work with the sample data, without a certificate warning and without installing a certificate.
- **AC-8** (login): Given a test user, when signing in and out through the emulated login page, then the session and role are correct for visitor, organizer and admin, and after signing out the next login asks for username and password again. The local Admin Pool runs without MFA, because the emulated login page does not support it. The production module keeps MFA on.
- **AC-9** (organizer flow): Given a visitor requests the organizer role and the admin approves it, when the user signs in again, then they can create, edit and delete an event.
- **AC-10** (images): Given an organizer, when uploading an image for an event, then it is stored in the emulated bucket and shown on the details screen.
- **AC-11** (admin): Given an admin, when deleting an event, then it disappears from the map and list.

**Separation from production**
- **AC-12** (local only): Given the local app runs, then proxy and API cannot be reached from other machines, and nothing starts unless the 017 guard (AC-5 there) passes. Proxy, context function and sample data are contained in neither the backend image nor the web build.
- **AC-13** (production unchanged): Given a normal deploy, then API, Terraform modules and web build behave as before. Any frontend, backend or module change this feature needs is optional configuration, off by default, and covered by a test.
- **AC-14** (docs): Given the feature is done, then CLAUDE.md §8 describes the command and names what differs from AWS: API outside Lambda, called by the proxy and not by API Gateway; no CloudFront; no admin MFA; other token issuer.

## API contract
No new or changed production routes. Local-only paths of the proxy (login, upload, images) are defined in `plan.md`.

## Data model / access patterns
None new. Sample data is created through the API where possible; only users and what the API cannot create are set up directly in the emulator.

## Non-functional
- **Security:** AC-4, AC-5 and AC-12. What works here is not evidence for AWS; token checks, admin MFA and the group format are still tested on a real stage. Our API trusts the `x-amzn-request-context` header and listens on all network interfaces by default, so it must not be reachable from the network. The proxy verifies the emulator's certificate.
- **Performance:** no target. The extra gateway call is acceptable: both calls together took about 45 ms in the trial.
- **Cost / scale-to-zero:** no AWS resources, 0 €.

## Out of scope
- Automated browser tests.
- Native iOS/Android.
- Sign-up and password reset by email (test users are created by the start command).
- Keeping data between restarts (the emulator is in memory only).
- Running our container image in the emulated Lambda (not supported by this version).
- CloudFront caching, OAC or security headers.
- Admin MFA (tested on a real stage, feature 002).

## Open questions
Resolved: login (emulated login page), certificate (proxy), forwarder (replaced by the two-step proxy), API module (works with a replaced Lambda package), admin MFA (not supported, off locally), login page addresses and headers (tried in Edge and Chrome, the proxy rewrites them), logout (the proxy answers it), image display (the proxy signs the reads).

Decided in `plan.md`:
- [x] **API only on loopback:** our API has no setting for the listen address. Proposal: an optional environment variable, default unchanged (AC-13). (owner: Tobias Kuder)
- [x] **Upload URL:** `POST /uploads` always returns the AWS host. Proposal: the proxy rewrites it in the response; the backend stays unchanged. (owner: Tobias Kuder)
- [x] **Image URLs:** the frontend always builds `https://<domain>/…`. Proposal: an optional frontend setting for the image base URL, because the proxy uses `http`. (owner: Tobias Kuder)

For the team:
- [x] **Admin login without MFA** locally: accepted with the approval on 2026-12-17.
- [ ] **Group format on AWS:** confirm on a real `dev` stage that an organizer token reaches our API as `[creator]`. The emulator differs, and a wrong assumption would lock out every organizer. (owner: Tobias Kuder, with the next deploy)
- [ ] **Reviewer:** second engineer to read the spec before approval. (owner: team, sync)

## README impact
- [ ] Architecture – none.
- [x] Infrastructure as Code – local end-to-end environment, one line plus the command.
- [ ] Security – none.
- [ ] Monitoring – none.
- [ ] User Experience – none.
- [ ] Scalability & Load Testing – none.
- [ ] Pricing – none.
