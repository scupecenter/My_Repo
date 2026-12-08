-- 9407_register_template_match_keys (AH-70 follow-up): nine seeded registers had an active template with EMPTY match keys, so an upload
-- could not tell an existing row from a new one (every re-upload added duplicates). Cause: the first tpl_sync_all() (fired by the field-set
-- trigger when the register's fields were seeded) created the template with '[]' before the migration's own INSERT, and that INSERT does
-- ON CONFLICT (template_id) DO NOTHING, so the keys were dropped.
-- This sets the natural keys the original migrations meant, only where the keys are still empty (an admin's own keys are never replaced):
--   incidents          site_code + incident_date + incident_type   (182)
--   lessons_learned    site_code + lesson_date + title             (183)
--   invoices           site_code + invoice_no                      (184)
--   deliverables       site_code + deliverable_no                  (325)
--   tools_equipment    site_code + equipment_no                    (596)
--   contract_boq       boq_no (not site-scoped)                    (1130)
--   warranty_dlp       site_code + warranty_kind + serial_no       (1136)
--   car_dispatcher     record_type + plate_no (not site-scoped)    (075)
--   financial_advances site_code + record_type + payment_ref       (075)
-- Then tpl_sync_all() issues the new template versions. No table, no permission change.
-- Mirror: db/sql/9407_register_template_match_keys.sql (kept identical to prisma/migrations/9407_register_template_match_keys/migration.sql).

SELECT set_config('app.region_ids', '*', true);

UPDATE template_definitions t
   SET match_keys = v.keys::jsonb, updated_at = now()
  FROM (VALUES
    ('incidents',          '[["site_code","incident_date","incident_type"]]'),
    ('lessons_learned',    '[["site_code","lesson_date","title"]]'),
    ('invoices',           '[["site_code","invoice_no"]]'),
    ('deliverables',       '[["site_code","deliverable_no"]]'),
    ('tools_equipment',    '[["site_code","equipment_no"]]'),
    ('contract_boq',       '[["boq_no"]]'),
    ('warranty_dlp',       '[["site_code","warranty_kind","serial_no"]]'),
    ('car_dispatcher',     '[["record_type","plate_no"]]'),
    ('financial_advances', '[["site_code","record_type","payment_ref"]]')
  ) AS v(rk, keys)
 WHERE t.register_key = v.rk AND t.kind = 'register'
   AND (t.match_keys IS NULL OR jsonb_array_length(t.match_keys) = 0);

SELECT tpl_sync_all();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('register_template_match_keys_applied', 'workflow', NULL,
        jsonb_build_object('registers', jsonb_build_array('incidents', 'lessons_learned', 'invoices', 'deliverables', 'tools_equipment', 'contract_boq', 'warranty_dlp', 'car_dispatcher', 'financial_advances')),
        'Nine register templates get their natural match keys, so an upload matches an existing row instead of adding a duplicate (migration 9407, AH-70 follow-up).');
