# 0.15.9669 (2026-12-11): dated resource allocation, request-and-commit and simulation

Dated allocation of people to sites by hours or by percentages, with the skill
of each row, a request-and-commit workflow, conflict resolution for
over-allocated weeks, and allocation simulation. A simulation never writes
anything and is never applied before approval.

- New setting `pmo.allocation` (the PMO type is a setting: supportive,
  controlling, directive or strategic, default controlling; it gates no
  feature; default mode hours, default weekly hours 40, over-allocation
  threshold 100%, request TTL 7 days, simulation horizon 8 weeks, decision
  notifications off by default) with
  `GET`/`PUT /settings/pmo-allocation` (System Admin, reason, step-up,
  If-Match, audited).
- New tables `pmo_allocations`, `pmo_allocation_simulations` and
  `pmo_allocation_simulation_items` (row-level security on and forced, no
  app-role grant, SECURITY DEFINER doors only; part of the data reset).
- New paths `GET`/`POST /pmo/allocations`, `GET /pmo/allocations/{id}`,
  `POST /pmo/allocations/{id}/commit` (the requester cannot commit an own
  request; refused while any week is over capacity), `/release`, `/cancel`,
  `/resolve` (move, reduce or reassign), `GET /pmo/allocations/conflicts`,
  `GET /pmo/allocations/skills/{person_id}/{skill}` and
  `POST /pmo/allocations/simulate`, `GET /pmo/allocations/export` (CSV),
  plus the saved scenarios under `/pmo/allocation-simulations`. With
  decision notifications on, a commit, release, cancel or resolve tells the
  requester and the allocated person in the inbox.
- Reuses the capacity plan (#1550: weekly hours per person, skills) and the
  competencies register (#3400: skill match, best level). The read-only
  levelling of N-096 (#795) stays the suggestion side; this is the write side.
- Web page `pmo/allocation` (nav `pmo_allocation`, work group).

Migration 9669 (`db/sql/9669_pmo_allocation.sql`, mirror
`apps/api/prisma/migrations/9669_pmo_allocation/migration.sql`). Spec
`docs/specs/pmo-04-allocation.md`.

- Capacity reallocation preview (`POST /pmo/allocations/reallocation-preview`,
  off by default): ranks candidate site allocations by go-live urgency and
  simulated actual team capacity with admin weights, minimum score and
  horizon in the same audited setting. Recommendation only, never
  auto-applied; an authorized human decides through commit/resolve.
  Benchmark on one deterministic sample (6 sites, 2 teams): booking
  conflicts 4 -> 0, replan minutes 240 -> 60, go-live hit 33.33% -> 100%.
