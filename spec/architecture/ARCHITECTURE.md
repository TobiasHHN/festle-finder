# PartyFinder – AWS Architecture

> Last updated: 2026-11-03, aligned with ADR-001…006 (all six ADRs are `proposed` until the team accepts them). The planned design is described below; no spec is `done` yet. Status per feature: [`spec/features/README.md`](../features/README.md).

Serverless architecture that **scales to zero**: no VPC, no NAT Gateway, no load balancer, nothing that is billed per hour.

![AWS architecture](aws-architecture.drawio.png)

> Source diagram: [`aws-architecture.drawio`](aws-architecture.drawio). The PNG embeds the diagram, so it also opens as an editable diagram in draw.io.
> The diagram is not updated to this text yet (it still labels the backend example as Express and the upload as "presigned PUT URL"). Until it is updated, this document is authoritative.

Sources: [`spec/GeneralSpecs.md`](../GeneralSpecs.md) (what), [`spec/CONVENTIONS.md`](../CONVENTIONS.md) (shared API, data and code rules), [`spec/decisions/`](../decisions/README.md) (ADR-001 to ADR-006), [`spec/ROADMAP.md`](../ROADMAP.md) (build order).

---

## 1. Components

| Component | Service | Purpose |
|---|---|---|
| Static website | **S3** (private) + **CloudFront** (OAC) | Hosts the Expo web export (`npx expo export --platform web`) |
| Image storage | **S3** (private) + CloudFront `/images/*` | Event images uploaded by organizers, shown in the app (NFR-5: JPEG/PNG/WebP, ≤ 5 MB) |
| Auth (visitors and organizers) | **Cognito User Pool** with group `creator` | Self sign-up. Visitors have no group (role `viewer` = User Pool token without `creator`, feature 002). `creator` is added only after admin approval ([ADR-005](../decisions/ADR-005-creator-approval-flow.md)) |
| Auth (admins) | **Cognito Admin Pool** | Separate pool for administrators: no self sign-up, MFA required |
| API | **API Gateway v2 (HTTP API)** with JWT authorizers | Public entry point. User Pool authorizer on user routes, Admin Pool authorizer on `/admin/*` |
| Backend | **AWS Lambda** running a **Go** binary from a **container image** | Business logic, one function for the whole API. Go `net/http` behind the Lambda Web Adapter ([ADR-002](../decisions/ADR-002-go-http-approach.md)) |
| Image registry | **ECR** | Stores the backend container image |
| Database | **DynamoDB** (on-demand), single table | Application data, geo search via geohash cells ([ADR-004](../decisions/ADR-004-geo-query-strategy.md)) |
| Map tiles | **OpenStreetMap** tile servers, loaded by the browser | Map background for the Leaflet map on web ([ADR-003](../decisions/ADR-003-expo-map-library.md)) |
| Infrastructure as code | **Terraform** ≥ 1.10, S3 state backend per stage | Defines all AWS stacks, deployed manually from a laptop ([ADR-001](../decisions/ADR-001-iac-tool.md)) |
| Observability | **CloudWatch** | Lambda logs, API Gateway access logs, metrics, alarms, budget alert (feature 010) |

Custom domain: none. All stages use the CloudFront default domain (`*.cloudfront.net`) ([ADR-006](../decisions/ADR-006-custom-domain.md)).

### Why this setup scales to zero

All services are billed per request or per GB stored: CloudFront, S3, API Gateway HTTP API, Cognito (free tier up to 10,000 MAU on the Lite tier), Lambda, DynamoDB on-demand. With no traffic, the only costs are storage (cents). This is the basis of NFR-1 (idle cost < 1 €/month, excluding the domain). The cost model itself is feature 013.

Things we left out on purpose, since they are billed per hour:
- **NAT Gateway** (~€30+/month): not needed because Lambda runs outside a VPC
- **ALB** (~€18+/month): replaced by the API Gateway HTTP API
- **ECS/Fargate**: can't scale to zero on demand. A request to a service with 0 tasks fails

---

## 2. Request flows

### 2.1 Load website
```
Browser ──HTTPS──▶ CloudFront ──OAC──▶ S3 (private site bucket via OAC, Expo web export)
```

### 2.2 Sign-in
```
Visitor / organizer ──▶ Cognito User Pool  ──▶ ID token (JWT, cognito:groups contains creator for organizers, empty for visitors)
Admin               ──▶ Cognito Admin Pool ──▶ ID token (JWT)
```
- The app sends the **ID token** to the API (CONVENTIONS §2).
- Sign-in is not needed for browsing: map, list and event details are public.

### 2.3 API call
```
Browser ──Authorization: Bearer <ID token>──▶ API Gateway (JWT authorizer validates signature, issuer, audience)
        ──▶ Lambda (checks cognito:groups / issuer from the claims) ──▶ DynamoDB
```
- Public routes (`GET /health`, `GET /events`, `GET /events/{id}`) have no authorizer, so the request goes straight to Lambda.
- The backend returns `403` when the caller's group or issuer is not allowed (section 3.3).

### 2.4 Organizer approval
```
1. Visitor ──POST /organizer-requests (viewer token)──▶ API GW ──▶ Lambda ──▶ DynamoDB (request item, pending)
2. Admin   ──POST /admin/organizer-requests/{userId}/approve (Admin Pool token)──▶ Lambda
3. Lambda  ──cognito-idp:AdminAddUserToGroup (User Pool ARN only)──▶ User Pool, group creator
4. Lambda  updates the request item. The user gets `creator` after the next token refresh (the app forces a refresh)
```
Reject (`/reject`) only updates the request item. Details: [ADR-005](../decisions/ADR-005-creator-approval-flow.md), feature 008.

### 2.5 Image upload (presigned POST)
```
1. Browser ──POST /uploads { contentType, size } (ID token, creator only)──▶ API GW ──▶ Lambda
2. Lambda checks contentType ∈ {image/jpeg, image/png, image/webp} and size ≤ 5 MB,
   then signs a presigned S3 POST policy (no S3 call needed) ──▶ returns the POST URL, form fields and key
3. Browser ──POST multipart form with the file directly──▶ S3 image bucket   (bypasses API GW and the Lambda payload limit)
4. Browser ──PUT /events/{id} { imageKeys: [...] } (ID token, owner only)──▶ Lambda stores the keys in DynamoDB
```
- Step 4 is the normal event update. There is no separate attach route. `imageKeys` holds at most 5 keys.
- Keys removed by a `PUT /events/{id}` and the images of an event the owner deletes are removed from S3 best effort, after the DynamoDB write ([ADR-008](../decisions/ADR-008-image-cleanup-delete-permission.md), feature 007). An admin soft delete (009) keeps the images for audit.
- The policy enforces the content type and the size, so S3 rejects other uploads even if the client tries them.
- Keys are generated by the server (section 3.4). Feature 007 defines the exact response shape.

### 2.6 Show images
```
Browser ──GET https://<cloudfront>/<key>──▶ CloudFront ──OAC──▶ S3 image bucket
```
The key already starts with `images/` (for example `images/<sub>/<ulid>.webp`), and CloudFront passes the path to S3 as is. The URL is therefore `https://<cloudfront-domain>/` + `key`, with no extra `/images/` in front.

### 2.7 Search events on the map or list (public)
```
Browser ──GET /events?lat=&lng=&radiusKm=&from=&to=&type=&city=──▶ API GW (no authorizer) ──▶ Lambda
        Lambda: one Query on GSI1 per geohash-4 cell that covers the search circle (in parallel)
        ──▶ DynamoDB ──▶ Lambda filters exact distance, type, city, sorts by startsAt ──▶ JSON
Browser ──▶ OpenStreetMap tiles for the map background (not through AWS)
```
Details: [ADR-004](../decisions/ADR-004-geo-query-strategy.md), access pattern AP-1 in CONVENTIONS §3.

---

## 3. Backend hints (Lambda + Go container)

### 3.1 How Lambda runs the container
- **One function** for the whole API ("Lambdalith"). API Gateway sends the requests to it, and the Go router (`net/http`) does the routing.
- Each **execution environment** (a running copy of the container) handles **one request at a time**, is **reused** for later requests while warm, and is removed after a few minutes idle.
- Parallel requests → Lambda starts more environments automatically (default account limit: 1,000 concurrent).
- **Cold start** for container images is estimated at ≈ 1–3 s. The Lambda Web Adapter adds a small overhead. Both are measured in feature 012 (ADR-002). Keep the image small, and create SDK clients and other setup **at startup**, outside the handler, so later requests reuse them.

### 3.2 Go `net/http` behind the Lambda Web Adapter
The backend is a plain Go HTTP server on port 8080 ([ADR-002](../decisions/ADR-002-go-http-approach.md)). The [AWS Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter) runs it inside Lambda **without code changes**. The adapter is one `COPY` line in the Dockerfile. The image is built in two stages, for arm64 (Graviton, cheaper):

```dockerfile
# backend/Dockerfile (planned, feature 003)
FROM --platform=$BUILDPLATFORM public.ecr.aws/docker/library/golang:1.23 AS build
ARG TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -o /out/api ./cmd/api

FROM public.ecr.aws/lambda/provided:al2023
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:<pinned version> /lambda-adapter /opt/extensions/lambda-adapter
ENV PORT=8080
ENV AWS_LWA_READINESS_CHECK_PATH=/health
COPY --from=build /out/api /var/task/api
# ENTRYPOINT, not CMD: the base image entrypoint (/lambda-entrypoint.sh) would treat CMD as a handler name and look for a runtime bootstrap.
ENTRYPOINT ["/var/task/api"]
```

- Build for arm64: `docker build --platform linux/arm64 -t partyfinder-api backend/`.
- The adapter version must be pinned (`<pinned version>`). It is set when feature 003 is implemented.
- Locally, `go run ./cmd/api` runs the same server without Docker, and `docker run -p 8080:8080 partyfinder-api` runs the image as a normal container.
- The readiness check uses `/health` (feature 003). The adapter's default is `/`.
- The API Gateway request context, including the JWT claims, arrives in the header `x-amzn-request-context` (JSON). `internal/platform/auth` parses it. Locally, a test helper injects the header.

### 3.3 Rules for the backend code
- **Layout** (CONVENTIONS §4): `cmd/api/` (main), `internal/<feature>/` (handler, service, store per feature), `internal/platform/` (auth claims, logging, errors, DynamoDB client). Go 1.23+, `gofmt` and `go vet` clean. DynamoDB sits behind an interface, so handlers are tested without AWS (table-driven tests, `httptest`).
- **Stateless:** no in-memory sessions and no local files that must persist (`/tmp` is temporary). All state goes in DynamoDB or S3.
- **Configuration via environment variables:** table name, image bucket name, CloudFront domain, User Pool ID, Admin Pool ID.
- **AWS access via the Lambda IAM role** (least privilege, section 5). No wildcard actions.
- **Authorization** (rule 1 in `CLAUDE.md`): API Gateway only checks that the ID token is *valid*. The backend checks *what the caller may do*, from the claims in `x-amzn-request-context`:
  - `cognito:groups` contains `creator` → may create, edit and delete **own** events (`organizerId == sub`) and request upload URLs
  - `viewer` (User Pool issuer, no `creator` group; helper in `internal/platform/auth`, feature 002) → may request the organizer role (`POST /organizer-requests`) and browse
  - `iss` = Admin Pool → `/admin/*` routes. A User Pool token must never pass an admin check.
  - Anonymous calls to public routes need no checks beyond input validation.
- **Validation:** server-side always (lengths, enums, ranges from GeneralSpecs §3). The client validates for UX only.
- **Logging:** one JSON line per request on stdout (`requestId`, `route`, `status`, `latencyMs`, `userId` = `sub`, no e-mail), which ends up in CloudWatch Logs. Set a log retention period (e.g. 14 days, decided in feature 010) so storage doesn't keep growing.

### 3.4 Presigned uploads
- Use a **presigned POST** (not PUT), so S3 itself enforces the **content type** and the **maximum size**: the policy has a `Content-Type` condition and a `content-length-range` condition. The allowed types are `image/jpeg`, `image/png` and `image/webp`, and the maximum is 5 MB (NFR-5).
- Lambda checks the requested type and size before it signs the policy. The policy pins the content type to the one that was checked. Feature 007 must confirm this against the S3 POST policy rules.
- Generate keys on the server: `images/<sub>/<ulid>.<ext>`, and never trust the client's file names.
- The `images/` prefix must match the CloudFront behavior path `/images/*` (CloudFront passes the path to S3 as is).
- Short expiry (e.g. 5 min). The S3 bucket needs a **CORS rule** allowing `POST` from the website origin.
- Images are attached to events with `PUT /events/{id}` (`imageKeys`, max 5).
- Optional later: an S3 event → Lambda to create thumbnails or check uploads (not in any spec yet).

### 3.5 DynamoDB data model (single table)

Table `partyfinder-<stage>-table`, on-demand capacity (scales to zero), point-in-time recovery on `prod`. Source: [CONVENTIONS §3](../CONVENTIONS.md). Attribute names `PK`, `SK`, `GSI1PK`/`GSI1SK`, `GSI2PK`/`GSI2SK`, plus camelCase fields.

| Entity | PK | SK | GSI1 (geo) | GSI2 (by owner / status) |
|---|---|---|---|---|
| Event | `EVENT#<id>` | `META` | `GEO#<geohash4>` / `<startsAt>#<id>` ([ADR-004](../decisions/ADR-004-geo-query-strategy.md)) | `ORG#<sub>` / `<startsAt>#<id>` |
| Organizer request | `USER#<sub>` | `ORGREQ` | – | `ORGREQ#<status>` / `<createdAt>` |
| User profile (016: `firstName`, `lastName`, `createdAt`, `updatedAt`) | `USER#<sub>` | `PROFILE` | – | – |

Access patterns (designed first, keys follow from them):

| # | Pattern | How |
|---|---|---|
| AP-1 | Events near (lat, lng, radius) between dates | `Query` GSI1 for every geohash-4 cell intersecting the bounding box, `GSI1SK BETWEEN from AND to`, in parallel. Lambda filters distance, type and city ([ADR-004](../decisions/ADR-004-geo-query-strategy.md)) |
| AP-2 | Event by id | `GetItem` on `EVENT#<id>` / `META` |
| AP-3 | My events (organizer) | `Query` GSI2 `ORG#<sub>` |
| AP-4 | Pending organizer requests | `Query` GSI2 `ORGREQ#pending` |
| AP-5 | Request status of a user | `GetItem` `USER#<sub>` / `ORGREQ` |

- **Soft delete:** an admin delete sets `status=deleted` and **removes the GSI1 attributes**. The event leaves the search index (sparse index) but stays in the table for audit.
- **Past events:** hidden from map and list by default (`from = now`, FR-12).
- **Never use `Scan`** in request paths. Use `Query`.

### 3.6 Route map

Source: [CONVENTIONS §2](../CONVENTIONS.md). The table is copied here as the overview. Routes have no version prefix and use JSON with `camelCase` fields. Every request carries `Authorization: Bearer <ID token>`.

| Method | Path | Auth | Feature |
|---|---|---|---|
| GET | `/health` | none | 003 |
| GET | `/me` | user | 002/003: returns `sub`, groups (M1 test route) |
| POST | `/users` | user | 016: create own profile (`firstName`, `lastName`), idempotent: 201 / 200 |
| GET | `/me/profile` | user | 016: read own profile, 404 `PROFILE_NOT_FOUND` if missing |
| GET | `/events?lat=&lng=&radiusKm=&from=&to=&type=&city=` | none (public) | 005 |
| GET | `/events/{id}` | none (public) | 006 |
| GET | `/me/events` | creator | 004 |
| POST | `/events` | creator | 004 |
| PUT / DELETE | `/events/{id}` | creator (owner) | 004 |
| POST | `/uploads` | creator | 007 |
| POST | `/organizer-requests` | viewer | 008 |
| GET | `/admin/organizer-requests?status=pending` | admin | 008 |
| POST | `/admin/organizer-requests/{userId}/approve` \| `/reject` | admin | 008 |
| DELETE | `/admin/events/{id}` | admin | 009 |
| GET | `/admin/me` | admin | 002: returns `sub`, groups, issuer (M1 test route for the Admin Pool) |

- `radiusKm` defaults to 25, max 50. `city` matches `address.city` case-insensitively.
- **Authorizers:** the user routes use the **User Pool** JWT authorizer, `/admin/*` uses the **Admin Pool** JWT authorizer, and the three public routes have **no** authorizer. The HTTP API route for `/admin/*` is more specific than the user-route catch-all, so it takes precedence. The exact route set is verified in feature 003.
- Responses and errors follow CONVENTIONS §2 (`{ "error": { "code", "message" } }`, pagination with `limit` and `cursor`).

### 3.7 Limits to keep in mind
| Limit | Value |
|---|---|
| API Gateway HTTP API integration timeout | 30 s |
| Lambda request/response payload | 6 MB (synchronous). Images bypass it via presigned POST |
| Lambda max runtime | 15 min (but capped at 30 s via API GW) |
| Container image size | 10 GB |
| Lambda memory | 128 MB – 10 GB (CPU scales with memory) |
| Image upload (NFR-5) | JPEG, PNG or WebP, ≤ 5 MB per file, ≤ 5 per event |

---

## 4. Frontend hints

- **Expo (React Native) with Expo Router**, TypeScript strict (CONVENTIONS §4). Screens in `app/`, feature code in `src/features/<feature>/`, API client in `src/api/` (one typed function per route).
- **Web first** (NFR-6): the web build is `npx expo export --platform web`. The output is static files, uploaded to the private S3 site bucket by the deploy script and served through CloudFront (OAC). Native iOS/Android builds only if time is left.
- **Map:** Leaflet with OpenStreetMap tiles, through `react-leaflet` in `*.web.tsx` files ([ADR-003](../decisions/ADR-003-expo-map-library.md)). `react-native-maps` has no web support, so it is not used for the web build. Map tiles are fetched by the browser from OpenStreetMap.
- **Auth library:** not decided yet, decided in feature 002. Options: [AWS Amplify Auth](https://docs.amplify.aws/) (`aws-amplify/auth`) or a generic OIDC client (`oidc-client-ts`) with the Cognito Hosted UI.
  - Two Cognito **app clients**: one in the User Pool (main app) and one in the Admin Pool (`/admin` route).
  - Use the **Authorization Code flow with PKCE**, with no client secret in the browser.
  - Send the **ID token** as `Authorization: Bearer <token>` (CONVENTIONS §2).
- **Role-based UI:** read `cognito:groups` from the ID token to show or hide "create event", "upload" and "organizer request". This is only for UX: the backend **must** check again (NFR-3).
- **Admin UI:** a hidden `/admin` route in the same Expo app, with a separate sign-in against the Admin Pool. Built in feature 015 (GeneralSpecs Q-8).
- **SPA routing on CloudFront:** map 403/404 errors to `/index.html` (status 200), so deep links work. Default root object: `index.html`.
- **Caching** (set by the deploy script, feature 011): `_expo/` and `assets/` → `Cache-Control: public, max-age=31536000, immutable`; everything else, including `*.html`, → `no-cache`. HTML is uploaded last, stale objects are removed (`aws s3 sync --delete`), and then the script runs a CloudFront invalidation for `/index.html` (`aws cloudfront create-invalidation --paths "/index.html"`).
- **Images:** display via `https://<cloudfront-domain>/<key>` (the key starts with `images/`). Resize or compress on the client before uploading to save storage and bandwidth.
- **Config:** only via `EXPO_PUBLIC_*` env vars at build time (API URL, User Pool and Admin Pool IDs and client IDs, CloudFront domain, `EXPO_PUBLIC_USE_MOCKS`). They are not secrets.
- **Mock data:** `frontend/src/api/mocks/*.json`, in the exact shapes of CONVENTIONS §2. Switch with `EXPO_PUBLIC_USE_MOCKS=true`. Streams A and C build against it before the backend exists.
- **CORS:** the API and the website are on different domains. **Decided in feature 014: CORS on the HTTP API** (`allow_origins` = the stage's CloudFront domain, plus `http://localhost:8081` on `dev-*` stages; methods `GET, POST, PUT, DELETE, OPTIONS`; headers `Authorization, Content-Type`; `max_age` 3600). We do not use a CloudFront `/api/*` behavior, because the distribution maps 403/404 to `/index.html` (SPA routing), which would also hide API errors. The app reads the API URL from `EXPO_PUBLIC_API_URL`.

---

## 5. Infrastructure, deployment and operations

- **Infrastructure as code:** **Terraform ≥ 1.10** with the AWS provider ([ADR-001](../decisions/ADR-001-iac-tool.md)).
  - Root module in `infra/`, with modules `auth` (Cognito User Pool and Admin Pool), `data` (DynamoDB, S3 image bucket), `api` (HTTP API, Lambda, authorizers), `web` (S3 site bucket, CloudFront) and `ecr`.
  - The stage is a variable: `-var stage=dev-<name>`. Naming and tags follow CONVENTIONS §1 (`partyfinder-<stage>-<resource>`, tags `project`, `stage`, `owner`).
  - **State:** an S3 backend with one key per stage (`partyfinder/<stage>.tfstate`) and native S3 locking (`use_lockfile = true`). No lock table. The state bucket `partyfinder-tfstate-<account-id>` is created once per AWS account by the bootstrap root `infra/bootstrap` (feature 001), with local state. `.terraform.lock.hcl` is committed. State files are never committed.
- **Deployment (manual, no CI):** each engineer deploys from a laptop with short-lived credentials (`aws login` or SSO). There is no GitHub Actions or other pipeline. Deploy scripts (feature 011, `scripts/deploy/`) run the steps in order:
  1. `terraform apply -target=module.ecr` (creates the ECR repository)
  2. Build and push the backend image: `docker buildx build --platform linux/arm64 --provenance=false --sbom=false --push`. The tag is the first 12 characters of the git tree hash of `backend/`, with a `-dirty-<UTC timestamp>` suffix when `backend/` has uncommitted changes. If the tag already exists in ECR, the build is skipped. The Lambda points at the image **digest**, read with `aws ecr describe-images`.
  3. `terraform apply -var image_digest=<digest>` (updates the Lambda to the new image)
  4. Export the Expo web build with the `EXPO_PUBLIC_*` values from `terraform output` of the stage, upload it to the private site bucket (served through CloudFront OAC), and run the CloudFront invalidation (cache rules in section 4)
  - Infra-only deploys and `terraform plan` pass the currently deployed digest, read from the root output `image_digest`. The api module exists only when `image_digest` is set, so a raw `terraform apply` without it removes the API.
  - Entry points: `make deploy|deploy-infra|deploy-backend|deploy-frontend|plan|check STAGE=<stage>`. `terraform validate` and `terraform plan` run in `/spec-verify` in place of a synth step.
  - Stages: `dev-<name>` per engineer and `prod`, region `eu-central-1` (CONVENTIONS §1). Only code from `main` is deployed to `prod`: `prod` runs only from a clean `main` equal to `origin/main`, with `CONFIRM=prod`, and prod applies are interactive (no `-auto-approve`).
- **ECR:** tags are `IMMUTABLE`. The lifecycle policy keeps the last 10 images (`infra/modules/ecr`, feature 002).
- **CloudWatch** (feature 010):
  - Log groups for Lambda and API Gateway access logs (with retention)
  - Alarms: Lambda `Errors`, `Throttles`, `Duration` p95; API Gateway `5xx`
  - AWS Budgets alert (e.g. €5/month) as a cost safety net
- **Security basics:** both S3 buckets private (Block Public Access, access only via CloudFront OAC), HTTPS only, least-privilege IAM, Admin Pool with self sign-up **disabled** and MFA enabled.
- **Lambda IAM role (explicit actions, no wildcards):**

  | Scope | Actions |
  |---|---|
  | DynamoDB: the table and its indexes (`table/partyfinder-<stage>-table` and `…/index/*`) | `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` |
  | S3: the image bucket, uploads prefix only (`images/*`) | `s3:PutObject` (used to sign the presigned POST; the client uploads with the signed policy) |
  | S3: the image bucket, `images/*` only | `s3:DeleteObject` (best-effort cleanup of removed or deleted event images, only under `images/<organizerId>/`; [ADR-008](../decisions/ADR-008-image-cleanup-delete-permission.md), feature 007) |
  | Cognito: the User Pool ARN only ([ADR-005](../decisions/ADR-005-creator-approval-flow.md)) | `cognito-idp:AdminAddUserToGroup` |
  | Logs | The basic Lambda execution role (`AWSLambdaBasicExecutionRole`) |

  Any new action or resource needs an ADR (CLAUDE.md rule 3).

---

## 6. Suggested implementation order

Source: [ROADMAP](../ROADMAP.md). Feature numbers and streams are listed there.

1. **Decide (Phase 0):** ADR-001 to ADR-006 accepted, `CONVENTIONS.md` agreed.
2. **Walking skeleton (Phase 1):** 001 infra skeleton (Terraform, S3 + CloudFront, hello world), 014 Expo skeleton (web build, env config, API client), 003 backend skeleton (Go Lambda container, ECR, HTTP API, `/health`, JWT authorizers), 002 auth (User Pool + Admin Pool, login in the app), 011 deploy scripts (`make deploy STAGE=…`). Milestone M1: the web build is served from CloudFront, a signed-in user calls an authorized test route (`/me`).
3. **Backend core (Phase 2):** 004 events CRUD, 008 creator approval, 007 image upload (presigned POST), 009 admin moderation, 010 observability (logs, alarms, budget). Milestone M2.
4. **Frontend (Phase 3):** 005 map and filter, 006 event details, 015 organizer and admin screens. Milestone M3: all FRs work end-to-end in the web app.
5. **Load test and pricing (Phase 4):** 012 load test on a `dev-loadtest` stage (dev stage with alarms on), 013 pricing analysis. Milestone M4.
6. **Documentation and prod (Phase 5):** README completion, prod deploy from `main`. Milestone M5.

---

## 7. Open decisions

All open choices are tracked in [`spec/decisions/README.md`](../decisions/README.md). The map library ([ADR-003](../decisions/ADR-003-expo-map-library.md)) is still `proposed`: the planned choice is Leaflet with OpenStreetMap tiles on web, as described in section 4. Feature 002 still has to decide the auth client library (section 4).
