---
id: ADR-004
title: Geo query strategy in DynamoDB: geohash cells on GSI1
status: accepted   # proposed | accepted | superseded
date: 2026-11-03
deciders: Philipp Storz (proposal), team to confirm
superseded-by:
---

# ADR-004 – Geo query strategy in DynamoDB: geohash cells on GSI1

## Context
Users search events by position, radius, date range, type and city (`spec/GeneralSpecs.md` FR-3, FR-4). The search must run without `Scan` (`spec/CONVENTIONS.md` §3). NFR-4 requires ≥ 100 concurrent users on event search without errors. Q-4 in `spec/GeneralSpecs.md` §6 asked how "nearby" is queried. Related: AP-1 in `spec/CONVENTIONS.md` §3, feature 005 (map and list), feature 012 (load test).

## Options considered
1. **Geohash cells on GSI1** – chosen
   - Pros: events are spread over many partitions (one per geohash cell). Each `Query` is bounded by cell and date range.
   - Cons: a search needs several `Query` calls. Exact distance, type and city are filtered in Lambda. Cell-edge handling is needed.
2. **Single GSI1 partition `EVENTS`, sorted by date** – rejected
   - Pros: one `Query` per date range. No geo math.
   - Cons: a hot partition, because all events share one key. Every event in the date range is read and then filtered in Lambda.

## Decision
Use geohash cells as GSI1 partitions.

- `GSI1PK = GEO#<geohash precision 4>` (cell ≈ 25 × 19.5 km at 50° N, 39 × 19.5 km at the equator). `GSI1SK = <startsAt>#<id>`.
- A search computes all precision-4 cells that intersect the bounding box of the search circle. `radiusKm` defaults to 25 and has a maximum of 50, which gives 6–12 cells at 25 km and up to ~35 cells at 50 km (Germany).
- It runs one `Query` per cell in parallel, with `GSI1SK BETWEEN from AND to`.
- Lambda then filters exact distance (haversine), type and city, merges the results and sorts them by `startsAt`.
- The cursor is an opaque base64url JSON token. It holds a keyset on the last returned `GSI1SK` (`<startsAt>#<id>`) plus a hash of the normalized search parameters. The next page queries `GSI1SK > lastSK` in every cell. Each cell reads at most 200 items per request (read cap). A truncated cell limits the page to its frontier, so results stay exactly-once. The SK upper bound is `<to>~`, so events starting exactly at `to` are included.
- Soft-deleted events have their GSI1 attributes removed, so they leave the index (sparse index).

Amended 2026-11-27 (feature 005): keyset cursor instead of per-cell `LastEvaluatedKey`; reason: constant cursor size, exactly-once with Lambda-side filtering.

## Consequences
- Positive: load is spread across partitions. No `Scan` is used. This supports the scalability argument in the README.
- Negative / trade-offs:
  - A search costs several small `Query` calls.
  - Latency is protected by a limit on the number of cells per search and by the radius maximum of 50 km.
  - The read cap is per cell (200 items, Query page size 100), so one request reads at most 64 cells × 200 = 12,800 items in the worst case (only near the poles or with dense data). A typical 25 km search touches 6–12 cells and reads far fewer. Feature 012 measures latency and RCU, and feature 013 uses them for the per-search cost.
- Follow-ups:
  - Implemented in feature 005 (2026-11-27); `spec/CONVENTIONS.md` §3 updated.
  - Measure the fan-out cost and latency in feature 012 (`loadtest/`).
