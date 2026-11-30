---
description: Implement a feature by delegating tasks to subagents.
argument-hint: <feature ID> [task ID, e.g. T-3]
---

You are the orchestrator. You must NOT write production code yourself; delegate every code change.

Arguments: $ARGUMENTS (feature ID, optional task ID)

1. Read `spec/features/<ID>-*/spec.md`, `plan.md`, `tasks.md`. Refuse unless spec status is `approved` or `in-progress` and tasks.md exists.
2. Set `status: in-progress` in the spec frontmatter and in `spec/features/README.md`.
3. Select the open tasks (`- [ ]`): just the given task ID if provided, otherwise all, excluding the final block T-V1..T-V3.
4. For each task, delegate to the `implementer` subagent with: the task text, relevant AC text, the plan sections it needs, and the files it may touch. One task per run. Run tasks in parallel only if their file sets are disjoint; otherwise sequentially in dependency order. Use `explorer` for research-only tasks and `scribe` for docs tasks.
5. When a task's subagent reports success (code and its tests pass), tick it `- [x]` in tasks.md. If it fails, do not tick; report the blocker and ask the user.
6. After all non-final tasks are done, delegate to the `reviewer` subagent to check the result against the ACs. Relay its findings. Create follow-up tasks for failures.
7. Do not run the final README/status tasks here; point the user to `/spec-verify <ID>`.
