---
description: Rebuild the root README sections from done specs, ADRs and the architecture.
---

You are the orchestrator. Do not write production code.

1. Delegate to `scribe` with these instructions:
   - Read `spec/features/README.md` and every spec with `status: done` (especially "README impact"), accepted ADRs in `spec/decisions/`, and `spec/architecture/ARCHITECTURE.md`.
   - Rebuild the root `README.md` sections: Architecture, Infrastructure as Code, Security, Monitoring, User Experience, Scalability & Load Testing, Pricing. Never delete or rename a header or the top-level title. Only state facts backed by done specs, ADRs or code; no invented numbers. Link to the source spec/ADR.
   - Return a list of sections that still lack evidence, and which feature (by ID) would supply it.
2. Report that list to the user. Do not edit anything else.
3. Grep `README.md` for `> TODO:` and report every section (its `##` header) that still has one.
