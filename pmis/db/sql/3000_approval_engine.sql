-- 3000_approval_engine: ENG-23 one shared approval engine (setting approvals.engine, OFF by default).
-- Mirror: db/sql/3000_approval_engine.sql (kept identical to prisma/migrations/3000_approval_engine/migration.sql).
--
-- What it is. Every approval area keeps its own decision function, its own permission check and its own states, exactly as today. The engine sits beside them
-- and gives all of them one record and one set of stage names:
--   1. approval_decisions: one row per decision, written by database triggers on the tables of every area (see approval_areas()), only while the switch is ON.
--   2. approval_stage_defs: the named stages (level 1, level 2 ...) of an area, optionally per register. They name and number the stages for the decision
--      record and the screens. They do not decide who may approve. An area with no stage defined works the same: it is logged with its stage number only.
--   3. settings row approvals.engine: enabled (false). While it is false no trigger writes anything and every area behaves as before.
-- Permission: nothing is widened. The decision functions of the areas are not changed. The record is read through approval_decisions_list(), which needs the
-- existing 'approvals' view permission and returns only the regions that grant covers (a row with no region is for an all-regions holder only).
-- New tables: approval_decisions, approval_stage_defs, both with row level security and one policy for pmis_definer only (no direct access for pmis_app).
-- EXECUTE to pmis_app only for approval_engine_state(), admin_set_approval_engine() and approval_decisions_list() (the admin_set_* convention).
-- The data reset (Settings) deletes the approval_decisions rows with the sites part (like workflow_steps); the stage definitions are configuration and stay.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('approvals.engine', '{"enabled": false}'::jsonb,
        'ENG-23 shared approval engine: on/off (OFF by default). Changed only through admin_set_approval_engine.', now())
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
  CONSTRAINT approval_stage_defs_rule_chk CHECK (rule IN ('any_one', 'all_members')),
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
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('REVOKE ALL ON %I FROM pmis_app', t); END IF;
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
    jsonb_build_object('key', 'admin_override',     'table', 'admin_overrides',         'state_col', 'kind',            'kind', 'bypass', 'name_en', 'Direct and historical approval', 'name_ar', 'الاعتماد المباشر والتاريخي')
  )
$$;

CREATE OR REPLACE FUNCTION approval_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', coalesce(CASE WHEN jsonb_typeof(s.v -> 'enabled') = 'boolean' THEN (s.v ->> 'enabled')::boolean END, false))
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
    'areas', public.approval_areas(),
    'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('area', d.area, 'register_key', nullif(d.register_key, ''), 'seq', d.seq, 'name_en', d.name_en, 'name_ar', d.name_ar,
                                                             'rule', d.rule, 'is_active', d.is_active) ORDER BY d.area, d.register_key, d.seq) FROM public.approval_stage_defs d), '[]'::jsonb),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('approvals.engine'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, stages: [{area, register_key|null, seq, name_en, name_ar, rule, is_active}]}. The stage list replaces the stored one.
CREATE OR REPLACE FUNCTION admin_set_approval_engine(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; res jsonb; k text; st jsonb; keys text[]; seen text[] := ARRAY[]::text[]; sk text; reg text; sq int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.'));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'stages') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false.'));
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
    IF jsonb_typeof(st -> 'rule') IS DISTINCT FROM 'string' OR (st ->> 'rule') NOT IN ('any_one', 'all_members') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'rule is any_one or all_members.'));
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
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('approvals.engine', '{"enabled": false}'::jsonb, 'ENG-23 shared approval engine. Changed only through admin_set_approval_engine.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'approvals.engine' FOR UPDATE;
  cur := public.approval_engine_cfg() || jsonb_build_object('stages', coalesce((SELECT jsonb_agg(jsonb_build_object('area', d.area, 'register_key', d.register_key, 'seq', d.seq,
         'name_en', d.name_en, 'name_ar', d.name_ar, 'rule', d.rule, 'is_active', d.is_active) ORDER BY d.area, d.register_key, d.seq) FROM public.approval_stage_defs d), '[]'::jsonb));
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('approvals.engine') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  DELETE FROM public.approval_stage_defs;
  FOR st IN SELECT jsonb_array_elements(p_body -> 'stages') LOOP
    INSERT INTO public.approval_stage_defs (area, register_key, seq, name_en, name_ar, rule, is_active, updated_by, updated_at)
    VALUES (st ->> 'area', coalesce(st ->> 'register_key', ''), (st ->> 'seq')::int, btrim(st ->> 'name_en'), coalesce(btrim(st ->> 'name_ar'), ''), st ->> 'rule',
            (st ->> 'is_active')::boolean, public.app_actor(), clock_timestamp());
  END LOOP;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'approvals.engine';
  res := public.approval_engine_state();
  PERFORM public.log_audit_write('approval_engine_update', 'setting', 'approvals.engine', cur,
    public.approval_engine_cfg() || jsonb_build_object('stages', res -> 'stages'), btrim(p_reason));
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
