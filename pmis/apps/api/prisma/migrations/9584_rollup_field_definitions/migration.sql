-- 9584_rollup_field_definitions (features review C11, contract 0.15.9584): admin-defined rollup fields.
-- Mirror: apps/api/prisma/migrations/9584_rollup_field_definitions/migration.sql (kept byte-identical).
--
-- WHAT. An administrator defines a DERIVED field: a count of the tasks or snags of a site that match a filter in the shared
--   rule language (ADR 0009 section 7). The value is computed when it is read (GET /sites/{site_id}/rollup-fields) and is
--   never stored on the site: nothing to drift, nothing to backfill.
-- WHAT IT NEVER DOES (the reviewer's conditions). A rollup field is READ-ONLY: no endpoint writes its value. It is never a
--   field_definition, so it cannot become required, never enters a gate rule, and the milestone, gate and Project Status
--   weight calculations do not know it exists (they read task_instances and weights, untouched here).
-- Access: definitions are written only through admin_save_rollup_field (System Admin or an all-regions delegate of the
--   custom fields, as the custom-field door 0405; the API asks step-up; a reason; If-Match on update; audited
--   rollup_field_create / rollup_field_update). Nothing is deleted: is_active=false hides the field. The app roles read the
--   definitions and the values only through the definer functions below; the table itself is revoked in app_grants.sql.
-- Additive: one table, two functions, no permission, role or RLS change.

CREATE TABLE public.rollup_field_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  label_en text NOT NULL CHECK (length(btrim(label_en)) BETWEEN 1 AND 200),
  label_ar text,
  entity text NOT NULL DEFAULT 'site' CHECK (entity = 'site'),
  source text NOT NULL CHECK (source IN ('tasks', 'snags')),
  filter jsonb CHECK (filter IS NULL OR jsonb_typeof(filter) = 'object'),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  reason text NOT NULL,
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- RLS (559 pattern): the rows are reachable only through the definer doors below. FORCE applies the policy to the table owner too.
ALTER TABLE public.rollup_field_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rollup_field_definitions FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'rollup_field_definitions' AND policyname = 'rollup_field_definitions_door') THEN
    CREATE POLICY rollup_field_definitions_door ON public.rollup_field_definitions FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- one rollup field as the contract shows it
CREATE OR REPLACE FUNCTION public.rollup_field_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'id', r.id, 'code', r.code, 'label_en', r.label_en, 'label_ar', r.label_ar, 'entity', r.entity, 'source', r.source,
    'filter', r.filter, 'sort_order', r.sort_order, 'is_active', r.is_active, 'version', r.version))
  FROM public.rollup_field_definitions r WHERE r.id = p_id
$$;

-- the write door: create (p_id NULL) and update, same gate and rules as the custom-field door (0405)
CREATE OR REPLACE FUNCTION public.admin_save_rollup_field(p_id uuid, p_input jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  errs jsonb := '[]'::jsonb; k text; cur public.rollup_field_definitions%ROWTYPE; fid uuid; creating boolean := (p_id IS NULL);
  allowed text[] := ARRAY['label_en','label_ar','source','filter','sort_order','is_active'];
  create_only text[] := ARRAY['code'];
  before jsonb; after jsonb;
BEGIN
  IF NOT coalesce(public.site_master_col_can_admin(), false) THEN
    RAISE EXCEPTION 'rollup fields: System Admin or a delegate of the custom fields for all regions only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_input IS NULL OR jsonb_typeof(p_input) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_input) LOOP
    IF k = ANY(allowed) OR (creating AND k = ANY(create_only)) THEN CONTINUE; END IF;
    errs := errs || public.reg_err_item('/' || k, CASE WHEN k = ANY(create_only) THEN 'immutable' ELSE 'unknown_key' END,
                                        CASE WHEN k = ANY(create_only) THEN 'Cannot be changed after the field is created.' ELSE 'Unknown key.' END);
  END LOOP;

  IF NOT creating THEN
    SELECT * INTO cur FROM public.rollup_field_definitions WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'rollup field not found' USING ERRCODE = 'no_data_found'; END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  ELSE
    IF jsonb_typeof(p_input -> 'code') <> 'string' OR (p_input ->> 'code') !~ '^[a-z][a-z0-9_]{1,40}$' THEN
      errs := errs || public.reg_err_item('/code', 'invalid', 'Lower case letters, digits and underscores, starting with a letter (2 to 41 characters).');
    ELSIF EXISTS (SELECT 1 FROM public.rollup_field_definitions r WHERE r.code = p_input ->> 'code') THEN
      errs := errs || public.reg_err_item('/code', 'duplicate', 'A rollup field with this code exists (deactivate it instead).');
    END IF;
    IF NOT (p_input ? 'label_en') THEN errs := errs || public.reg_err_item('/label_en', 'required', 'Required.'); END IF;
    IF NOT (p_input ? 'source') THEN errs := errs || public.reg_err_item('/source', 'required', 'Required.'); END IF;
  END IF;

  IF p_input ? 'label_en' AND (jsonb_typeof(p_input -> 'label_en') <> 'string' OR btrim(p_input ->> 'label_en') = '' OR length(p_input ->> 'label_en') > 200) THEN errs := errs || public.reg_err_item('/label_en', 'invalid', 'Text of 1 to 200 characters.'); END IF;
  IF p_input ? 'label_ar' AND jsonb_typeof(p_input -> 'label_ar') NOT IN ('string', 'null') THEN errs := errs || public.reg_err_item('/label_ar', 'invalid', 'Text or null.'); END IF;
  IF p_input ? 'source' AND (jsonb_typeof(p_input -> 'source') <> 'string' OR (p_input ->> 'source') NOT IN ('tasks', 'snags')) THEN errs := errs || public.reg_err_item('/source', 'invalid', 'tasks or snags.'); END IF;
  IF p_input ? 'source' AND NOT creating THEN errs := errs || public.reg_err_item('/source', 'immutable', 'The source of a rollup field never changes.'); END IF;
  IF p_input ? 'filter' AND jsonb_typeof(p_input -> 'filter') NOT IN ('object', 'null') THEN errs := errs || public.reg_err_item('/filter', 'invalid', 'A rule object or null (ADR 0009 section 7).'); END IF;
  IF p_input ? 'sort_order' AND (jsonb_typeof(p_input -> 'sort_order') <> 'number' OR (p_input ->> 'sort_order') !~ '^-?[0-9]{1,6}$') THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number.'); END IF;
  IF p_input ? 'is_active' AND jsonb_typeof(p_input -> 'is_active') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_active', 'invalid', 'true or false.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF creating THEN
    INSERT INTO public.rollup_field_definitions (code, label_en, label_ar, source, filter, sort_order, is_active, reason, changed_by)
    VALUES (p_input ->> 'code', btrim(p_input ->> 'label_en'), p_input ->> 'label_ar', p_input ->> 'source',
            NULLIF(p_input -> 'filter', 'null'::jsonb), coalesce((p_input ->> 'sort_order')::int, 0),
            coalesce((p_input ->> 'is_active')::boolean, true), btrim(p_reason), public.app_actor())
    RETURNING id INTO fid;
    before := NULL;
  ELSE
    fid := cur.id;
    before := public.rollup_field_json(fid);
    UPDATE public.rollup_field_definitions r SET
      label_en = CASE WHEN p_input ? 'label_en' THEN btrim(p_input ->> 'label_en') ELSE r.label_en END,
      label_ar = CASE WHEN p_input ? 'label_ar' THEN p_input ->> 'label_ar' ELSE r.label_ar END,
      filter = CASE WHEN p_input ? 'filter' THEN NULLIF(p_input -> 'filter', 'null'::jsonb) ELSE r.filter END,
      sort_order = CASE WHEN p_input ? 'sort_order' THEN (p_input ->> 'sort_order')::int ELSE r.sort_order END,
      is_active = CASE WHEN p_input ? 'is_active' THEN (p_input ->> 'is_active')::boolean ELSE r.is_active END,
      version = r.version + 1, reason = btrim(p_reason), changed_by = public.app_actor(), changed_at = now()
    WHERE r.id = fid;
  END IF;

  after := public.rollup_field_json(fid);
  PERFORM public.log_audit_write(CASE WHEN creating THEN 'rollup_field_create' ELSE 'rollup_field_update' END, 'rollup_field', fid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

-- the definitions as the contract lists them (active only for a non-admin caller)
CREATE OR REPLACE FUNCTION public.rollup_fields_json(p_admin boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(public.rollup_field_json(r.id) ORDER BY r.sort_order, r.code), '[]'::jsonb)
  FROM public.rollup_field_definitions r WHERE p_admin OR r.is_active
$$;

-- the computed values for one site: the rows of the source that the filter (ADR 0009 section 7) matches. The rule reads the
-- task or the snag and the site; it is evaluated by the API (evalRule), never here - this returns the candidate rows.
CREATE OR REPLACE FUNCTION public.rollup_source_rows(p_site uuid, p_source text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_source
    WHEN 'tasks' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('task', jsonb_build_object('code', td.code, 'state', t.state, 'is_milestone_task', td.is_milestone_task), 'site', to_jsonb(s)))
                                FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id JOIN public.sites s ON s.id = t.site_id
                                WHERE t.site_id = p_site), '[]'::jsonb)
    WHEN 'snags' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('snag', jsonb_build_object('status', g.status, 'scope', g.scope), 'site', to_jsonb(s)))
                                FROM public.snags g JOIN public.sites s ON s.id = g.site_id
                                WHERE g.site_id = p_site), '[]'::jsonb)
    ELSE '[]'::jsonb END
$$;

GRANT SELECT, INSERT, UPDATE ON public.rollup_field_definitions TO pmis_definer;
GRANT SELECT ON public.task_instances, public.task_definitions, public.sites, public.snags TO pmis_definer;
GRANT SELECT, UPDATE ON public.rollup_field_definitions TO pmis_reset_owner;

-- Ownership and grants (0166 pattern): the app reaches the definitions and the rows only through these functions
DO $$
BEGIN
  ALTER FUNCTION public.admin_save_rollup_field(uuid, jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION public.rollup_field_json(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.rollup_fields_json(boolean) OWNER TO pmis_definer;
  ALTER FUNCTION public.rollup_source_rows(uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.admin_save_rollup_field(uuid, jsonb, text, integer), public.rollup_field_json(uuid), public.rollup_fields_json(boolean), public.rollup_source_rows(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.admin_save_rollup_field(uuid, jsonb, text, integer), public.rollup_field_json(uuid), public.rollup_fields_json(boolean), public.rollup_source_rows(uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_save_rollup_field(uuid, jsonb, text, integer), public.rollup_field_json(uuid), public.rollup_fields_json(boolean), public.rollup_source_rows(uuid, text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_save_rollup_field(uuid, jsonb, text, integer), public.rollup_field_json(uuid), public.rollup_fields_json(boolean), public.rollup_source_rows(uuid, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): configuration, KEPT with field_definitions. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''rollup_field_definitions''' IN def) = 0 THEN
    IF position('''field_definitions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''field_definitions''', '''field_definitions'', ''rollup_field_definitions''');
  END IF;
  EXECUTE def;
END $$;
