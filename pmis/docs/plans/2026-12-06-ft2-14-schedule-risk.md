# Plan: FT2-14 Monte Carlo schedule risk

Spec: `docs/specs/ft2-14-schedule-risk.md`. Contract 0.15.8601, migration 8601 (mirror `db/sql/8601_schedule_risk_values.sql`).

## Steps
1. Migration 8601: six rows in `system_values_catalogue()`, patched in place; skipped when already present.
2. `apps/api/src/schedule-risk`: `schedule-risk.simulate.ts` (pure, seeded), `schedule-risk.config.ts` (settings reader), service, controller; registered in `app.module.ts`.
3. Contract: path `/sites/{site_id}/schedule-risk`, schema `SiteScheduleRisk`, history line; `schema.d.ts` regenerated.
4. Web: `ScheduleRisk.tsx`, the Risk tab on the Site page, the `schedule_risk` card on System values, MSW handlers, route lists, English and Arabic text.
5. Tests: `apps/api/test/schedule-risk.rules.test.ts` (simulation, settings, migration mirror), `ScheduleRisk.test.tsx`.

## Data reset
No new table, so no data-reset row is needed. The six settings keys live in `settings` and follow its existing reset rule.

## Checks
Neutral docs and mirrors scripts, strict duplicate key check on both language files, per-file web tests. The API tests run in CI only (the local generator cannot run).
