-- 4150_dismantle_stream: the fifth Site Register sub-section "Dismantle" (owner decision Q41, confirmed 2026-10-31). Data only: one row per workflow version in
-- workflow_streams. No table, no policy, no permission key, no setting.
-- Mirror: db/sql/4150_dismantle_stream.sql (kept identical to prisma/migrations/4150_dismantle_stream/migration.sql).
--
-- WHY. The Dismantle register exists since 0021 (record types cw and te, rules in dismantle_rules). The web already shows a Dismantle tab (apps/web/src/lib/streams.ts,
-- withDismantle) but only when `streams[]` carries the code. This adds the stream, so the API answers it and a stage filter `?stream=DISMANTLE` is a valid code.
-- WHAT IT DOES NOT DO. Dismantle has no stage and no task in the workflow: no stage_definitions row points at it, so the stage-based Master templates, the stream
-- templates and the stage rail are unchanged (tpl_stream_tasks returns no row for it). Its status comes from the register records, in the API (sites.service.ts).
-- A new draft workflow version inherits it with the other streams (workflow_streams_inherit, 0015). sort_order 99 keeps it after any stream an admin adds.
-- Idempotent: ON CONFLICT DO NOTHING (a version that already has the code, or already uses sort order 99, is left as it is).

INSERT INTO workflow_streams (workflow_id, code, name_en, name_ar, sort_order)
SELECT w.id, 'DISMANTLE', 'Dismantle', 'الفك', 99
FROM workflow_definitions w
WHERE NOT EXISTS (SELECT 1 FROM workflow_streams x WHERE x.workflow_id = w.id AND (x.code = 'DISMANTLE' OR x.sort_order = 99))
ON CONFLICT DO NOTHING;
