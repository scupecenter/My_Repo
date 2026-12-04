# C-091 roadmap and C-092 dependency network (read only)

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

No migration, no new API, no new table. Web only. Read only first.

- C-091 Roadmap: a section "Roadmap" under Settings > Workflow > Sequence. One lane per rollout phase (the project phase of the sites): completed, in progress, on hold, not started, sites on air, and the planned end of the rollout. Reuses `GET /dashboard/ops` `phase_scope` (same rights and region scope as the dashboard phase card); nothing is typed.
- C-092 Dependency network: a Timeline / Network layout choice on the site timeline card. The network draws the same stages and the same "waits for" order as boxes joined by arrows, red where a stage is dated before the one it waits for. Reuses `buildGantt` (lib/gantt.ts).
- Excluded: editing dates from either view (dates change only through the change flow), a separate Roadmap page (it would edit App.tsx and the menu, which wait for the pending PRs), a per-user setting for the layout (one local toggle on a read only card).
