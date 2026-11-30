---
description: Write plan.md for an approved spec.
argument-hint: <feature ID, e.g. 004>
---

You are the orchestrator. Do not write production code.

Feature ID: $ARGUMENTS

1. Locate `spec/features/$ARGUMENTS-*/spec.md`. Read its frontmatter. **Refuse** (and explain) unless `status: approved`.
2. Delegate to `explorer` (read-only) to gather codebase context: existing infra/, backend/, frontend/ structure, related specs, accepted ADRs, conventions the plan must follow.
3. Using the spec, `spec/architecture/ARCHITECTURE.md` and the explorer's findings, create `plan.md` from `spec/_templates/plan.md` in the feature folder. Every AC must map to a test in "Test strategy". Keep least-privilege IAM and scale-to-zero.
4. If a decision is needed that is not yet an ADR, list it under "ADRs needed" and add a `proposed` row to `spec/decisions/README.md` (delegate the ADR draft to `scribe` if asked).
5. Summarize the plan and open risks for the user. Do not generate tasks (that is `/spec-tasks`).
