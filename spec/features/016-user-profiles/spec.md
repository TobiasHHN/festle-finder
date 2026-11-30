---
id: 016
title: User profiles – create and query the signed-in user's profile
owner: TBD
reviewer: TBD
status: in-progress   # draft -> approved -> in-progress -> done
created: 2026-11-08
---

# 016 – User profiles – create and query the signed-in user's profile

## Problem / Goal
Cognito creates the account at sign-up, but the backend has no record of the user: no first or last name, and nothing other features (008 organizer request, 004 organizer name on events) can read. This feature adds a profile item per user in DynamoDB. The app creates it once after the first login (`POST /users`, idempotent) and reads it with `GET /me/profile`. Cognito stays the source of truth for credentials, e-mail and groups. Outcome: a signed-in user has exactly one profile with `firstName` and `lastName`, created and read through the API without a table scan.

## User stories
- As a **viewer**, I want to create my profile with first and last name after my first login so that the platform knows who I am.
- As a **viewer or creator**, I want to read my own profile so that the app can show my name.
- As an **engineer of features 004/008**, I want a stable profile item (`USER#<sub>` / `PROFILE`) so that I can read the user's name without calling Cognito.

## Acceptance criteria
Tests run offline (`go test ./...`, `httptest`, in-memory fake `Store` from 003).

- **AC-1** (create): Given a valid User Pool token (claims `sub`, `iss`) and body `{ "firstName": "Anna", "lastName": "Beispiel" }`, when `POST /users` is called and no profile exists, then it returns `201` with the profile (`id` = `sub`, `firstName`, `lastName`, `createdAt`, `updatedAt`) and one item `USER#<sub>` / `PROFILE` is stored.
- **AC-2** (idempotent): Given a profile already exists for `sub`, when `POST /users` is called again (same or different body), then it returns `200` with the **existing** profile, nothing is overwritten and `createdAt` is unchanged. Two concurrent first calls create exactly one item (conditional put `attribute_not_exists(PK)`).
- **AC-3** (identity from token): Given a body that contains `id`, `sub`, `email` or `role`, when `POST /users` is called, then these fields are ignored. The profile is always stored under the `sub` of the token. A caller cannot create a profile for another user.
- **AC-4** (validation): Given `firstName` or `lastName` missing, empty after trimming, longer than 50 characters, or containing control characters, or a body that is not valid JSON, when `POST /users` is called, then it returns `400` `VALIDATION_ERROR` and nothing is stored. Leading and trailing whitespace is trimmed before storing.
- **AC-5** (get own profile): Given a profile exists for `sub`, when `GET /me/profile` is called, then it returns `200` with that profile.
- **AC-6** (profile not found): Given no profile exists for `sub`, when `GET /me/profile` is called, then it returns `404` `PROFILE_NOT_FOUND` (the app then calls `POST /users`).
- **AC-7** (no token): Given a request without claims or without `sub`, when `POST /users` or `GET /me/profile` is called, then it returns `401` `UNAUTHORIZED`.
- **AC-8** (admin tokens rejected): Given a token whose issuer is the Admin Pool, when `POST /users` or `GET /me/profile` is called, then it returns `403` `FORBIDDEN`. Admins have no profile (Admin Pool is managed manually).
- **AC-9** (isolation): Given profiles for users A and B, when A calls `GET /me/profile`, then only A's profile is returned. There is no route to read another user's profile.
- **AC-10** (no Scan, no PII in logs): Given any request of this feature, then the store is only called with `GetItem` / `PutItem` (no `Scan`, no `Query` without a key), and the request log (003 AC-6) contains no first name, last name or e-mail.
- **AC-11** (quality gate): Given `backend/`, when `gofmt -l .`, `go vet ./...` and `go test ./...` run, then all are clean/green.

## API contract

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| POST | `/users` | any signed-in User Pool user (`viewer` or `creator`) | 201 created, 200 already exists | 400, 401, 403 |
| GET | `/me/profile` | any signed-in User Pool user | 200 | 401, 403, 404 |

Both routes use the **User Pool** authorizer. The handler additionally checks that the issuer is not the Admin Pool (CONVENTIONS §2).

Request `POST /users`:
```json
{ "firstName": "Anna", "lastName": "Beispiel" }
```
Response (`201` / `200`) and `GET /me/profile`:
```json
{
  "id": "6f1c0e2a-...-sub",
  "firstName": "Anna",
  "lastName": "Beispiel",
  "createdAt": "2026-11-08T10:00:00Z",
  "updatedAt": "2026-11-08T10:00:00Z"
}
```
`id` is the Cognito `sub` (not a ULID, because it comes from the token). Error codes: `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `PROFILE_NOT_FOUND`.

## Data model / access patterns
| Access pattern | Operation | PK | SK | Index |
|---|---|---|---|---|
| Create profile (once) | PutItem, condition `attribute_not_exists(PK)` | `USER#<sub>` | `PROFILE` | - |
| Get own profile (also after a failed conditional put) | GetItem | `USER#<sub>` | `PROFILE` | - |

New item `PROFILE` (already reserved in CONVENTIONS §3 as "User profile (optional)"): `PK`, `SK`, `firstName`, `lastName`, `createdAt`, `updatedAt`. No GSI. The item shares the partition `USER#<sub>` with `ORGREQ` (feature 008), so 008 can read both with one `Query` if needed. E-mail and groups are **not** stored: they come from the token, so they cannot get stale. Use GetItem/PutItem, never Scan.

## Non-functional
- **Security:** the identity comes only from the validated token, never from the body (AC-3). Authorization in the handler, not just the API Gateway authorizer. Names are personal data: not logged, only returned to their owner. No cross-user read route.
- **Performance:** one DynamoDB request per call (two on the idempotent path). Body limit 1 KB.
- **Cost / scale-to-zero:** on-demand DynamoDB and Lambda only, no new resources and no GSI. The only IAM need is `dynamodb:GetItem` / `PutItem` on the existing table, which the Lambda role already has through 003. No cost impact worth mentioning.

## Out of scope
- Updating or deleting a profile (`PATCH`/`DELETE`) and account deletion (GDPR export or erase).
- Reading other users' profiles, a user list, or search by e-mail or name. Admin routes come with 008/009.
- Creating Cognito accounts: sign-up stays self-service in the User Pool (feature 002).
- Profile for Admin Pool users, avatar images, address or preferences.
- Calling `POST /users` from the app after login (frontend work, feature 014/015).
- Automatic creation by a Cognito Post-Confirmation trigger.

## Open questions
- [ ] CONVENTIONS §2 route map needs the two new routes (`POST /users`, `GET /me/profile`) and `PROFILE` marked as non-optional in §3. Agree in the sync before approval. (owner: TBD)
- [ ] Should `e-mail` be copied into the profile so 008 can show it to admins without Cognito calls? Default here: no, 008 stores its own `contact`. (owner: TBD)
- [ ] Name rules: allow only letters, spaces, hyphens and apostrophes, or any printable characters? Default here: any printable characters, max 50. (owner: TBD)

## README impact
- [x] Architecture – profile item `USER#<sub>` / `PROFILE` in the single-table design; Cognito as identity source, DynamoDB for app data.
- [ ] Infrastructure as Code – none.
- [x] Security – identity only from the validated token, issuer check against the Admin Pool, personal data not logged.
- [ ] Monitoring – none.
- [ ] User Experience – none (screens come with 014/015).
- [ ] Scalability & Load Testing – none.
- [ ] Pricing – none.
