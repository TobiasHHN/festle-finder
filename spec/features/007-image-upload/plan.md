---
id: 007
spec: ./spec.md
---

# 007 – Plan

## Approach
Three parts, following ARCHITECTURE §2.5, §2.6 and §3.4:

1. **Presign (`POST /uploads`)**: new package `backend/internal/upload/` (handler + validate) on top of a new `backend/internal/platform/s3post/` package that builds and signs an S3 **POST policy with SigV4** locally (HMAC chain, no network call). We sign the policy ourselves instead of using the SDK's `PresignPostObject`, because AC-3 needs exact control over the conditions (exact `key`, exact `Content-Type`, `content-length-range 1..size`) and a deterministic test against fixed credentials and a fixed clock. Credentials come from the default AWS config (`aws.CredentialsCache`); in Lambda they are the role's temporary env credentials, so `Retrieve` is local and the policy carries `x-amz-security-token`.
2. **Attach + cleanup (amends 004)**: `event.Input` gets `ImageKeys *[]string` (nil = omitted or `null` → keep, AC-11). `Replace` validates the list (max 5, distinct, pattern with the caller's `sub`, AC-12), stores it, and after a successful conditional write deletes `old − new` keys in S3 (AC-15). `Delete` deletes all keys of the event after a successful `DeleteItem` (AC-16). S3 deletes go through a small interface (`event.ImageDeleter`) backed by a new `backend/internal/platform/s3img/` package (`s3:DeleteObject`), best effort with a warn log (AC-17, AC-18). `Create` keeps ignoring `imageKeys` (AC-13).
3. **Infra**: private image bucket in `modules/data` (ARCHITECTURE §5: "data (DynamoDB, S3 image bucket)"), second origin + `/images/*` behavior + OAC bucket policy in `modules/web`, `IMAGE_BUCKET` env + scoped IAM in `modules/api`.

The "old" keys come from the existing 004 pre-read (`loadOwned`), so the `ddb.Store` interface does not change. The spec's data-model table mentions `ReturnValues`; using the pre-read is equivalent under the existing conditional write, except for concurrent edits of the same event (see Risks).

## Affected components
- [x] `infra/` – `modules/data` (image bucket, CORS), `modules/web` (origin, behavior, bucket policy), `modules/api` (env, IAM), root `main.tf` / `outputs.tf`, tests in `infra/tests/{data,web,api}.tftest.hcl`.
- [x] `backend/` – new `internal/upload/`, `internal/platform/s3post/`, `internal/platform/s3img/`; changes in `internal/event/` (input, validate, service, handler, register), `internal/platform/config` (`IMAGE_BUCKET`), `internal/platform/logging` (`FromContext`), `cmd/api/main.go` (wiring), `go.mod` (`service/s3`).
- [x] `frontend/` – mock file `src/api/mocks/upload.json` only (UI is 015/006).
- [ ] `loadtest/` – none.
- [x] `spec/` – ADR-008, ARCHITECTURE §2.6/§4 URL wording and §5 IAM table, CONVENTIONS untouched (route already listed).

## IaC changes
**`modules/data`** (new resources, all per-use billing):
- `aws_s3_bucket.images` = `${name_prefix}-images`, `force_destroy = !protect`.
- `aws_s3_bucket_public_access_block.images` (all four `true`), `aws_s3_bucket_ownership_controls.images` (`BucketOwnerEnforced`), `aws_s3_bucket_server_side_encryption_configuration.images` (`AES256`).
- `aws_s3_bucket_cors_configuration.images`: one rule, `allowed_methods = ["POST"]`, `allowed_origins = var.cors_origins`, no `allowed_headers` (a multipart form POST is a CORS "simple request" without custom headers; add one only if the smoke test shows a preflight), `max_age_seconds = 3600`.
- New variable `cors_origins` (list(string)); outputs `image_bucket_name`, `image_bucket_arn`, `image_bucket_regional_domain_name`.

**`modules/web`**:
- New variables `image_bucket_id`, `image_bucket_arn`, `image_bucket_regional_domain_name`.
- Second `origin` (`origin_id = "images"`, same OAC as the site; an OAC is not bucket-specific).
- `ordered_cache_behavior { path_pattern = "/images/*", target_origin_id = "images", allowed_methods/cached_methods = GET, HEAD, viewer_protocol_policy = "redirect-to-https", compress = false (images are already compressed), cache_policy_id = Managed-CachingOptimized }`.
- `aws_s3_bucket_policy.images`: `s3:GetObject` on `${image_bucket_arn}/images/*` for principal `cloudfront.amazonaws.com` with `AWS:SourceArn = distribution ARN` (same shape as the site policy).

**`modules/api`**:
- New variables `image_bucket_name`, `image_bucket_arn`; `lambda_env.IMAGE_BUCKET = var.image_bucket_name`.
- New `aws_iam_role_policy "s3_images"` (`name = "s3-images"`): `Action = ["s3:PutObject", "s3:DeleteObject"]`, `Resource = ["${var.image_bucket_arn}/images/*"]`.
- Routes: none. `POST /uploads` hits `ANY /{proxy+}` with the `users` authorizer (AC-24 is asserted in the test).

**Root `main.tf`**: pass `cors_origins` to `data` (`https://${module.web.distribution_domain_name}` + localhost on non-prod; reuse the expression already used for the API CORS by moving it into a root `local.web_origins`), image bucket outputs to `web` and `api`. Terraform resolves the data ↔ web references per resource (CORS → distribution → bucket), so there is no cycle. Root output `image_bucket_name`.

## API / handler changes
**`internal/platform/s3post`** (pure, no AWS SDK service client):
```go
type Credentials struct{ AccessKeyID, SecretAccessKey, SessionToken string }
type Request struct{ Bucket, Region, Key, ContentType string; MaxSize int64; Now time.Time; TTL time.Duration }
type Form struct{ URL string; Fields map[string]string; ExpiresAt time.Time }
func Sign(c Credentials, r Request) (Form, error)
```
Policy JSON: `expiration` (`Now+TTL`, RFC3339 UTC), conditions in fixed order: `{"bucket"}`, `{"key"}`, `{"Content-Type"}`, `["content-length-range", 1, MaxSize]`, `{"x-amz-algorithm": "AWS4-HMAC-SHA256"}`, `{"x-amz-credential": "<AKID>/<yyyymmdd>/<region>/s3/aws4_request"}`, `{"x-amz-date": "<yyyymmddThhmmssZ>"}`, `{"x-amz-security-token"}` if set. `Policy` = base64(JSON); signature = hex(HMAC(signingKey, Policy)) with the standard SigV4 key derivation. `URL = https://<bucket>.s3.<region>.amazonaws.com/`.

**`internal/upload`**: `Register(mux, presigner, userPoolID, adminPoolID, opts...)`, route `POST /uploads`.
- Claims + non-empty `sub` else 401; `auth.RoleOf == RoleCreator` else 403 (AC-7), checked **before** reading the body.
- Body ≤ 1 KB, `json.Decoder.DisallowUnknownFields`, single value (AC-6). `contentType` ∈ {jpeg, png, webp} (AC-4), `size` integer 1…5242880 (AC-5; `*int64` so missing is detectable, non-integer fails decoding).
- Key = `images/<sub>/<ULID>.<ext>` (`jpg|png|webp`, AC-2), ULID from the same generator style as 004 (injectable for tests).
- `Presigner` interface: `Presign(ctx, key, contentType string, size int64) (s3post.Form, error)`. Real implementation (in `upload` or `s3post`) holds bucket, region, `aws.CredentialsProvider`, clock and TTL 5 min. Empty bucket → handler returns 500 `INTERNAL` and logs one error line (AC-24).
- Response 200 `{key, url, fields, expiresAt}` (AC-1).

**`internal/event`** (004 changes):
- `Input.ImageKeys *[]string \`json:"imageKeys"\``. `Create` ignores it (AC-13).
- `ValidateImageKeys(keys []string, sub string) error`: ≤ 5, no empty, distinct, regex `^images/<QuoteMeta(sub)>/[0-9A-HJKMNP-TV-Z]{26}\.(jpg|png|webp)$` (AC-10, AC-12) → `400 VALIDATION_ERROR`. Runs in `Replace` before `loadOwned`, so an invalid list never touches the store.
- `Replace`: if `in.ImageKeys != nil`, set `e.ImageKeys = *in.ImageKeys` (order kept); conditional `PutItem` as today; on success compute `removed = old − new` and call `s.deleteImages(ctx, e.OrganizerID, e.ID, removed)` (AC-15). On `ErrConditionFailed` / 403 / 404 nothing is deleted (AC-14, AC-17).
- `Delete`: keep the `loadOwned` result; after a successful `DeleteItem`, `deleteImages(ctx, sub, id, e.ImageKeys)` (AC-16).
- `deleteImages`: skip keys not starting with `images/<organizerID>/` (log `warn`, AC-18); call `ImageDeleter.Delete(ctx, key)` per key sequentially (≤ 5); on error log `warn` with `eventId`, `key`, `error` via `logging.FromContext(ctx)` and continue (AC-17). Nil deleter (tests, local) = skip.
- `Register(mux, store, userPoolID, adminPoolID, opts...)` gets a new option `WithImageDeleter(ImageDeleter)`, so existing callers/tests keep compiling.

**`internal/platform/s3img`**: `Client{api API; bucket string}` with `Delete(ctx, key)` → `s3.DeleteObject`. `API` interface = SDK subset for tests (same pattern as `platform/cognito`). Empty bucket → error (caller logs it).

**`internal/platform/logging`**: `Request` stores `logger.With("requestId", id)` in the request context; `FromContext(ctx) *slog.Logger` returns it, or a discard logger when absent. The request log line itself is unchanged.

**`internal/platform/config`**: `ImageBucket string` from `IMAGE_BUCKET` (optional, trimmed).

**`cmd/api/main.go`**: load the AWS config once, build the S3 client, `s3img.Client` and the presigner at start (no network call), pass them to `event.Register(..., event.WithImageDeleter(...))` and `upload.Register(...)`. `newHandler` gets the two dependencies as parameters (tests pass fakes).

## Frontend changes
Mock only: `frontend/src/api/mocks/upload.json` with the exact `POST /uploads` response shape (fake signature values). No client function or screen (015 builds the upload UI, 006 displays `https://<cloudfront-domain>/` + key).

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| Lambda role `partyfinder-<stage>-api-role` | **`s3:PutObject`** (new; authorizes uploads made with the signed policy) | `arn:aws:s3:::partyfinder-<stage>-images/images/*` |
| same | **`s3:DeleteObject`** (new, ADR-008) | `arn:aws:s3:::partyfinder-<stage>-images/images/*` |
| CloudFront distribution (OAC, bucket policy) | `s3:GetObject` | `…-images/images/*`, condition `AWS:SourceArn = <distribution ARN>` |
| existing DynamoDB / Cognito statements | unchanged | unchanged |

No `GetObject`, `ListBucket` or bucket-level resource for the Lambda (AC-23). Also: creator check before body parsing; server-generated keys only; own-prefix check on `imageKeys` and again before every delete; policy pinned to bucket, exact key, exact type, size range, 5 min; Block Public Access + `BucketOwnerEnforced` (no ACLs); CORS only `POST` from the site origin (+ localhost on dev); presign response contains a short-lived signature but never the secret key.

## Observability
- **Logs:** existing request log line. New `warn` lines only for a failed or skipped S3 delete (`requestId`, `eventId`, `key`, `error`; no e-mail, no token) and one `error` line when `IMAGE_BUCKET` is missing on `POST /uploads`. Keys contain the `sub`, which is already logged as `userId`, so no new personal data.
- **Metrics:** built-in Lambda / API Gateway / S3 metrics.
- **Alarms:** none (feature 010). Failed deletes only leave orphans (cost), not user-facing errors.

## Test strategy
Offline Go tests (`httptest`, `auth.WithClaims`, `ddb.NewMemory`, fake `Presigner`, fake `ImageDeleter` recording keys and returning configurable errors, fixed clock and ID generator). Infra tests with the mocked provider. Deployed-stage ACs run in the deferred smoke batch before M2 (ROADMAP Phase 2). Run: `cd backend && gofmt -l . && go vet ./... && go test ./...`; `cd infra && terraform init -backend=false && terraform test`.

| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | Handler test: creator POST → 200, `key` matches `images/<sub>/<ULID>.jpg`, `expiresAt` = clock + 5 min, `url`/`fields` from presigner; real presigner wired with static credentials and a recording API shows no network call (`internal/upload/handler_test.go`) | `go test ./internal/upload/` |
| AC-2 | Table test: jpeg/png/webp → `.jpg/.png/.webp` (`internal/upload/handler_test.go`) | `go test ./internal/upload/` |
| AC-3 | `s3post.Sign` with fixed credentials (with and without session token) and fixed time: decode `Policy`, assert exact condition list and `expiration`; assert `Fields` keys; signature equals a precomputed SigV4 value (computed once independently, e.g. with the AWS SDK for Python/JS, and pinned in the test) (`internal/platform/s3post/sign_test.go`) | `go test ./internal/platform/s3post/` |
| AC-4 | Table test: `image/gif`, `application/pdf`, `""`, missing, `IMAGE/JPEG` → 400, presigner not called | `go test ./internal/upload/` |
| AC-5 | Table test: size missing, `0`, `-1`, `1.5`, `"1"`, `5242881` → 400; `1` and `5242880` → 200 | `go test ./internal/upload/` |
| AC-6 | Invalid JSON, two JSON values, unknown field `filename`, body > 1 KB → 400 | `go test ./internal/upload/` |
| AC-7 | No claims / empty sub → 401; viewer, admin-issuer, unknown issuer → 403; presigner and body untouched | `go test ./internal/upload/` |
| AC-8 | Smoke (deployed stage, deferred batch): presign PNG, multipart POST with curl → 204, `aws s3api head-object` shows `ContentType image/png`. Optional build-tagged Go test `backend/internal/upload/smoke_test.go` (`//go:build smoke`, env `API_URL`, `ID_TOKEN`) | `go test -tags smoke ./internal/upload/` (human) |
| AC-9 | Smoke (same batch): oversize file, changed `Content-Type`, changed `key`, expired policy (TTL wait or clock) → S3 4xx, `head-object` 404 | same (human) |
| AC-10 | Replace with 0, 1, 5 valid keys in a given order → 200, stored and returned order equal (`internal/event/handler_test.go`, `service_test.go`) | `go test ./internal/event/` |
| AC-11 | Seed `[A,B]`; PUT without field and with `null` → keys kept, deleter not called | `go test ./internal/event/` |
| AC-12 | Table test `ValidateImageKeys`: 6 keys, duplicate, `""`, bad ext, lowercase ULID, other user's prefix, path tricks (`images/<sub>/../x`) → 400, store unchanged (`validate_test.go`) | `go test ./internal/event/` |
| AC-13 | POST with `imageKeys` → created with `[]` (extend existing 004 AC-2 test) | `go test ./internal/event/` |
| AC-14 | PUT with keys on foreign / deleted / missing event → 403 / 404, deleter not called | `go test ./internal/event/` |
| AC-15 | Seed `[A,B,C]`; PUT `[C,A]` → deleter called exactly with `B`, after the store write (fake store records order) | `go test ./internal/event/` |
| AC-16 | Seed `[A,B]`; DELETE → 204, deleter called with `A`, `B` after `DeleteItem` | `go test ./internal/event/` |
| AC-17 | Store condition failure → no delete; deleter error → still 200/204, one `warn` line with `requestId`, `eventId`, `key` (captured logger via `logging.Request` + `FromContext`) | `go test ./internal/event/ ./internal/platform/logging/` |
| AC-18 | Seed legacy key `images/other/…` or `foo.jpg` on own event; DELETE → that key skipped + warned, own keys deleted | `go test ./internal/event/` |
| AC-19 | Constraint on 009: listed in 009's spec/tests (admin soft delete never calls the deleter). Here: none | – |
| AC-20 | `web.tftest.hcl`: ordered behavior `/images/*` → origin `images`, GET/HEAD only, HTTPS redirect, OAC id set. Smoke (deferred): `curl -I https://<cf>/<key>` → 200 + `Content-Type` | `cd infra && terraform test`; human |
| AC-21 | `data.tftest.hcl`: PAB all true, `BucketOwnerEnforced`, SSE `AES256`; `web.tftest.hcl`: images bucket policy has only `s3:GetObject` on `…/images/*`, principal CloudFront, `AWS:SourceArn` = distribution. Smoke: direct S3 URL → 403 | `terraform test`; human |
| AC-22 | `data.tftest.hcl`: one CORS rule, methods `["POST"]`, origins = CloudFront origin (+ localhost only for `dev-*`, absent for `prod`), no `*` | `terraform test` |
| AC-23 | `api.tftest.hcl`: policy `s3-images` has exactly `s3:PutObject`, `s3:DeleteObject` on `<bucket arn>/images/*`; no statement in any role policy contains `s3:*`, `*` or a bucket-level ARN | `terraform test` |
| AC-24 | `config_test.go`: `IMAGE_BUCKET` set/unset/whitespace; upload handler with empty bucket → 500 `INTERNAL` + one error log line, `GET /health` still 200 (`cmd/api/main_test.go`); `api.tftest.hcl`: `IMAGE_BUCKET` in Lambda env, `ANY /{proxy+}` route uses the `users` authorizer | `go test ./...`; `terraform test` |

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Adding `service/s3` with `go get` upgrades the SDK core and bumps `go` to 1.24 (happened in 004), breaking the `golang:1.23` Dockerfile | high | medium | Pin an `s3` version compatible with `aws-sdk-go-v2 v1.36.3`; check the `go` directive stays `1.23` and `docker build` works |
| Hand-written SigV4 POST signing is subtly wrong | medium | high | Pinned test vector computed independently (AC-3), plus the real upload in the smoke batch (AC-8/AC-9) |
| Concurrent PUTs on the same event with different `imageKeys` can delete an image the other request still references (stale pre-read) | low | low | Same organizer editing in two tabs at once only; result is one broken image they can re-upload. Documented; optimistic locking on `updatedAt` is out of scope |
| A failed S3 delete leaves an orphan | low | low | Warn log; cost is cents; orphans are accepted (spec Out of scope) |
| Expired Lambda credentials in a long-lived environment | low | medium | Use `aws.CredentialsCache` from the default config (refreshes); never copy credentials into a struct at start |
| Missing images return `index.html` with 200 (SPA error mapping on the distribution) | certain | low | Documented in the spec (Known limitation); frontend shows a placeholder when the image fails to decode |
| Browser upload blocked by CORS on a dev stage served from localhost | medium | low | localhost:8081 in the CORS origins for `dev-*` (AC-22) |
| Real S3/CloudFront behavior not covered offline | medium | medium | Deferred smoke batch before M2 (ROADMAP) |

## ADRs needed
- [ ] Lambda may delete objects in the image bucket (`s3:DeleteObject` on `images/*`) for best-effort cleanup on edit/delete -> `spec/decisions/ADR-008-image-cleanup-delete-permission.md` (registered as `proposed` in `spec/decisions/README.md`). Also updates the IAM table in ARCHITECTURE §5.
- Not an ADR: hand-signing the POST policy vs SDK `PresignPostObject` (implementation detail, reasoned in Approach).
