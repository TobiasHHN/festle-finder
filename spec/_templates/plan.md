---
id: NNN
spec: ./spec.md
---

# NNN – Plan

## Approach
<Short technical approach, 5-10 lines. Reference ARCHITECTURE.md sections where relevant.>

## Affected components
- [ ] `infra/` – <what>
- [ ] `backend/` – <what>
- [ ] `frontend/` – <what>
- [ ] `loadtest/` – <what>

## IaC changes
<New/changed stacks and resources. Must keep scale-to-zero (no VPC/NAT/ALB/hourly resources).>

## API / handler changes
<Routes, handlers, middleware, DynamoDB access code. Match the spec's API contract.>

## Frontend changes
<Screens, components, state, API client, role-based UI (UX only; backend re-checks).>

## Security & IAM (least privilege)
| Principal | Actions | Resources |
|---|---|---|
| <Lambda role> | `dynamodb:GetItem` | `<table arn>` |

Also: input validation, authorizer config, group checks, CORS.

## Observability
- **Logs:** <structured JSON fields, retention>
- **Metrics:** <custom or built-in metrics>
- **Alarms:** <name, metric, threshold>

## Test strategy
| AC | Test (type, location) | How to run |
|---|---|---|
| AC-1 | <unit/integration/e2e, path> | `<command>` |

Every AC from the spec must appear.

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|

## ADRs needed
- [ ] <decision> -> `spec/decisions/ADR-NNN-slug.md` (register in `spec/decisions/README.md`)
