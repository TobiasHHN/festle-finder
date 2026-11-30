---
id: NNN
plan: ./plan.md
---

# NNN – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).
Tasks marked with disjoint files may run in parallel.

- [ ] **T-1** <description>
  - area: infra | backend | frontend | test | docs
  - covers: AC-1
  - agent: implementer
  - files: <expected paths>
- [ ] **T-2** <description>
  - area: backend
  - covers: AC-1, AC-2
  - agent: implementer
  - files: <expected paths>

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify NNN`; every AC passes with test evidence)
  - area: test
  - covers: all
  - agent: reviewer
- [ ] **T-V2** Update README section(s) listed in the spec's "README impact"
  - area: docs
  - covers: -
  - agent: scribe
- [ ] **T-V3** Set spec status to `done` (frontmatter and `spec/features/README.md` row)
  - area: docs
  - covers: -
  - agent: scribe
