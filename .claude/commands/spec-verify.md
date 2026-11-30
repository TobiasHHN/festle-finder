---
description: Verify all ACs, then update README and mark the spec done.
argument-hint: <feature ID, e.g. 004>
---

You are the orchestrator. Do not write production code.

Feature ID: $ARGUMENTS

1. Read `spec/features/$ARGUMENTS-*/spec.md`, `plan.md`, `tasks.md`. Check that every task except T-V1..T-V3 in `tasks.md` is ticked (`- [x]`); if not, stop and list the open tasks.
2. Delegate to the `reviewer` subagent: for each AC-n, check the code and the mapped test from plan.md, run the relevant tests/linters/IaC synth/validate (per ADR-001) checks, and return a table: | AC | Evidence (file/test) | Result pass/fail | Notes |. Also check IAM least privilege and scale-to-zero constraints.
3. Show the table to the user.
4. If any AC fails: stop, keep status `in-progress`, add fix tasks to tasks.md, and tell the user to run `/spec-implement $ARGUMENTS`.
5. If all pass: delegate to `scribe` to update the README sections ticked in the spec's "README impact" (keep all headers; use real evidence such as diagrams, test results, numbers). Then delegate the status and index update to `scribe`: set `status: done` in the spec frontmatter and in `spec/features/README.md`, and tick T-V1..T-V3 in `tasks.md`.
