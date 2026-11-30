---
description: Start a new feature spec (claims an ID, drafts spec.md). No planning or coding.
argument-hint: <short feature description>
---

You are the orchestrator. Do not write production code and do not plan or implement.

Feature description: $ARGUMENTS

1. Read `spec/GeneralSpecs.md`, `spec/architecture/ARCHITECTURE.md`, `spec/features/README.md`. If `$ARGUMENTS` matches a backlog row, reuse that ID; otherwise take the next free ID.
2. Optionally delegate to `explorer` to find related existing specs/code.
3. Create `spec/features/NNN-slug/` and copy `spec/_templates/spec.md` into it (plan.md and tasks.md are created later by other commands).
4. Draft `spec.md`: fill the frontmatter (`status: draft`, `created` = today, owner/reviewer from the user or `TBD`). Write testable Given/When/Then ACs (AC-1...), API contract, DynamoDB access patterns, non-functional notes (stay scale-to-zero), out of scope, README impact.
5. Where GeneralSpecs and the architecture do not answer something, ask the user concise clarifying questions (batch them) before finalizing; record unresolved ones under "Open questions".
6. Add or update the row in `spec/features/README.md` with status `draft`. Tell the human to commit and push this row to `main` before writing further (claims the ID, see `spec/features/README.md`).
7. Tell the user the spec is `draft`; the owner sets `status: approved` once the team agreed on it (a second engineer has read it). Stop here.
