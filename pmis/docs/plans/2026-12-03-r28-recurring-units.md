# Plan: recurring records units and Repeat this record (R2-8)

1. Migration 0953 and mirror: add day, quarter and year to the unit lists of the catalogue, the writer check and the next due step. No new table, setting or permission.
2. Web: Repeat this record on a record (System Admin) opens Settings > Preventive maintenance with an unsaved prefilled row (plain text, number, list and yes/no values only).
3. Tests: `PmSchedulesSettings.test.ts`, API `pm-schedules.test.ts` (unknown unit case now `fortnight`).
4. Not in this change: automatic creation by a timer.
