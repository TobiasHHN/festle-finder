# Roadmap – Party Radar

> When and in which order we build. What: `spec/GeneralSpecs.md`. How: `spec/architecture/ARCHITECTURE.md`. Shared rules: `spec/CONVENTIONS.md`. Status per feature: `spec/features/README.md`.

**Submission deadline:** _TBD, fill in_ · **Weekly sync:** _TBD (day/time)_. In the sync we agree on specs (`draft` → `approved`), check the milestone, and re-plan.

## Streams (one owner each)

| Stream | Owner | Scope |
|---|---|---|
| A – Platform | _TBD_ | IaC, hosting (S3/CloudFront), deploy scripts, stages |
| B – Backend | _TBD_ | Go API, DynamoDB, image upload |
| C – Frontend | _TBD_ | Expo app, map, filters, details, admin screens |
| D – Security & Ops | _TBD_ | Cognito, organizer approval, moderation, monitoring, load test, pricing |

Owners write and drive the specs in their stream. Anyone may implement any task.

## Phases

### Phase 0 – Decide (1–2 days, whole team)
| Item | Owner | Output |
|---|---|---|
| Answer open questions Q-3…Q-9 | all | `GeneralSpecs.md` updated |
| ADR-001 IaC tool | A | accepted ADR |
| ADR-002 Go HTTP approach | B | accepted ADR |
| ADR-003 Expo map library (web + native) | C | accepted ADR |
| ADR-004 geo query strategy | B | accepted ADR, confirms data model in `CONVENTIONS.md` |
| ADR-005 organizer approval flow | D | accepted ADR |
| ADR-006 custom domain (Route 53 + ACM) | A | accepted ADR |
| `CONVENTIONS.md` agreed | all | API + data + stage rules frozen (changes need team agreement) |

**Exit:** all ADRs 001–006 `accepted`; specs 001, 002, 003, 014 at least `draft`.

### Phase 1 – Walking skeleton
| Feature | Stream | Depends on |
|---|---|---|
| 001 infra-skeleton: IaC project, S3 + CloudFront, stages | A | ADR-001 |
| 003 backend-skeleton: Go Lambda container, ECR, HTTP API, `/health` | B | ADR-001, ADR-002 |
| 014 expo-skeleton: app shell, navigation, env config, API client, web build | C | ADR-003 |
| 002 auth: User Pool (viewer/creator) + Admin Pool, login in the app | D | 001, 014 |
| 011 deploy-scripts: `make deploy STAGE=…` for infra, backend, frontend | A | 001, 003, 014 |

**Milestone M1:** the Expo web build is served from CloudFront. A user signs in, and the app calls an authorized test route through the JWT authorizer, which returns the caller's groups. Every engineer can deploy their own `dev-<name>` stage with one command.

### Phase 2 – Backend core
| Feature | Stream | Depends on |
|---|---|---|
| 004 events-crud (organizer: create, edit, delete own events) | B | 003, 002, ADR-004 |
| 008 creator-approval | D | 002, 003, ADR-005 |
| 007 image-upload (presigned POST) | B | 004 |
| 009 admin-moderation (delete any event) | D | 004, 002 |
| 010 observability (logs, alarms, budget) | A + D | 003 |

**Milestone M2:** the full API is deployed and tested: an approved organizer can create an event with images via the API, an admin can delete it, alarms and budget are active.

**Deferred smoke tests (decided 2026-11-27):** the manual smoke tests against a deployed stage (002 T-14, 004 T-8, 008 T-8, later 007/009) run together in one session at the end of Phase 2, right before M2. They do not block planning or implementing the next Phase 2 features: a dependency counts as satisfied for that purpose once its code is merged and its unit tests are green.

### Phase 3 – Frontend
Stream C does not wait for this phase: 005, 006 and 015 are built against the mock data in `CONVENTIONS.md` from Phase 1 on. This phase wires them to the real API and finishes them.

| Feature | Stream | Depends on |
|---|---|---|
| 005 event-map-and-filter | C | 014, 004 |
| 006 event-details: description, date/time, address, prices, menu, images | C | 004, 007 |
| 015 admin-and-organizer-screens: organizer request + event management, admin approval + moderation | C | 004, 008, 009 |

**Milestone M3:** all FRs in `GeneralSpecs.md` work end-to-end in the web app (feature freeze).

### Phase 4 – Load test & pricing
| Feature | Stream | Depends on |
|---|---|---|
| 012 load-testing (`loadtest/`, results vs NFR-4) | D | M3, deployed to a dedicated `dev-loadtest` stage (dev stage with alarms on; same Lambda/API/DynamoDB config as prod) |
| 013 pricing-analysis (idle vs. load, Pricing Calculator) | D | 012 numbers |

**Milestone M4:** load-test results and the cost model are in `loadtest/` and the README.

### Phase 5 – Document & submit
| Feature | Stream | Depends on |
|---|---|---|
| README completion: `/readme-sync` until no `> TODO:` left, screenshots | C + all | M4 |
| Prod deploy from `main` | A | M4 |

**Milestone M5 (submission):** every `README.md` section is filled with evidence and the `prod` stage is deployed.

## Parallel work: why it doesn't block

- **The contract comes first:** routes, JSON shapes and errors are fixed in `CONVENTIONS.md` and in each feature's spec *before* coding. Frontend builds against mock JSON, and backend tests against the same shapes.
- **Each engineer has their own stage** (`dev-<name>`), so nobody breaks anyone else's deployment.
- **Feature folders don't overlap.** Backend handlers live in one file/package per feature, and frontend screens in one folder per feature. Shared files (`CONVENTIONS.md`, router setup, IaC stacks) change in small commits that you announce in the team chat.

## Git (no MRs, no CI)

- Work on `main` (trunk-based) or a short-lived `feat/NNN-slug` branch that you merge yourself within 1–2 days.
- `git pull --rebase` before every push. Small commits: `feat(004): create event endpoint (AC-1, AC-2)`.
- Tests must pass locally before pushing (`/spec-verify` runs them).
- Only code from `main` is deployed to `prod`. Announce it in the team chat first.
