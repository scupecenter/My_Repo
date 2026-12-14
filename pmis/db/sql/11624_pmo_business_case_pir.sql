-- 11624_pmo_business_case_pir: business case, benefits leakage causes and
-- post-implementation review register + settings (P1 point 24; rules in
-- pmo-benefits/business-case.rules.ts over the benefits register of 9628).
-- Mirror: prisma/migrations/11624_pmo_business_case_pir/migration.sql (byte-identical).
-- RESET. Register rows are records; the setting is configuration (KEEP).

CREATE TABLE IF NOT EXISTS public.pmo_business_cases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid,
  title_en        text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar        text CHECK (title_ar IS NULL OR char_length(title_ar) BETWEEN 1 AND 200),
  options         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
  recommended_key text,
  risks           jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(risks) = 'array'),
  rationale       text NOT NULL DEFAULT '',
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  go_live_date    date,
  pir_closed_at   date,
  pir_lessons     text,
  pir_verdict     text CHECK (pir_verdict IN ('realised', 'partially_realised', 'not_realised')),
  created_by      uuid REFERENCES public.users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (pir_closed_at IS NULL OR (pir_lessons IS NOT NULL AND char_length(btrim(pir_lessons)) > 0 AND pir_verdict IS NOT NULL))
);

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.business_case',
  '{"enabled":false,"pir_due_days_after_go_live":90,"leakage_warn_pct":20,"require_options":true,"require_do_nothing_option":true}'::jsonb,
  'Business case, benefits leakage and PIR (migration 11624). Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Row security (RLS coverage gate): deny-all to the app roles; only the
-- definer owner may reach the register.
DO $$
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_business_cases ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_business_cases FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_business_cases_definer ON public.pmo_business_cases';
  EXECUTE 'CREATE POLICY pmo_business_cases_definer ON public.pmo_business_cases FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  EXECUTE 'ALTER TABLE public.pmo_business_cases OWNER TO pmis_definer';
END $$;

-- projects is created by a later-sorting migration (2640), so the project
-- foreign key is added only where the table already exists; on a fresh
-- database the column stays a plain uuid until a later carrier binds it.
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'pmo_business_cases_project_id_fk') THEN
    ALTER TABLE public.pmo_business_cases ADD CONSTRAINT pmo_business_cases_project_id_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
END $$;

-- Data reset coverage (0152): business cases and PIR records are operational records, deleted with
-- the sites part (docs/ops/data-reset.md already lists pmo_business_cases as DELETE).
-- data_reset_plan() and data_reset_core are patched in place, once, and raise
-- when their anchor is gone (the 9669 pattern).
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_business_cases''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_business_cases'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('pmo_business_cases' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''pmo_business_cases'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.pmo_business_cases TO pmis_reset_owner;

-- ---------------------------------------------------------------------------
-- Completion (2026-12-14, P1 points 15 + 24): the register becomes a working
-- surface. Stored guarded settings pmo.business_case (off by default, admin
-- save with reason/If-Match/audit, never taken from a request body) now also
-- carry the value-economics rates; definer doors list/read/save/decide one
-- unified business case per investment (options incl. do-nothing, risks,
-- recommendation, benefit lines with leakage causes, PIR clock and closure),
-- with completeness enforced in the database on submit/approve, the approver
-- never the creator, and an audit row for every write. Economics (ROI, NPV,
-- IRR, payback, cost of delay) are computed by the one rules module
-- pmo-benefits/business-case.rules.ts from these stored settings; leakage
-- also reads the real benefits register (9628) target/realized totals.
-- No new table.
ALTER TABLE public.pmo_business_cases
  ADD COLUMN IF NOT EXISTS sustainability_metrics jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(sustainability_metrics) = 'array'),
  ADD COLUMN IF NOT EXISTS ethics_review jsonb
    CHECK (ethics_review IS NULL OR jsonb_typeof(ethics_review) = 'object'),
  ADD COLUMN IF NOT EXISTS benefit_lines jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(benefit_lines) = 'array'),
  ADD COLUMN IF NOT EXISTS portfolio_code text
    CHECK (portfolio_code IS NULL OR portfolio_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.users (id),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.users (id),
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

UPDATE public.settings
SET value = '{"discount_rate_pct":8,"hurdle_rate_pct":10,"cost_of_delay_months":6,"require_economics_clear_hurdle":false}'::jsonb || value,
    description = 'Business case, value economics, benefits leakage and PIR (migration 11624). Off by default.'
WHERE key = 'pmo.business_case';

CREATE OR REPLACE FUNCTION pmo_business_case_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.business_case';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce(v #>> '{enabled}' = 'true', false),
    'pir_due_days_after_go_live', coalesce((v ->> 'pir_due_days_after_go_live')::int, 90),
    'leakage_warn_pct', coalesce((v ->> 'leakage_warn_pct')::numeric, 20),
    'require_options', coalesce(v #>> '{require_options}' <> 'false', true),
    'require_do_nothing_option', coalesce(v #>> '{require_do_nothing_option}' <> 'false', true),
    'discount_rate_pct', coalesce((v ->> 'discount_rate_pct')::numeric, 8),
    'hurdle_rate_pct', coalesce((v ->> 'hurdle_rate_pct')::numeric, 10),
    'cost_of_delay_months', coalesce((v ->> 'cost_of_delay_months')::int, 6),
    'require_economics_clear_hurdle', coalesce(v #>> '{require_economics_clear_hurdle}' = 'true', false),
    'require_sustainability', coalesce(v #>> '{require_sustainability}' = 'true', false),
    'require_ethics_review', coalesce(v #>> '{require_ethics_review}' = 'true', false),
    'labels', jsonb_build_object('en', 'Business case and post-implementation review',
                                 'ar', 'دراسة الجدوى ومراجعة ما بعد التنفيذ'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('pmo.business_case'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_pmo_business_case_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; pre integer; k text; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('', 'invalid', 'The body must be an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'pir_due_days_after_go_live', 'leakage_warn_pct', 'require_options',
                 'require_do_nothing_option', 'discount_rate_pct', 'hurdle_rate_pct',
                 'cost_of_delay_months', 'require_economics_clear_hurdle',
                 'require_sustainability', 'require_ethics_review',
                 'require_feasibility', 'require_funding', 'change_materiality_pct',
                 'require_charter_mandate', 'require_assumptions',
                 'sensitivity_pct', 'benefit_review_cadence_months',
                 'require_code_of_conduct', 'require_declarations',
                 'require_supplier_criteria', 'require_esg_classification',
                 'declaration_cadence_months', 'declaration_overdue_grace_days',
                 'declaration_min_rate_pct', 'supplier_min_coverage_pct',
                 'conflict_escalation_days', 'esg_review_cadence_months',
                 'code_of_conduct_version', 'ethics_notify_channels',
                 'require_esg_categories', 'conflict_escalation_severities') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field is not a business-case setting.');
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['enabled', 'require_options', 'require_do_nothing_option', 'require_economics_clear_hurdle'] LOOP
    IF NOT (p_body ? k) OR jsonb_typeof(p_body -> k) <> 'boolean' THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'On or off.');
    END IF;
  END LOOP;
  IF NOT (p_body ? 'pir_due_days_after_go_live') OR jsonb_typeof(p_body -> 'pir_due_days_after_go_live') <> 'number'
     OR (p_body ->> 'pir_due_days_after_go_live')::numeric <> floor((p_body ->> 'pir_due_days_after_go_live')::numeric)
     OR (p_body ->> 'pir_due_days_after_go_live')::int NOT BETWEEN 1 AND 1095 THEN
    errs := errs || public.reg_err_item('/pir_due_days_after_go_live', 'invalid', 'Whole days, 1 to 1095.');
  END IF;
  IF NOT (p_body ? 'cost_of_delay_months') OR jsonb_typeof(p_body -> 'cost_of_delay_months') <> 'number'
     OR (p_body ->> 'cost_of_delay_months')::numeric <> floor((p_body ->> 'cost_of_delay_months')::numeric)
     OR (p_body ->> 'cost_of_delay_months')::int NOT BETWEEN 0 AND 60 THEN
    errs := errs || public.reg_err_item('/cost_of_delay_months', 'invalid', 'Whole months, 0 to 60.');
  END IF;
  FOREACH k IN ARRAY ARRAY['leakage_warn_pct', 'discount_rate_pct', 'hurdle_rate_pct'] LOOP
    IF NOT (p_body ? k) OR jsonb_typeof(p_body -> k) <> 'number'
       OR (p_body ->> k)::numeric NOT BETWEEN 0 AND 100 THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'A percent, 0 to 100.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  pre := public.settings_etag('pmo.business_case');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.business_case',
          '{"enabled":false,"pir_due_days_after_go_live":90,"leakage_warn_pct":20,"require_options":true,"require_do_nothing_option":true,"discount_rate_pct":8,"hurdle_rate_pct":10,"cost_of_delay_months":6,"require_economics_clear_hurdle":false}'::jsonb,
          'Business case, value economics, benefits leakage and PIR (migration 11624). Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.business_case' FOR UPDATE;
  cur := public.pmo_business_case_settings_json();
  IF p_version IS NOT NULL AND p_version <> pre THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur - 'labels' - 'updated_at' - 'updated_by' - 'version' - 'can_edit') = p_body THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changed.'));
  END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'pmo.business_case';
  res := public.pmo_business_case_settings_json();
  PERFORM public.log_audit_write('pmo_business_case_settings_update', 'setting', 'pmo.business_case',
    cur - 'labels' - 'version' - 'can_edit', res - 'labels' - 'version' - 'can_edit', btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'id', r.id, 'project_id', r.project_id, 'portfolio_code', r.portfolio_code,
    'title_en', r.title_en, 'title_ar', r.title_ar, 'options', r.options,
    'recommended_key', r.recommended_key, 'risks', r.risks, 'rationale', r.rationale,
    'benefit_lines', r.benefit_lines, 'sustainability_metrics', r.sustainability_metrics,
    'ethics_review', r.ethics_review, 'status', r.status,
    'go_live_date', r.go_live_date, 'pir_closed_at', r.pir_closed_at,
    'pir_lessons', r.pir_lessons, 'pir_verdict', r.pir_verdict,
    'created_by', r.created_by, 'created_at', r.created_at,
    'updated_by', r.updated_by, 'updated_at', r.updated_at,
    'approved_by', r.approved_by, 'approved_at', r.approved_at, 'version', r.version);
END $$;

-- Completeness from the stored settings: options, do-nothing, recommendation,
-- risks and rationale. Returns named errors, empty when complete.
CREATE OR REPLACE FUNCTION pmo_business_case_errors(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE; cfg jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  cfg := public.pmo_business_case_settings_json();
  IF (cfg ->> 'require_options')::boolean AND jsonb_array_length(r.options) < 2 THEN
    errs := errs || '"options_required"'::jsonb; END IF;
  IF (cfg ->> 'require_do_nothing_option')::boolean AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(r.options) o WHERE o ->> 'is_do_nothing' = 'true') THEN
    errs := errs || '"do_nothing_option_required"'::jsonb; END IF;
  IF r.recommended_key IS NULL OR btrim(r.recommended_key) = '' THEN
    errs := errs || '"recommendation_required"'::jsonb;
  ELSIF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r.options) o WHERE o ->> 'key' = r.recommended_key) THEN
    errs := errs || '"recommendation_not_an_option"'::jsonb; END IF;
  IF jsonb_array_length(r.risks) < 1 THEN errs := errs || '"risks_required"'::jsonb; END IF;
  IF char_length(btrim(r.rationale)) < 10 THEN errs := errs || '"rationale_required"'::jsonb; END IF;
  -- Sustainability/ethics gate (same verdict as business-case.rules.ts):
  -- no number without unit, source and decision; a blocked or uncleared
  -- required ethics review stops submit/approve.
  IF (cfg ->> 'require_sustainability')::boolean AND jsonb_array_length(r.sustainability_metrics) < 1 THEN
    errs := errs || '"sustainability_required"'::jsonb; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.sustainability_metrics) m
             WHERE jsonb_typeof(m -> 'value') = 'number'
               AND (coalesce(btrim(m ->> 'unit'), '') = ''
                    OR char_length(btrim(coalesce(m ->> 'source', ''))) < 3
                    OR char_length(btrim(coalesce(m ->> 'decision', ''))) < 3)) THEN
    errs := errs || '"sustainability_source_decision_required"'::jsonb; END IF;
  IF coalesce(r.ethics_review ->> 'status', '') = 'blocked' THEN
    errs := errs || '"ethics_blocked"'::jsonb; END IF;
  IF (cfg ->> 'require_ethics_review')::boolean
     AND coalesce(r.ethics_review ->> 'status', 'not_started') NOT IN ('cleared', 'blocked') THEN
    errs := errs || '"ethics_review_not_cleared"'::jsonb; END IF;
  IF coalesce(r.ethics_review ->> 'status', '') = 'cleared'
     AND (coalesce((r.ethics_review ->> 'conflicts_declared')::boolean, false) = false
          OR coalesce(btrim(r.ethics_review ->> 'reviewer_id'), '') = ''
          OR char_length(btrim(coalesce(r.ethics_review ->> 'decision', ''))) < 3) THEN
    errs := errs || '"ethics_clearance_incomplete"'::jsonb; END IF;
  RETURN errs;
END $$;

CREATE OR REPLACE FUNCTION pmo_business_cases_list(p_status text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('draft', 'submitted', 'approved', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/status', 'invalid', 'draft, submitted, approved or rejected.')));
  END IF;
  SELECT coalesce(jsonb_agg(s ORDER BY s ->> 'updated_at' DESC), '[]'::jsonb) INTO items
  FROM (SELECT public.pmo_business_case_snapshot(id) AS s FROM public.pmo_business_cases
        WHERE p_status IS NULL OR status = p_status
        ORDER BY updated_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)) q;
  RETURN jsonb_build_object(
    'enabled', (public.pmo_business_case_settings_json() ->> 'enabled')::boolean,
    'settings', public.pmo_business_case_settings_json(), 'items', items);
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  s := public.pmo_business_case_snapshot(p_id);
  IF s IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN s || jsonb_build_object('errors', public.pmo_business_case_errors(p_id),
                                 'settings', public.pmo_business_case_settings_json());
END $$;

-- Real benefits-register leakage: planned (target) against realized, per
-- portfolio code, from the one benefits register (9628). Cause attribution
-- lives on the business case benefit lines; the register names no cause.
CREATE OR REPLACE FUNCTION pmo_benefits_leakage_register() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb; cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.pmo_business_case_settings_json();
  SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'portfolio_code'), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object(
      'portfolio_code', coalesce(nullif(btrim(data ->> 'portfolio_code'), ''), ''),
      'benefits', count(*),
      'total_planned', round(coalesce(sum(CASE WHEN data ->> 'target_value' ~ '^-?[0-9]+(\.[0-9]+)?$'
        THEN (data ->> 'target_value')::numeric ELSE 0 END), 0), 2),
      'total_realised', round(coalesce(sum(CASE WHEN data ->> 'realized_value' ~ '^-?[0-9]+(\.[0-9]+)?$'
        THEN (data ->> 'realized_value')::numeric ELSE 0 END), 0), 2)) AS x
    FROM public.register_records
    WHERE register_key = 'benefits_realization' AND is_current AND state <> 'voided'
    GROUP BY coalesce(nullif(btrim(data ->> 'portfolio_code'), ''), '')) q;
  RETURN jsonb_build_object('enabled', (cfg ->> 'enabled')::boolean,
    'leakage_warn_pct', (cfg ->> 'leakage_warn_pct')::numeric, 'portfolios', items);
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_save(p_id uuid, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE; before jsonb; k text; errs jsonb := '[]'::jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.pmo_business_case_settings_json() ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Business case is off in settings.'));
  END IF;
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('', 'invalid', 'The body must be an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('project_id', 'portfolio_code', 'title_en', 'title_ar', 'options', 'recommended_key',
                 'risks', 'rationale', 'benefit_lines', 'go_live_date',
                 'sustainability_metrics', 'ethics_review') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field is not part of a business case.');
    END IF;
  END LOOP;
  IF jsonb_typeof(coalesce(p_body -> 'options', '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_body -> 'options', '[]'::jsonb)) > 12 THEN
    errs := errs || public.reg_err_item('/options', 'invalid', 'At most 12 options.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'options', '[]'::jsonb)) o
             WHERE coalesce(btrim(o ->> 'key'), '') = ''
                OR jsonb_typeof(o -> 'cost') IS DISTINCT FROM 'number'
                OR jsonb_typeof(o -> 'benefit') IS DISTINCT FROM 'number'
                OR (o ->> 'cost')::numeric < 0 OR (o ->> 'benefit')::numeric < 0) THEN
    errs := errs || public.reg_err_item('/options', 'invalid', 'Every option has a key and non-negative cost and benefit.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'options', '[]'::jsonb)) o,
                    jsonb_array_elements(coalesce(o -> 'cash_flows', '[]'::jsonb)) f
             WHERE jsonb_typeof(f -> 'year_offset') IS DISTINCT FROM 'number'
                OR (f ->> 'year_offset')::numeric NOT BETWEEN 0 AND 30
                OR jsonb_typeof(f -> 'cost') IS DISTINCT FROM 'number'
                OR jsonb_typeof(f -> 'benefit') IS DISTINCT FROM 'number') THEN
    errs := errs || public.reg_err_item('/options', 'invalid', 'Cash flows carry year_offset 0 to 30, cost and benefit.');
  END IF;
  IF jsonb_typeof(coalesce(p_body -> 'benefit_lines', '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_body -> 'benefit_lines', '[]'::jsonb)) > 100 THEN
    errs := errs || public.reg_err_item('/benefit_lines', 'invalid', 'At most 100 benefit lines.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'benefit_lines', '[]'::jsonb)) l
             WHERE coalesce(btrim(l ->> 'key'), '') = ''
                OR jsonb_typeof(l -> 'planned') IS DISTINCT FROM 'number'
                OR jsonb_typeof(l -> 'realised') IS DISTINCT FROM 'number'
                OR coalesce(l ->> 'cause', 'other') NOT IN ('delay', 'scope_cut', 'adoption', 'measurement', 'other')) THEN
    errs := errs || public.reg_err_item('/benefit_lines', 'invalid', 'Every line has a key, planned, realised and a named cause.');
  END IF;
  IF jsonb_typeof(coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb)) > 50 THEN
    errs := errs || public.reg_err_item('/sustainability_metrics', 'invalid', 'At most 50 sustainability metrics.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb)) m
             WHERE coalesce(btrim(m ->> 'key'), '') = ''
                OR (jsonb_typeof(m -> 'value') = 'number'
                    AND (coalesce(btrim(m ->> 'unit'), '') = ''
                         OR char_length(btrim(coalesce(m ->> 'source', ''))) < 3
                         OR char_length(btrim(coalesce(m ->> 'decision', ''))) < 3))) THEN
    errs := errs || public.reg_err_item('/sustainability_metrics', 'invalid',
      'A sustainability number needs its unit, source and the decision it informs.');
  END IF;
  IF p_body ? 'ethics_review' AND p_body -> 'ethics_review' <> 'null'::jsonb
     AND coalesce(p_body -> 'ethics_review' ->> 'status', '') NOT IN ('not_started', 'in_review', 'cleared', 'blocked') THEN
    errs := errs || public.reg_err_item('/ethics_review', 'invalid', 'not_started, in_review, cleared or blocked.');
  END IF;
  IF coalesce(p_body -> 'ethics_review' ->> 'status', '') = 'cleared'
     AND (coalesce((p_body -> 'ethics_review' ->> 'conflicts_declared')::boolean, false) = false
          OR coalesce(btrim(p_body -> 'ethics_review' ->> 'reviewer_id'), '') = ''
          OR char_length(btrim(coalesce(p_body -> 'ethics_review' ->> 'decision', ''))) < 3) THEN
    errs := errs || public.reg_err_item('/ethics_review', 'invalid',
      'A cleared ethics review needs conflicts declared, a reviewer and a decision.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_business_cases
      (project_id, portfolio_code, title_en, title_ar, options, recommended_key, risks, rationale,
       benefit_lines, go_live_date, sustainability_metrics, ethics_review, created_by, updated_by)
    VALUES (nullif(p_body ->> 'project_id', '')::uuid, nullif(btrim(p_body ->> 'portfolio_code'), ''),
      btrim(p_body ->> 'title_en'), nullif(btrim(p_body ->> 'title_ar'), ''),
      coalesce(p_body -> 'options', '[]'::jsonb), nullif(btrim(p_body ->> 'recommended_key'), ''),
      coalesce(p_body -> 'risks', '[]'::jsonb), coalesce(p_body ->> 'rationale', ''),
      coalesce(p_body -> 'benefit_lines', '[]'::jsonb), nullif(p_body ->> 'go_live_date', '')::date,
      coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb),
      CASE WHEN p_body -> 'ethics_review' = 'null'::jsonb THEN NULL ELSE p_body -> 'ethics_review' END,
      public.app_actor(), public.app_actor())
    RETURNING id INTO nid;
    PERFORM public.log_audit_write('pmo_business_case_create', 'pmo_business_case', nid::text,
      NULL, public.pmo_business_case_snapshot(nid), btrim(p_reason));
    RETURN public.pmo_business_case_get(nid);
  END IF;
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF r.status NOT IN ('draft', 'rejected') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft or rejected business case is edited.'));
  END IF;
  before := public.pmo_business_case_snapshot(r.id);
  UPDATE public.pmo_business_cases SET
    project_id = CASE WHEN p_body ? 'project_id' THEN nullif(p_body ->> 'project_id', '')::uuid ELSE project_id END,
    portfolio_code = CASE WHEN p_body ? 'portfolio_code' THEN nullif(btrim(p_body ->> 'portfolio_code'), '') ELSE portfolio_code END,
    title_en = CASE WHEN p_body ? 'title_en' THEN btrim(p_body ->> 'title_en') ELSE title_en END,
    title_ar = CASE WHEN p_body ? 'title_ar' THEN nullif(btrim(p_body ->> 'title_ar'), '') ELSE title_ar END,
    options = CASE WHEN p_body ? 'options' THEN p_body -> 'options' ELSE options END,
    recommended_key = CASE WHEN p_body ? 'recommended_key' THEN nullif(btrim(p_body ->> 'recommended_key'), '') ELSE recommended_key END,
    risks = CASE WHEN p_body ? 'risks' THEN p_body -> 'risks' ELSE risks END,
    rationale = CASE WHEN p_body ? 'rationale' THEN p_body ->> 'rationale' ELSE rationale END,
    benefit_lines = CASE WHEN p_body ? 'benefit_lines' THEN p_body -> 'benefit_lines' ELSE benefit_lines END,
    go_live_date = CASE WHEN p_body ? 'go_live_date' THEN nullif(p_body ->> 'go_live_date', '')::date ELSE go_live_date END,
    sustainability_metrics = CASE WHEN p_body ? 'sustainability_metrics' THEN p_body -> 'sustainability_metrics' ELSE sustainability_metrics END,
    ethics_review = CASE WHEN p_body ? 'ethics_review'
      THEN CASE WHEN p_body -> 'ethics_review' = 'null'::jsonb THEN NULL ELSE p_body -> 'ethics_review' END
      ELSE ethics_review END,
    status = 'draft', version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE id = r.id;
  PERFORM public.log_audit_write('pmo_business_case_update', 'pmo_business_case', r.id::text,
    before, public.pmo_business_case_snapshot(r.id), btrim(p_reason));
  RETURN public.pmo_business_case_get(r.id);
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_decide(p_id uuid, p_action text, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE; before jsonb; errs jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.pmo_business_case_settings_json() ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Business case is off in settings.'));
  END IF;
  IF p_action NOT IN ('submit', 'approve', 'reject', 'pir_close') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/action', 'invalid', 'submit, approve, reject or pir_close.')));
  END IF;
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.pmo_business_case_snapshot(r.id);
  IF p_action = 'submit' THEN
    IF r.status NOT IN ('draft', 'rejected') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft is submitted.')); END IF;
    errs := public.pmo_business_case_errors(r.id);
    IF jsonb_array_length(errs) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
    UPDATE public.pmo_business_cases SET status = 'submitted', version = version + 1,
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  ELSIF p_action = 'approve' THEN
    IF r.status <> 'submitted' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted case is approved.')); END IF;
    IF r.created_by = public.app_actor() THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The approver is not the creator.')); END IF;
    errs := public.pmo_business_case_errors(r.id);
    IF jsonb_array_length(errs) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
    UPDATE public.pmo_business_cases SET status = 'approved', approved_by = public.app_actor(),
      approved_at = clock_timestamp(),
      go_live_date = coalesce(nullif(p_body ->> 'go_live_date', '')::date, go_live_date),
      version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  ELSIF p_action = 'reject' THEN
    IF r.status <> 'submitted' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted case is rejected.')); END IF;
    UPDATE public.pmo_business_cases SET status = 'rejected', version = version + 1,
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  ELSE  -- pir_close
    IF r.status <> 'approved' OR r.pir_closed_at IS NOT NULL THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved case with an open PIR closes its PIR.')); END IF;
    IF coalesce(r.go_live_date, nullif(p_body ->> 'go_live_date', '')::date) IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/go_live_date', 'required', 'The PIR clock needs the go-live date.'))); END IF;
    IF char_length(btrim(coalesce(p_body ->> 'pir_lessons', ''))) < 3
       OR coalesce(p_body ->> 'pir_verdict', '') NOT IN ('realised', 'partially_realised', 'not_realised') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/pir_lessons', 'required', 'PIR closure needs lessons and a benefits verdict.'))); END IF;
    UPDATE public.pmo_business_cases SET
      go_live_date = coalesce(go_live_date, nullif(p_body ->> 'go_live_date', '')::date),
      pir_closed_at = coalesce(nullif(p_body ->> 'pir_closed_at', '')::date, current_date),
      pir_lessons = btrim(p_body ->> 'pir_lessons'), pir_verdict = p_body ->> 'pir_verdict',
      version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  END IF;
  PERFORM public.log_audit_write('pmo_business_case_' || p_action, 'pmo_business_case', r.id::text,
    before, public.pmo_business_case_snapshot(r.id), btrim(p_reason));
  RETURN public.pmo_business_case_get(r.id);
END $$;

DROP TRIGGER IF EXISTS b_settings_pmo_bc ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_bc_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_bc_delete ON settings;
CREATE TRIGGER b_settings_pmo_bc BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.business_case') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_bc_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.business_case' OR NEW.key = 'pmo.business_case') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_bc_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.business_case') EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY[
             'pmo_business_case_settings_json', 'admin_set_pmo_business_case_settings',
             'pmo_business_case_snapshot', 'pmo_business_case_errors', 'pmo_business_cases_list',
             'pmo_business_case_get', 'pmo_benefits_leakage_register',
             'pmo_business_case_save', 'pmo_business_case_decide'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Initiation completion (2026-12-14): feasibility/options, assumptions and
-- funding on the one business case; benefit measures keep planned as the
-- expected value; approval freezes an approved baseline and later change
-- goes through a change request with impact assessment and, when material,
-- gate reaffirmation. The demand/intake copy in the path carrier stays a
-- consumer (requested/funding amount only) and stores no copy of these
-- fields. Sustainability targets are owned, dated and evidenced.
ALTER TABLE public.pmo_business_cases
  ADD COLUMN IF NOT EXISTS assumptions jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(assumptions) = 'array'),
  ADD COLUMN IF NOT EXISTS funding jsonb
    CHECK (funding IS NULL OR jsonb_typeof(funding) = 'object'),
  ADD COLUMN IF NOT EXISTS feasibility jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(feasibility) = 'array'),
  ADD COLUMN IF NOT EXISTS approved_baseline jsonb
    CHECK (approved_baseline IS NULL OR jsonb_typeof(approved_baseline) = 'object'),
  ADD COLUMN IF NOT EXISTS change_requests jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(change_requests) = 'array'),
  ADD COLUMN IF NOT EXISTS initiation jsonb
    CHECK (initiation IS NULL OR jsonb_typeof(initiation) = 'object');

CREATE OR REPLACE FUNCTION pmo_business_case_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.business_case';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce(v #>> '{enabled}' = 'true', false),
    'pir_due_days_after_go_live', coalesce((v ->> 'pir_due_days_after_go_live')::int, 90),
    'leakage_warn_pct', coalesce((v ->> 'leakage_warn_pct')::numeric, 20),
    'require_options', coalesce(v #>> '{require_options}' <> 'false', true),
    'require_do_nothing_option', coalesce(v #>> '{require_do_nothing_option}' <> 'false', true),
    'discount_rate_pct', coalesce((v ->> 'discount_rate_pct')::numeric, 8),
    'hurdle_rate_pct', coalesce((v ->> 'hurdle_rate_pct')::numeric, 10),
    'cost_of_delay_months', coalesce((v ->> 'cost_of_delay_months')::int, 6),
    'require_economics_clear_hurdle', coalesce(v #>> '{require_economics_clear_hurdle}' = 'true', false),
    'require_sustainability', coalesce(v #>> '{require_sustainability}' = 'true', false),
    'require_ethics_review', coalesce(v #>> '{require_ethics_review}' = 'true', false),
    'require_feasibility', coalesce(v #>> '{require_feasibility}' = 'true', false),
    'require_funding', coalesce(v #>> '{require_funding}' = 'true', false),
    'change_materiality_pct', coalesce((v ->> 'change_materiality_pct')::numeric, 10),
    'require_charter_mandate', coalesce(v #>> '{require_charter_mandate}' = 'true', false),
    'require_assumptions', coalesce(v #>> '{require_assumptions}' = 'true', false),
    'sensitivity_pct', coalesce((v ->> 'sensitivity_pct')::numeric, 20),
    'benefit_review_cadence_months', coalesce((v ->> 'benefit_review_cadence_months')::int, 3),
    'require_code_of_conduct', coalesce(v #>> '{require_code_of_conduct}' = 'true', false),
    'require_declarations', coalesce(v #>> '{require_declarations}' = 'true', false),
    'require_supplier_criteria', coalesce(v #>> '{require_supplier_criteria}' = 'true', false),
    'require_esg_classification', coalesce(v #>> '{require_esg_classification}' = 'true', false),
    'declaration_cadence_months', coalesce((v ->> 'declaration_cadence_months')::int, 12),
    'declaration_overdue_grace_days', coalesce((v ->> 'declaration_overdue_grace_days')::int, 0),
    'declaration_min_rate_pct', coalesce((v ->> 'declaration_min_rate_pct')::numeric, 100),
    'supplier_min_coverage_pct', coalesce((v ->> 'supplier_min_coverage_pct')::numeric, 100),
    'conflict_escalation_days', coalesce((v ->> 'conflict_escalation_days')::int, 5),
    'esg_review_cadence_months', coalesce((v ->> 'esg_review_cadence_months')::int, 3),
    'code_of_conduct_version', coalesce(v ->> 'code_of_conduct_version', ''),
    'ethics_notify_channels', coalesce(v -> 'ethics_notify_channels', '["in_app"]'::jsonb),
    'require_esg_categories', coalesce(v -> 'require_esg_categories', '[]'::jsonb),
    'conflict_escalation_severities',
      coalesce(v -> 'conflict_escalation_severities', '["high","critical"]'::jsonb),
    'labels', jsonb_build_object('en', 'Business case and post-implementation review',
                                 'ar', 'دراسة الجدوى ومراجعة ما بعد التنفيذ'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('pmo.business_case'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'id', r.id, 'project_id', r.project_id, 'portfolio_code', r.portfolio_code,
    'title_en', r.title_en, 'title_ar', r.title_ar, 'options', r.options,
    'recommended_key', r.recommended_key, 'risks', r.risks, 'rationale', r.rationale,
    'benefit_lines', r.benefit_lines, 'assumptions', r.assumptions, 'funding', r.funding,
    'feasibility', r.feasibility, 'approved_baseline', r.approved_baseline,
    'change_requests', r.change_requests, 'sustainability_metrics', r.sustainability_metrics,
    'ethics_review', r.ethics_review, 'initiation', r.initiation, 'status', r.status,
    'go_live_date', r.go_live_date, 'pir_closed_at', r.pir_closed_at,
    'pir_lessons', r.pir_lessons, 'pir_verdict', r.pir_verdict,
    'created_by', r.created_by, 'created_at', r.created_at,
    'updated_by', r.updated_by, 'updated_at', r.updated_at,
    'approved_by', r.approved_by, 'approved_at', r.approved_at, 'version', r.version);
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_errors(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE; cfg jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  cfg := public.pmo_business_case_settings_json();
  IF (cfg ->> 'require_options')::boolean AND jsonb_array_length(r.options) < 2 THEN
    errs := errs || '"options_required"'::jsonb; END IF;
  IF (cfg ->> 'require_do_nothing_option')::boolean AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(r.options) o WHERE o ->> 'is_do_nothing' = 'true') THEN
    errs := errs || '"do_nothing_option_required"'::jsonb; END IF;
  IF r.recommended_key IS NULL OR btrim(r.recommended_key) = '' THEN
    errs := errs || '"recommendation_required"'::jsonb;
  ELSIF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r.options) o WHERE o ->> 'key' = r.recommended_key) THEN
    errs := errs || '"recommendation_not_an_option"'::jsonb; END IF;
  IF jsonb_array_length(r.risks) < 1 THEN errs := errs || '"risks_required"'::jsonb; END IF;
  IF char_length(btrim(r.rationale)) < 10 THEN errs := errs || '"rationale_required"'::jsonb; END IF;
  -- Sustainability/ethics gate (same verdict as business-case.rules.ts):
  -- no number without unit, source and decision; a blocked or uncleared
  -- required ethics review stops submit/approve.
  IF (cfg ->> 'require_sustainability')::boolean AND jsonb_array_length(r.sustainability_metrics) < 1 THEN
    errs := errs || '"sustainability_required"'::jsonb; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.sustainability_metrics) m
             WHERE jsonb_typeof(m -> 'value') = 'number'
               AND (coalesce(btrim(m ->> 'unit'), '') = ''
                    OR char_length(btrim(coalesce(m ->> 'source', ''))) < 3
                    OR char_length(btrim(coalesce(m ->> 'decision', ''))) < 3)) THEN
    errs := errs || '"sustainability_source_decision_required"'::jsonb; END IF;
  IF coalesce(r.ethics_review ->> 'status', '') = 'blocked' THEN
    errs := errs || '"ethics_blocked"'::jsonb; END IF;
  IF (cfg ->> 'require_ethics_review')::boolean
     AND coalesce(r.ethics_review ->> 'status', 'not_started') NOT IN ('cleared', 'blocked') THEN
    errs := errs || '"ethics_review_not_cleared"'::jsonb; END IF;
  IF coalesce(r.ethics_review ->> 'status', '') = 'cleared'
     AND (coalesce((r.ethics_review ->> 'conflicts_declared')::boolean, false) = false
          OR coalesce(btrim(r.ethics_review ->> 'reviewer_id'), '') = ''
          OR char_length(btrim(coalesce(r.ethics_review ->> 'decision', ''))) < 3) THEN
    errs := errs || '"ethics_clearance_incomplete"'::jsonb; END IF;
  -- PMI-08 register gate (same verdict as ethicsRegisterErrors): versioned
  -- code, periodic declarations not overdue, no undeclared conflict, and
  -- defined supplier criteria with coverage at the configured threshold.
  IF (cfg ->> 'require_code_of_conduct')::boolean
     AND (coalesce(r.ethics_review #>> '{code_of_conduct,version}', '') = ''
          OR coalesce(r.ethics_review #>> '{code_of_conduct,owner_id}', '') = ''
          OR coalesce(r.ethics_review #>> '{code_of_conduct,effective_date}', '') = ''
          OR char_length(btrim(coalesce(r.ethics_review #>> '{code_of_conduct,document_ref}', ''))) < 3) THEN
    errs := errs || '"code_of_conduct_required"'::jsonb; END IF;
  IF (cfg ->> 'require_declarations')::boolean
     AND jsonb_array_length(coalesce(r.ethics_review -> 'declarations', '[]'::jsonb)) < 1 THEN
    errs := errs || '"declarations_required"'::jsonb; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'declarations', '[]'::jsonb)) d
              WHERE (CASE WHEN d ->> 'declared_at' IS NOT NULL
                          THEN coalesce(nullif(d ->> 'next_due_date', '')::date,
                                (d ->> 'declared_at')::date
                                  + make_interval(months => coalesce((cfg ->> 'declaration_cadence_months')::int, 12)))
                          ELSE nullif(d ->> 'due_date', '')::date END)::date
                    + coalesce((cfg ->> 'declaration_overdue_grace_days')::int, 0) < current_date) THEN
    errs := errs || '"declarations_overdue"'::jsonb; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'conflicts', '[]'::jsonb)) c
              WHERE coalesce(c ->> 'status', 'open') IN ('open', 'escalated')
                AND (coalesce((c ->> 'declared')::boolean, false) = false
                     OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'declarations', '[]'::jsonb)) d
                                 WHERE d ->> 'person_id' = c ->> 'person_id'
                                   AND d ->> 'conflict_status' = 'none'))) THEN
    errs := errs || '"conflict_undeclared_escalation_required"'::jsonb; END IF;
  IF (cfg ->> 'require_declarations')::boolean AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'declarations', '[]'::jsonb)) d
        WHERE d ->> 'declared_at' IS NOT NULL
          AND char_length(btrim(coalesce(d ->> 'evidence_ref', ''))) < 3) THEN
    errs := errs || '"declaration_evidence_required"'::jsonb; END IF;
  IF (cfg ->> 'require_declarations')::boolean
     AND jsonb_array_length(coalesce(r.ethics_review -> 'declarations', '[]'::jsonb)) > 0
     AND (SELECT 100.0 * count(*) FILTER (WHERE d ->> 'declared_at' IS NOT NULL
                    AND char_length(btrim(coalesce(d ->> 'evidence_ref', ''))) >= 3)
                 / jsonb_array_length(r.ethics_review -> 'declarations')
            FROM jsonb_array_elements(r.ethics_review -> 'declarations') d)
         < coalesce((cfg ->> 'declaration_min_rate_pct')::numeric, 100) THEN
    errs := errs || '"declaration_rate_below_threshold"'::jsonb; END IF;
  -- Open conflicts at a configured severity, undeclared, or inside the
  -- escalation window must be escalated (owner + time), not left open.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'conflicts', '[]'::jsonb)) c
              WHERE coalesce(c ->> 'status', 'open') = 'open'
                AND (coalesce(c ->> 'severity', '') IN
                       (SELECT jsonb_array_elements_text(
                          coalesce(cfg -> 'conflict_escalation_severities',
                                   '["high","critical"]'::jsonb)))
                     OR coalesce((c ->> 'declared')::boolean, false) = false
                     OR (nullif(c ->> 'due_date', '')::date IS NOT NULL
                         AND nullif(c ->> 'due_date', '')::date
                               - coalesce((cfg ->> 'conflict_escalation_days')::int, 5)
                             <= current_date))) THEN
    errs := errs || '"conflict_escalation_due"'::jsonb; END IF;
  IF (cfg ->> 'require_supplier_criteria')::boolean
     AND jsonb_array_length(coalesce(r.ethics_review -> 'supplier_criteria', '[]'::jsonb)) < 1 THEN
    errs := errs || '"supplier_criteria_required"'::jsonb; END IF;
  IF (cfg ->> 'require_supplier_criteria')::boolean
     AND jsonb_array_length(coalesce(r.ethics_review -> 'supplier_criteria', '[]'::jsonb)) > 0
     AND jsonb_array_length(coalesce(r.ethics_review -> 'supplier_assessments', '[]'::jsonb)) < 1 THEN
    errs := errs || '"supplier_assessments_required"'::jsonb; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'supplier_assessments', '[]'::jsonb)) a
              WHERE a ->> 'verdict' = 'fail'
                AND (nullif(a ->> 'valid_until', '')::date IS NULL
                     OR nullif(a ->> 'valid_until', '')::date >= current_date)) THEN
    errs := errs || '"supplier_assessment_failed"'::jsonb; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'supplier_assessments', '[]'::jsonb)) a
              JOIN jsonb_array_elements(coalesce(r.ethics_review -> 'supplier_criteria', '[]'::jsonb)) c
                ON c ->> 'key' = a ->> 'criterion_key'
              WHERE a ->> 'verdict' = 'pass'
                AND jsonb_typeof(c -> 'threshold') = 'number'
                AND jsonb_typeof(a -> 'score') = 'number'
                AND (a ->> 'score')::numeric < (c ->> 'threshold')::numeric) THEN
    errs := errs || '"supplier_assessment_below_threshold"'::jsonb; END IF;
  IF (cfg ->> 'require_supplier_criteria')::boolean AND EXISTS (
       WITH suppliers AS (
         SELECT DISTINCT a ->> 'supplier_id' AS sid
           FROM jsonb_array_elements(coalesce(r.ethics_review -> 'supplier_assessments', '[]'::jsonb)) a),
       full_sup AS (
         SELECT sid FROM suppliers sup
          WHERE NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'supplier_criteria', '[]'::jsonb)) c
             WHERE coalesce((c ->> 'required')::boolean, true)
               AND NOT EXISTS (
                 SELECT 1 FROM jsonb_array_elements(coalesce(r.ethics_review -> 'supplier_assessments', '[]'::jsonb)) a3
                  WHERE a3 ->> 'supplier_id' = sup.sid
                    AND a3 ->> 'criterion_key' = c ->> 'key'
                    AND coalesce(a3 ->> 'verdict', '') <> 'not_assessed'
                    AND (nullif(a3 ->> 'valid_until', '')::date IS NULL
                         OR nullif(a3 ->> 'valid_until', '')::date >= current_date))))
       SELECT 1 WHERE (SELECT count(*) FROM suppliers) > 0
         AND 100.0 * (SELECT count(*) FROM full_sup) / (SELECT count(*) FROM suppliers)
             < coalesce((cfg ->> 'supplier_min_coverage_pct')::numeric, 100)) THEN
    errs := errs || '"supplier_coverage_below_threshold"'::jsonb; END IF;
  IF (cfg ->> 'require_esg_classification')::boolean
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.sustainability_metrics) m
                  WHERE jsonb_typeof(m -> 'value') = 'number'
                    AND (coalesce(m ->> 'category', '') = ''
                         OR coalesce(m ->> 'lifecycle_stage', '') = ''
                         OR coalesce(m ->> 'impact_direction', '') = ''
                         OR char_length(btrim(coalesce(m ->> 'measurement_method', ''))) < 3
                         OR coalesce(btrim(m ->> 'period'), '') = ''
                         OR (m ->> 'category' = 'environmental'
                             AND char_length(btrim(coalesce(m ->> 'factor_ref', ''))) < 3))) THEN
    errs := errs || '"sustainability_classification_incomplete"'::jsonb; END IF;
  IF (cfg ->> 'require_esg_classification')::boolean
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.sustainability_metrics) m
                  WHERE jsonb_typeof(m -> 'value') = 'number'
                    AND coalesce(btrim(m ->> 'review_date'), '') = '') THEN
    errs := errs || '"sustainability_review_required"'::jsonb; END IF;
  IF (cfg ->> 'require_esg_classification')::boolean
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.sustainability_metrics) m
                  WHERE nullif(m ->> 'review_date', '')::date < current_date
                    AND coalesce(m ->> 'status', '') <> 'achieved') THEN
    errs := errs || '"sustainability_review_overdue"'::jsonb; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(
               coalesce(cfg -> 'require_esg_categories', '[]'::jsonb)) cat
              WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r.sustainability_metrics) m
                                 WHERE m ->> 'category' = cat
                                   AND jsonb_typeof(m -> 'value') = 'number')) THEN
    errs := errs || '"sustainability_category_required"'::jsonb; END IF;
  -- Initiation completion: feasibility, funding, benefit measures and
  -- owned/dated/evidenced sustainability targets (same verdict as rules).
  IF (cfg ->> 'require_funding')::boolean THEN
    IF r.funding IS NULL OR char_length(btrim(coalesce(r.funding ->> 'source', ''))) < 3
       OR jsonb_typeof(r.funding -> 'amount') IS DISTINCT FROM 'number'
       OR (r.funding ->> 'amount')::numeric <= 0
       OR coalesce(r.funding ->> 'currency', '') !~ '^[A-Z]{3}$' THEN
      errs := errs || '"funding_required"'::jsonb;
    ELSIF coalesce((r.funding ->> 'secured')::boolean, false) = false THEN
      errs := errs || '"funding_not_secured"'::jsonb;
    ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(r.options) o
                  WHERE o ->> 'key' = r.recommended_key
                    AND (r.funding ->> 'amount')::numeric < (o ->> 'cost')::numeric) THEN
      errs := errs || '"funding_below_recommended_cost"'::jsonb;
    END IF;
  END IF;
  IF (cfg ->> 'require_feasibility')::boolean THEN
    IF EXISTS (SELECT 1 FROM unnest(ARRAY['technical','commercial','financial','operational','legal','environmental','schedule']) d
               WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r.feasibility) f
                                 WHERE f ->> 'dimension' = d
                                   AND f ->> 'verdict' IN ('feasible','feasible_with_conditions')
                                   AND char_length(btrim(coalesce(f ->> 'evidence', ''))) >= 3
                                   AND (f ->> 'verdict' <> 'feasible_with_conditions'
                                        OR char_length(btrim(coalesce(f ->> 'conditions', ''))) >= 3))) THEN
      errs := errs || '"feasibility_incomplete"'::jsonb;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.assumptions) a
             WHERE coalesce(a ->> 'status', 'open') = 'invalidated') THEN
    errs := errs || '"assumption_invalidated"'::jsonb;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.sustainability_metrics) m
             WHERE jsonb_typeof(m -> 'target') = 'number'
               AND (coalesce(btrim(m ->> 'owner_id'), '') = ''
                    OR coalesce(btrim(m ->> 'target_date'), '') = ''
                    OR char_length(btrim(coalesce(m ->> 'evidence_ref', ''))) < 3)) THEN
    errs := errs || '"sustainability_target_incomplete"'::jsonb;
  END IF;
  -- INIT-02 Charter/Mandate + roles gate (decisions 317-320), same verdict
  -- as business-case.rules.ts initiationErrors: lead Sponsor signs, one
  -- Executive (board chair, case owner), Senior User, Senior Supplier, PM.
  IF (cfg ->> 'require_assumptions')::boolean THEN
    IF char_length(btrim(coalesce(r.initiation ->> 'problem_statement', ''))) < 10
       AND char_length(btrim(coalesce(r.initiation ->> 'opportunity', ''))) < 10 THEN
      errs := errs || '"problem_or_opportunity_required"'::jsonb; END IF;
    IF jsonb_array_length(coalesce(r.initiation -> 'assumptions', '[]'::jsonb)) < 1
       AND jsonb_array_length(r.assumptions) < 1 THEN
      errs := errs || '"assumptions_required"'::jsonb; END IF;
  END IF;
  IF jsonb_array_length(coalesce(r.initiation -> 'sponsors', '[]'::jsonb)) > 0 AND (
       SELECT count(*) FROM jsonb_array_elements(r.initiation -> 'sponsors') sp
       WHERE sp ->> 'lead' = 'true') <> 1 THEN
    errs := errs || '"sponsor_lead_required"'::jsonb; END IF;
  IF (cfg ->> 'require_charter_mandate')::boolean THEN
    IF jsonb_array_length(coalesce(r.initiation -> 'sponsors', '[]'::jsonb)) < 1 THEN
      errs := errs || '"sponsor_required"'::jsonb; END IF;
    IF r.initiation -> 'charter' IS NULL OR r.initiation -> 'charter' = 'null'::jsonb THEN
      errs := errs || '"charter_mandate_required"'::jsonb;
    ELSE
      IF char_length(btrim(coalesce(r.initiation #>> '{charter,purpose}', ''))) < 10 THEN
        errs := errs || '"charter_purpose_required"'::jsonb; END IF;
      IF char_length(btrim(coalesce(r.initiation #>> '{charter,mandate}', ''))) < 10 THEN
        errs := errs || '"mandate_required"'::jsonb; END IF;
      IF coalesce(r.initiation #>> '{charter,executive_id}', '') = '' THEN
        errs := errs || '"executive_required"'::jsonb; END IF;
      IF coalesce(r.initiation #>> '{charter,senior_user_id}', '') = '' THEN
        errs := errs || '"senior_user_required"'::jsonb; END IF;
      IF coalesce(r.initiation #>> '{charter,senior_supplier_id}', '') = '' THEN
        errs := errs || '"senior_supplier_required"'::jsonb; END IF;
      IF coalesce(r.initiation #>> '{charter,pm_id}', '') = '' THEN
        errs := errs || '"pm_required"'::jsonb; END IF;
      IF coalesce(r.initiation #>> '{charter,signed_by_sponsor}', 'false') <> 'true' THEN
        errs := errs || '"charter_not_signed_by_sponsor"'::jsonb; END IF;
      IF coalesce((r.initiation #>> '{charter,financial,budget_cap}')::numeric, 0) <= 0 THEN
        errs := errs || '"budget_cap_required"'::jsonb; END IF;
    END IF;
  END IF;
  RETURN errs;
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_save(p_id uuid, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE; before jsonb; k text; errs jsonb := '[]'::jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.pmo_business_case_settings_json() ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Business case is off in settings.'));
  END IF;
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('', 'invalid', 'The body must be an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('project_id', 'portfolio_code', 'title_en', 'title_ar', 'options', 'recommended_key',
                 'risks', 'rationale', 'benefit_lines', 'go_live_date',
                 'sustainability_metrics', 'ethics_review', 'assumptions', 'funding', 'feasibility',
                 'initiation') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field is not part of a business case.');
    END IF;
  END LOOP;
  IF jsonb_typeof(coalesce(p_body -> 'options', '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_body -> 'options', '[]'::jsonb)) > 12 THEN
    errs := errs || public.reg_err_item('/options', 'invalid', 'At most 12 options.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'options', '[]'::jsonb)) o
             WHERE coalesce(btrim(o ->> 'key'), '') = ''
                OR jsonb_typeof(o -> 'cost') IS DISTINCT FROM 'number'
                OR jsonb_typeof(o -> 'benefit') IS DISTINCT FROM 'number'
                OR (o ->> 'cost')::numeric < 0 OR (o ->> 'benefit')::numeric < 0) THEN
    errs := errs || public.reg_err_item('/options', 'invalid', 'Every option has a key and non-negative cost and benefit.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'options', '[]'::jsonb)) o,
                    jsonb_array_elements(coalesce(o -> 'cash_flows', '[]'::jsonb)) f
             WHERE jsonb_typeof(f -> 'year_offset') IS DISTINCT FROM 'number'
                OR (f ->> 'year_offset')::numeric NOT BETWEEN 0 AND 30
                OR jsonb_typeof(f -> 'cost') IS DISTINCT FROM 'number'
                OR jsonb_typeof(f -> 'benefit') IS DISTINCT FROM 'number') THEN
    errs := errs || public.reg_err_item('/options', 'invalid', 'Cash flows carry year_offset 0 to 30, cost and benefit.');
  END IF;
  IF jsonb_typeof(coalesce(p_body -> 'benefit_lines', '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_body -> 'benefit_lines', '[]'::jsonb)) > 100 THEN
    errs := errs || public.reg_err_item('/benefit_lines', 'invalid', 'At most 100 benefit lines.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'benefit_lines', '[]'::jsonb)) l
             WHERE coalesce(btrim(l ->> 'key'), '') = ''
                OR jsonb_typeof(l -> 'planned') IS DISTINCT FROM 'number'
                OR jsonb_typeof(l -> 'realised') IS DISTINCT FROM 'number'
                OR coalesce(l ->> 'cause', 'other') NOT IN ('delay', 'scope_cut', 'adoption', 'measurement', 'other')) THEN
    errs := errs || public.reg_err_item('/benefit_lines', 'invalid', 'Every line has a key, planned, realised and a named cause.');
  END IF;
  IF jsonb_typeof(coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb)) > 50 THEN
    errs := errs || public.reg_err_item('/sustainability_metrics', 'invalid', 'At most 50 sustainability metrics.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb)) m
             WHERE coalesce(btrim(m ->> 'key'), '') = ''
                OR (jsonb_typeof(m -> 'value') = 'number'
                    AND (coalesce(btrim(m ->> 'unit'), '') = ''
                         OR char_length(btrim(coalesce(m ->> 'source', ''))) < 3
                         OR char_length(btrim(coalesce(m ->> 'decision', ''))) < 3))) THEN
    errs := errs || public.reg_err_item('/sustainability_metrics', 'invalid',
      'A sustainability number needs its unit, source and the decision it informs.');
  END IF;
  IF p_body ? 'ethics_review' AND p_body -> 'ethics_review' <> 'null'::jsonb
     AND coalesce(p_body -> 'ethics_review' ->> 'status', '') NOT IN ('not_started', 'in_review', 'cleared', 'blocked') THEN
    errs := errs || public.reg_err_item('/ethics_review', 'invalid', 'not_started, in_review, cleared or blocked.');
  END IF;
  IF coalesce(p_body -> 'ethics_review' ->> 'status', '') = 'cleared'
     AND (coalesce((p_body -> 'ethics_review' ->> 'conflicts_declared')::boolean, false) = false
          OR coalesce(btrim(p_body -> 'ethics_review' ->> 'reviewer_id'), '') = ''
          OR char_length(btrim(coalesce(p_body -> 'ethics_review' ->> 'decision', ''))) < 3) THEN
    errs := errs || public.reg_err_item('/ethics_review', 'invalid',
      'A cleared ethics review needs conflicts declared, a reviewer and a decision.');
  END IF;
  IF p_body ? 'initiation' AND p_body -> 'initiation' <> 'null'::jsonb
     AND jsonb_typeof(p_body -> 'initiation') <> 'object' THEN
    errs := errs || public.reg_err_item('/initiation', 'invalid', 'The initiation package is an object.');
  END IF;
  -- Duplicate unification: one live case per project (else portfolio+title).
  IF EXISTS (SELECT 1 FROM public.pmo_business_cases o
             WHERE o.status <> 'rejected' AND (p_id IS NULL OR o.id <> p_id)
               AND ((nullif(p_body ->> 'project_id', '') IS NOT NULL
                     AND o.project_id = nullif(p_body ->> 'project_id', '')::uuid)
                    OR (nullif(p_body ->> 'project_id', '') IS NULL AND o.project_id IS NULL
                        AND coalesce(o.portfolio_code, '') = coalesce(nullif(btrim(p_body ->> 'portfolio_code'), ''), '')
                        AND lower(btrim(o.title_en)) = lower(btrim(coalesce(p_body ->> 'title_en', '')))))) THEN
    errs := errs || public.reg_err_item('/title_en', 'duplicate',
      'A live business case already exists for this project/investment; edit that case instead of creating a parallel one.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_business_cases
      (project_id, portfolio_code, title_en, title_ar, options, recommended_key, risks, rationale,
       benefit_lines, go_live_date, sustainability_metrics, ethics_review, assumptions, funding,
       feasibility, initiation, created_by, updated_by)
    VALUES (nullif(p_body ->> 'project_id', '')::uuid, nullif(btrim(p_body ->> 'portfolio_code'), ''),
      btrim(p_body ->> 'title_en'), nullif(btrim(p_body ->> 'title_ar'), ''),
      coalesce(p_body -> 'options', '[]'::jsonb), nullif(btrim(p_body ->> 'recommended_key'), ''),
      coalesce(p_body -> 'risks', '[]'::jsonb), coalesce(p_body ->> 'rationale', ''),
      coalesce(p_body -> 'benefit_lines', '[]'::jsonb), nullif(p_body ->> 'go_live_date', '')::date,
      coalesce(p_body -> 'sustainability_metrics', '[]'::jsonb),
      CASE WHEN p_body -> 'ethics_review' = 'null'::jsonb THEN NULL ELSE p_body -> 'ethics_review' END,
      coalesce(p_body -> 'assumptions', '[]'::jsonb),
      CASE WHEN p_body -> 'funding' = 'null'::jsonb THEN NULL ELSE p_body -> 'funding' END,
      coalesce(p_body -> 'feasibility', '[]'::jsonb),
      CASE WHEN p_body -> 'initiation' = 'null'::jsonb THEN NULL ELSE p_body -> 'initiation' END,
      public.app_actor(), public.app_actor())
    RETURNING id INTO nid;
    PERFORM public.log_audit_write('pmo_business_case_create', 'pmo_business_case', nid::text,
      NULL, public.pmo_business_case_snapshot(nid), btrim(p_reason));
    RETURN public.pmo_business_case_get(nid);
  END IF;
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF r.status NOT IN ('draft', 'rejected') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft or rejected business case is edited.'));
  END IF;
  before := public.pmo_business_case_snapshot(r.id);
  UPDATE public.pmo_business_cases SET
    project_id = CASE WHEN p_body ? 'project_id' THEN nullif(p_body ->> 'project_id', '')::uuid ELSE project_id END,
    portfolio_code = CASE WHEN p_body ? 'portfolio_code' THEN nullif(btrim(p_body ->> 'portfolio_code'), '') ELSE portfolio_code END,
    title_en = CASE WHEN p_body ? 'title_en' THEN btrim(p_body ->> 'title_en') ELSE title_en END,
    title_ar = CASE WHEN p_body ? 'title_ar' THEN nullif(btrim(p_body ->> 'title_ar'), '') ELSE title_ar END,
    options = CASE WHEN p_body ? 'options' THEN p_body -> 'options' ELSE options END,
    recommended_key = CASE WHEN p_body ? 'recommended_key' THEN nullif(btrim(p_body ->> 'recommended_key'), '') ELSE recommended_key END,
    risks = CASE WHEN p_body ? 'risks' THEN p_body -> 'risks' ELSE risks END,
    rationale = CASE WHEN p_body ? 'rationale' THEN p_body ->> 'rationale' ELSE rationale END,
    benefit_lines = CASE WHEN p_body ? 'benefit_lines' THEN p_body -> 'benefit_lines' ELSE benefit_lines END,
    go_live_date = CASE WHEN p_body ? 'go_live_date' THEN nullif(p_body ->> 'go_live_date', '')::date ELSE go_live_date END,
    sustainability_metrics = CASE WHEN p_body ? 'sustainability_metrics' THEN p_body -> 'sustainability_metrics' ELSE sustainability_metrics END,
    ethics_review = CASE WHEN p_body ? 'ethics_review'
      THEN CASE WHEN p_body -> 'ethics_review' = 'null'::jsonb THEN NULL ELSE p_body -> 'ethics_review' END
      ELSE ethics_review END,
    assumptions = CASE WHEN p_body ? 'assumptions' THEN p_body -> 'assumptions' ELSE assumptions END,
    funding = CASE WHEN p_body ? 'funding'
      THEN CASE WHEN p_body -> 'funding' = 'null'::jsonb THEN NULL ELSE p_body -> 'funding' END
      ELSE funding END,
    feasibility = CASE WHEN p_body ? 'feasibility' THEN p_body -> 'feasibility' ELSE feasibility END,
    initiation = CASE WHEN p_body ? 'initiation'
      THEN CASE WHEN p_body -> 'initiation' = 'null'::jsonb THEN NULL ELSE p_body -> 'initiation' END
      ELSE initiation END,
    status = 'draft', version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE id = r.id;
  PERFORM public.log_audit_write('pmo_business_case_update', 'pmo_business_case', r.id::text,
    before, public.pmo_business_case_snapshot(r.id), btrim(p_reason));
  RETURN public.pmo_business_case_get(r.id);
END $$;

CREATE OR REPLACE FUNCTION pmo_business_case_decide(p_id uuid, p_action text, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_business_cases%ROWTYPE; before jsonb; errs jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.pmo_business_case_settings_json() ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Business case is off in settings.'));
  END IF;
  IF p_action NOT IN ('submit', 'approve', 'reject', 'pir_close', 'change_request', 'gate_reaffirm') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/action', 'invalid', 'submit, approve, reject, pir_close, change_request or gate_reaffirm.')));
  END IF;
  SELECT * INTO r FROM public.pmo_business_cases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.pmo_business_case_snapshot(r.id);
  IF p_action = 'submit' THEN
    IF r.status NOT IN ('draft', 'rejected') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft is submitted.')); END IF;
    errs := public.pmo_business_case_errors(r.id);
    IF jsonb_array_length(errs) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
    UPDATE public.pmo_business_cases SET status = 'submitted', version = version + 1,
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  ELSIF p_action = 'approve' THEN
    IF r.status <> 'submitted' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted case is approved.')); END IF;
    IF r.created_by = public.app_actor() THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The approver is not the creator.')); END IF;
    -- Sponsor/Executive approval: when the initiation package names a lead
    -- Sponsor or an Executive, only one of them approves (still never the
    -- creator, and never the ethics reviewer who cleared the register).
    IF (EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.initiation -> 'sponsors', '[]'::jsonb)) sp
                 WHERE sp ->> 'lead' = 'true')
        OR coalesce(r.initiation #>> '{charter,executive_id}', '') <> '')
       AND public.app_actor()::text NOT IN (
         SELECT sp ->> 'user_id' FROM jsonb_array_elements(coalesce(r.initiation -> 'sponsors', '[]'::jsonb)) sp
          WHERE sp ->> 'lead' = 'true'
         UNION SELECT r.initiation #>> '{charter,executive_id}'
          WHERE coalesce(r.initiation #>> '{charter,executive_id}', '') <> '') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object(
        'detail', 'Only the lead Sponsor or the Executive approves this case.')); END IF;
    IF coalesce(r.ethics_review ->> 'reviewer_id', '') = public.app_actor()::text
       AND coalesce(r.ethics_review ->> 'status', '') = 'cleared' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object(
        'detail', 'The ethics reviewer does not approve the case they cleared.')); END IF;
    errs := public.pmo_business_case_errors(r.id);
    IF jsonb_array_length(errs) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
    UPDATE public.pmo_business_cases SET status = 'approved', approved_by = public.app_actor(),
      approved_at = clock_timestamp(),
      approved_baseline = jsonb_build_object('version', r.version + 1,
        'approved_by', public.app_actor(), 'approved_at', clock_timestamp(),
        'snapshot', public.pmo_business_case_snapshot(r.id)),
      go_live_date = coalesce(nullif(p_body ->> 'go_live_date', '')::date, go_live_date),
      version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  ELSIF p_action = 'reject' THEN
    IF r.status <> 'submitted' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted case is rejected.')); END IF;
    UPDATE public.pmo_business_cases SET status = 'rejected', version = version + 1,
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  ELSIF p_action = 'change_request' THEN
    -- Post-approval change: the approved baseline is preserved verbatim;
    -- the request (reference, reason, requester, impact, materiality and
    -- whether gate reaffirmation is required) is appended, never applied
    -- silently. Applying a material change needs gate_reaffirm first.
    IF r.status <> 'approved' OR r.approved_baseline IS NULL THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A change request needs an approved case with a frozen baseline.')); END IF;
    IF char_length(btrim(coalesce(p_body ->> 'reference', ''))) < 3
       OR jsonb_typeof(p_body -> 'impact') IS DISTINCT FROM 'object' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/reference', 'required', 'A change request needs a reference and an impact assessment.'))); END IF;
    UPDATE public.pmo_business_cases SET
      change_requests = change_requests || jsonb_build_array(jsonb_build_object(
        'reference', btrim(p_body ->> 'reference'), 'reason', btrim(p_reason),
        'requested_by', public.app_actor(), 'requested_at', clock_timestamp(),
        'impact', p_body -> 'impact',
        'material', coalesce((p_body ->> 'material')::boolean, false),
        'requires_gate_reaffirmation', coalesce((p_body ->> 'requires_gate_reaffirmation')::boolean, false),
        'baseline_version', (r.approved_baseline ->> 'version')::int,
        'status', 'open')),
      version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
    WHERE id = r.id;
  ELSIF p_action = 'gate_reaffirm' THEN
    IF r.status <> 'approved' OR r.approved_baseline IS NULL THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Gate reaffirmation needs an approved case.')); END IF;
    IF char_length(btrim(coalesce(p_body ->> 'gate', ''))) < 3
       OR coalesce(p_body ->> 'decision', '') NOT IN ('reaffirmed', 'rejected', 'deferred') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/gate', 'required', 'Gate reaffirmation needs a named gate and a decision.'))); END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.change_requests) c
               WHERE c ->> 'reference' = p_body ->> 'reference'
                 AND c ->> 'requested_by' = public.app_actor()::text) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The gate decider is not the change requester.')); END IF;
    UPDATE public.pmo_business_cases SET
      change_requests = (
        SELECT coalesce(jsonb_agg(
          CASE WHEN c ->> 'reference' = p_body ->> 'reference'
               THEN c || jsonb_build_object('gate', btrim(p_body ->> 'gate'),
                      'gate_decision', p_body ->> 'decision',
                      'gate_decided_by', public.app_actor(),
                      'gate_decided_at', clock_timestamp(),
                      'status', CASE WHEN p_body ->> 'decision' = 'reaffirmed' THEN 'reaffirmed' ELSE p_body ->> 'decision' END)
               ELSE c END), '[]'::jsonb)
        FROM jsonb_array_elements(change_requests) c),
      version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
    WHERE id = r.id;
  ELSE  -- pir_close
    IF r.status <> 'approved' OR r.pir_closed_at IS NOT NULL THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved case with an open PIR closes its PIR.')); END IF;
    IF coalesce(r.go_live_date, nullif(p_body ->> 'go_live_date', '')::date) IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/go_live_date', 'required', 'The PIR clock needs the go-live date.'))); END IF;
    IF char_length(btrim(coalesce(p_body ->> 'pir_lessons', ''))) < 3
       OR coalesce(p_body ->> 'pir_verdict', '') NOT IN ('realised', 'partially_realised', 'not_realised') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/pir_lessons', 'required', 'PIR closure needs lessons and a benefits verdict.'))); END IF;
    UPDATE public.pmo_business_cases SET
      go_live_date = coalesce(go_live_date, nullif(p_body ->> 'go_live_date', '')::date),
      pir_closed_at = coalesce(nullif(p_body ->> 'pir_closed_at', '')::date, current_date),
      pir_lessons = btrim(p_body ->> 'pir_lessons'), pir_verdict = p_body ->> 'pir_verdict',
      version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  END IF;
  PERFORM public.log_audit_write('pmo_business_case_' || p_action, 'pmo_business_case', r.id::text,
    before, public.pmo_business_case_snapshot(r.id), btrim(p_reason));
  RETURN public.pmo_business_case_get(r.id);
END $$;

-- AI draft (business case / plan / document): a proposal only. It names
-- its exact place, values, attributes, relations, owner, dates, evidence
-- and sources inside the authorised context, and carries the diff the
-- service computed. Review/approve/apply/undo are separate authorised
-- acts; the approver is never the creator; creation is idempotent on
-- (created_by, idempotency_key) with a content fingerprint; every write
-- is audited. Nothing is committed, sent or approved by the draft itself.
CREATE TABLE IF NOT EXISTS public.pmo_ai_drafts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            text NOT NULL CHECK (kind IN ('business_case', 'plan', 'document')),
  place           text NOT NULL CHECK (char_length(btrim(place)) >= 3),
  target_ref      text,
  values          jsonb NOT NULL CHECK (jsonb_typeof(values) = 'object'),
  attributes      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attributes) = 'object'),
  relations       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(relations) = 'array'),
  owner_id        uuid REFERENCES public.users (id),
  due_date        date,
  evidence        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence) = 'array'),
  sources         jsonb NOT NULL CHECK (jsonb_typeof(sources) = 'array'),
  context_refs    jsonb NOT NULL CHECK (jsonb_typeof(context_refs) = 'array'),
  diff            jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(diff) = 'array'),
  previous_values jsonb CHECK (previous_values IS NULL OR jsonb_typeof(previous_values) = 'object'),
  status          text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'applied', 'undone')),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) >= 8),
  fingerprint     text NOT NULL,
  created_by      uuid REFERENCES public.users (id),
  reviewed_by     uuid REFERENCES public.users (id),
  approved_by     uuid REFERENCES public.users (id),
  version         integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, idempotency_key)
);
DO $$
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_ai_drafts ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_ai_drafts FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_ai_drafts_definer ON public.pmo_ai_drafts';
  EXECUTE 'CREATE POLICY pmo_ai_drafts_definer ON public.pmo_ai_drafts FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  EXECUTE 'ALTER TABLE public.pmo_ai_drafts OWNER TO pmis_definer';
END $$;
GRANT SELECT, DELETE ON public.pmo_ai_drafts TO pmis_reset_owner;
DO $$
DECLARE def text; anchor text := '(''pmo_business_cases'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_ai_drafts''' IN def) = 0 AND position(anchor IN def) > 0 THEN
    def := replace(def, anchor, anchor || ', (''pmo_ai_drafts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 AND position('pmo_ai_drafts' IN def) = 0 THEN
      EXECUTE regexp_replace(def, marker, '''pmo_ai_drafts'', ' || marker);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION pmo_ai_draft_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_ai_drafts%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.pmo_ai_drafts WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'kind', r.kind, 'place', r.place,
    'target_ref', r.target_ref, 'values', r.values, 'attributes', r.attributes,
    'relations', r.relations, 'owner_id', r.owner_id, 'due_date', r.due_date,
    'evidence', r.evidence, 'sources', r.sources, 'context_refs', r.context_refs,
    'diff', r.diff, 'previous_values', r.previous_values, 'status', r.status,
    'idempotency_key', r.idempotency_key, 'fingerprint', r.fingerprint,
    'created_by', r.created_by, 'reviewed_by', r.reviewed_by,
    'approved_by', r.approved_by, 'version', r.version,
    'created_at', r.created_at, 'updated_at', r.updated_at);
END $$;

CREATE OR REPLACE FUNCTION pmo_ai_draft_create(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; existing public.pmo_ai_drafts%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO existing FROM public.pmo_ai_drafts
   WHERE created_by = public.app_actor()
     AND idempotency_key = p_body ->> 'idempotency_key';
  IF FOUND THEN
    IF existing.fingerprint <> p_body ->> 'fingerprint' THEN
      PERFORM public.wf_err('precondition_failed',
        jsonb_build_object('detail', 'Idempotency key already used for different content.'));
    END IF;
    RETURN public.pmo_ai_draft_snapshot(existing.id)
      || jsonb_build_object('idempotent_replay', true);
  END IF;
  INSERT INTO public.pmo_ai_drafts
    (kind, place, target_ref, values, attributes, relations, owner_id, due_date,
     evidence, sources, context_refs, diff, previous_values, idempotency_key,
     fingerprint, created_by)
  VALUES (p_body ->> 'kind', btrim(p_body ->> 'place'), nullif(p_body ->> 'target_ref', ''),
    p_body -> 'values', coalesce(p_body -> 'attributes', '{}'::jsonb),
    coalesce(p_body -> 'relations', '[]'::jsonb),
    nullif(p_body ->> 'owner_id', '')::uuid, nullif(p_body ->> 'due_date', '')::date,
    coalesce(p_body -> 'evidence', '[]'::jsonb), p_body -> 'sources',
    p_body -> 'context_refs', coalesce(p_body -> 'diff', '[]'::jsonb),
    CASE WHEN p_body -> 'previous_values' = 'null'::jsonb THEN NULL ELSE p_body -> 'previous_values' END,
    p_body ->> 'idempotency_key', p_body ->> 'fingerprint', public.app_actor())
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_ai_draft_create', 'pmo_ai_draft', nid::text,
    NULL, public.pmo_ai_draft_snapshot(nid), btrim(p_reason));
  RETURN public.pmo_ai_draft_snapshot(nid) || jsonb_build_object('idempotent_replay', false);
END $$;

CREATE OR REPLACE FUNCTION pmo_ai_drafts_list(p_status text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(s ORDER BY s ->> 'updated_at' DESC), '[]'::jsonb) INTO items
  FROM (SELECT public.pmo_ai_draft_snapshot(id) AS s FROM public.pmo_ai_drafts
        WHERE p_status IS NULL OR status = p_status
        ORDER BY updated_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)) q;
  RETURN jsonb_build_object('items', items);
END $$;

CREATE OR REPLACE FUNCTION pmo_ai_draft_decide(p_id uuid, p_action text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_ai_drafts%ROWTYPE; before jsonb; ns text;
  bc public.pmo_business_cases%ROWTYPE; prev jsonb; k text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.pmo_ai_drafts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.pmo_ai_draft_snapshot(r.id);
  ns := CASE p_action
    WHEN 'submit_review' THEN 'in_review'
    WHEN 'approve' THEN 'approved'
    WHEN 'reject' THEN 'rejected'
    WHEN 'apply' THEN 'applied'
    WHEN 'undo' THEN 'undone'
    ELSE NULL END;
  IF ns IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/action', 'invalid', 'submit_review, approve, reject, apply or undo.')));
  END IF;
  IF NOT ((r.status = 'draft' AND ns IN ('in_review', 'rejected'))
       OR (r.status = 'in_review' AND ns IN ('approved', 'rejected'))
       OR (r.status = 'approved' AND ns = 'applied')
       OR (r.status = 'applied' AND ns = 'undone')) THEN
    PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'AI draft transition ' || r.status || ' -> ' || ns || ' is not allowed.'));
  END IF;
  IF ns IN ('approved', 'applied') AND r.created_by = public.app_actor() THEN
    PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'The approver is not the creator.'));
  END IF;
  -- Apply/undo are real writes for a business-case draft that names its
  -- case (target_ref) and proposes allowlisted fields (the sustainability
  -- metrics and ethics register included): apply snapshots the actual
  -- current values server-side, writes the approved values (the ethics
  -- guard trigger judges them), and undo restores that snapshot. An
  -- approved case is never silently rewritten; it goes through the
  -- change-request/gate path instead.
  IF ns IN ('applied', 'undone') AND r.kind = 'business_case'
     AND nullif(r.target_ref, '') IS NOT NULL THEN
    SELECT * INTO bc FROM public.pmo_business_cases
     WHERE id = nullif(r.target_ref, '')::uuid FOR UPDATE;
    IF NOT FOUND THEN
      PERFORM public.wf_err('not_found', jsonb_build_object(
        'detail', 'The draft target business case does not exist.')); END IF;
    IF bc.status = 'approved' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object(
        'detail', 'An approved case changes through a change request, not an AI draft.')); END IF;
    FOREACH k IN ARRAY ARRAY['sustainability_metrics', 'ethics_review'] LOOP
      IF ns = 'applied' AND r.values ? k THEN
        prev := coalesce(prev, '{}'::jsonb) || jsonb_build_object(k,
          CASE k WHEN 'sustainability_metrics' THEN bc.sustainability_metrics
                 ELSE coalesce(bc.ethics_review, 'null'::jsonb) END);
      END IF;
    END LOOP;
    IF ns = 'applied' AND prev IS NOT NULL THEN
      UPDATE public.pmo_business_cases SET
        sustainability_metrics = CASE WHEN r.values ? 'sustainability_metrics'
          THEN r.values -> 'sustainability_metrics' ELSE sustainability_metrics END,
        ethics_review = CASE WHEN r.values ? 'ethics_review'
          THEN CASE WHEN r.values -> 'ethics_review' = 'null'::jsonb THEN NULL
                    ELSE r.values -> 'ethics_review' END
          ELSE ethics_review END,
        version = version + 1, updated_by = public.app_actor(),
        updated_at = clock_timestamp()
       WHERE id = bc.id;
      UPDATE public.pmo_ai_drafts SET previous_values = prev WHERE id = r.id;
      PERFORM public.log_audit_write('pmo_ai_draft_apply_case', 'pmo_business_case',
        bc.id::text, prev, r.values, btrim(p_reason));
    ELSIF ns = 'undone' AND r.previous_values IS NOT NULL THEN
      UPDATE public.pmo_business_cases SET
        sustainability_metrics = CASE WHEN r.previous_values ? 'sustainability_metrics'
          THEN r.previous_values -> 'sustainability_metrics' ELSE sustainability_metrics END,
        ethics_review = CASE WHEN r.previous_values ? 'ethics_review'
          THEN CASE WHEN r.previous_values -> 'ethics_review' = 'null'::jsonb THEN NULL
                    ELSE r.previous_values -> 'ethics_review' END
          ELSE ethics_review END,
        version = version + 1, updated_by = public.app_actor(),
        updated_at = clock_timestamp()
       WHERE id = bc.id;
      PERFORM public.log_audit_write('pmo_ai_draft_undo_case', 'pmo_business_case',
        bc.id::text, r.values, r.previous_values, btrim(p_reason));
    END IF;
  END IF;
  UPDATE public.pmo_ai_drafts SET status = ns,
    reviewed_by = CASE WHEN ns = 'in_review' THEN public.app_actor() ELSE reviewed_by END,
    approved_by = CASE WHEN ns = 'approved' THEN public.app_actor() ELSE approved_by END,
    version = version + 1, updated_at = clock_timestamp()
  WHERE id = r.id;
  PERFORM public.log_audit_write('pmo_ai_draft_' || p_action, 'pmo_ai_draft', r.id::text,
    before, public.pmo_ai_draft_snapshot(r.id), btrim(p_reason));
  RETURN public.pmo_ai_draft_snapshot(r.id);
END $$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY[
             'pmo_ai_draft_snapshot', 'pmo_ai_draft_create', 'pmo_ai_drafts_list', 'pmo_ai_draft_decide'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;


-- ---------------------------------------------------------------------------
-- PMI-08 completion: auditable code-of-conduct / declarations register,
-- conflict detection and escalation, defined supplier criteria assessed
-- against existing suppliers (external_parties), and classified
-- environmental/social metrics — all on the one business case, no parallel
-- engine and no second register. The guard trigger validates relations
-- (persons and suppliers must exist), code-version coherence, periodic
-- declaration due/overdue state, undeclared-conflict detection and
-- supplier-criteria weights; escalation notifies the named owner through
-- the unified notifications engine (deduplicated by title). Every write
-- keeps the existing audit row (actor, reason, before/after snapshot).
CREATE OR REPLACE FUNCTION pmo_ethics_register_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e jsonb := NEW.ethics_review; cfg jsonb; owner uuid; bad text;
BEGIN
  -- Classified metrics: category/lifecycle/impact/method when present must
  -- be from the closed lists (completeness is judged by the gate settings).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.sustainability_metrics) m
             WHERE (m ? 'category' AND coalesce(m ->> 'category', '') NOT IN
                      ('environmental', 'social', 'governance', 'supplier'))
                OR (m ? 'lifecycle_stage' AND coalesce(m ->> 'lifecycle_stage', '') NOT IN
                      ('initiation', 'design', 'build', 'operate', 'decommission'))
                OR (m ? 'impact_direction' AND coalesce(m ->> 'impact_direction', '') NOT IN
                      ('positive', 'negative', 'neutral'))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/sustainability_metrics', 'invalid',
        'Metric category, lifecycle_stage and impact_direction are closed lists.')));
  END IF;
  IF e IS NULL THEN RETURN NEW; END IF;
  cfg := public.pmo_business_case_settings_json();
  -- Persons named in the register must exist.
  SELECT d ->> 'person_id' INTO bad
    FROM jsonb_array_elements(coalesce(e -> 'declarations', '[]'::jsonb)) d
   WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = nullif(d ->> 'person_id', '')::uuid)
   LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ethics_review/declarations', 'invalid',
        'A declaration names an existing person.')));
  END IF;
  SELECT c ->> 'person_id' INTO bad
    FROM jsonb_array_elements(coalesce(e -> 'conflicts', '[]'::jsonb)) c
   WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = nullif(c ->> 'person_id', '')::uuid)
   LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ethics_review/conflicts', 'invalid',
        'A conflict names an existing person.')));
  END IF;
  -- Declarations are against the versioned code on the case (and the
  -- configured version when an admin pinned one).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(e -> 'declarations', '[]'::jsonb)) d
             WHERE coalesce(e #>> '{code_of_conduct,version}', '') <> ''
               AND coalesce(d ->> 'code_version', '') <> e #>> '{code_of_conduct,version}') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ethics_review/declarations', 'invalid',
        'Every declaration is against the code-of-conduct version on the case.')));
  END IF;
  IF coalesce(cfg ->> 'code_of_conduct_version', '') <> ''
     AND coalesce(e #>> '{code_of_conduct,version}', cfg ->> 'code_of_conduct_version')
         <> cfg ->> 'code_of_conduct_version' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ethics_review/code_of_conduct', 'invalid',
        'The code of conduct is the version pinned in settings.')));
  END IF;
  -- Defined supplier criteria: weights total 100, assessments reference a
  -- defined criterion and an existing supplier (external_parties).
  IF jsonb_array_length(coalesce(e -> 'supplier_criteria', '[]'::jsonb)) > 0
     AND (SELECT coalesce(sum((c ->> 'weight')::numeric), 0)
            FROM jsonb_array_elements(e -> 'supplier_criteria') c) <> 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ethics_review/supplier_criteria', 'invalid',
        'Supplier criterion weights total 100.')));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(e -> 'supplier_assessments', '[]'::jsonb)) a
             WHERE NOT EXISTS (SELECT 1 FROM public.external_parties x
                                WHERE x.id = nullif(a ->> 'supplier_id', '')::uuid)
                OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(e -> 'supplier_criteria', '[]'::jsonb)) c
                                WHERE c ->> 'key' = a ->> 'criterion_key')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ethics_review/supplier_assessments', 'invalid',
        'An assessment names an existing supplier and a defined criterion.')));
  END IF;
  -- Escalation: undeclared conflicts (declared=false, or a "none"
  -- declaration contradicted by a conflict record) and overdue periodic
  -- declarations notify the escalation owner (else the reviewer) once.
  owner := nullif(coalesce(e ->> 'escalation_owner_id', e ->> 'reviewer_id',
    (SELECT sp ->> 'user_id' FROM jsonb_array_elements(
       coalesce(NEW.initiation -> 'sponsors', '[]'::jsonb)) sp
      WHERE sp ->> 'lead' = 'true' LIMIT 1),
    NEW.initiation #>> '{charter,executive_id}'), '')::uuid;
  IF owner IS NOT NULL AND (
       EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(e -> 'conflicts', '[]'::jsonb)) c
                WHERE coalesce(c ->> 'status', 'open') IN ('open', 'escalated')
                  AND (coalesce((c ->> 'declared')::boolean, false) = false
                       OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(e -> 'declarations', '[]'::jsonb)) d
                                   WHERE d ->> 'person_id' = c ->> 'person_id'
                                     AND d ->> 'conflict_status' = 'none')))
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(e -> 'conflicts', '[]'::jsonb)) c
                   WHERE coalesce(c ->> 'status', 'open') = 'open'
                     AND (coalesce(c ->> 'severity', '') IN
                            (SELECT jsonb_array_elements_text(
                               coalesce(cfg -> 'conflict_escalation_severities',
                                        '["high","critical"]'::jsonb)))
                          OR (nullif(c ->> 'due_date', '')::date IS NOT NULL
                              AND nullif(c ->> 'due_date', '')::date
                                    - coalesce((cfg ->> 'conflict_escalation_days')::int, 5)
                                  <= current_date)))
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(e -> 'declarations', '[]'::jsonb)) d
                   WHERE (CASE WHEN d ->> 'declared_at' IS NOT NULL
                               THEN coalesce(nullif(d ->> 'next_due_date', '')::date,
                                     (d ->> 'declared_at')::date
                                       + make_interval(months => coalesce((cfg ->> 'declaration_cadence_months')::int, 12)))
                               ELSE nullif(d ->> 'due_date', '')::date END)::date
                         + coalesce((cfg ->> 'declaration_overdue_grace_days')::int, 0) < current_date)) THEN
    PERFORM public.notify_emit(ARRAY[owner], 'pmo_ethics_escalation',
      'Ethics escalation: ' || NEW.title_en,
      'Undeclared or escalation-due conflict, or overdue declaration, on the business case ethics register.',
      '/pmo', NULL, NULL, 'benefits_realization', 'title', NULL);
    -- Configured email channel: one deduped email row through the same
    -- notifications store (the mail trigger delivers it); sms/whatsapp
    -- follow the unified notification policy and personal preferences.
    IF coalesce(cfg -> 'ethics_notify_channels', '["in_app"]'::jsonb) @> '["email"]'::jsonb
       AND NOT EXISTS (SELECT 1 FROM public.notifications x
                        WHERE x.user_id = owner AND x.kind = 'pmo_ethics_escalation'
                          AND x.channel = 'email'
                          AND x.title = 'Ethics escalation: ' || NEW.title_en) THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      VALUES (owner, 'email', 'pmo_ethics_escalation',
        'Ethics escalation: ' || NEW.title_en,
        'Undeclared or escalation-due conflict, or overdue declaration, on the business case ethics register.',
        '/pmo', 'benefits_realization');
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pmo_ethics_register_guard ON public.pmo_business_cases;
CREATE TRIGGER pmo_ethics_register_guard
  BEFORE INSERT OR UPDATE OF ethics_review, sustainability_metrics
  ON public.pmo_business_cases
  FOR EACH ROW EXECUTE FUNCTION pmo_ethics_register_guard();
DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.pmo_ethics_register_guard() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_ethics_register_guard() FROM PUBLIC';
END $$;
