-- 9920_engine_f_state_time_locks: engine unification package F.
-- Mirror: db/sql/9920_engine_f_state_time_locks.sql (byte-identical to the prisma migration).
-- STATE/APPROVAL: one decision record (approval_decisions) + stage definitions (approval_stage_defs) for every
--   registered area, written by zz_approval_engine triggers only while approvals.engine is ON (OFF by default).
--   Quorum tables approval_quorum_policies/votes already exist on main (9120); this migration asserts them and
--   lands the wf_complete_hw/wf_reject quorum hook. One inbox (approval_inbox_json), delegation-aware through the
--   existing app_actor_region_filter/delegation resolution, escalation tick approval_escalation_tick().
-- TIME: cal_* (0017) stays the calendar truth; cal_due_date/cal_overdue_workdays/time_is_working are the one
--   consumer surface. Scheduler: every consumer tick code is registered once in job_registry + job-gate.ts.
-- LOCKS: entity_locks/entity_column_locks stay the only stores; entity_lock_state/entity_lock_guard are the one
--   consumer surface. One ETag convention everywhere: quoted integer version, If-Match required on writes
--   (428 missing, 412 stale), settings_etag() in SQL and common/etag.ts in the API.
-- Permissions/audit: no permission is widened; settings writes need all-regions settings admin + reason + step-up
--   (API) + If-Match and write one audit row; decisions list needs approvals view, region-filtered.
INSERT INTO settings (key, value, description, updated_at)
VALUES ('approvals.engine', '{"enabled": false, "escalate_workdays": 3}'::jsonb,
        'Engine F (state/approval) shared approval engine: on/off (OFF by default) and escalate_workdays (working days before an approval escalation notice, 1-365, default 3). Changed only through admin_set_approval_engine.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('approvals.separation_of_duties',
        '{"enabled": false, "registers": [], "apply_to_admins": true, "break_glass_allowed": true}'::jsonb,
        'Separation of duties {enabled, registers (empty = every register), apply_to_admins, break_glass_allowed}: creator cannot review/approve own record; off by default (full-settings rule); when an admin enables it, empty registers list = every scope (every register, workflow tasks and site-creation drafts), and an admin may narrow it in Settings, break-glass needs reason + step-up and is noted in history. Changed only through admin_set_approval_engine.',
        now())
ON CONFLICT (key) DO NOTHING;

-- The two Engine F settings keys declared in the central registry (9639), so the
-- completeness check stays empty and an admin finds the approval engine in one place.
-- Declared with their seed defaults and owner door; both OFF by default.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('approvals.engine', 'approvals', 'object', '{"enabled": false, "escalate_workdays": 3}'::jsonb, 'admin_set_approval_engine', '/settings/alerts/approval-engine',
   'Engine F (migration 9920): the shared state/approval engine switch, escalate_workdays (1-365, default 3) and named stages per area. Off by default; changed only through admin_set_approval_engine with a reason, step-up and If-Match, audited approval_engine_update.',
   'engine F state/time/locks (9920): key seeded by migration 9920, declared with its seed default and owner door', now(), ARRAY['global'],
   '{"required_keys":["enabled","escalate_workdays"]}'::jsonb,
   '{"control":"json","section":"alerts/approval-engine","label_en":"Approval engine","label_ar":"محرك الاعتماد","order":95}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/alerts/approval-engine","en":"Settings: Approval engine","ar":"الإعدادات: محرك الاعتماد"}]'::jsonb),
  ('approvals.separation_of_duties', 'approvals', 'object', '{"enabled": false, "registers": [], "apply_to_admins": true, "break_glass_allowed": true}'::jsonb, 'admin_set_approval_engine', '/settings/alerts/approval-engine',
   'Engine F (migration 9920): separation of duties {enabled, registers (empty = every scope), apply_to_admins, break_glass_allowed}; the creator/submitter cannot review or approve their own record. Off by default; changed only through admin_set_approval_engine with a reason, step-up and If-Match.',
   'engine F state/time/locks (9920): key seeded by migration 9920, declared with its seed default and owner door', now(), ARRAY['global'],
   '{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"alerts/approval-engine","label_en":"Separation of duties","label_ar":"فصل المهام","order":96}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/alerts/approval-engine","en":"Settings: Approval engine","ar":"الإعدادات: محرك الاعتماد"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS approval_stage_defs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area         text NOT NULL,
  register_key text NOT NULL DEFAULT '',
  seq          integer NOT NULL,
  name_en      text NOT NULL,
  name_ar      text NOT NULL DEFAULT '',
  rule         text NOT NULL DEFAULT 'any_one',
  is_active    boolean NOT NULL DEFAULT true,
  updated_by   uuid,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approval_stage_defs_seq_chk CHECK (seq BETWEEN 1 AND 9),
  CONSTRAINT approval_stage_defs_rule_chk CHECK (rule IN ('any_one', 'all_members', 'quorum', 'quorum')),
  CONSTRAINT approval_stage_defs_uq UNIQUE (area, register_key, seq)
);

CREATE TABLE IF NOT EXISTS approval_decisions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area          text NOT NULL,
  subject_table text NOT NULL,
  subject_id    text,
  register_key  text,
  region_id     integer,
  stage_seq     integer,
  decision      text NOT NULL,
  from_state    text,
  to_state      text,
  actor_id      uuid,
  note          text,
  is_bypass     boolean NOT NULL DEFAULT false,
  decided_at    timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS approval_decisions_area_idx ON approval_decisions (area, decided_at DESC);
CREATE INDEX IF NOT EXISTS approval_decisions_subject_idx ON approval_decisions (subject_table, subject_id);

ALTER TABLE approval_stage_defs ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_stage_defs FORCE ROW LEVEL SECURITY;
ALTER TABLE approval_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_decisions FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'approval_stage_defs' AND policyname = 'approval_stage_defs_door') THEN
    CREATE POLICY approval_stage_defs_door ON approval_stage_defs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'approval_decisions' AND policyname = 'approval_decisions_door') THEN
    CREATE POLICY approval_decisions_door ON approval_decisions FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_stage_defs', 'approval_decisions'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT ALL ON %I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('REVOKE ALL ON %I FROM sham_app, pmis_app', t); END IF;
  END LOOP;
END $$;

-- The areas the engine knows: key, the table of the decision, its state column, the kind of the area. 'level' areas run through approval levels, 'single' areas
-- decide once, 'bypass' areas are the admin direct and historical approvals (logged, never changed), 'guard' is the procurement guard (trigger, not logged).
CREATE OR REPLACE FUNCTION approval_areas() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('key', 'workflow_task',      'table', 'workflow_steps',          'state_col', 'action',          'kind', 'level',  'name_en', 'Workflow tasks',            'name_ar', 'مهام سير العمل'),
    jsonb_build_object('key', 'register_record',    'table', 'register_records',        'state_col', 'state',           'kind', 'level',  'name_en', 'Register records',         'name_ar', 'سجلات السجلات'),
    jsonb_build_object('key', 'snag',               'table', 'snags',                   'state_col', 'status',          'kind', 'level',  'name_en', 'Snags',                     'name_ar', 'الملاحظات'),
    jsonb_build_object('key', 'snag_evidence',      'table', 'snag_photos',             'state_col', 'evidence_status', 'kind', 'single', 'name_en', 'Snag evidence',             'name_ar', 'أدلة الملاحظات'),
    jsonb_build_object('key', 'document_slot',      'table', 'document_slots',          'state_col', 'status',          'kind', 'single', 'name_en', 'Document slots',            'name_ar', 'مستندات'),
    jsonb_build_object('key', 'site_draft',         'table', 'site_drafts',             'state_col', 'status',          'kind', 'single', 'name_en', 'Site drafts',               'name_ar', 'مسودات المواقع'),
    jsonb_build_object('key', 'form_template',      'table', 'library_form_templates',  'state_col', 'status',          'kind', 'single', 'name_en', 'Library form templates',    'name_ar', 'قوالب النماذج'),
    jsonb_build_object('key', 'data_reset',         'table', 'data_reset_requests',     'state_col', 'status',          'kind', 'single', 'name_en', 'Data reset requests',       'name_ar', 'طلبات إعادة ضبط البيانات'),
    jsonb_build_object('key', 'access_request',     'table', 'access_requests',         'state_col', 'status',          'kind', 'single', 'name_en', 'Access requests',           'name_ar', 'طلبات الوصول'),
    jsonb_build_object('key', 'delay_period',       'table', 'task_delay_periods',      'state_col', 'status',          'kind', 'single', 'name_en', 'Delay periods',             'name_ar', 'فترات التأخير'),
    jsonb_build_object('key', 'structure_proposal', 'table', 'structure_proposals',     'state_col', 'status',          'kind', 'single', 'name_en', 'Structure proposals',       'name_ar', 'مقترحات الهيكل'),
    jsonb_build_object('key', 'import_intake',      'table', 'intake_staged',           'state_col', 'status',          'kind', 'single', 'name_en', 'Master import intake',      'name_ar', 'استلام الاستيراد'),
    jsonb_build_object('key', 'import_batch',       'table', 'import_batches',          'state_col', 'status',          'kind', 'level',  'name_en', 'Template import batches',   'name_ar', 'دفعات استيراد القوالب'),
    jsonb_build_object('key', 'email_change',       'table', 'email_change_requests',   'state_col', 'status',          'kind', 'single', 'name_en', 'Email change requests',     'name_ar', 'طلبات تغيير البريد'),
    jsonb_build_object('key', 'phone_change',       'table', 'phone_change_requests',   'state_col', 'status',          'kind', 'single', 'name_en', 'Phone change requests',     'name_ar', 'طلبات تغيير الهاتف'),
    jsonb_build_object('key', 'pmo_stage_gate',     'table', 'pmo_stage_gate_decisions', 'state_col', 'decision',       'kind', 'level',  'name_en', 'PMO stage gates',          'name_ar', 'بوابات المراحل'),
    jsonb_build_object('key', 'funding',            'table', 'pmo_demands',              'state_col', 'status',       'kind', 'single', 'name_en', 'Funding decisions',        'name_ar', 'قرارات التمويل'),
    jsonb_build_object('key', 'contract_amendment', 'table', 'pmo_contract_amendments',  'state_col', 'status',         'kind', 'level',  'name_en', 'Contract amendments',      'name_ar', 'تعديلات العقود'),
    jsonb_build_object('key', 'allocation',         'table', 'pmo_allocations',          'state_col', 'status',         'kind', 'single', 'name_en', 'Allocation commit',        'name_ar', 'اعتماد التخصيص'),
    jsonb_build_object('key', 'storage_driver',     'table', 'storage_driver_change_requests', 'state_col', 'status',         'kind', 'single', 'name_en', 'Storage driver requests',  'name_ar', 'طلبات مشغّل التخزين'),
    jsonb_build_object('key', 'change_control',     'table', 'pmo_change_decisions',     'state_col', 'decision',       'kind', 'level',  'name_en', 'Change control (CCB)',     'name_ar', 'ضبط التغيير'),
    jsonb_build_object('key', 'admin_override',     'table', 'admin_overrides',         'state_col', 'kind',            'kind', 'bypass', 'name_en', 'Direct and historical approval', 'name_ar', 'الاعتماد المباشر والتاريخي')
  )
$$;

CREATE OR REPLACE FUNCTION approval_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', coalesce(CASE WHEN jsonb_typeof(s.v -> 'enabled') = 'boolean' THEN (s.v ->> 'enabled')::boolean END, false),
    'escalate_workdays', CASE WHEN (s.v ->> 'escalate_workdays') ~ '^[0-9]{1,3}$'
                              THEN least(greatest((s.v ->> 'escalate_workdays')::int, 1), 365) ELSE 3 END)
  FROM (SELECT (SELECT value FROM public.settings WHERE key = 'approvals.engine') AS v) s
$$;

-- The one door every area writes through: only the trigger below calls it. Never raises: a failure here must not stop an approval.
CREATE OR REPLACE FUNCTION approval_engine_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  area text := TG_ARGV[0]; scol text := TG_ARGV[1]; nj jsonb; oj jsonb; ost text; nst text; reg int; sid uuid; act uuid; nt text; stg int; byp boolean := false; dec text;
BEGIN
  IF NOT (public.approval_engine_cfg() ->> 'enabled')::boolean THEN RETURN NULL; END IF;
  BEGIN
    nj := to_jsonb(NEW);
    IF TG_OP = 'UPDATE' THEN oj := to_jsonb(OLD); ost := oj ->> scol; END IF;
    nst := nj ->> scol;
    IF TG_OP = 'UPDATE' AND ost IS NOT DISTINCT FROM nst THEN RETURN NULL; END IF;
    IF nst IS NULL THEN RETURN NULL; END IF;
    dec := nst;
    IF area = 'workflow_task' THEN
      byp := coalesce((nj ->> 'admin_override')::boolean, false);
      stg := (nj ->> 'level')::int;
      nst := nj ->> 'after_state'; ost := nj ->> 'before_state';
    ELSIF area = 'admin_override' THEN
      byp := true; dec := 'bypass';
      nst := nj ->> 'kind';
    ELSE
      stg := CASE WHEN (nj ->> 'current_level') ~ '^[0-9]+$' THEN (nj ->> 'current_level')::int END;
    END IF;
    IF (nj ->> 'region_id') ~ '^[0-9]+$' THEN reg := (nj ->> 'region_id')::int; END IF;
    IF reg IS NULL AND nj ? 'site_id' AND (nj ->> 'site_id') IS NOT NULL THEN SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = (nj ->> 'site_id')::uuid; END IF;
    IF reg IS NULL AND nj ? 'task_id' AND (nj ->> 'task_id') IS NOT NULL THEN SELECT t.region_id INTO reg FROM public.task_instances t WHERE t.id = (nj ->> 'task_id')::uuid; END IF;
    IF reg IS NULL AND nj ? 'snag_id' AND (nj ->> 'snag_id') IS NOT NULL THEN SELECT g.region_id INTO reg FROM public.snags g WHERE g.id = (nj ->> 'snag_id')::uuid; END IF;
    act := coalesce(public.app_actor(), CASE WHEN (nj ->> 'decided_by') ~ '^[0-9a-f-]{36}$' THEN (nj ->> 'decided_by')::uuid END,
                    CASE WHEN (nj ->> 'acted_by') ~ '^[0-9a-f-]{36}$' THEN (nj ->> 'acted_by')::uuid END,
                    CASE WHEN (nj ->> 'approved_by') ~ '^[0-9a-f-]{36}$' THEN (nj ->> 'approved_by')::uuid END);
    INSERT INTO public.approval_decisions (area, subject_table, subject_id, register_key, region_id, stage_seq, decision, from_state, to_state, actor_id, note, is_bypass)
    VALUES (area, TG_TABLE_NAME, coalesce(nj ->> 'task_id', nj ->> 'snag_id', nj ->> 'id'), nj ->> 'register_key', reg, stg, left(dec, 60), left(ost, 60), left(nst, 60), act,
            left(coalesce(nj ->> 'decision_note', nj ->> 'decision_reason', nj ->> 'decide_note', nj ->> 'evidence_note', nj ->> 'note', nj ->> 'reason'), 1000), byp);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'approval_engine_trg % failed: %', area, SQLERRM;
  END;
  RETURN NULL;
END $$;

-- One trigger per area table. UPDATE of the state column (the log of the workflow steps and the admin overrides is INSERT only).
DO $$
DECLARE a jsonb; tbl text; scol text; key text;
BEGIN
  FOR a IN SELECT jsonb_array_elements(public.approval_areas()) LOOP
    key := a ->> 'key'; tbl := a ->> 'table'; scol := a ->> 'state_col';
    IF to_regclass('public.' || tbl) IS NULL
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = tbl AND c.column_name = scol) THEN
      CONTINUE;  -- consumer carrier not merged yet; it calls approval_engine_attach(key) in its own migration
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS zz_approval_engine ON public.%I', tbl);
    IF key IN ('workflow_task', 'admin_override') THEN
      EXECUTE format('CREATE TRIGGER zz_approval_engine AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.approval_engine_trg(%L, %L)', tbl, key, scol);
    ELSE
      EXECUTE format('CREATE TRIGGER zz_approval_engine AFTER UPDATE ON public.%I FOR EACH ROW WHEN (OLD.%I IS DISTINCT FROM NEW.%I) EXECUTE FUNCTION public.approval_engine_trg(%L, %L)', tbl, scol, scol, key, scol);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION approval_engine_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'approvals.engine';
  RETURN public.approval_engine_cfg() || jsonb_build_object(
    'separation_of_duties', coalesce((SELECT value FROM public.settings WHERE key = 'approvals.separation_of_duties'),
      '{"enabled": false, "registers": [], "apply_to_admins": true, "break_glass_allowed": true}'::jsonb),
    'areas', public.approval_areas(),
    'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('area', d.area, 'register_key', nullif(d.register_key, ''), 'seq', d.seq, 'name_en', d.name_en, 'name_ar', d.name_ar,
                                                             'rule', d.rule, 'is_active', d.is_active) ORDER BY d.area, d.register_key, d.seq) FROM public.approval_stage_defs d), '[]'::jsonb),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('approvals.engine'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, escalate_workdays?, stages: [{area, register_key|null, seq, name_en, name_ar, rule, is_active}], separation_of_duties?}.
-- The stage list replaces the stored one; escalate_workdays (1-365) is kept when omitted.
CREATE OR REPLACE FUNCTION admin_set_approval_engine(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; res jsonb; sod_cur jsonb; sod jsonb; k text; st jsonb; keys text[]; seen text[] := ARRAY[]::text[]; sk text; reg text; sq int; scope text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.'));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'escalate_workdays', 'stages', 'separation_of_duties') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false.'));
  END IF;
  IF p_body ? 'escalate_workdays' AND NOT (CASE WHEN jsonb_typeof(p_body -> 'escalate_workdays') = 'number'
       THEN (p_body ->> 'escalate_workdays')::numeric = trunc((p_body ->> 'escalate_workdays')::numeric)
            AND (p_body ->> 'escalate_workdays')::numeric BETWEEN 1 AND 365
       ELSE false END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'escalate_workdays is a whole number from 1 to 365.'));
  END IF;
  IF jsonb_typeof(p_body -> 'stages') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'stages') > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'stages is a list of at most 200 stages (it can be empty).'));
  END IF;
  SELECT array_agg(a ->> 'key') INTO keys FROM jsonb_array_elements(public.approval_areas()) a;
  FOR st IN SELECT jsonb_array_elements(p_body -> 'stages') LOOP
    IF jsonb_typeof(st) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each stage is an object.')); END IF;
    FOR k IN SELECT jsonb_object_keys(st) LOOP
      IF k NOT IN ('area', 'register_key', 'seq', 'name_en', 'name_ar', 'rule', 'is_active') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown stage field: ' || left(k, 40)));
      END IF;
    END LOOP;
    IF jsonb_typeof(st -> 'area') IS DISTINCT FROM 'string' OR NOT ((st ->> 'area') = ANY (keys)) OR st ->> 'area' = 'admin_override' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A stage needs a known area.'));
    END IF;
    IF jsonb_typeof(st -> 'seq') IS DISTINCT FROM 'number' OR (st ->> 'seq')::numeric <> trunc((st ->> 'seq')::numeric) OR (st ->> 'seq')::numeric NOT BETWEEN 1 AND 9 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'seq is a whole number from 1 to 9.'));
    END IF;
    IF jsonb_typeof(st -> 'name_en') IS DISTINCT FROM 'string' OR btrim(st ->> 'name_en') = '' OR length(st ->> 'name_en') > 120
       OR (st ? 'name_ar' AND (jsonb_typeof(st -> 'name_ar') IS DISTINCT FROM 'string' OR length(st ->> 'name_ar') > 120)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'name_en is required and the names are at most 120 characters.'));
    END IF;
    IF jsonb_typeof(st -> 'rule') IS DISTINCT FROM 'string' OR (st ->> 'rule') NOT IN ('any_one', 'all_members', 'quorum') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'rule is any_one, all_members or quorum.'));
    END IF;
    IF jsonb_typeof(st -> 'is_active') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'is_active is true or false.')); END IF;
    IF st ? 'register_key' AND jsonb_typeof(st -> 'register_key') NOT IN ('string', 'null') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'register_key is a register key or null.'));
    END IF;
    reg := coalesce(st ->> 'register_key', '');
    IF reg <> '' AND NOT EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = reg) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown register: ' || left(reg, 60)));
    END IF;
    sk := (st ->> 'area') || '|' || reg || '|' || (st ->> 'seq');
    IF sk = ANY (seen) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Two stages have the same area, register and number.')); END IF;
    seen := seen || sk;
  END LOOP;
  IF p_body ? 'separation_of_duties' THEN
    sod := p_body -> 'separation_of_duties';
    IF jsonb_typeof(sod) IS DISTINCT FROM 'object' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'separation_of_duties is an object.'));
    END IF;
    FOR k IN SELECT jsonb_object_keys(sod) LOOP
      IF k NOT IN ('enabled', 'registers', 'apply_to_admins', 'break_glass_allowed') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown separation_of_duties field: ' || left(k, 40)));
      END IF;
    END LOOP;
    IF jsonb_typeof(sod -> 'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(sod -> 'apply_to_admins') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(sod -> 'break_glass_allowed') IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'separation_of_duties enabled, apply_to_admins and break_glass_allowed are true or false.'));
    END IF;
    IF jsonb_typeof(sod -> 'registers') IS DISTINCT FROM 'array' OR jsonb_array_length(sod -> 'registers') > 200 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'separation_of_duties registers is a list of at most 200 scopes (empty means every scope).'));
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(sod -> 'registers') e
                WHERE jsonb_typeof(e) <> 'string' OR btrim(e #>> '{}') = '' OR length(e #>> '{}') > 60) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each separation-of-duties scope is a register key, workflow_tasks or site_creation.'));
    END IF;
    seen := ARRAY[]::text[];
    FOR scope IN SELECT jsonb_array_elements_text(sod -> 'registers') LOOP
      IF scope = ANY (seen) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Duplicate separation-of-duties scope: ' || left(scope, 60)));
      END IF;
      seen := seen || scope;
      IF scope NOT IN ('workflow_tasks', 'site_creation')
         AND NOT EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = scope) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown separation-of-duties scope: ' || left(scope, 60)));
      END IF;
    END LOOP;
  END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'escalate_workdays',
    coalesce(CASE WHEN p_body ? 'escalate_workdays' THEN (p_body ->> 'escalate_workdays')::int END,
             (public.approval_engine_cfg() ->> 'escalate_workdays')::int));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('approvals.engine', '{"enabled": false, "escalate_workdays": 3}'::jsonb, 'Engine F (state/approval) shared approval engine. Changed only through admin_set_approval_engine.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'approvals.engine' FOR UPDATE;
  cur := public.approval_engine_cfg() || jsonb_build_object('stages', coalesce((SELECT jsonb_agg(jsonb_build_object('area', d.area, 'register_key', d.register_key, 'seq', d.seq,
         'name_en', d.name_en, 'name_ar', d.name_ar, 'rule', d.rule, 'is_active', d.is_active) ORDER BY d.area, d.register_key, d.seq) FROM public.approval_stage_defs d), '[]'::jsonb));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('approvals.separation_of_duties',
          '{"enabled": false, "registers": [], "apply_to_admins": true, "break_glass_allowed": true}'::jsonb,
          'Separation of duties. Changed only through admin_set_approval_engine.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO sod_cur FROM public.settings WHERE key = 'approvals.separation_of_duties' FOR UPDATE;
  cur := cur || jsonb_build_object('separation_of_duties', sod_cur);
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('approvals.engine') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  DELETE FROM public.approval_stage_defs;
  FOR st IN SELECT jsonb_array_elements(p_body -> 'stages') LOOP
    INSERT INTO public.approval_stage_defs (area, register_key, seq, name_en, name_ar, rule, is_active, updated_by, updated_at)
    VALUES (st ->> 'area', coalesce(st ->> 'register_key', ''), (st ->> 'seq')::int, btrim(st ->> 'name_en'), coalesce(btrim(st ->> 'name_ar'), ''), st ->> 'rule',
            (st ->> 'is_active')::boolean, public.app_actor(), clock_timestamp());
  END LOOP;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'approvals.engine';
  IF p_body ? 'separation_of_duties' THEN
    IF jsonb_typeof(p_body -> 'separation_of_duties') IS DISTINCT FROM 'object' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'separation_of_duties is an object.'));
    END IF;
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('approvals.separation_of_duties', p_body -> 'separation_of_duties',
            'Separation of duties. Changed only through admin_set_approval_engine.', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = public.app_actor(), updated_at = clock_timestamp();
  END IF;
  res := public.approval_engine_state();
  PERFORM public.log_audit_write('approval_engine_update', 'setting', 'approvals.engine', cur,
    public.approval_engine_cfg() || jsonb_build_object('stages', res -> 'stages', 'separation_of_duties', res -> 'separation_of_duties'), btrim(p_reason));
  RETURN res;
END $$;

-- The record: newest first. Needs the 'approvals' view permission; a holder of some regions sees those regions only, a row with no region is for an all-regions holder.
CREATE OR REPLACE FUNCTION approval_decisions_list(p_area text DEFAULT NULL, p_register text DEFAULT NULL, p_subject text DEFAULT NULL,
                                                   p_before timestamptz DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE flt int[]; lim int := least(greatest(coalesce(p_limit, 50), 1), 200); rows jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  flt := public.app_actor_region_filter('approvals', 'view');
  IF flt IS NOT NULL AND cardinality(flt) = 0 THEN RETURN jsonb_build_object('enabled', (public.approval_engine_cfg() ->> 'enabled')::boolean, 'items', '[]'::jsonb); END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x.decided_at DESC), '[]'::jsonb) INTO rows FROM (
    SELECT d.id, d.area, d.subject_table, d.subject_id, d.register_key, d.region_id, d.stage_seq, d.decision, d.from_state, d.to_state, d.actor_id,
           public.wfe_user_ref(d.actor_id) AS actor, d.note, d.is_bypass, d.decided_at,
           (SELECT jsonb_build_object('name_en', g.name_en, 'name_ar', g.name_ar, 'rule', g.rule) FROM public.approval_stage_defs g
             WHERE g.area = d.area AND g.is_active AND g.seq = d.stage_seq AND g.register_key IN (coalesce(d.register_key, ''), '') ORDER BY g.register_key DESC LIMIT 1) AS stage
      FROM public.approval_decisions d
     WHERE (p_area IS NULL OR d.area = p_area) AND (p_register IS NULL OR d.register_key = p_register) AND (p_subject IS NULL OR d.subject_id = p_subject)
       AND (p_before IS NULL OR d.decided_at < p_before)
       AND (flt IS NULL OR d.region_id = ANY (flt))
     ORDER BY d.decided_at DESC LIMIT lim) x;
  RETURN jsonb_build_object('enabled', (public.approval_engine_cfg() ->> 'enabled')::boolean, 'items', rows);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['approval_areas()', 'approval_engine_cfg()', 'approval_engine_trg()', 'approval_engine_state()', 'admin_set_approval_engine(jsonb,text,integer)',
                           'approval_decisions_list(text,text,text,timestamptz,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION approval_engine_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_approval_engine(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION approval_decisions_list(text, text, text, timestamptz, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION approval_areas() FROM pmis_app;
    REVOKE ALL ON FUNCTION approval_engine_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION approval_engine_trg() FROM pmis_app;
  END IF;
END $$;

-- The data reset: the decision record goes with the sites part, like workflow_steps (0361 pattern, 1181 as the model). data_reset_plan() and the delete order of
-- data_reset_core are patched in place, once, and raise when the anchor is gone. The record has no foreign key.
DO $$
DECLARE def text;
  anchor text := '(''workflow_steps'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''approval_decisions''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor workflow_steps was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''approval_decisions'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('approval_decisions' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''approval_decisions'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
END $$;
GRANT SELECT, DELETE ON public.approval_decisions TO pmis_reset_owner;

-- approval_stage_defs is configuration: KEEP on a reset, next to access_requests (0361 pattern, patched in place, idempotent).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''approval_stage_defs''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''access_requests''', '''access_requests'', ''approval_stage_defs''');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.approval_stage_defs TO pmis_reset_owner;

CREATE OR REPLACE FUNCTION wf_quorum_policy(p_task uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pid uuid;
BEGIN
  -- order independent: the tables come with 9120; before it nothing matches
  IF to_regclass('public.approval_quorum_policies') IS NULL OR to_regprocedure('public.advanced_ops_enabled(text)') IS NULL THEN
    RETURN NULL; END IF;
  IF NOT public.advanced_ops_enabled('approval_quorum') THEN RETURN NULL; END IF;
  SELECT p.id INTO pid
    FROM public.approval_quorum_policies p
    JOIN public.task_instances ti ON ti.id = p_task
    JOIN public.task_definitions d ON d.id = ti.task_def_id
   WHERE p.is_active AND p.area = 'workflow_task' AND p.branch_key = 'main'
     AND (p.register_key IS NULL OR p.register_key = d.code)
     AND (p.value_min IS NULL OR (p.value_field IS NOT NULL
          AND (ti.values ->> p.value_field) ~ '^-?[0-9]+(\.[0-9]+)?$'
          AND (ti.values ->> p.value_field)::numeric >= p.value_min))
     AND (p.value_max IS NULL OR (p.value_field IS NOT NULL
          AND (ti.values ->> p.value_field) ~ '^-?[0-9]+(\.[0-9]+)?$'
          AND (ti.values ->> p.value_field)::numeric <= p.value_max))
   ORDER BY (p.register_key IS NOT NULL) DESC, (p.value_min IS NOT NULL OR p.value_max IS NOT NULL) DESC, p.created_at, p.id
   LIMIT 1;
  RETURN pid;
END $$;

-- Records one vote of the signed-in actor on the task level; returns the counts.
CREATE OR REPLACE FUNCTION wf_quorum_cast(p_task uuid, p_round int, p_decision text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pid uuid := public.wf_quorum_policy(p_task); p public.approval_quorum_policies%ROWTYPE;
  actor uuid := public.app_actor(); a int; r int;
BEGIN
  IF pid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.approval_quorum_policies WHERE id = pid;
  IF NOT (actor = ANY (p.eligible_user_ids) OR public.app_user_is_system_admin(actor)) THEN
    PERFORM public.wf_err('not_eligible_holder'); END IF;
  IF coalesce((public.advanced_ops_cfg() -> 'approval_quorum' ->> 'require_reason')::boolean, true)
     AND char_length(btrim(coalesce(p_note, ''))) < 3 THEN
    PERFORM public.wf_err('note_required'); END IF;
  IF EXISTS (SELECT 1 FROM public.approval_quorum_votes v WHERE v.policy_id = p.id
             AND v.subject_type = 'workflow_task' AND v.subject_id = p_task::text AND v.round = p_round AND v.voter_id = actor) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'You have already voted on this level.')); END IF;
  INSERT INTO public.approval_quorum_votes (policy_id, subject_type, subject_id, round, voter_id, decision, note)
  VALUES (p.id, 'workflow_task', p_task::text, p_round, actor, p_decision, nullif(p_note, ''));
  SELECT count(*) FILTER (WHERE decision = 'approve'), count(*) FILTER (WHERE decision = 'reject') INTO a, r
    FROM public.approval_quorum_votes v WHERE v.policy_id = p.id AND v.subject_type = 'workflow_task'
     AND v.subject_id = p_task::text AND v.round = p_round;
  RETURN jsonb_build_object('policy_id', p.id, 'quorum_n', p.quorum_n, 'reject_n', p.reject_n, 'approvals', a, 'rejects', r,
    'met', a >= p.quorum_n, 'rejected', r >= p.reject_n);
END $$;

DO $$
DECLARE def text; pos int; a1 text; a2 text; a3 text; a4 text;
BEGIN
  -- wf_complete_hw: quorum vote before the all_members vote block
  def := pg_get_functiondef('public.wf_complete_hw(uuid,integer,text,text,boolean,uuid)'::regprocedure);
  IF position('wf_quorum_cast' IN def) = 0 THEN
    a1 := '  hw_batch uuid;';
    a2 := E'  -- all_members: record the vote; the level completes with the last vote\n';
    IF (length(def) - length(replace(def, a1, ''))) / length(a1) <> 1
       OR (length(def) - length(replace(def, a2, ''))) / length(a2) <> 1 THEN
      RAISE EXCEPTION '9920: wf_complete_hw anchors not found exactly once'; END IF;
    pos := position(a1 IN def);
    def := substr(def, 1, pos - 1) || E'  q_vote jsonb;   -- 9920: approval quorum\n' || substr(def, pos);
    pos := position(a2 IN def);
    def := substr(def, 1, pos - 1) ||
      E'  -- 9920 (GAP2-06): an active quorum policy decides the approve level\n'
      '  IF p_action = ''approve'' AND k = ''approve'' AND public.wf_quorum_policy(p_task) IS NOT NULL THEN\n'
      '    q_vote := public.wf_quorum_cast(p_task, t.level_round, ''approve'', p_note);\n'
      '    mode := ''quorum'';\n'
      '    IF NOT coalesce((q_vote ->> ''met'')::boolean, false) THEN\n'
      '      sid := public.wf_step(p_task, lvl, p_action, actor, p_note, t.state, t.state, false, false);\n'
      '      UPDATE public.task_instances SET version = version + 1, updated_at = now() WHERE id = p_task;\n'
      '      PERFORM public.wf_audit(''task_approve_quorum_vote'', p_task, before, public.wf_snap(p_task), p_note);\n'
      '      RETURN jsonb_build_object(''step_ids'', jsonb_build_array(sid), ''skipped_levels'', ''[]''::jsonb, ''unlocked_task_ids'', ''[]''::jsonb,\n'
      '        ''votes_missing'', (q_vote ->> ''quorum_n'')::int - (q_vote ->> ''approvals'')::int, ''quorum'', q_vote);\n'
      '    END IF;\n'
      '  END IF;\n\n' || substr(def, pos);
    EXECUTE def;
  END IF;

  -- wf_reject: reject votes until reject_n, then the task returns as today
  def := pg_get_functiondef('public.wf_reject(uuid,integer,text,jsonb)'::regprocedure);
  IF position('wf_quorum_cast' IN def) = 0 THEN
    a3 := '  r jsonb; cid uuid; h record;';
    a4 := E'  PERFORM public.wf_require_actor(p_task, k, actor);\n';
    IF (length(def) - length(replace(def, a3, ''))) / length(a3) <> 1
       OR (length(def) - length(replace(def, a4, ''))) / length(a4) <> 1 THEN
      RAISE EXCEPTION '9920: wf_reject anchors not found exactly once'; END IF;
    pos := position(a3 IN def);
    def := substr(def, 1, pos - 1) || E'  q_vote jsonb;   -- 9920: approval quorum\n' || substr(def, pos);
    pos := position(a4 IN def) + length(a4);
    def := substr(def, 1, pos - 1) ||
      E'  -- 9920 (GAP2-06): with a quorum policy the task returns when reject_n people reject\n'
      '  IF k = ''approve'' AND public.wf_quorum_policy(p_task) IS NOT NULL THEN\n'
      '    q_vote := public.wf_quorum_cast(p_task, t.level_round, ''reject'', p_note);\n'
      '    IF NOT coalesce((q_vote ->> ''rejected'')::boolean, false) THEN\n'
      '      sid := public.wf_step(p_task, lvl, ''reject'', actor, p_note, t.state, t.state, false, false);\n'
      '      UPDATE public.task_instances SET version = version + 1, updated_at = now() WHERE id = p_task;\n'
      '      PERFORM public.wf_audit(''task_reject_quorum_vote'', p_task, before, public.wf_snap(p_task), p_note);\n'
      '      RETURN jsonb_build_object(''step_ids'', jsonb_build_array(sid), ''skipped_levels'', ''[]''::jsonb, ''unlocked_task_ids'', ''[]''::jsonb,\n'
      '        ''rejects_missing'', (q_vote ->> ''reject_n'')::int - (q_vote ->> ''rejects'')::int, ''quorum'', q_vote);\n'
      '    END IF;\n'
      '  END IF;\n' || substr(def, pos);
    EXECUTE def;
  END IF;
END $$;

-- The settings door also serves the workflow_task policies, so the Settings page can list and edit them
-- (no new function, no new grant: advanced_ops_settings_json() already has its).
DO $$
DECLARE def text; a text; pos int;
BEGIN
  def := pg_get_functiondef('public.advanced_ops_settings_json()'::regprocedure);
  IF position('workflow_task' IN def) = 0 THEN
    a := '''can_edit'', (public.app_actor_is_admin(''settings'', ''edit'')';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION '9920: advanced_ops_settings_json anchor not found exactly once'; END IF;
    pos := position(a IN def);
    def := substr(def, 1, pos - 1) ||
      '''policies'', (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id), ''[]''::jsonb)' ||
      ' FROM public.approval_quorum_policies p WHERE p.area = ''workflow_task''),' || E'\n    ' || substr(def, pos);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wf_quorum_policy(uuid)', 'wf_quorum_cast(uuid,integer,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;


-- ===== Engine F additions =====================================================
DO $$ BEGIN
  IF to_regclass('public.approval_quorum_policies') IS NULL OR to_regclass('public.approval_quorum_votes') IS NULL THEN
    RAISE EXCEPTION '9920: approval_quorum_policies/votes missing (9120 must land first)';
  END IF;
END $$;

-- Consumer carriers whose decision table merges after this migration attach the one record trigger themselves:
--   SELECT approval_engine_attach('pmo_stage_gate');  -- exact handoff, idempotent
CREATE OR REPLACE FUNCTION approval_engine_attach(p_area text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a jsonb; tbl text; scol text;
BEGIN
  SELECT x INTO a FROM jsonb_array_elements(public.approval_areas()) x WHERE x ->> 'key' = p_area;
  IF a IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown approval area: ' || left(coalesce(p_area,''), 60))); END IF;
  tbl := a ->> 'table'; scol := a ->> 'state_col';
  IF to_regclass('public.' || tbl) IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name=tbl AND c.column_name=scol) THEN
    RETURN false;
  END IF;
  EXECUTE format('DROP TRIGGER IF EXISTS zz_approval_engine ON public.%I', tbl);
  IF p_area IN ('workflow_task', 'admin_override') THEN
    EXECUTE format('CREATE TRIGGER zz_approval_engine AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.approval_engine_trg(%L, %L)', tbl, p_area, scol);
  ELSE
    EXECUTE format('CREATE TRIGGER zz_approval_engine AFTER UPDATE ON public.%I FOR EACH ROW WHEN (OLD.%I IS DISTINCT FROM NEW.%I) EXECUTE FUNCTION public.approval_engine_trg(%L, %L)', tbl, scol, scol, p_area, scol);
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION approval_inbox_json(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); lim int := least(greatest(coalesce(p_limit,50),1),200); items jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x.waiting_since), '[]'::jsonb) INTO items FROM (
    SELECT t.id::text AS subject_id, 'workflow_task'::text AS area, t.state::text AS state,
           t.current_level AS stage_seq, t.region_id, t.due_date,
           (t.ball_in_court_user_id = actor) AS is_holder,
           public.wf_quorum_policy(t.id) IS NOT NULL AS quorum,
           t.updated_at AS waiting_since,
           public.cal_workdays_between(t.updated_at::date, public.cal_today()) AS waiting_workdays
      FROM public.task_instances t
     WHERE t.state::text IN ('in_review', 'in_approval')
       AND (t.ball_in_court_user_id = actor
            OR EXISTS (SELECT 1 FROM public.approval_quorum_policies p
                        WHERE p.id = public.wf_quorum_policy(t.id) AND actor = ANY (p.eligible_user_ids)
                          AND NOT EXISTS (SELECT 1 FROM public.approval_quorum_votes v
                                           WHERE v.policy_id = p.id AND v.subject_type='workflow_task'
                                             AND v.subject_id = t.id::text AND v.round = t.level_round AND v.voter_id = actor)))
    UNION ALL
    -- Site-creation drafts waiting for approval: discoverable by approvers, and by their creator as pending
    -- (a pending site is not a site yet, so it never appears in the sites list or search).
    SELECT d.id::text, 'site_creation'::text, d.status::text, NULL::int, d.region_id, NULL::date,
           ('approve' = ANY (public.site_draft_actions(d.id))), false,
           coalesce(d.submitted_at, d.created_at),
           public.cal_workdays_between(coalesce(d.submitted_at, d.created_at)::date, public.cal_today())
      FROM public.site_drafts d
     WHERE d.status::text = 'in_approval'
       AND (d.created_by = actor OR 'approve' = ANY (public.site_draft_actions(d.id)))) x;
  -- PMO pending decisions join the same inbox when their carriers are merged (guarded: a missing
  -- table contributes nothing). PMO deciders are boards/office, so these rows are for a System
  -- Admin; the decision itself still happens on the PMO surface and records through the one
  -- approval_decisions trigger (approval_engine_attach in each consumer carrier).
  IF public.app_user_is_system_admin(actor) THEN
    DECLARE pmo_items jsonb := '[]'::jsonb; part jsonb;
    BEGIN
      IF to_regclass('public.pmo_change_requests') IS NOT NULL THEN
        EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('subject_id', id::text, 'area', 'change_control',
          'state', status, 'stage_seq', NULL, 'region_id', NULL, 'due_date', NULL, 'is_holder', true,
          'quorum', false, 'waiting_since', created_at,
          'waiting_workdays', public.cal_workdays_between(created_at::date, public.cal_today())) ORDER BY created_at), '[]'::jsonb)
          FROM public.pmo_change_requests WHERE status::text IN ('submitted', 'under_review')$q$ INTO part;
        pmo_items := pmo_items || coalesce(part, '[]'::jsonb);
      END IF;
      IF to_regclass('public.pmo_contract_amendments') IS NOT NULL THEN
        EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('subject_id', id::text, 'area', 'contract_amendment',
          'state', status, 'stage_seq', NULL, 'region_id', NULL, 'due_date', NULL, 'is_holder', true,
          'quorum', false, 'waiting_since', created_at,
          'waiting_workdays', public.cal_workdays_between(created_at::date, public.cal_today())) ORDER BY created_at), '[]'::jsonb)
          FROM public.pmo_contract_amendments WHERE status::text IN ('submitted', 'in_review', 'in_approval', 'under_review', 'pending', 'pending_approval')$q$ INTO part;
        pmo_items := pmo_items || coalesce(part, '[]'::jsonb);
      END IF;
      IF to_regclass('public.pmo_demands') IS NOT NULL
         AND EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public'
                      AND c.table_name = 'pmo_demands' AND c.column_name = 'status') THEN
        EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('subject_id', id::text, 'area', 'funding',
          'state', status, 'stage_seq', NULL, 'region_id', NULL, 'due_date', NULL, 'is_holder', true,
          'quorum', false, 'waiting_since', created_at,
          'waiting_workdays', public.cal_workdays_between(created_at::date, public.cal_today())) ORDER BY created_at), '[]'::jsonb)
          FROM public.pmo_demands WHERE status::text IN ('submitted', 'in_review', 'pending')$q$ INTO part;
        pmo_items := pmo_items || coalesce(part, '[]'::jsonb);
      END IF;
      items := items || pmo_items;
    END;
  END IF;
  -- One order and one limit over every source (workflow, site drafts, PMO): oldest waiting first.
  SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'waiting_since')::timestamptz, x ->> 'area', x ->> 'subject_id'), '[]'::jsonb) INTO items
    FROM (SELECT value AS x FROM jsonb_array_elements(items)
           ORDER BY (value ->> 'waiting_since')::timestamptz, value ->> 'area', value ->> 'subject_id'
           LIMIT lim) s;
  RETURN jsonb_build_object('enabled', (public.approval_engine_cfg() ->> 'enabled')::boolean,
                            'items', items, 'count', jsonb_array_length(items),
                            'areas', public.approval_areas());
END $$;

CREATE OR REPLACE FUNCTION approval_escalation_tick(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := coalesce((SELECT s.value FROM public.settings s WHERE s.key='approvals.engine'), '{}'::jsonb);
  n int := 0; thresh int := 3; old_regions text := coalesce(current_setting('app.region_ids', true), '');
  today date := (coalesce(p_now, now()) AT TIME ZONE 'Africa/Tripoli')::date;
BEGIN
  IF NOT (public.approval_engine_cfg() ->> 'enabled')::boolean THEN RETURN 0; END IF;
  IF (cfg ->> 'escalate_workdays') ~ '^[0-9]{1,3}$' THEN thresh := least(greatest((cfg ->> 'escalate_workdays')::int, 1), 365); END IF;
  PERFORM set_config('app.region_ids', '*', true);
  INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
  SELECT DISTINCT t.ball_in_court_user_id, 'in_app'::public."NotifyChannel", 'approval_escalation',
         'Approval waiting', public.wf_label(t.id) || ' has waited ' ||
           public.cal_workdays_between((t.updated_at AT TIME ZONE 'Africa/Tripoli')::date, today)::text || ' working days for a decision.',
         t.id, '/tasks/' || t.id::text || '#approval-escalation-' || today::text, t.region_id, 'sites'
    FROM public.task_instances t
    JOIN public.users u ON u.id = t.ball_in_court_user_id AND u.status='active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
   WHERE t.state::text IN ('in_review','in_approval') AND t.ball_in_court_user_id IS NOT NULL
     AND public.cal_workdays_between((t.updated_at AT TIME ZONE 'Africa/Tripoli')::date, today) >= thresh
     AND public.wf_user_in_scope(t.ball_in_court_user_id, t.region_id)
     AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id=t.ball_in_court_user_id
                      AND nt.kind='approval_escalation'
                      AND nt.link='/tasks/' || t.id::text || '#approval-escalation-' || today::text);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.region_ids', old_regions, true);
  RETURN n;
END $$;

DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''approval_escalation''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue: the catalogue anchor was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (73, ''approval_escalation'', ''tasks'', ''Approval waiting'', ''اعتماد بانتظار القرار'', ''approval_escalation'', ARRAY[''holder''], false, false, false, false)' || anchor);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION cal_due_date(p_start date, p_workdays integer, p_cal uuid DEFAULT NULL) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.cal_add_workdays(p_start, greatest(coalesce(p_workdays,0),0), p_cal)
$$;
CREATE OR REPLACE FUNCTION cal_overdue_workdays(p_due date, p_today date DEFAULT NULL, p_cal uuid DEFAULT NULL) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT greatest(public.cal_workdays_between(p_due, coalesce(p_today, public.cal_today()), p_cal), 0)
$$;
CREATE OR REPLACE FUNCTION time_is_working(p_at timestamptz, p_days integer[], p_start time, p_end time, p_tz text DEFAULT 'Africa/Tripoli') RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT extract(dow FROM (p_at AT TIME ZONE coalesce(nullif(p_tz,''),'Africa/Tripoli')))::int = ANY (coalesce(p_days, ARRAY[0,1,2,3,4]))
     AND (p_at AT TIME ZONE coalesce(nullif(p_tz,''),'Africa/Tripoli'))::time >= coalesce(p_start, '08:00'::time)
     AND (p_at AT TIME ZONE coalesce(nullif(p_tz,''),'Africa/Tripoli'))::time < coalesce(p_end, '16:00'::time)
     AND public.cal_is_workday((p_at AT TIME ZONE coalesce(nullif(p_tz,''),'Africa/Tripoli'))::date)
$$;

CREATE OR REPLACE FUNCTION entity_lock_state(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.entity_locks%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.entity_locks l WHERE l.target_kind=p_kind AND l.target_id=p_id AND l.unlocked_at IS NULL;
  RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'locked', r.id IS NOT NULL,
    'locked_by', CASE WHEN r.id IS NULL THEN 'null'::jsonb ELSE public.wfe_user_ref(r.locked_by) END,
    'locked_at', r.locked_at, 'reason', r.reason,
    'columns', coalesce((SELECT jsonb_agg(c.field_code ORDER BY c.field_code) FROM public.entity_column_locks c
                           WHERE c.target_kind=p_kind AND c.unlocked_at IS NULL), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION entity_lock_guard(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ent_lock_check(p_kind, p_id, NULL);
END $$;

-- The ONE scheduler registry: every consumer tick code is registered here once, and only here
-- (consumer carriers drop their own seed; #3916's duplicate pmo_ticks registration is removed).
-- New PMO/approval loops start OFF (is_active false) until a System Admin switches them on in
-- Settings > Logs > Scheduler; codes that already ran ungated keep their running state.
INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('task_due', 'Task due reminders', 'تذكير بموعد استحقاق المهام', 'hourly', true),
  ('pmo_ticks', 'PMO ticks', 'نبضات مكتب إدارة المشاريع', 'daily', false),
  ('client_setup_overdue', 'Client setup checklist overdue', 'تأخر خطوات إعداد العميل', 'daily', true),
  ('ext_sync', 'External system sync (ERP)', 'مزامنة النظام الخارجي', 'hourly', false),
  ('jira_sync', 'Jira sync', 'مزامنة Jira', 'hourly', false),
  ('approval_escalation', 'Approval escalation', 'تصعيد الاعتمادات المنتظرة', 'hourly', false)
ON CONFLICT (code) DO NOTHING;
-- pmo_report_schedules is seeded by 9649 (default ON); the approval/PMO loops register OFF by default (P0-5), so switch it off here without re-seeding it.
UPDATE job_registry SET is_active = false WHERE code = 'pmo_report_schedules';

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['approval_engine_attach(text)','approval_inbox_json(integer)','approval_escalation_tick(timestamptz)',
    'cal_due_date(date,integer,uuid)','cal_overdue_workdays(date,date,uuid)','time_is_working(timestamptz,integer[],time,time,text)',
    'entity_lock_state(text,uuid)','entity_lock_guard(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN
    GRANT EXECUTE ON FUNCTION approval_inbox_json(integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION approval_escalation_tick(timestamptz) TO pmis_app;
    GRANT EXECUTE ON FUNCTION entity_lock_state(text,uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION approval_engine_attach(text) FROM pmis_app;
    REVOKE ALL ON FUNCTION entity_lock_guard(text,uuid) FROM pmis_app;
  END IF;
END $$;
