-- 1777_training_team_link: R1: the Training and Competency record names the contractor team it belongs to (training_records.team_record_id -> contractors, record type team).
-- Mirror: db/sql/1777_training_team_link.sql (kept identical to prisma/migrations/1777_training_team_link/migration.sql).
-- Stacked on the Training & Competency register (G-8, migration 1133), which declares no links of its own. R1's other registers are linked on main (1080, 1082, 1087) and by the site-chain links migration.
-- Each link is an optional field that holds the id of a record of another register, declared once in `register_links` (0409), check off (enforce = false):
-- the generic picker, the Related records panel (both sides), the orphan report and the filters come with it. Switch the check on in Settings after the orphan check.
-- Additive and idempotent; data-only INSERTs. No table, no grant, no permission change.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Remark'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5, NULL
  FROM (VALUES
  ('training_records', 'team_record_id', 'Team (optional)', 'الفريق (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('training_records', 'team_record_id', 'contractors', 'team'::text, false, ARRAY['team_name', 'contractor_name']::text[], false, 1350)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;
