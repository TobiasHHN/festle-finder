# Feature Index

One folder per feature: `spec/features/NNN-slug/` with `spec.md`, `plan.md`, `tasks.md` (from `spec/_templates/`).

## Claiming the next number
1. Pick the next unused ID in the table (or append a new row with the next number).
2. Set Owner to yourself and Status to `draft`, commit and push only that row to `main` right away (`git pull --rebase` first) before writing the spec, so two engineers don't use the same number.
3. Or run `/spec-new <description>`, which does this for you.

## Status lifecycle
`not started` -> `draft` -> `approved` (owner sets it once the team agreed on the spec, e.g. in the weekly sync; a second engineer has read it) -> `in-progress` -> `done`.
Implementation may only start once the spec is `approved`. Keep this table in sync with the `status:` in each spec's frontmatter.

| ID | Feature | Owner | Status | Folder |
|---|---|---|---|---|
| 001 | infra-skeleton: S3 + CloudFront hello world, IaC | Philipp Storz | in-progress | spec/features/001-infra-skeleton/ |
| 002 | auth: User Pool (viewer/creator) + Admin Pool, JWT authorizers, login in Expo | Tobias Kuder | in-progress | spec/features/002-auth/ |
| 003 | backend-skeleton: Go Lambda container, DynamoDB client, /health, /me | TBD | in-progress | spec/features/003-backend-skeleton/ |
| 004 | events-crud: creates/edits/deletes own events | Tobias Kuder | in-progress | spec/features/004-events-crud/ |
| 005 | event-map-and-filter: public search GET /events (geohash, ADR-004) + map/list/filter start screen | Tobias Kuder | in-progress | spec/features/005-event-map-and-filter/ |
| 006 | event-details: public GET /events/{id} + details screen (description, date/time, address, prices, menu, images) | Tobias Kuder | in-progress | spec/features/006-event-details/ |
| 007 | image-upload: presigned POST, attach via PUT /events/{id}, S3 cleanup | Tobias Kuder | in-progress | spec/features/007-image-upload/ |
| 008 | creator-approval: admin approves Veranstalter -> creator group | Tobias Kuder | in-progress | spec/features/008-creator-approval/ |
| 009 | admin-moderation: admin soft-deletes any event via DELETE /admin/events/{id}; images kept (007 AC-19) | Tobias Kuder | in-progress | spec/features/009-admin-moderation/ |
| 010 | observability: access logs + 14-day retention, alarms (prod default) via SNS e-mail, $5 account budget | Tobias Kuder | in-progress | spec/features/010-observability/ |
| 011 | deploy-scripts: scripted manual build & deploy (Makefile), per-engineer dev stages, prod guard | Philipp Storz | in-progress | spec/features/011-deploy-scripts/ |
| 012 | load-testing: k6 stress + spike on GET /events, /events/{id} (dev-loadtest), CloudWatch scaling evidence, NFR-4 | Philipp Storz | in-progress | spec/features/012-load-testing/ |
| 013 | pricing-analysis: cost model | TBD | not started | spec/features/013-pricing-analysis/ |
| 014 | expo-skeleton: web-first Expo app, env config, API client, web build | Philipp Storz | done | spec/features/014-expo-skeleton/ |
| 015 | admin-and-organizer-screens: profile (016 UI), organizer request + event management with images, admin approval + moderation | Tobias Kuder | in-progress | spec/features/015-admin-and-organizer-screens/ |
| 016 | user-profiles: create (idempotent) and read own profile with first/last name | TBD | in-progress | spec/features/016-user-profiles/ |
| 017 | aws-emulator-tests: run the backend against AWS Emulator, check which services work | Tobias Kuder | in-progress | spec/features/017-aws-emulator-tests/ |
| 018 | local-app-on-emulator: Expo app in the browser + local proxy + sample data on AWS Emulator (after 017) | Tobias Kuder | in-progress | spec/features/018-local-app-on-emulator/ |

Build order and parallel streams: see `spec/ROADMAP.md`. Shared API/data conventions: `spec/CONVENTIONS.md`.
