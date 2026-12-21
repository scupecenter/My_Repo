# C-091 roadmap and C-092 dependency network (read only)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

No migration, no new API, no new table. Web only. Read only first.

- C-091 Roadmap: a section "Roadmap" under Settings > Workflow > Sequence. One lane per rollout phase (the project phase of the sites): completed, in progress, on hold, not started, sites on air, and the planned end of the rollout. Reuses `GET /dashboard/ops` `phase_scope` (same rights and region scope as the dashboard phase card); nothing is typed.
- C-092 Dependency network: a Timeline / Network layout choice on the site timeline card. The network draws the same stages and the same "waits for" order as boxes joined by arrows, red where a stage is dated before the one it waits for. Reuses `buildGantt` (lib/gantt.ts).
- Excluded: editing dates from either view (dates change only through the change flow), a separate Roadmap page (it would edit App.tsx and the menu, which wait for the pending PRs), a per-user setting for the layout (one local toggle on a read only card).
