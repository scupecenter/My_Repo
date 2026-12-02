# Plan: HSE incident module (N-125)

1. Migration 2300 (mirrored): setting, list values, fields, table with RLS, doors, rates function, overdue tick, settings doors.
2. API: `apps/api/src/hse` (service, controller), jobs hook in the hourly notification step.
3. Contract 0.15.2300: seven routes, five schemas, note line.
4. Web: settings screen, `/hse/incidents` page, api hooks, mock handlers, real-API route list, EN and AR keys.
5. Tests: web (switch, off by default, rates follow hours, server refusals); API test `apps/api/test/hse-incidents.test.ts` (runs in CI with the database).
6. Docs: spec, this plan, customer note, HANDOVER row, Arabic changelog fragment.
Open for later runs: a dashboard widget fed by the rates (custom widgets exist) once the owner picks the figures; a side-menu entry once the owner picks its group.
