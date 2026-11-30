---
id: 001
plan: ./plan.md
---

# 001 – Tasks

Each task is small enough for one implementer run. Agents: `implementer` (writes code), `explorer` (read-only research), `reviewer` (read-only verification), `scribe` (docs).
Tasks marked with disjoint files may run in parallel.

- [x] **T-1** State bootstrap root with test (parallel with T-2)
  - area: infra
  - covers: AC-1
  - agent: implementer
  - files: `infra/bootstrap/**`
- [x] **T-2** Stage root (versions, providers, backend, variables, outputs) and `modules/web` with placeholder page (parallel with T-1)
  - area: infra
  - covers: AC-2, AC-3, AC-4, AC-5, AC-6, AC-7
  - agent: implementer
  - files: `infra/*.tf`, `infra/.terraform.lock.hcl`, `infra/modules/web/**`
- [x] **T-3** `terraform test` suite for the stage root with mocked AWS provider (after T-2)
  - area: test
  - covers: AC-2, AC-3, AC-4, AC-5, AC-6, AC-7
  - agent: implementer
  - files: `infra/tests/**`
- [x] **T-4** `infra/README.md` (bootstrap once, init per stage, plan/apply/test) and `CLAUDE.md` §8 commands (after T-1..T-3)
  - area: docs
  - covers: -
  - agent: scribe
  - files: `infra/README.md`, `CLAUDE.md`

## Final (mandatory)
- [ ] **T-V1** Verify all ACs (run `/spec-verify 001`; every AC passes with test evidence; AC-8 needs an applied stage)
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
