---
id: 007
plan: ./plan.md
---

# 007 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).

Order and parallelism:
- **Wave 1 (parallel, disjoint files):** T-1 (`infra/modules/data`), T-2 (`infra/modules/web`), T-3 (`infra/modules/api`), T-5 (`platform/s3post`), T-6 (`platform/config` + `platform/logging`), T-7 (`platform/s3img` + `go.mod`), T-9 (`internal/event` input + validation), T-12 (`frontend/src/api/mocks`), T-13 (`spec/` docs).
- **Wave 2:** T-4 (root wiring, needs T-1..T-3), T-8 (`internal/upload`, needs T-5, T-6), T-10 (`internal/event` service/handler, needs T-6, T-9).
- **Wave 3:** T-11 (`cmd/api` wiring, needs T-5..T-10).
- **Deferred:** T-14 (human, deployed stage) in the smoke batch before M2 (ROADMAP Phase 2), then the final block.

Shared files: `infra/modules/*` and `infra/main.tf` (IaC stacks), `cmd/api/main.go` (router setup): small commits, announce in the team chat (CLAUDE.md §7). Common rules for every backend task: `gofmt -l .` prints nothing (on Windows check with `tr -d '\r'`), `go vet ./...` and `go test ./...` green, `go` directive stays `1.23`. Infra tasks: `terraform fmt -check -recursive` and `terraform init -backend=false && terraform test` in `infra/` green.

- [x] **T-1** Infra `modules/data`: private image bucket. `aws_s3_bucket.images` (`${var.name_prefix}-images`, `force_destroy = !var.protect`), public access block (all four `true`), ownership controls `BucketOwnerEnforced`, SSE `AES256`, `aws_s3_bucket_cors_configuration.images` with exactly one rule: `allowed_methods = ["POST"]`, `allowed_origins = var.cors_origins`, no `allowed_headers`, `max_age_seconds = 3600`. New variable `cors_origins` (list(string), validation: non-empty, no `"*"`). Outputs `image_bucket_name`, `image_bucket_arn`, `image_bucket_regional_domain_name`. Tests in `infra/tests/data.tftest.hcl` (module-level run, mocked provider): name, PAB, ownership, SSE, CORS rule exactly as above, `*` origin rejected by validation, `force_destroy` true/false by `protect`.
  - area: infra
  - covers: AC-21, AC-22
  - agent: implementer
  - files: infra/modules/data/main.tf, infra/modules/data/variables.tf, infra/modules/data/outputs.tf, infra/tests/data.tftest.hcl
- [x] **T-2** Infra `modules/web`: serve images via CloudFront. New variables `image_bucket_id`, `image_bucket_arn`, `image_bucket_regional_domain_name`. Second `origin` (`origin_id = "images"`, the existing OAC), `ordered_cache_behavior` `path_pattern = "/images/*"` → `images`, `allowed_methods`/`cached_methods` `["GET","HEAD"]`, `redirect-to-https`, `compress = false`, cache policy Managed-CachingOptimized (hard-coded ID like the default behavior). `aws_s3_bucket_policy.images`: only `s3:GetObject` on `${var.image_bucket_arn}/images/*`, principal service `cloudfront.amazonaws.com`, condition `AWS:SourceArn` = distribution ARN. The site bucket, default behavior and SPA error responses stay unchanged. Tests in `infra/tests/web.tftest.hcl`: behavior, origin, policy action/resource/condition; existing tests still pass with the new variables.
  - area: infra
  - covers: AC-20, AC-21
  - agent: implementer
  - files: infra/modules/web/main.tf, infra/modules/web/variables.tf, infra/tests/web.tftest.hcl
- [x] **T-3** Infra `modules/api`: Lambda env + IAM. New variables `image_bucket_name`, `image_bucket_arn`. `local.lambda_env.IMAGE_BUCKET = var.image_bucket_name`. New `aws_iam_role_policy "s3_images"` (`name = "s3-images"`) with exactly `["s3:PutObject", "s3:DeleteObject"]` on `["${var.image_bucket_arn}/images/*"]`. No route changes. Tests in `infra/tests/api.tftest.hcl`: exact actions and resource; no statement of any role policy contains `s3:*`, `*` or a bucket-level ARN without `/images/*`; `IMAGE_BUCKET` in the Lambda env; `ANY /{proxy+}` uses the `users` authorizer (covers `POST /uploads`).
  - area: infra
  - covers: AC-23, AC-24
  - agent: implementer
  - files: infra/modules/api/main.tf, infra/modules/api/variables.tf, infra/tests/api.tftest.hcl
- [x] **T-4** Infra root wiring (needs T-1..T-3). Move the CORS origin list into a root `local.web_origins` (`https://<distribution domain>` + `http://localhost:8081` when `stage != "prod"`) and pass it to `module.data.cors_origins` (the API module keeps its own inputs). Pass the image bucket outputs to `module.web` and `module.api`. Root output `image_bucket_name`. Root-level tests (existing test files, root runs): plan succeeds for `dev-anna` and `prod` with and without `image_digest`; `prod` CORS origins contain no localhost.
  - area: infra
  - covers: AC-22, AC-24
  - agent: implementer
  - files: infra/main.tf, infra/outputs.tf, infra/tests/web.tftest.hcl or infra/tests/data.tftest.hcl (root runs)
- [x] **T-5** `internal/platform/s3post`: SigV4 POST policy signing, no AWS service client. `Sign(c Credentials, r Request) (Form, error)` exactly as in plan "API / handler changes" (fixed condition order, `content-length-range 1..MaxSize`, `x-amz-security-token` only when `SessionToken != ""`, `URL = https://<bucket>.s3.<region>.amazonaws.com/`, `ExpiresAt = Now+TTL` UTC). Plus `Presigner` adapter: `NewPresigner(bucket, region string, creds aws.CredentialsProvider, now func() time.Time, ttl time.Duration)` with `Presign(ctx, key, contentType string, size int64) (Form, error)` that calls `creds.Retrieve` per call (no caching of credentials in the struct; pass an `aws.CredentialsCache` from main) and returns an error if `bucket` is empty. Tests: decode `Policy` and assert the exact condition list and `expiration`, `Fields` key set with and without session token, and a **pinned signature test vector computed independently** (e.g. a small Python `hmac`/`hashlib` script implementing the AWS-documented SigV4 derivation, kept in the test as a comment with the inputs; do not derive the expected value from the code under test). Empty bucket → error. Uses only `github.com/aws/aws-sdk-go-v2/aws` (already a dependency).
  - area: backend
  - covers: AC-1, AC-3
  - agent: implementer
  - files: backend/internal/platform/s3post/sign.go, sign_test.go, presigner.go, presigner_test.go
- [x] **T-6** Platform config + logging. `config.Config.ImageBucket` from `IMAGE_BUCKET` (optional, trimmed; table tests set/unset/whitespace). `logging.Request` stores `logger.With("requestId", <id>)` in the request context; new `logging.FromContext(ctx) *slog.Logger` returns it, or a discard logger when absent. The request log line stays byte-for-byte the same shape (existing tests green). Tests: a handler inside `Request` logs via `FromContext` and the line carries the same `requestId` as the request log line; `FromContext(context.Background())` does not panic.
  - area: backend
  - covers: AC-17, AC-24
  - agent: implementer
  - files: backend/internal/platform/config/config.go, config_test.go, backend/internal/platform/logging/logging.go, logging_test.go
- [x] **T-7** `internal/platform/s3img`: `Client` with `Delete(ctx, key string) error` → `s3.DeleteObject{Bucket, Key}`, behind a small `API` interface (same pattern as `platform/cognito`); `NewClient(ctx, region, bucket)` (loads AWS config, no network call) and `NewClientWithAPI`; empty bucket → `Delete` returns an error. Add `github.com/aws/aws-sdk-go-v2/service/s3` **pinned to a version compatible with `aws-sdk-go-v2 v1.36.3`**; other SDK versions and the `go` directive unchanged; `docker build --platform linux/arm64 -t partyfinder-api backend/` still succeeds (report if Docker is unavailable). Tests with a stub API: bucket and key sent, error passed through, empty bucket.
  - area: backend
  - covers: AC-15, AC-16
  - agent: implementer
  - files: backend/internal/platform/s3img/client.go, client_test.go, backend/go.mod, backend/go.sum
- [x] **T-8** `internal/upload` (needs T-5, T-6): `Register(mux, presigner Presigner, userPoolID, adminPoolID string, opts...)` with `Presigner interface{ Presign(ctx, key, contentType string, size int64) (s3post.Form, error) }`, option `WithIDGenerator` for tests. Route `POST /uploads`: 401 without claims/empty sub; 403 unless `auth.RoleOf == RoleCreator` (checked before reading the body); body ≤ 1 KB, `DisallowUnknownFields`, exactly one JSON value, `contentType` ∈ {`image/jpeg`,`image/png`,`image/webp`} (exact, case-sensitive), `size` `*int64` 1…5242880; key `images/<sub>/<ULID>.<jpg|png|webp>`; response 200 `{key, url, fields, expiresAt}`. Presigner error "bucket not configured" → 500 `INTERNAL` + one `error` log line via `logging.FromContext`; other presigner errors → 500. Handler tests with a fake presigner: all upload rows of plan "Test strategy" (AC-1, AC-2, AC-4..AC-7, AC-24 handler part).
  - area: backend
  - covers: AC-1, AC-2, AC-4, AC-5, AC-6, AC-7, AC-24
  - agent: implementer
  - files: backend/internal/upload/handler.go, validate.go, handler_test.go, validate_test.go
- [x] **T-9** `internal/event` input + validation for images: `Input.ImageKeys *[]string \`json:"imageKeys"\`` (update the doc comment: `imageKeys` is accepted on PUT only, changed by 007). `ValidateImageKeys(keys []string, sub string) error`: ≤ 5, no empty string, distinct, each matches `^images/<regexp.QuoteMeta(sub)>/[0-9A-HJKMNP-TV-Z]{26}\.(jpg|png|webp)$` → `apierr.Validation("imageKeys: <reason>")`. Table tests: 0/1/5 valid, 6 keys, duplicate, `""`, bad extension, lowercase ULID, another user's prefix, `images/<sub>/../x.jpg`, sub with regex metacharacters. Update the existing 004 decode test so `imageKeys` is now decoded into `Input` while the other server-owned fields are still dropped.
  - area: backend
  - covers: AC-10, AC-12
  - agent: implementer
  - files: backend/internal/event/event.go, validate.go, validate_test.go
- [x] **T-10** `internal/event` service + handler (needs T-6, T-9): `ImageDeleter interface{ Delete(ctx, key string) error }` and option `WithImageDeleter`. `Create` ignores `ImageKeys`. `Replace`: validate `ImageKeys` (if non-nil) before `loadOwned`; set `e.ImageKeys = *in.ImageKeys` when non-nil, else keep; after a successful conditional write delete `old − new`. `Delete`: after a successful `DeleteItem` delete all keys of the loaded event. `deleteImages`: skip and `warn`-log keys not under `images/<organizerId>/`; delete sequentially; on error `warn` log (`eventId`, `key`, `error`) via `logging.FromContext` and continue; nil deleter = no-op. No deletes on validation error, 403, 404 or condition failure. Tests (fake store recording call order, fake deleter recording keys/errors, captured logger): every event row of plan "Test strategy" AC-10, AC-11, AC-13..AC-18; existing 004 tests stay green.
  - area: backend
  - covers: AC-10, AC-11, AC-13, AC-14, AC-15, AC-16, AC-17, AC-18
  - agent: implementer
  - files: backend/internal/event/service.go, handler.go, service_test.go, handler_test.go
- [x] **T-11** `cmd/api` wiring (needs T-5..T-10): load the AWS config once (region from config), build `aws.NewCredentialsCache(cfg.Credentials)`, `s3post.NewPresigner(cfg.ImageBucket, region, creds, time.Now, 5*time.Minute)`, `s3img.NewClient(...)`; pass them into `newHandler` as parameters → `upload.Register(...)` and `event.Register(..., event.WithImageDeleter(...))`. No network call at start. Tests in `cmd/api/main_test.go` with fakes: `POST /uploads` routed (creator → 200 with fake presigner), empty bucket → 500 `INTERNAL` while `GET /health` stays 200; existing tests green. Update `CLAUDE.md` §8 with `IMAGE_BUCKET=<bucket>` (optional) for local runs.
  - area: backend
  - covers: AC-1, AC-24
  - agent: implementer
  - files: backend/cmd/api/main.go, backend/cmd/api/main_test.go, CLAUDE.md
- [x] **T-12** Frontend mock in the exact `POST /uploads` response shape of spec 007: `frontend/src/api/mocks/upload.json` (`key` under `images/<fake-sub>/<ULID>.webp`, `url` of a fake bucket, all `fields` incl. `X-Amz-Security-Token`, fake signature values, `expiresAt` with `Z`). Run the frontend gate (`npm run typecheck && npm test`).
  - area: frontend
  - covers: - (contract for 015)
  - agent: implementer
  - files: frontend/src/api/mocks/upload.json
- [x] **T-13** Docs: write `spec/decisions/ADR-008-image-cleanup-delete-permission.md` from `spec/_templates/adr.md` (status `proposed`; context: 007 AC-15..AC-18; options: no cleanup / best-effort `s3:DeleteObject` on `images/*` / staging prefix + lifecycle; decision: best-effort delete, own-prefix check; consequences: orphans of never-attached uploads remain). Update `spec/architecture/ARCHITECTURE.md`: §5 IAM table (`s3:PutObject`, `s3:DeleteObject` on `images/*`, ADR-008), §2.6 and §4 image URL = `https://<cloudfront-domain>/<key>` (key starts with `images/`), §2.5 note that removed images are deleted. Record AC-19 as a constraint for 009 in the 009 row of `spec/features/README.md` ("admin soft delete keeps images, see 007 AC-19"). Tick the two docs open questions in the 007 spec.
  - area: docs
  - covers: AC-19
  - agent: scribe
  - files: spec/decisions/ADR-008-image-cleanup-delete-permission.md, spec/architecture/ARCHITECTURE.md, spec/features/README.md, spec/features/007-image-upload/spec.md
- [ ] **T-14** (DEFERRED to the smoke batch before M2, ROADMAP Phase 2) (human, needs a deployed `dev-<name>` stage) Smoke test against real S3/CloudFront: as a creator `POST /uploads` for a PNG, upload with `curl -F` (fields first, `file` last) → 204, `aws s3api head-object` shows `ContentType image/png`; the four violations of AC-9 are rejected and create no object; `curl -I https://<cf>/<key>` → 200 with the image `Content-Type`; direct S3 URL → 403; attach the key with `PUT /events/{id}`, replace with `[]` → object gone; delete an event with an image → object gone; upload from the web app origin passes CORS (browser devtools or `curl -H "Origin: …"`). Record steps and results (no tokens, no e-mails). Optional: build-tagged `backend/internal/upload/smoke_test.go` (`//go:build smoke`, env `API_URL`, `ID_TOKEN`).
  - area: test
  - covers: AC-8, AC-9, AC-15, AC-16, AC-20, AC-21, AC-22
  - agent: human (implementer may write the optional smoke test)
  - files: backend/internal/upload/smoke_test.go (optional)

- [x] **T-15** (follow-up from review) Infra: the images bucket policy in `modules/web` must be applied only after the images bucket's public access block in `modules/data` (same reason as the existing `depends_on` on the site bucket policy: concurrent PAB + policy writes can fail with `OperationAborted` on the first apply). Expose a PAB-dependent value from `modules/data` (e.g. output the bucket id via `aws_s3_bucket_public_access_block.images.bucket`) and use it for `image_bucket_id` in the web module, or an equivalent explicit dependency. Tests stay green.
  - area: infra
  - covers: AC-21
  - agent: implementer
  - files: infra/modules/data/outputs.tf, infra/main.tf, infra/tests/*.tftest.hcl (only if needed)

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 007`; every AC passes with test evidence; AC-8, AC-9 and the live parts of AC-20..AC-22 need T-14)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact" (Architecture, Infrastructure as Code, Security, Scalability & Load Testing, Pricing)
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
