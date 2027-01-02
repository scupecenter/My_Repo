# Relation scheduling (I-3 stage 3), migration 4209

Stage 1 gave records typed relations (`blocks`). Stage 3 uses them for dates. A setting `registers.relation_scheduling` holds pairs: the blocker register and its date field, the blocked register and the date field that depends on it. When a blocking relation exists and the blocker date is later than the blocked date, the daily job `relation_shifts` proposes the blocker date as the new blocked date. A proposal is a row in `relation_shift_proposals`; the entry holders of the blocked register get a notice. A person makes the new version themselves and closes the proposal as applied (checked: own entry version of the blocked record with the proposed date) or dismisses it. No record is written by the job.

Stage 2 (sub-items) is skipped: #586 and #1824 cover it. A read-only function `record_relation_chain` lists the blockers of a record up to 10 steps (the critical path of what must finish first).

Seeded OFF, no pair. No grant, role or permission key changes. Door table: owner pmis_definer, closed to pmis_app, reset plan LOG row.
API: `GET/PUT /settings/relation-scheduling`, `GET /relation-shifts`, `POST /relation-shifts/{id}/close`, `GET /registers/{key}/{entity}/blocker-chain` (contract 0.15.5000). UI: Settings > Registers > Relation scheduling.
Tests: `apps/api/test/relation-shifts.test.ts`, `RelationScheduling.test.tsx`, and a PG16 run (off gives 0; on proposes once; rerun gives 0; dismiss; close refusal).
