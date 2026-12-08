-- 1180 (spec: docs/plans/specs/k8-company-custom-factors.md): custom company score factors read from existing records (K8, on top of K5 0820).
-- Mirror: db/sql/1180_company_score_custom.sql (kept byte-identical). Additive: one new table, two new functions. No existing table, permission, role, grant or default changes.
--   company_score_custom  one row: the list of custom factors (code, labels EN/AR, measure from a closed list, good and bad limits, weight, company types, on/off), ETag version, audited changes.
-- A factor never holds a formula or a query: the measure is one of ten fixed names the engine already computes from the SLA tasks, snags, inspections, orders and issues.
-- The weights of the custom factors (together at most 50) are taken from the built-in factors in proportion; the built-in weights of K5 still add up to 100. Nothing is deleted: switch a factor off.
-- The table is never granted to the app role: it is read and written only through the functions below (definer).

CREATE TABLE company_score_custom (
  id         integer PRIMARY KEY CHECK (id = 1),
  factors    jsonb NOT NULL DEFAULT '[]'::jsonb,
  version    integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO company_score_custom (id) VALUES (1);

GRANT SELECT, INSERT, UPDATE ON company_score_custom TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON company_score_custom FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION company_score_custom_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('factors', c.factors, 'version', c.version, 'updated_at', c.updated_at,
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL))
  FROM public.company_score_custom c WHERE c.id = 1
$$;

CREATE OR REPLACE FUNCTION admin_set_company_score_custom(p_factors jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e jsonb; i int := 0; total int := 0; seen text[] := ARRAY[]::text[]; cur public.company_score_custom%ROWTYPE; t text;
  builtin text[] := ARRAY['schedule', 'quality', 'snags', 'delays', 'cost_of_delay', 'completed_work', 'compliance', 'responsiveness'];
  measures text[] := ARRAY['snags_overdue_pct', 'snags_returned_pct', 'quality_fail_pct', 'orders_open_pct', 'tasks_late_pct', 'late_days', 'issue_delay_days',
                           'sites_started_in_time_pct', 'avg_days_access_to_start', 'avg_days_assigned_to_access'];
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_factors IS NULL OR jsonb_typeof(p_factors) <> 'array' OR jsonb_array_length(p_factors) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors', 'invalid', 'A list of at most 20 factors.')));
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_factors) LOOP
    i := i + 1;
    IF jsonb_typeof(e) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i, 'invalid', 'An object.'))); END IF;
    IF coalesce(e ->> 'code', '') !~ '^[a-z][a-z0-9_]{1,30}$' OR (e ->> 'code') = ANY (builtin) OR (e ->> 'code') = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i || '/code', 'invalid', 'A new lower case code, not one of the built-in factors.')));
    END IF;
    seen := seen || (e ->> 'code');
    IF NOT (coalesce(e ->> 'measure', '') = ANY (measures)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i || '/measure', 'unknown_measure', 'A measure of the list.')));
    END IF;
    IF char_length(btrim(coalesce(e ->> 'label_en', ''))) NOT BETWEEN 1 AND 80 OR char_length(btrim(coalesce(e ->> 'label_ar', ''))) NOT BETWEEN 1 AND 80 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i || '/label_en', 'invalid', 'A label in English and in Arabic.')));
    END IF;
    IF jsonb_typeof(e -> 'good') IS DISTINCT FROM 'number' OR jsonb_typeof(e -> 'bad') IS DISTINCT FROM 'number' OR (e ->> 'good')::numeric = (e ->> 'bad')::numeric THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i || '/good', 'invalid', 'Two different numbers: the good limit scores 100, the bad limit 0.')));
    END IF;
    IF jsonb_typeof(e -> 'weight') IS DISTINCT FROM 'number' OR (e ->> 'weight') !~ '^[0-9]{1,2}$' OR (e ->> 'weight')::int NOT BETWEEN 1 AND 50 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i || '/weight', 'out_of_range', 'A whole number from 1 to 50.')));
    END IF;
    IF jsonb_typeof(e -> 'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(e -> 'party_types') IS DISTINCT FROM 'array' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i, 'invalid', 'enabled (true or false) and party_types (a list).')));
    END IF;
    FOR t IN SELECT jsonb_array_elements_text(e -> 'party_types') LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_enum en JOIN pg_type ty ON ty.oid = en.enumtypid WHERE ty.typname = 'ExternalPartyType' AND en.enumlabel = t) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors/' || i || '/party_types', 'unknown_type', 'A company type that exists.')));
      END IF;
    END LOOP;
    IF (e ->> 'enabled')::boolean THEN total := total + (e ->> 'weight')::int; END IF;
  END LOOP;
  IF total > 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/factors', 'weights_over_50', 'The custom factors that are on weigh at most 50 together.')));
  END IF;
  SELECT * INTO cur FROM public.company_score_custom WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The custom factors changed: reload them.')); END IF;
  UPDATE public.company_score_custom SET factors = p_factors, version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = 1;
  PERFORM public.log_audit_write('company_score_custom', 'company_score', 'custom', jsonb_build_object('factors', cur.factors), jsonb_build_object('factors', p_factors), btrim(p_reason));
  RETURN public.company_score_custom_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['company_score_custom_json()', 'admin_set_company_score_custom(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_score_custom_json(), admin_set_company_score_custom(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the custom factor list is score settings (KEEP, with the company score settings of 878). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''company_score_custom''' IN def) = 0 THEN
    IF position('''company_score_config''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor company_score_config was not found'; END IF;
    def := replace(def, '''company_score_config''', '''company_score_config'', ''company_score_custom''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.company_score_custom TO pmis_reset_owner;
