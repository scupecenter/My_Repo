# Plan: ENG-28 shared calendar engine

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Spec: `docs/specs/eng-28-calendar-engine.md`.

1. Read-only audit of every working-day implementation (in the spec).
2. Migration 3150 and its mirror: guarded setting, write door, `notif_escalation_wd`, `notif_policy_tick` and `dash_build_cal` on the engine.
3. API: `GET` and `PUT /settings/calendar/engine` in the calendar module.
4. Contract 0.15.3150 and generated types.
5. Web: switch with reason dialog in Settings > Work calendar, EN and AR, mock handler, route lists.
6. Tests: API on its own database, web suite.
7. Not in this PR: week buckets, quiet hours, grid offsets (not calendar math).

## Done (verified 2026-12-09)

- 1 Read-only audit of every working-day implementation (spec): docs/specs/eng-28-calendar-engine.md
- 2 Migration 3150 and mirror: guarded setting, write door, notif_escalation_wd, notif_policy_tick, dash_build_cal: db/sql/3150_calendar_engine.sql
- 3 API GET and PUT /settings/calendar/engine: api calendar controller (GET calendar/engine)
- 4 Contract 0.15.3150 and generated types: web api/schema.d.ts
- 5 Web switch with reason dialog in Settings > Work calendar, EN and AR: web pages/settings/Calendar.tsx
- 6 Tests: API and web: api/test/calendar-engine.test.ts
