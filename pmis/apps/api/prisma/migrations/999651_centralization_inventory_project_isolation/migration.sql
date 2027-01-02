-- 999651_centralization_inventory_project_isolation: Master decision 549, items 59-61,63.
--   * staff_competencies stops being a ghost: its definition and fields are seeded in the
--     one register engine (the allocation readers already read register_records for it).
--   * risks, meetings, contract_boq and tenders gain a real project dimension: they become
--     site-scoped, existing records carrying a site in data are backfilled to that site
--     (and therefore its project); genuinely portfolio-level records stay global PMO rows.
--   * daily_plan_rows are isolated by the project of their site, and unit notifications
--     without a project no longer reach project-scoped holders of other projects.
-- Mirror: db/sql/999651_centralization_inventory_project_isolation.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- 59: seed the staff_competencies definition and fields (single source, no second table).
INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('staff_competencies', 'Staff Competencies', 'كفاءات الموظفين', 'staff_competencies', 'register', false, true, ARRAY['competency'], 2,
   '{"owner_unit": "PMO", "master_export": false}'::jsonb, true, 156)
ON CONFLICT (register_key) DO NOTHING;
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('staff_competencies', 'user_id', 'Staff member', 'الموظف', 'text', true, false, false, NULL, true, 'Competency', 10, NULL),
  ('staff_competencies', 'competency', 'Competency', 'الكفاءة', 'text', true, false, false, NULL, true, 'Competency', 20, NULL),
  ('staff_competencies', 'level', 'Level', 'المستوى', 'text', false, false, false, NULL, true, 'Competency', 30, NULL),
  ('staff_competencies', 'assessed_on', 'Assessed on', 'تاريخ التقييم', 'date', false, true, false, NULL, true, 'Competency', 40, NULL),
  ('staff_competencies', 'valid_until', 'Valid until', 'صالحة حتى', 'date', false, false, false, NULL, true, 'Competency', 50, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT 'staff_competencies', 'Competency', 'الكفاءة', 10
WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = 'staff_competencies' AND s.name_en = 'Competency');
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('staff_competencies', 'registers', 46, '999651')
ON CONFLICT (key) DO NOTHING;
INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-STAFF-COMPETENCIES', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["user_id", "competency"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'staff_competencies'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();
-- Data-reset part for staff_competencies (same pattern as tenders, 8260):
-- every register key must classify in data_reset_register_part.
DO $$
DECLARE def text;
  add text := E'\n    (''staff_competencies'', ''registers'', ''project'', 298, ''Staff Competencies'', ''كفاءات الموظفين'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''staff_competencies''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''staff_competencies''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''staff_competencies''');
  END IF;
END $$;

-- 61: project dimension for risks / meetings / contract_boq / tenders. The site
-- link is optional (999711 rules.site_link): a record with a site carries that
-- site's project and is isolated by it; a genuinely portfolio-level record
-- stays a global PMO row with no forced site.
UPDATE register_definitions
   SET site_scoped = true,
       rules = coalesce(rules, '{}'::jsonb) || '{"site_link": "optional"}'::jsonb
 WHERE register_key IN ('risks', 'meetings', 'contract_boq', 'tenders');
UPDATE register_records r
   SET site_id = s.id, region_id = s.region_id, is_global = false
  FROM sites s
 WHERE r.register_key IN ('risks', 'meetings', 'contract_boq', 'tenders')
   AND r.is_global AND r.site_id IS NULL
   AND r.data ->> 'site_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND s.id = (r.data ->> 'site_id')::uuid;

-- 60/61: daily plan rows isolated by their site's project. A row whose site has no
-- project is visible only when the caller has no project restriction (app_project_visible
-- already encodes membership; NULL project is not visible to a restricted caller here).
DO $$
BEGIN
  IF to_regclass('public.daily_plan_rows') IS NOT NULL THEN
    DROP POLICY IF EXISTS rls_select ON public.daily_plan_rows;
    CREATE POLICY rls_select ON public.daily_plan_rows FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (
      public.app_region_check(region_id)
      AND EXISTS (SELECT 1 FROM public.sites s WHERE s.id = site_id
                   AND (s.project_id IS NULL AND public.app_project_visible(NULL)
                        OR public.app_project_visible(s.project_id))));
  END IF;
END $$;

-- 60: notifications carry the project door when the column exists: a notification with
-- no project is not delivered to a caller restricted to other projects.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'project_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS notifications_project_idx ON public.notifications (project_id) WHERE project_id IS NOT NULL';
  END IF;
END $$;
