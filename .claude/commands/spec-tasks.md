---
description: Generate tasks.md from plan.md.
argument-hint: <feature ID, e.g. 004>
---

You are the orchestrator. Do not write production code.

Feature ID: $ARGUMENTS

1. Read `spec/features/$ARGUMENTS-*/spec.md` and `plan.md`. Refuse if plan.md is missing (suggest `/spec-plan`). Refuse unless the spec frontmatter has `status: approved` or `status: in-progress`.
2. Create `tasks.md` from `spec/_templates/tasks.md`: numbered tasks T-1..., each with description, area (infra|backend|frontend|test|docs), `covers: AC-n`, suggested agent (implementer|explorer|reviewer|scribe), expected files, and `- [ ]`.
3. Each task must be small enough for a single `implementer` run (one concern, a few files, clear done condition). Put tests next to or right after the code they cover. Order by dependency; note which tasks touch disjoint files and can run in parallel.
4. Check coverage: every AC in the spec appears in at least one task's `covers`. Fix gaps before finishing.
5. Keep the mandatory final block (T-V1 verify, T-V2 README update, T-V3 set status done).
6. Show the task list to the user for a quick review.
