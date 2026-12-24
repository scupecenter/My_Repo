-- 10423_pmo_register_templates (C3-8, contract 0.15.10423): starter-row templates for the PMO registers.
-- Mirror: db/sql/10423_pmo_register_templates.sql (kept byte-identical).
--
-- A PMO register template is a named set of starter rows for one register (risks, lessons learned, and any
-- register that lands later: benefits, contracts, decisions). The rows are realistic content, not empty rows:
-- every row is a record's `data` map, created through the normal register create path when the template is
-- applied, so every right, field rule and value check of a hand-made record applies to every starter row.
--   1. Table `pmo_register_templates`: one row per template. `pmo_types` empty means every PMO type; otherwise
--      the template is enabled only for the listed types (supportive / controlling / directive / strategic).
--      `is_default` is the organisation setting for the default template of a register: one default per
--      register, enforced by a partial unique index, set by an admin. `is_system` marks the shipped defaults:
--      they can be edited but never hidden. Templates are hidden, never deleted.
--   2. The current PMO type is read from the global setting `pmo.type` in the `settings` table (PMO-13,
--      migration 9629, not on main yet) with default `controlling`, so this works on main alone and agrees
--      with PMO-13 when it lands: the list carries `enabled_for_current_type` per template, and apply refuses
--      a template that is not enabled for the current type.
--   3. `pmo_tpl_list / pmo_tpl_get / pmo_tpl_save / pmo_tpl_update / pmo_tpl_set_default / pmo_tpl_archive`:
--      the API doors. Saving validates every row against the register's active fields (unknown code or a
--      computed field answers 422); the default and the archive are audited with before and after.
--   4. Seeds (fixed ids, idempotent): a standard risk starter (4 rows) and a standard lessons starter
--      (3 rows), both default for their register and enabled for every PMO type. No seed rows ship for
--      benefits, contracts or decisions: those registers do not exist on main yet, so their fields cannot be
--      validated; an admin creates their templates through the same doors the moment they land.
--   5. Table `register_bulk_operations` (created by 10420, widened by 10421/10422; created here too when
--      10423 lands first, so any merge order works): the `kind` check grows to include `template_apply`.
--      One apply is one bulk-operation row.
--
-- No new register and no new endpoint on the register framework: the rows are created by the existing
-- register create path, so template rows appear in reports and totals as ordinary rows once filled.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_register_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key text NOT NULL CHECK (register_key ~ '^[a-z][a-z0-9_-]{0,80}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 60),
  name_ar text CHECK (name_ar IS NULL OR char_length(btrim(name_ar)) BETWEEN 1 AND 60),
  record_type text CHECK (record_type IS NULL OR record_type ~ '^[a-z][a-z0-9_-]{0,80}$'),
  pmo_types text[] NOT NULL DEFAULT '{}'::text[] CHECK (pmo_types <@ ARRAY['supportive', 'controlling', 'directive', 'strategic']::text[]),
  is_default boolean NOT NULL DEFAULT false,
  is_system boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  rows jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'array' AND jsonb_array_length(rows) BETWEEN 1 AND 20 AND pg_column_size(rows) <= 102400),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1)
);
ALTER TABLE public.pmo_register_templates OWNER TO pmis_definer;
REVOKE ALL ON TABLE public.pmo_register_templates FROM PUBLIC;
ALTER TABLE public.pmo_register_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_register_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_register_templates FOR SELECT USING (true);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_register_templates_name_uq ON public.pmo_register_templates (register_key, lower(btrim(name_en))) WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS pmo_register_templates_default_uq ON public.pmo_register_templates (register_key) WHERE is_default AND is_active;
CREATE INDEX IF NOT EXISTS pmo_register_templates_register_idx ON public.pmo_register_templates (register_key, is_active);

CREATE OR REPLACE FUNCTION pmo_tpl_json(t public.pmo_register_templates) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'register_key', t.register_key, 'name_en', t.name_en, 'name_ar', t.name_ar,
    'record_type', t.record_type, 'pmo_types', t.pmo_types, 'is_default', t.is_default,
    'is_system', t.is_system, 'is_active', t.is_active, 'rows', t.rows, 'version', t.version,
    'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updated_at', to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
$$;

-- The effective PMO type: the global `pmo.type` setting when PMO-13 has written it (a bare string or an
-- object with `type`), `controlling` otherwise. An unknown value falls back to `controlling`.
CREATE OR REPLACE FUNCTION pmo_tpl_current_type() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN v IN ('supportive', 'controlling', 'directive', 'strategic') THEN v ELSE 'controlling' END
  FROM (SELECT coalesce(
    (SELECT CASE WHEN jsonb_typeof(value) = 'string' THEN value #>> '{}'
                 WHEN jsonb_typeof(value) = 'object' THEN value ->> 'type'
                 ELSE NULL END
       FROM public.settings WHERE key = 'pmo.type'),
    'controlling') AS v) s
$$;

CREATE OR REPLACE FUNCTION pmo_tpl_list(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur text := public.pmo_tpl_current_type();
BEGIN
  RETURN jsonb_build_object(
    'register_key', p_register,
    'current_pmo_type', cur,
    'items', coalesce((SELECT jsonb_agg(public.pmo_tpl_json(t)
        || jsonb_build_object('enabled_for_current_type', t.pmo_types = '{}'::text[] OR cur = ANY (t.pmo_types))
        ORDER BY t.is_default DESC, lower(t.name_en))
      FROM public.pmo_register_templates t WHERE t.register_key = p_register AND t.is_active), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION pmo_tpl_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.pmo_register_templates%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.pmo_register_templates WHERE id = p_id AND is_active;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  RETURN public.pmo_tpl_json(t);
END $$;

-- Every starter row is an object of field values of the register: 1 to 20 rows, at most 200 values a row,
-- every key an active field of the register, never a computed field (it cannot be written).
CREATE OR REPLACE FUNCTION pmo_tpl_check_rows(p_register text, p_rows jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb; k text; f record;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) < 1 OR jsonb_array_length(p_rows) > 20 THEN
    PERFORM public.sv_fail('validation_failed', 'A template has 1 to 20 starter rows.');
  END IF;
  IF pg_column_size(p_rows) > 102400 THEN PERFORM public.sv_fail('validation_failed', 'The starter rows are at most 100 KB.'); END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    IF jsonb_typeof(r) <> 'object' THEN PERFORM public.sv_fail('validation_failed', 'Every starter row is an object of field values.'); END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(r)) > 200 THEN PERFORM public.sv_fail('validation_failed', 'A starter row has at most 200 values.'); END IF;
    FOR k IN SELECT jsonb_object_keys(r) LOOP
      SELECT field_type, derived INTO f FROM public.register_fields WHERE register_key = p_register AND code = k AND is_active;
      IF NOT FOUND THEN PERFORM public.sv_fail('validation_failed', 'Unknown field: ' || k); END IF;
      IF f.derived THEN PERFORM public.sv_fail('validation_failed', 'A starter row cannot set a computed field: ' || k); END IF;
    END LOOP;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION pmo_tpl_save(p_register text, p_name_en text, p_name_ar text, p_record_type text, p_pmo_types text[], p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.pmo_register_templates%ROWTYPE; n text := btrim(coalesce(p_name_en, ''));
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the register.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_register AND d.is_active AND d.enabled) THEN
    PERFORM public.sv_fail('not_found', 'The register does not exist.');
  END IF;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A template name has 1 to 60 characters.'); END IF;
  IF p_record_type IS NOT NULL AND p_record_type !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the record type.'); END IF;
  IF p_pmo_types IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p_pmo_types) x WHERE x NOT IN ('supportive', 'controlling', 'directive', 'strategic')) THEN
    PERFORM public.sv_fail('validation_failed', 'A PMO type is supportive, controlling, directive or strategic.');
  END IF;
  PERFORM public.pmo_tpl_check_rows(p_register, p_rows);
  IF EXISTS (SELECT 1 FROM public.pmo_register_templates x WHERE x.register_key = p_register AND x.is_active AND lower(btrim(x.name_en)) = lower(n)) THEN
    PERFORM public.sv_fail('duplicate', 'This register already has a template with this name.');
  END IF;
  INSERT INTO public.pmo_register_templates (register_key, name_en, name_ar, record_type, pmo_types, rows, created_by)
  VALUES (p_register, n, nullif(btrim(coalesce(p_name_ar, '')), ''), nullif(p_record_type, ''), coalesce(p_pmo_types, '{}'::text[]), p_rows, public.sv_actor())
  RETURNING * INTO t;
  PERFORM public.log_audit_write('pmo_template_save', 'pmo_register_template', t.id::text, '{}'::jsonb, public.pmo_tpl_json(t), p_reason);
  RETURN public.pmo_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION pmo_tpl_update(p_id uuid, p_version integer, p_name_en text, p_name_ar text, p_record_type text, p_pmo_types text[], p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE old public.pmo_register_templates%ROWTYPE; t public.pmo_register_templates%ROWTYPE; n text := btrim(coalesce(p_name_en, ''));
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO old FROM public.pmo_register_templates WHERE id = p_id AND is_active FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  IF p_version IS NOT NULL AND p_version <> old.version THEN
    PERFORM public.sv_fail('precondition_failed', 'The template changed since you read it. Reload and try again.');
  END IF;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A template name has 1 to 60 characters.'); END IF;
  IF p_record_type IS NOT NULL AND p_record_type !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the record type.'); END IF;
  IF p_pmo_types IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p_pmo_types) x WHERE x NOT IN ('supportive', 'controlling', 'directive', 'strategic')) THEN
    PERFORM public.sv_fail('validation_failed', 'A PMO type is supportive, controlling, directive or strategic.');
  END IF;
  PERFORM public.pmo_tpl_check_rows(old.register_key, p_rows);
  IF EXISTS (SELECT 1 FROM public.pmo_register_templates x WHERE x.register_key = old.register_key AND x.is_active AND x.id <> old.id AND lower(btrim(x.name_en)) = lower(n)) THEN
    PERFORM public.sv_fail('duplicate', 'This register already has a template with this name.');
  END IF;
  UPDATE public.pmo_register_templates
     SET name_en = n, name_ar = nullif(btrim(coalesce(p_name_ar, '')), ''), record_type = nullif(p_record_type, ''),
         pmo_types = coalesce(p_pmo_types, '{}'::text[]), rows = p_rows, updated_at = now(), version = version + 1
   WHERE id = p_id RETURNING * INTO t;
  PERFORM public.log_audit_write('pmo_template_update', 'pmo_register_template', t.id::text, public.pmo_tpl_json(old), public.pmo_tpl_json(t), p_reason);
  RETURN public.pmo_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION pmo_tpl_set_default(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.pmo_register_templates%ROWTYPE; prev uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.pmo_register_templates WHERE id = p_id AND is_active FOR UPDATE;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  SELECT id INTO prev FROM public.pmo_register_templates WHERE register_key = t.register_key AND is_default AND is_active AND id <> t.id;
  UPDATE public.pmo_register_templates SET is_default = false, updated_at = now() WHERE register_key = t.register_key AND is_default AND is_active AND id <> t.id;
  UPDATE public.pmo_register_templates SET is_default = true, updated_at = now(), version = version + 1 WHERE id = t.id RETURNING * INTO t;
  PERFORM public.log_audit_write('pmo_template_default_set', 'pmo_register_template', t.id::text,
    jsonb_build_object('default_template_id', prev), jsonb_build_object('default_template_id', t.id), p_reason);
  RETURN public.pmo_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION pmo_tpl_archive(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE old public.pmo_register_templates%ROWTYPE; t public.pmo_register_templates%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO old FROM public.pmo_register_templates WHERE id = p_id AND is_active FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  IF old.is_system THEN PERFORM public.sv_fail('validation_failed', 'A shipped template cannot be hidden.'); END IF;
  IF old.is_default THEN PERFORM public.sv_fail('validation_failed', 'Pick another default first: the default template cannot be hidden.'); END IF;
  UPDATE public.pmo_register_templates SET is_active = false, updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO t;
  PERFORM public.log_audit_write('pmo_template_archive', 'pmo_register_template', t.id::text, public.pmo_tpl_json(old), public.pmo_tpl_json(t), p_reason);
  RETURN public.pmo_tpl_json(t);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Seeds: the shipped defaults (fixed ids, idempotent). Risk rows follow the 0024 validation (unique risk_id, whole
-- probability/impact 1-5, next review on or after the last review); lesson rows follow 0184 (category is a
-- LessonCategory code). No user-typed fields are seeded: the person applying the template fills the owner.
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.pmo_register_templates (id, register_key, name_en, name_ar, record_type, pmo_types, is_default, is_system, is_active, rows) VALUES
  ('c38a0000-0000-4000-8000-000000000001', 'risks', 'Standard risk starter', 'قالب مخاطر قياسي', NULL, '{}'::text[], true, true, true,
   '[
     {"risk_id": "RISK-001", "risk_statement": "Late delivery of tower steel delays erection", "category": "Schedule", "scope": "Site", "affected_sites": 3, "probability": 3, "impact": 4, "response": "Mitigate", "mitigation_action": "Order steel two weeks ahead of the erection window and confirm the delivery date weekly", "risk_owner": "Site manager", "target_date": "2026-02-15", "status": "Open", "trend": "Stable", "next_review_date": "2026-01-15"},
     {"risk_id": "RISK-002", "risk_statement": "Power connection delayed by the utility", "category": "External", "scope": "Program", "probability": 2, "impact": 5, "response": "Mitigate", "mitigation_action": "Submit the connection request with the site handover pack and track it weekly", "risk_owner": "Site manager", "target_date": "2026-03-01", "status": "Open", "trend": "Stable", "next_review_date": "2026-01-15"},
     {"risk_id": "RISK-003", "risk_statement": "Fiber cut during civil works", "category": "Technical", "scope": "Site", "probability": 3, "impact": 3, "response": "Avoid", "mitigation_action": "Mark all fiber routes on the civil drawings and brief the crew before digging", "risk_owner": "Civil lead", "target_date": "2026-01-31", "status": "Open", "trend": "Stable", "next_review_date": "2026-01-15"},
     {"risk_id": "RISK-004", "risk_statement": "Missing permits delay site access", "category": "Compliance", "scope": "Site", "probability": 2, "impact": 4, "response": "Transfer", "mitigation_action": "Start the permit application at site selection and assign a single owner", "risk_owner": "Site manager", "target_date": "2026-02-01", "status": "Open", "trend": "Rising", "next_review_date": "2026-01-15"}
   ]'::jsonb),
  ('c38a0000-0000-4000-8000-000000000002', 'lessons_learned', 'Standard lessons starter', 'قالب دروس قياسي', NULL, '{}'::text[], true, true, true,
   '[
     {"lesson_date": "2026-01-05", "title": "Confirm steel delivery a week before erection", "category": "Schedule", "source": "Site erection delay", "description": "Tower steel arrived three days after the erection crew, so the crew waited on site.", "lesson": "Confirm the delivery date a week before the crew mobilises.", "recommendation": "Add a delivery confirmation call to the erection checklist.", "applied_to": "All new sites"},
     {"lesson_date": "2026-01-05", "title": "Mark fiber routes before civil works", "category": "Safety", "source": "Fiber cut incident", "description": "A digger cut an unmarked fiber route during foundation works.", "lesson": "Mark every fiber route on the civil drawings before digging.", "recommendation": "Require a route-marking photo before any digging starts.", "applied_to": "Civil works"},
     {"lesson_date": "2026-01-05", "title": "Submit the power request with the handover pack", "category": "Procurement", "source": "Power connection delay", "description": "The power connection request went in after handover, adding two weeks.", "lesson": "Submit the connection request together with the handover pack.", "recommendation": "Add the connection request to the handover checklist.", "applied_to": "All new sites"}
   ]'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- Table `register_bulk_operations` (created by 10420, widened by 10421/10422; created here too when 10423 lands
-- first, so any merge order works): the `kind` check grows to include `template_apply`. One apply is one row.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.register_bulk_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bulk_action_id uuid NOT NULL UNIQUE,
  register_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paste_create', 'fill_down', 'fill_selection', 'cut', 'recompute', 'template_apply')),
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  rows_created integer NOT NULL DEFAULT 0 CHECK (rows_created >= 0),
  rows_rejected integer NOT NULL DEFAULT 0 CHECK (rows_rejected >= 0),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'partial', 'failed'))
);
ALTER TABLE public.register_bulk_operations OWNER TO pmis_definer;
REVOKE ALL ON TABLE public.register_bulk_operations FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE public.register_bulk_operations TO pmis_definer;
ALTER TABLE public.register_bulk_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.register_bulk_operations FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'register_bulk_operations' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.register_bulk_operations FOR SELECT USING (true);
  END IF;
END $$;

-- The bulk-operation row for one template apply, through the definer door
-- (the app role holds no direct grant on the table).
CREATE OR REPLACE FUNCTION pmo_tpl_record_bulk(p_bulk_action_id uuid, p_register text, p_actor uuid, p_created integer, p_rejected integer, p_status text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH ins AS (
    INSERT INTO public.register_bulk_operations (bulk_action_id, register_key, kind, actor_id, created_at, rows_created, rows_rejected, status)
    VALUES (p_bulk_action_id, p_register, 'template_apply', p_actor, now(), p_created, p_rejected, p_status)
    ON CONFLICT (bulk_action_id) DO NOTHING
    RETURNING jsonb_build_object('bulk_action_id', bulk_action_id) AS r)
  SELECT COALESCE((SELECT r FROM ins), '{}'::jsonb)
$$;
CREATE INDEX IF NOT EXISTS register_bulk_operations_register_idx ON public.register_bulk_operations (register_key, created_at DESC);

DO $$
DECLARE
  cname text;
  cdef text;
BEGIN
  -- The column CHECK is auto-named register_bulk_operations_kind_check by 10420, 10421, 10422 and this migration
  -- (a one-kind IN is stored as `kind = 'paste_create'`, so match on the name, not on the text of the check).
  SELECT conname, pg_get_constraintdef(oid) INTO cname, cdef
  FROM pg_constraint
  WHERE conrelid = 'public.register_bulk_operations'::regclass AND contype = 'c' AND conname = 'register_bulk_operations_kind_check';
  IF cname IS NOT NULL AND position('template_apply' IN cdef) = 0 THEN
    EXECUTE format('ALTER TABLE public.register_bulk_operations DROP CONSTRAINT %I', cname);
    ALTER TABLE public.register_bulk_operations ADD CONSTRAINT register_bulk_operations_kind_check CHECK (kind IN ('paste_create', 'fill_down', 'fill_selection', 'cut', 'recompute', 'template_apply'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and grants (0166 pattern)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_tpl_json(public.pmo_register_templates)', 'pmo_tpl_current_type()', 'pmo_tpl_list(text)', 'pmo_tpl_get(uuid)', 'pmo_tpl_check_rows(text,jsonb)', 'pmo_tpl_save(text,text,text,text,text[],jsonb,text)', 'pmo_tpl_update(uuid,integer,text,text,text,text[],jsonb,text)', 'pmo_tpl_set_default(uuid,text)', 'pmo_tpl_archive(uuid,text)', 'pmo_tpl_record_bulk(uuid,text,uuid,integer,integer,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_current_type() TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_list(text) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_get(uuid) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_save(text, text, text, text, text[], jsonb, text) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_update(uuid, integer, text, text, text, text[], jsonb, text) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_set_default(uuid, text) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_archive(uuid, text) TO pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_tpl_record_bulk(uuid, text, uuid, integer, integer, text) TO pmis_app';
END $$;

-- Data reset: templates are configuration and a bulk-operation row is the log of one apply; both are
-- kept, classified in data_reset_plan() and listed in docs/ops/data-reset.md.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_register_templates''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_register_templates'', ''register_bulk_operations''');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.pmo_register_templates, public.register_bulk_operations TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_register_templates_applied', 'workflow', NULL,
        jsonb_build_object('table', 'pmo_register_templates', 'seeds', jsonb_build_array('Standard risk starter', 'Standard lessons starter'),
                           'functions', jsonb_build_array('pmo_tpl_list', 'pmo_tpl_get', 'pmo_tpl_save', 'pmo_tpl_update', 'pmo_tpl_set_default', 'pmo_tpl_archive')),
        'PMO register templates: starter rows for the risk and lessons registers (migration 10423, contract 0.15.10423).');
