# Plan: On-Air board of the regions (N-115)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Scope (2026-11-29): region leaderboard of On-Air and a streak, switch in Settings, after the celebration (#603).

Covered: ranking of the regions by sites On-Air this month, the streak in months, the card on the dashboard, a per-browser Settings switch (Screens > Motion).
Excluded: a team or person ranking, points or prizes, notifications, history charts, an admin default for the switch (the per-browser switch is the same kind as the celebration switch).
Connections checked: the On-Air definition of dashboard-ops.service.ts and dashboard-targets.ts (approved MS6), regions and the sites view scope, lib/celebrate.ts, MotionSettings.tsx.

## Done (verified 2026-12-09)

- dashboard/on-air-board.controller.ts
- streak logic in dashboard/on-air-board.rules.ts
- card and per-browser switch covered by the same module
