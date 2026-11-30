---
id: NNN
title: <Feature title>
owner: <engineer>
reviewer: <second engineer, reads the spec before approval>
status: draft   # draft -> approved -> in-progress -> done
created: YYYY-MM-DD
---

# NNN – <Feature title>

## Problem / Goal
<What problem does this solve, for whom, and what is the measurable outcome? 2-4 sentences.>

## User stories
- As a **viewer**, I want <capability> so that <benefit>.
- As a **creator**, I want <capability> so that <benefit>.
- As an **admin**, I want <capability> so that <benefit>.

## Acceptance criteria
Each item must be testable. IDs are stable; plan/tasks/tests reference them.

- **AC-1**: Given <precondition>, when <action>, then <observable result>.
- **AC-2**: Given <precondition>, when <action>, then <observable result>.

## API contract
Delete if the feature has no API.

| Method | Path | Auth group | Success | Errors |
|---|---|---|---|---|
| GET | `/example/{id}` | viewer, creator | 200 | 401, 403, 404 |

Request:
```json
{ }
```
Response:
```json
{ }
```

## Data model / access patterns
| Access pattern | Operation | PK | SK | Index |
|---|---|---|---|---|
| <e.g. get event by id> | GetItem | `EVENT#<id>` | `META` | - |

New attributes / items: <list>. Use Query, never Scan.

## Non-functional
- **Security:** <authn/authz, input validation, data exposure>
- **Performance:** <latency target, payload limits>
- **Cost / scale-to-zero:** <per-request billing only; no hourly resources; estimated cost impact>

## Out of scope
- <explicitly not part of this feature>

## Open questions
- [ ] <question> (owner: <name>)

## README impact
Tick the sections this feature contributes evidence to; add a one-line note each.

- [ ] Architecture – <note>
- [ ] Infrastructure as Code – <note>
- [ ] Security – <note>
- [ ] Monitoring – <note>
- [ ] User Experience – <note>
- [ ] Scalability & Load Testing – <note>
- [ ] Pricing – <note>
