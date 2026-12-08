# Plan: ENG-28 shared calendar engine

Spec: `docs/specs/eng-28-calendar-engine.md`.

1. Read-only audit of every working-day implementation (in the spec).
2. Migration 3150 and its mirror: guarded setting, write door, `notif_escalation_wd`, `notif_policy_tick` and `dash_build_cal` on the engine.
3. API: `GET` and `PUT /settings/calendar/engine` in the calendar module.
4. Contract 0.15.3150 and generated types.
5. Web: switch with reason dialog in Settings > Work calendar, EN and AR, mock handler, route lists.
6. Tests: API on its own database, web suite.
7. Not in this PR: week buckets, quiet hours, grid offsets (not calendar math).
