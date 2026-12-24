-- 999641_field_assignments_centralization: separate field assignments from Procurement and
-- centralize the four registers in the one register engine (Master decision 548, items 52-58).
--   * field_assignments (assignment, renewal) is its own site-scoped register; the 11 Assignment
--     fields move there, procurement keeps purchases only (PR-PO / TPL-MASTER unchanged) and its
--     Assignment section is hidden behind rules.field_assignments_separated. Existing field-work
--     procurement records are copied/linked once, never deleted.
--   * car_dispatcher becomes site-scoped with vehicle as the only site-optional (global) type:
--     vehicles stay a shared PMO asset, bookings carry site/region and therefore the project of
--     their site, exactly like financial_advances, field_assignments and procurement.
--   * The L2 link rule, readiness and MOB feeding now run from field_assignments (legacy
--     procurement assignments keep working through the same functions).
--   * finance_custody_balances(p_project_id) separates custody balances by project; NULL is the
--     PMO total over the caller's authorized projects.
--   * Unified Outbox events through automation_emit_event (source/event pairs, dedupe keys and
--     the app.automation_emit echo guard), renewal/closure lifecycle automation with a
--     settings-engine warn period, and declared register links for the relationship chain.
-- Mirror: db/sql/999641_field_assignments_centralization.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 1. The field_assignments register, its fields, sections, template, nav, links
-- ---------------------------------------------------------------------------
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('AssignmentType', 'Field assignment type', 'نوع التكليف الميداني', false, 'pending', false, 'Field Assignments register (999641).'),
  ('AssignmentState', 'Field assignment state', 'حالة التكليف الميداني', true, 'pending', false, 'Drives renewal/closure automation of field assignments (999641).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('AssignmentType', 'Survey', 'Survey', 'مسح', 10),
  ('AssignmentType', 'Acquisition Visit', 'Acquisition Visit', 'زيارة استحواذ', 20),
  ('AssignmentType', 'Inspection', 'Inspection', 'تفتيش', 30),
  ('AssignmentType', 'Maintenance', 'Maintenance', 'صيانة', 40),
  ('AssignmentType', 'Emergency', 'Emergency', 'طوارئ', 50),
  ('AssignmentType', 'Installation', 'Installation', 'تركيب', 60),
  ('AssignmentType', 'Other', 'Other', 'أخرى', 90),
  ('AssignmentState', 'open', 'Open', 'مفتوح', 10),
  ('AssignmentState', 'renewed', 'Renewed', 'مجدّد', 20),
  ('AssignmentState', 'closed', 'Closed', 'مغلق', 30),
  ('AssignmentState', 'cancelled', 'Cancelled', 'ملغى', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('field_assignments', 'Field Assignments', 'التكليفات الميدانية', 'field_assignments', 'register', true, true, ARRAY['assignment', 'renewal'], 2,
   '{"master_export": false, "owner_unit": "PMO", "field_work_scopes": ["Survey", "Acquisition Visit", "Inspection", "Maintenance", "Emergency"]}'::jsonb, true, 155)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('field_assignments', 'assignment_no', 'Assignment no.', 'رقم التكليف', 'text', false, false, false, NULL, true, 'Assignment', 10, NULL),
  ('field_assignments', 'assignment_type', 'Assignment type', 'نوع التكليف', 'list_code', false, false, false, NULL, true, 'Assignment', 20, 'AssignmentType'),
  ('field_assignments', 'scope', 'Scope', 'النطاق', 'text', false, false, false, NULL, true, 'Assignment', 25, NULL),
  ('field_assignments', 'task_code', 'Task', 'المهمة', 'text', false, false, false, NULL, true, 'Assignment', 30, NULL),
  ('field_assignments', 'letter_ref', 'Assignment letter reference', 'مرجع خطاب التكليف', 'text', false, false, false, NULL, true, 'Assignment', 40, NULL),
  ('field_assignments', 'assignment_state', 'Assignment state', 'حالة التكليف', 'list_code', false, false, false, NULL, true, 'Assignment', 50, 'AssignmentState'),
  ('field_assignments', 'members', 'Members (engineers)', 'الأعضاء (المهندسون)', 'child_list', false, false, false,
     '{"template_text": true, "max_rows": 30, "columns": [{"code": "user_id", "label_en": "Engineer", "type": "user", "required": true}, {"code": "member_role", "label_en": "Role", "type": "list_code", "list_catalogue": "MemberRole", "required": true}, {"code": "is_lead", "label_en": "Lead", "type": "yes_no"}]}'::jsonb,
     false, 'Assignment', 60, NULL),
  ('field_assignments', 'planned_start', 'Planned start', 'بداية العمل المخططة', 'date', false, false, false, NULL, true, 'Assignment', 70, NULL),
  ('field_assignments', 'planned_end', 'Planned end', 'نهاية العمل المخططة', 'date', false, false, false, NULL, true, 'Assignment', 80, NULL),
  ('field_assignments', 'expiry_date', 'Expiry date', 'تاريخ الانتهاء', 'date', false, false, false, NULL, true, 'Assignment', 85, NULL),
  ('field_assignments', 'actual_end', 'Actual end', 'نهاية العمل الفعلية', 'date', false, true, false, NULL, false, 'Assignment', 90, NULL),
  ('field_assignments', 'vehicle_required', 'Vehicle required', 'سيارة مطلوبة', 'yes_no', false, false, false, NULL, false, 'Assignment', 100, NULL),
  ('field_assignments', 'vehicle_not_required_reason', 'Reason, no vehicle', 'سبب عدم الحاجة لسيارة', 'text', false, false, false, NULL, false, 'Assignment', 110, NULL),
  ('field_assignments', 'advance_required', 'Advance required', 'عهدة مطلوبة', 'yes_no', false, false, false, NULL, false, 'Assignment', 120, NULL),
  ('field_assignments', 'advance_not_required_reason', 'Reason, no advance', 'سبب عدم الحاجة لعهدة', 'text', false, false, false, NULL, false, 'Assignment', 130, NULL),
  ('field_assignments', 'readiness', 'Readiness', 'الجاهزية', 'text', false, false, true, NULL, true, 'Assignment', 140, NULL),
  ('field_assignments', 'ready_date', 'Ready date', 'تاريخ الجاهزية', 'date', false, false, true, NULL, false, 'Assignment', 150, NULL),
  ('field_assignments', 'open_advances_after_close', 'Advances open after the work closed', 'عهد مفتوحة بعد انتهاء العمل', 'yes_no', false, false, true, NULL, false, 'Assignment', 160, NULL),
  ('field_assignments', 'procurement_record_id', 'Procurement record (optional)', 'سجل المشتريات (اختياري)', 'text', false, false, false, NULL, false, 'Links', 200, NULL),
  ('field_assignments', 'renewal_of', 'Renewal of assignment', 'تجديد للتكليف', 'text', false, false, false, NULL, false, 'Links', 210, NULL),
  ('field_assignments', 'daily_plan_ref', 'Daily plan reference', 'مرجع الخطة اليومية', 'text', false, false, false, NULL, false, 'Links', 220, NULL),
  ('car_dispatcher', 'assignment_record_id', 'Field assignment', 'التكليف الميداني', 'text', false, false, false, NULL, false, 'Booking', 202, NULL),
  ('financial_advances', 'assignment_record_id', 'Field assignment', 'التكليف الميداني', 'text', false, false, false, NULL, false, 'Advance', 5, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
FROM (VALUES ('field_assignments', 'Assignment', 'التكليف', 10), ('field_assignments', 'Links', 'الروابط', 20)) AS v(register_key, name_en, name_ar, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-FIELD-ASSIGNMENTS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["assignment_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'field_assignments'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('field_assignments', 'registers', 45, '999641')
ON CONFLICT (key) DO NOTHING;

-- Declared links: the relationship chain project/site -> field_assignments -> booking/advance,
-- plus the optional procurement link only when genuinely connected to a contract or order.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('field_assignments', 'procurement_record_id', 'procurement', NULL::text, true, ARRAY['po_wo_no', 'pr_no']::text[], false, 600),
  ('field_assignments', 'renewal_of', 'field_assignments', 'assignment', true, ARRAY['assignment_no', 'assignment_type']::text[], false, 601),
  ('car_dispatcher', 'assignment_record_id', 'field_assignments', 'assignment', true, ARRAY['assignment_no', 'assignment_type']::text[], false, 602),
  ('financial_advances', 'assignment_record_id', 'field_assignments', 'assignment', true, ARRAY['assignment_no', 'assignment_type']::text[], false, 603)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

CREATE INDEX IF NOT EXISTS register_records_assignment_idx
  ON register_records ((data ->> 'assignment_record_id'))
  WHERE register_key IN ('car_dispatcher', 'financial_advances');
CREATE INDEX IF NOT EXISTS register_records_field_assignment_proc_idx
  ON register_records ((data ->> 'procurement_record_id'))
  WHERE register_key = 'field_assignments';

-- MOB tasks are fed by the field assignment ready_date (legacy procurement sources stay).
INSERT INTO register_task_sources (register_key, task_code, date_field, data_eq, data_in, sort_order) VALUES
  ('field_assignments', 'MOB-1', 'ready_date', '{}'::jsonb, '{"scope": ["Survey", "Acquisition Visit"]}'::jsonb, 110),
  ('field_assignments', 'MOB-2', 'ready_date', '{}'::jsonb, '{"scope": ["CW", "Tower Erection", "Site Adaption"]}'::jsonb, 120),
  ('field_assignments', 'MOB-5', 'ready_date', '{}'::jsonb, '{"scope": ["TE Installation"]}'::jsonb, 150)
ON CONFLICT (register_key, task_code) DO NOTHING;

-- Data-reset part for the new register (same pattern as corrective_work_orders).
DO $$
DECLARE def text;
  add text := E'\n    (''field_assignments'', ''registers'', ''project'', 255, ''Field Assignments'', ''التكليفات الميدانية'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''field_assignments''' IN def) = 0 THEN
    IF position('''car_dispatcher''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no car_dispatcher row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''car_dispatcher'',[^\\n]*)', E'\\1' || add);
  END IF;
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''field_assignments''' IN def) = 0 THEN
    IF position('''car_dispatcher''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no car_dispatcher key to patch'; END IF;
    EXECUTE replace(def, '''car_dispatcher''', '''car_dispatcher'', ''field_assignments''');
  END IF;
END $$;

-- Expiry radar source: assignment planned end (lead days editable in Settings > Alerts).
UPDATE settings
   SET value = jsonb_set(value, '{registers,field_assignments}', '{"field": "planned_end", "lead_days": [7, 3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers' ? 'field_assignments');

-- ---------------------------------------------------------------------------
-- 2. Project isolation: bookings carry their site; vehicles stay global
-- ---------------------------------------------------------------------------
UPDATE register_definitions
   SET site_scoped = true,
       site_optional_types = ARRAY['vehicle'],
       rules = coalesce(rules, '{}'::jsonb) || '{"owner_unit": "PMO"}'::jsonb
 WHERE register_key = 'car_dispatcher';
UPDATE register_definitions
   SET rules = coalesce(rules, '{}'::jsonb) || '{"owner_unit": "PMO"}'::jsonb
 WHERE register_key = 'financial_advances';

-- Backfill existing bookings from their data.site_id, else from their assignment record.
UPDATE register_records b
   SET site_id = s.id, region_id = s.region_id, is_global = false,
       data = b.data || jsonb_build_object('site_id', s.id::text)
  FROM sites s
 WHERE b.register_key = 'car_dispatcher' AND b.record_type = 'booking' AND b.is_global
   AND b.data ->> 'site_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND s.id = (b.data ->> 'site_id')::uuid;
UPDATE register_records b
   SET site_id = a.site_id, region_id = a.region_id, is_global = false,
       data = b.data || jsonb_build_object('site_id', a.site_id::text)
  FROM register_records a
 WHERE b.register_key = 'car_dispatcher' AND b.record_type = 'booking' AND b.is_global
   AND a.register_key IN ('procurement', 'field_assignments')
   AND a.entity_id::text = coalesce(b.data ->> 'assignment_record_id', b.data ->> 'procurement_record_id')
   AND a.site_id IS NOT NULL AND a.is_current;

-- assignment_readiness compatibility link (procurement_entity_id retained).
ALTER TABLE assignment_readiness ADD COLUMN IF NOT EXISTS assignment_entity_id uuid;
UPDATE assignment_readiness SET assignment_entity_id = procurement_entity_id WHERE assignment_entity_id IS NULL;
CREATE INDEX IF NOT EXISTS assignment_readiness_assignment_idx ON assignment_readiness (assignment_entity_id);

-- ---------------------------------------------------------------------------
-- 3. Copy/link existing field-work procurement records (zero data loss)
-- ---------------------------------------------------------------------------
INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global,
                              state, current_level, levels_required, is_current, data, created_by,
                              submitted_at, approved_at, approved_by, level_opened_at)
SELECT gen_random_uuid(), 'field_assignments', 'assignment', p.site_id, p.region_id, false,
       p.state, p.current_level, 2, p.is_current,
       jsonb_strip_nulls(jsonb_build_object(
         'assignment_type', p.data ->> 'scope', 'scope', p.data ->> 'scope',
         'members', p.data -> 'members',
         'planned_start', p.data ->> 'planned_start', 'planned_end', p.data ->> 'planned_end',
         'expiry_date', p.data ->> 'planned_end', 'actual_end', p.data ->> 'actual_end',
         'vehicle_required', p.data -> 'vehicle_required',
         'vehicle_not_required_reason', p.data ->> 'vehicle_not_required_reason',
         'advance_required', p.data -> 'advance_required',
         'advance_not_required_reason', p.data ->> 'advance_not_required_reason',
         'readiness', p.data ->> 'readiness', 'ready_date', p.data ->> 'ready_date',
         'open_advances_after_close', p.data -> 'open_advances_after_close',
         'assignment_state', CASE WHEN p.data ->> 'actual_end' IS NOT NULL THEN 'closed' ELSE 'open' END,
         'procurement_record_id', p.entity_id::text)),
       p.created_by, p.submitted_at, p.approved_at, p.approved_by, p.level_opened_at
  FROM register_records p
 WHERE p.register_key = 'procurement' AND p.is_current AND p.site_id IS NOT NULL
   AND public.fa_field_work(p.data)
   AND NOT EXISTS (SELECT 1 FROM register_records f
                    WHERE f.register_key = 'field_assignments'
                      AND f.data ->> 'procurement_record_id' = p.entity_id::text);

-- Link existing bookings/advances to their copied assignment (historical reference kept).
UPDATE register_records x
   SET data = x.data || jsonb_build_object('assignment_record_id', f.entity_id::text)
  FROM register_records f
 WHERE x.register_key IN ('car_dispatcher', 'financial_advances')
   AND x.data ->> 'assignment_record_id' IS NULL
   AND f.register_key = 'field_assignments' AND f.is_current
   AND f.data ->> 'procurement_record_id' = x.data ->> 'procurement_record_id';

-- Hide the Assignment section from new procurement records (feature flag in rules).
UPDATE register_definitions
   SET rules = coalesce(rules, '{}'::jsonb) || '{"field_assignments_separated": true}'::jsonb
 WHERE register_key = 'procurement';
UPDATE register_fields SET is_active = false
 WHERE register_key = 'procurement'
   AND code IN ('members', 'planned_start', 'planned_end', 'actual_end', 'vehicle_required',
                'vehicle_not_required_reason', 'advance_required', 'advance_not_required_reason',
                'readiness', 'ready_date', 'open_advances_after_close');
SELECT tpl_sync_all();

-- ---------------------------------------------------------------------------
-- 4. Helpers: assignment lookup, unified Outbox emit, custody balances by project
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fa_assignment_latest() RETURNS SETOF public.register_records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
  WHERE r.register_key IN ('field_assignments', 'procurement') AND r.state = 'approved'
  ORDER BY r.entity_id, r.version_no DESC
$$;

-- Legacy name kept: resolves an assignment id in field_assignments or legacy procurement.
CREATE OR REPLACE FUNCTION fa_proc_current(p_text text) RETURNS public.register_records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT x FROM public.fa_assignment_latest() x
  WHERE p_text ~* '^[0-9a-f-]{36}$' AND x.entity_id = p_text::uuid
$$;

-- One Outbox door with dedupe and echo guard. Event names are source/event pairs
-- (assignment/approved = assignment.approved) because the intake accepts codes only.
CREATE OR REPLACE FUNCTION fa_emit(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_is_seeding() THEN RETURN; END IF;
  IF coalesce(current_setting('app.automation_emit', true), '') = '1' THEN RETURN; END IF;
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event(p_source, p_event,
      coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('occurrence_key', p_dedupe), p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    -- The transactional rule already applied; a switched-off intake must not roll it back.
    NULL;
  END;
END $$;

CREATE OR REPLACE FUNCTION finance_custody_balances(p_project_id uuid DEFAULT NULL)
RETURNS TABLE (custodian_user_id text, balance numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'finance custody: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('financial_advances', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN RETURN; END IF;
  RETURN QUERY
  SELECT r.data ->> 'custodian_user_id', sum(public.fin_balance(r.entity_id))
  FROM public.register_records r
  LEFT JOIN public.sites s ON s.id = r.site_id
  WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance'
    AND (regs IS NULL OR r.is_global OR r.region_id = ANY(regs))
    AND (p_project_id IS NULL OR s.project_id = p_project_id)
    AND (p_project_id IS NOT NULL OR s.project_id IS NULL OR public.app_project_visible(s.project_id))
    AND nullif(r.data ->> 'custodian_user_id', '') IS NOT NULL
    AND coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
    AND public.fin_amounts_visible(r.id, 'advance', r.data)
    AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
  GROUP BY 1;
END $$;
DROP FUNCTION IF EXISTS finance_custody_balances();
DO $$
BEGIN
  ALTER FUNCTION finance_custody_balances(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION finance_custody_balances(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION finance_custody_balances(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION finance_custody_balances(uuid) TO pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Patch the existing fleet functions in place (never a whole redefinition)
-- ---------------------------------------------------------------------------
DO $$
DECLARE def text; before text;
BEGIN
  -- fleet_readiness_calc: source is field_assignments or legacy procurement;
  -- bookings/advances match by assignment_record_id or the legacy procurement link.
  def := pg_get_functiondef('public.fleet_readiness_calc(uuid)'::regprocedure); before := def;
  def := replace(def, 'public.fa_latest(''procurement'')', 'public.fa_assignment_latest()');
  def := replace(def, 'r.data ->> ''procurement_record_id'' = pid',
                      '(r.data ->> ''assignment_record_id'' = pid OR r.data ->> ''procurement_record_id'' = pid)');
  def := replace(def, 'public.fa_latest(''car_dispatcher'', ''procurement_record_id'', pid)',
                      '(SELECT * FROM public.fa_latest(''car_dispatcher'') q WHERE q.data ->> ''assignment_record_id'' = pid OR q.data ->> ''procurement_record_id'' = pid)');
  def := replace(def, 'public.fa_latest(''financial_advances'', ''procurement_record_id'', pid)',
                      '(SELECT * FROM public.fa_latest(''financial_advances'') q WHERE q.data ->> ''assignment_record_id'' = pid OR q.data ->> ''procurement_record_id'' = pid)');
  IF def = before THEN RAISE EXCEPTION 'fleet_readiness_calc: anchors not found'; END IF;
  EXECUTE def;

  -- fleet_sync: same source; readiness row carries assignment_entity_id too.
  def := pg_get_functiondef('public.fleet_sync(uuid)'::regprocedure); before := def;
  def := replace(def, 'public.fa_latest(''procurement'')', 'public.fa_assignment_latest()');
  def := replace(def, 'INSERT INTO public.assignment_readiness (procurement_entity_id, readiness, ready_date, open_advances_after_close, updated_at)',
                      'INSERT INTO public.assignment_readiness (procurement_entity_id, assignment_entity_id, readiness, ready_date, open_advances_after_close, updated_at)');
  def := replace(def, 'VALUES (p_entity, rd, rdate,', 'VALUES (p_entity, p_entity, rd, rdate,');
  def := replace(def, 'DO UPDATE SET readiness = EXCLUDED.readiness,',
                      'DO UPDATE SET assignment_entity_id = EXCLUDED.assignment_entity_id, readiness = EXCLUDED.readiness,');
  IF def = before THEN RAISE EXCEPTION 'fleet_sync: anchors not found'; END IF;
  EXECUTE def;

  -- fa_mob_complete: MOB sources of both registers.
  def := pg_get_functiondef('public.fa_mob_complete(uuid)'::regprocedure); before := def;
  def := replace(def, 'x.register_key = ''procurement'' AND x.is_active',
                      'x.register_key = r.register_key AND x.is_active');
  IF def = before THEN RAISE EXCEPTION 'fa_mob_complete: anchor not found'; END IF;
  EXECUTE def;

  -- fa_open_drafts: drafts link assignment_record_id (and the optional procurement link);
  -- existence is idempotent on either link, so re-approval never duplicates.
  def := pg_get_functiondef('public.fa_open_drafts(uuid)'::regprocedure); before := def;
  def := replace(def, 'AND b.data ->> ''procurement_record_id'' = pid',
                      'AND (b.data ->> ''assignment_record_id'' = pid OR b.data ->> ''procurement_record_id'' = pid)');
  def := replace(def, 'AND a.data ->> ''procurement_record_id'' = pid',
                      'AND (a.data ->> ''assignment_record_id'' = pid OR a.data ->> ''procurement_record_id'' = pid)');
  def := replace(def, 'jsonb_build_object(''procurement_record_id'', pid, ''site_id''',
                      'jsonb_build_object(''assignment_record_id'', pid, ''procurement_record_id'', CASE WHEN r.register_key = ''procurement'' THEN pid ELSE r.data ->> ''procurement_record_id'' END, ''site_id''');
  def := replace(def, 'jsonb_build_object(''procurement_record_id'', pid, ''advance_scope''',
                      'jsonb_build_object(''assignment_record_id'', pid, ''procurement_record_id'', CASE WHEN r.register_key = ''procurement'' THEN pid ELSE r.data ->> ''procurement_record_id'' END, ''advance_scope''');
  IF def = before THEN RAISE EXCEPTION 'fa_open_drafts: anchors not found'; END IF;
  EXECUTE def;

  -- fa_new_draft: site-optional types (vehicle) stay global; bookings carry the site.
  def := pg_get_functiondef('public.fa_new_draft(text,text,uuid,integer,jsonb,text)'::regprocedure); before := def;
  def := replace(def, 'CASE WHEN d.site_scoped THEN p_site END, CASE WHEN d.site_scoped THEN p_region END, NOT d.site_scoped',
                      'CASE WHEN d.site_scoped AND NOT coalesce(p_type = ANY (d.site_optional_types), false) THEN p_site END, CASE WHEN d.site_scoped AND NOT coalesce(p_type = ANY (d.site_optional_types), false) THEN p_region END, NOT d.site_scoped OR coalesce(p_type = ANY (d.site_optional_types), false)');
  def := replace(def, 'public.reg_entry_holders(p_key, CASE WHEN d.site_scoped THEN p_region END)',
                      'public.reg_entry_holders(p_key, CASE WHEN d.site_scoped AND NOT coalesce(p_type = ANY (d.site_optional_types), false) THEN p_region END)');
  IF def = before THEN RAISE EXCEPTION 'fa_new_draft: anchors not found'; END IF;
  EXECUTE def;

  -- fa_rules: the Assignment validation runs for field_assignments too; booking/advance
  -- assignment lookup accepts assignment_record_id; parent links match either link.
  def := pg_get_functiondef('public.fa_rules()'::regprocedure); before := def;
  def := replace(def, 'IF NEW.register_key = ''procurement'' AND public.fa_field_work(d) THEN',
                      'IF NEW.register_key IN (''procurement'', ''field_assignments'') AND public.fa_field_work(d) THEN');
  def := replace(def, 'pr := public.fa_proc_current(d ->> ''procurement_record_id'');',
                      'pr := public.fa_proc_current(coalesce(d ->> ''assignment_record_id'', d ->> ''procurement_record_id''));');
  def := replace(def, 'AND pb.data ->> ''procurement_record_id'' = d ->> ''procurement_record_id''',
                      'AND coalesce(pb.data ->> ''assignment_record_id'', pb.data ->> ''procurement_record_id'') = coalesce(d ->> ''assignment_record_id'', d ->> ''procurement_record_id'')');
  def := replace(def, 'AND a.data ->> ''procurement_record_id'' = d ->> ''procurement_record_id''',
                      'AND coalesce(a.data ->> ''assignment_record_id'', a.data ->> ''procurement_record_id'') = coalesce(d ->> ''assignment_record_id'', d ->> ''procurement_record_id'')');
  IF def = before THEN RAISE EXCEPTION 'fa_rules: anchors not found'; END IF;
  EXECUTE def;

  -- fleet_extend_booking: bookings are site-scoped now; the child carries the
  -- parent site/region and the assignment link (was: global, no assignment).
  def := pg_get_functiondef('public.fleet_extend_booking(uuid,date)'::regprocedure); before := def;
  def := replace(def, 'public.reg_require_grant(''car_dispatcher'', NULL, ''create'')',
                      'public.reg_require_grant(''car_dispatcher'', r.region_id, ''create'')');
  def := replace(def, 'public.reg_entry_holders(''car_dispatcher'', NULL)',
                      'public.reg_entry_holders(''car_dispatcher'', r.region_id)');
  def := replace(def, 'RETURN public.reg_save_record(''car_dispatcher'', NULL, NULL, NULL, ''booking''',
                      'RETURN public.reg_save_record(''car_dispatcher'', NULL, NULL, cur.site_id, ''booking''');
  def := replace(def, '''procurement_record_id'', cur.data ->> ''procurement_record_id'', ''site_id''',
                      '''assignment_record_id'', cur.data ->> ''assignment_record_id'', ''procurement_record_id'', cur.data ->> ''procurement_record_id'', ''site_id''');
  IF def = before THEN RAISE EXCEPTION 'fleet_extend_booking: anchors not found'; END IF;
  EXECUTE def;

  -- fin_top_up: the child advance keeps the assignment link too.
  def := pg_get_functiondef('public.fin_top_up(uuid,numeric,date)'::regprocedure); before := def;
  def := replace(def, '''procurement_record_id'', cur.data ->> ''procurement_record_id'', ''advance_scope''',
                      '''assignment_record_id'', cur.data ->> ''assignment_record_id'', ''procurement_record_id'', cur.data ->> ''procurement_record_id'', ''advance_scope''');
  IF def = before THEN RAISE EXCEPTION 'fin_top_up: anchor not found'; END IF;
  EXECUTE def;

  -- fa_after: field_assignments approval opens drafts + readiness; booking/advance
  -- approval syncs by either link; unified Outbox events on approval/closure.
  def := pg_get_functiondef('public.fa_after()'::regprocedure); before := def;
  def := replace(def, 'IF NEW.register_key = ''procurement'' THEN',
                      'IF NEW.register_key IN (''procurement'', ''field_assignments'') THEN');
  def := replace(def, 'AND NOT public.fa_blank(NEW.data, ''procurement_record_id'') THEN PERFORM public.fleet_sync((NEW.data ->> ''procurement_record_id'')::uuid); END IF;',
                      'AND NOT public.fa_blank(NEW.data, ''procurement_record_id'') THEN PERFORM public.fleet_sync(coalesce(NEW.data ->> ''assignment_record_id'', NEW.data ->> ''procurement_record_id'')::uuid); END IF;');
  def := replace(def, 'ELSIF NEW.state = ''approved'' AND NEW.record_type IN (''booking'', ''advance'') AND NOT public.fa_blank(NEW.data, ''procurement_record_id'') THEN',
                      'ELSIF NEW.state = ''approved'' AND NEW.record_type IN (''booking'', ''advance'') AND coalesce(NEW.data ->> ''assignment_record_id'', NEW.data ->> ''procurement_record_id'') IS NOT NULL THEN');
  def := replace(def, 'PERFORM public.fleet_sync((NEW.data ->> ''procurement_record_id'')::uuid);',
                      'PERFORM public.fleet_sync(coalesce(NEW.data ->> ''assignment_record_id'', NEW.data ->> ''procurement_record_id'')::uuid);');
  IF def = before THEN RAISE EXCEPTION 'fa_after: anchors not found'; END IF;
  EXECUTE def;
END $$;

-- Widen the existing triggers (folded, trigger budget unchanged).
DROP TRIGGER IF EXISTS b_fa_rules ON register_records;
CREATE TRIGGER b_fa_rules BEFORE UPDATE OF state ON register_records FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state IN ('in_review', 'in_approval', 'approved')
        AND NEW.register_key IN ('procurement', 'field_assignments', 'car_dispatcher', 'financial_advances'))
  EXECUTE FUNCTION fa_rules();
DROP TRIGGER IF EXISTS z_fa_after ON register_records;
CREATE TRIGGER z_fa_after AFTER UPDATE OF state ON register_records FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state IN ('approved', 'voided')
        AND NEW.register_key IN ('procurement', 'field_assignments', 'car_dispatcher', 'financial_advances'))
  EXECUTE FUNCTION fa_after();

-- ---------------------------------------------------------------------------
-- 6. Unified events on approval/closure (folded into fa_after, no new trigger)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fa_emit_record_events(p_record uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE; subj jsonb; dedupe text;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR r.state <> 'approved' THEN RETURN; END IF;
  subj := jsonb_build_object('record_id', r.entity_id::text, 'register_key', r.register_key,
    'record_type', r.record_type, 'site_id', r.site_id::text, 'region_id', r.region_id,
    'assignment_record_id', r.data ->> 'assignment_record_id',
    'procurement_record_id', r.data ->> 'procurement_record_id');
  dedupe := r.register_key || ':' || r.entity_id::text || ':v' || r.version_no::text;
  IF r.register_key = 'field_assignments' AND r.record_type = 'assignment' THEN
    PERFORM public.fa_emit('assignment', 'approved', subj, dedupe || ':assignment.approved');
    IF nullif(r.data ->> 'actual_end', '') IS NOT NULL OR r.data ->> 'assignment_state' = 'closed' THEN
      PERFORM public.fa_emit('assignment', 'closed', subj, dedupe || ':assignment.closed');
      IF coalesce((r.data ->> 'open_advances_after_close')::boolean, false) THEN
        PERFORM public.fa_emit('finance', 'open_advance_after_close', subj, dedupe || ':finance.open_advance_after_close');
      END IF;
    END IF;
  ELSIF r.register_key = 'field_assignments' AND r.record_type = 'renewal' THEN
    PERFORM public.fa_emit('assignment', 'renewed', subj, dedupe || ':assignment.renewed');
  ELSIF r.register_key = 'car_dispatcher' AND r.record_type = 'booking' THEN
    IF r.data ->> 'booking_state' IN ('reserved', 'on_trip') THEN
      PERFORM public.fa_emit('fleet', 'booking_reserved', subj, dedupe || ':fleet.booking_reserved');
    ELSIF r.data ->> 'booking_state' IN ('returned', 'cancelled') THEN
      PERFORM public.fa_emit('fleet', 'booking_released', subj, dedupe || ':fleet.booking_released');
    END IF;
  ELSIF r.register_key = 'financial_advances' AND r.record_type = 'advance' THEN
    IF r.data ->> 'advance_state' = 'approved_for_disbursement' THEN
      PERFORM public.fa_emit('finance', 'advance_requested', subj, dedupe || ':finance.advance_requested');
    ELSIF r.data ->> 'advance_state' = 'disbursed' THEN
      PERFORM public.fa_emit('finance', 'advance_disbursed', subj, dedupe || ':finance.advance_disbursed');
    ELSIF r.data ->> 'advance_state' IN ('settled', 'closed') THEN
      PERFORM public.fa_emit('finance', 'advance_settled', subj, dedupe || ':finance.advance_settled');
    END IF;
  END IF;
END $$;

DO $$
DECLARE def text; out text;
BEGIN
  def := pg_get_functiondef('public.fa_after()'::regprocedure);
  IF position('fa_emit_record_events' IN def) = 0 THEN
    out := regexp_replace(def, '(  RETURN NULL;\s*END\s*\$function\$\s*)$',
      E'  IF NEW.state = ''approved'' THEN PERFORM public.fa_emit_record_events(NEW.id); END IF;\n\\1');
    IF out = def THEN RAISE EXCEPTION 'fa_after: closing RETURN NULL not found'; END IF;
    EXECUTE out;
  END IF;
END $$;

-- Event Coverage Registry (#4397) when present: the four registers are covered through
-- the register module; declare them explicitly without duplicating the module row.
DO $$
BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NOT NULL THEN
    EXECUTE $cov$
      INSERT INTO public.automation_event_coverage_registry (module_key, register_key, events)
      SELECT 'register', v.k, v.ev FROM (VALUES
        ('field_assignments', ARRAY['assignment.approved','assignment.expiring_soon','assignment.expired','assignment.renewed','assignment.closed']),
        ('car_dispatcher', ARRAY['fleet.booking_reserved','fleet.booking_released','fleet.booking_conflict']),
        ('financial_advances', ARRAY['finance.advance_requested','finance.advance_disbursed','finance.advance_settled','finance.open_advance_after_close']),
        ('procurement', ARRAY['register.created','register.updated','register.approved'])
      ) AS v(k, ev)
      ON CONFLICT DO NOTHING
    $cov$;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'event coverage declaration skipped: %', SQLERRM;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Renewal/closure lifecycle automation (settings-engine warn period)
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('field_assignments.lifecycle',
        '{"enabled": true, "renewal_warn_days": 7}'::jsonb,
        'Field assignment renewal/closure automation: warn days before planned end (999641).', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('field_assignments.lifecycle', 'field_assignments', 'object',
   '{"enabled": true, "renewal_warn_days": 7}'::jsonb, 'admin_save_setting', '/registers/field_assignments',
   'Field assignment renewal/closure automation (999641): enabled switch and renewal warn days before planned end; alerts the assignment owner and PM, escalates expiry/open custody to FIN_ADVISOR, FLEET_DISPATCHER and PMO Command Center.',
   'field assignments centralization (999641)', now(), ARRAY['global'],
   '{"required_keys":["enabled","renewal_warn_days"]}'::jsonb,
   '{"control":"json","section":"alerts/automations","label_en":"Field assignment lifecycle","label_ar":"دورة حياة التكليفات الميدانية","order":66}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
   '[{"surface":"web","route":"/registers/field_assignments","en":"Field Assignments","ar":"التكليفات الميدانية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION field_assignment_lifecycle_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; warn int; r public.register_records%ROWTYPE; n int := 0; u uuid; subj jsonb;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'field_assignments.lifecycle';
  cfg := coalesce(cfg, '{"enabled": true, "renewal_warn_days": 7}'::jsonb);
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN RETURN 0; END IF;
  warn := greatest(0, least(90, coalesce((cfg ->> 'renewal_warn_days')::integer, 7)));
  FOR r IN
    SELECT * FROM public.fa_latest('field_assignments') x
    WHERE x.record_type = 'assignment' AND nullif(x.data ->> 'planned_end', '') IS NOT NULL
      AND nullif(x.data ->> 'actual_end', '') IS NULL
      AND coalesce(x.data ->> 'assignment_state', 'open') NOT IN ('closed', 'cancelled')
      AND (x.data ->> 'planned_end')::date <= public.cal_today() + warn
  LOOP
    subj := jsonb_build_object('record_id', r.entity_id::text, 'register_key', 'field_assignments',
      'site_id', r.site_id::text, 'planned_end', r.data ->> 'planned_end');
    IF (r.data ->> 'planned_end')::date < public.cal_today() THEN
      PERFORM public.fa_emit('assignment', 'expired', subj,
        'field_assignments:' || r.entity_id::text || ':assignment.expired:' || (r.data ->> 'planned_end'));
      -- Escalate to FIN_ADVISOR / FLEET_DISPATCHER holders and PMO (command center audience).
      FOR u IN
        SELECT DISTINCT h.user_id FROM (
          SELECT user_id FROM public.reg_entry_holders('financial_advances', r.region_id)
          UNION SELECT user_id FROM public.reg_entry_holders('car_dispatcher', r.region_id)
          UNION SELECT user_id FROM public.reg_entry_holders('field_assignments', r.region_id)
        ) h
      LOOP
        IF NOT EXISTS (SELECT 1 FROM public.notifications nt
                        WHERE nt.user_id = u AND nt.kind = 'register_assigned' AND nt.title = 'Field assignment expired'
                          AND nt.link LIKE '%' || r.id::text || '%'
                          AND nt.created_at::date = public.cal_today()) THEN
          PERFORM public.reg_notify(u, 'register_assigned', 'Field assignment expired',
            'Renew or close the assignment; open custody and vehicle release are escalated.', r.id);
          n := n + 1;
        END IF;
      END LOOP;
    ELSE
      PERFORM public.fa_emit('assignment', 'expiring_soon', subj,
        'field_assignments:' || r.entity_id::text || ':assignment.expiring_soon:' || (r.data ->> 'planned_end'));
      FOR u IN
        SELECT DISTINCT x FROM (
          SELECT r.created_by AS x
          UNION SELECT h.user_id FROM public.reg_entry_holders('field_assignments', r.region_id) h
        ) s WHERE x IS NOT NULL
      LOOP
        IF NOT EXISTS (SELECT 1 FROM public.notifications nt
                        WHERE nt.user_id = u AND nt.kind = 'register_assigned' AND nt.title = 'Field assignment expiring soon'
                          AND nt.link LIKE '%' || r.id::text || '%'
                          AND nt.created_at::date = public.cal_today()) THEN
          PERFORM public.reg_notify(u, 'register_assigned', 'Field assignment expiring soon',
            'Request renewal or closure before the planned end.', r.id);
          n := n + 1;
        END IF;
      END LOOP;
    END IF;
    IF coalesce((r.data ->> 'open_advances_after_close')::boolean, false) THEN
      PERFORM public.fa_emit('finance', 'open_advance_after_close', subj,
        'field_assignments:' || r.entity_id::text || ':finance.open_advance_after_close:' || public.cal_today()::text);
    END IF;
  END LOOP;
  RETURN n;
END $$;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('field_assignment_lifecycle', 'Field assignment renewal/closure automation', 'أتمتة تجديد وإغلاق التكليفات الميدانية', 'daily', true)
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['fa_assignment_latest()', 'fa_proc_current(text)',
                           'fa_emit(text,text,jsonb,text)', 'fa_emit_record_events(uuid)',
                           'field_assignment_lifecycle_tick()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.field_assignment_lifecycle_tick() TO pmis_app;
  END IF;
END $$;
