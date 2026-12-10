-- LS-6 (Settings fix B5, 0.15.1093): the workflow scope flags were a fixed list in the code (the CHECK of scenario_task_rules and
-- the CASE of site_flag; a new flag needed a migration). They are now a Settings-managed list: Settings > Workflow > Scope flags
-- edits labels, adds new flags and hides them, with a reason and an audit line. The eight engine flags keep their meaning: their
-- codes and their definition are fixed, only their labels are editable. A new flag is defined as an OR over the site scope columns
-- (the six ScopeFlag columns of the site; the site type stays with the engine flag hub_terminal) and evaluates through the same
-- site_flag door. RLS and team_scope_match do not read scope flags; the workflow engine keeps its rules.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.scope_flags (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  label_en   text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 80),
  label_ar   text CHECK (label_ar IS NULL OR char_length(btrim(label_ar)) BETWEEN 1 AND 80),
  is_system  boolean NOT NULL DEFAULT false,   -- engine flag: code and definition fixed, only labels editable
  expr_cols  text[] NOT NULL DEFAULT ARRAY[]::text[],   -- the site scope columns whose 'yes' makes the flag true (OR); system flags: information for the screen
  is_active  boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  rev        integer NOT NULL DEFAULT 1,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (is_system OR cardinality(expr_cols) > 0),   -- a new flag says where it reads
  CHECK (expr_cols <@ ARRAY['scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber', 'scope_te_full', 'scope_te_ip_router_only']::text[])
);
CREATE TABLE public.scope_flag_state (
  id      boolean PRIMARY KEY DEFAULT true CHECK (id),
  version integer NOT NULL DEFAULT 1
);
INSERT INTO public.scope_flag_state (id) VALUES (true) ON CONFLICT DO NOTHING;

INSERT INTO public.scope_flags (code, label_en, label_ar, is_system, expr_cols, sort_order) VALUES
  ('cw',            'CW works',              'الأعمال المدنية',        true, ARRAY['scope_tower_erection', 'scope_site_adaption'], 10),
  ('tower',         'Tower erection',        'نصب البرج',             true, ARRAY['scope_tower_erection'], 20),
  ('adaption_only', 'Site adaption only',    'تأهيل الموقع فقط',       true, ARRAY['scope_site_adaption'], 30),
  ('gecol',         'GECOL power',           'كهرباء الشركة العامة',   true, ARRAY['scope_gecol_power'], 40),
  ('hlc',           'HLC fiber',             'ألياف HLC',            true, ARRAY['scope_hlc_fiber'], 50),
  ('rfi',           'Any site work (RFI)',   'أي عمل بالموقع (RFI)',  true, ARRAY['scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber'], 60),
  ('te',            'TE works',              'أعمال الاتصالات',        true, ARRAY['scope_te_full', 'scope_te_ip_router_only'], 70),
  ('hub_terminal',  'HUB or Terminal site',  'موقع HUB أو Terminal',  true, ARRAY[]::text[], 80)   -- reads the site type, not a scope column (0124)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.scope_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scope_flags FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.scope_flags FOR SELECT USING (app_actor() IS NOT NULL OR app_is_seeding());
CREATE POLICY rls_seed_write ON public.scope_flags FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
ALTER TABLE public.scope_flag_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scope_flag_state FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.scope_flag_state FOR SELECT USING (app_actor() IS NOT NULL OR app_is_seeding());
CREATE POLICY rls_seed_write ON public.scope_flag_state FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT ON public.scope_flags TO pmis_definer;
GRANT INSERT, UPDATE ON public.scope_flags, public.scope_flag_state TO pmis_definer;
GRANT SELECT, UPDATE ON public.scope_flags, public.scope_flag_state TO pmis_reset_owner;

-- the rule table takes every flag of the list, not a fixed set
ALTER TABLE public.scenario_task_rules DROP CONSTRAINT scenario_task_rules_flag_expr_check;
ALTER TABLE public.scenario_task_rules ADD CONSTRAINT scenario_task_rules_fk_flag FOREIGN KEY (flag_expr) REFERENCES public.scope_flags (code) ON UPDATE CASCADE ON DELETE RESTRICT;

-- site_flag (latest 0124; change marked 1093): the eight engine flags keep their CASE; any other flag of the list reads its expr_cols (OR).
CREATE OR REPLACE FUNCTION public.site_flag(p_site uuid, p_expr text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_expr = 'cw' THEN s.scope_tower_erection = 'yes' OR s.scope_site_adaption = 'yes'
    WHEN p_expr = 'tower' THEN s.scope_tower_erection = 'yes'
    WHEN p_expr = 'adaption_only' THEN s.scope_site_adaption = 'yes' AND s.scope_tower_erection <> 'yes'
    WHEN p_expr = 'gecol' THEN s.scope_gecol_power = 'yes'
    WHEN p_expr = 'hlc' THEN s.scope_hlc_fiber = 'yes'
    WHEN p_expr = 'rfi' THEN s.scope_tower_erection = 'yes' OR s.scope_site_adaption = 'yes' OR s.scope_gecol_power = 'yes' OR s.scope_hlc_fiber = 'yes'
    WHEN p_expr = 'te' THEN s.scope_te_full = 'yes' OR s.scope_te_ip_router_only = 'yes'
    WHEN p_expr = 'hub_terminal' THEN CASE WHEN nullif(btrim(coalesce(s.site_type, '')), '') IS NULL THEN NULL
                                           ELSE lower(btrim(s.site_type)) IN ('hub', 'terminal') END
    ELSE (SELECT coalesce(bool_or(CASE t.col WHEN 'scope_tower_erection' THEN s.scope_tower_erection = 'yes'
                                             WHEN 'scope_site_adaption' THEN s.scope_site_adaption = 'yes'
                                             WHEN 'scope_gecol_power' THEN s.scope_gecol_power = 'yes'
                                             WHEN 'scope_hlc_fiber' THEN s.scope_hlc_fiber = 'yes'
                                             WHEN 'scope_te_full' THEN s.scope_te_full = 'yes'
                                             WHEN 'scope_te_ip_router_only' THEN s.scope_te_ip_router_only = 'yes' END), false)   -- 1093
          FROM public.scope_flags f CROSS JOIN LATERAL unnest(f.expr_cols) AS t(col)
          WHERE f.code = p_expr AND f.is_active)
  END
  FROM public.sites s WHERE s.id = p_site
$$;

-- admin_save_scenario_rules (latest 0124; change marked 1093): the flag check reads the Settings list scope_flags.
CREATE OR REPLACE FUNCTION admin_save_scenario_rules(p_rules jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE wf uuid := public.sla_workflow(); r jsonb; idx integer; errs jsonb := '[]'::jsonb; seen text[] := ARRAY[]::text[]; k text; cur integer; before jsonb; nv integer;
BEGIN
  PERFORM public.calc_require_admin('task_definitions', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT version INTO cur FROM public.scenario_rule_state WHERE id FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur THEN PERFORM public.calc_err('precondition_failed'); END IF;
  IF p_rules IS NULL OR jsonb_typeof(p_rules) <> 'array' THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/rules', 'code', 'required', 'message', 'rules is required.'))));
  END IF;
  FOR r, idx IN SELECT value, ordinality - 1 FROM jsonb_array_elements(p_rules) WITH ORDINALITY LOOP
    IF NOT EXISTS (SELECT 1 FROM public.task_definitions WHERE workflow_id = wf AND code = r ->> 'task_code') THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/rules/' || idx || '/task_code', 'code', 'unknown_task_code', 'message', 'Unknown task code.'));
    END IF;
    IF r ->> 'scenario' IS NOT NULL AND NOT (r ->> 'scenario' = ANY (enum_range(NULL::"DeliveryScenario")::text[])) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/rules/' || idx || '/scenario', 'code', 'invalid', 'message', 'Unknown scenario.'));
    END IF;
    IF coalesce(r ->> 'rule', '') NOT IN ('applies', 'na', 'sla_not_measured', 'flag') THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/rules/' || idx || '/rule', 'code', 'invalid', 'message', 'rule is applies, na, sla_not_measured or flag.'));
    ELSIF (r ->> 'rule' = 'flag') <> (r ->> 'flag_expr' IS NOT NULL)
       OR (r ->> 'flag_expr' IS NOT NULL AND r ->> 'flag_expr' NOT IN (SELECT code FROM public.scope_flags WHERE is_active)) THEN   -- 0124: hub_terminal
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/rules/' || idx || '/flag_expr', 'code', 'invalid', 'message', 'A flag rule needs a flag of the Settings scope flag list; other rules have none.'));
    END IF;
    IF char_length(btrim(coalesce(r ->> 'reason', ''))) < 3 THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/rules/' || idx || '/reason', 'code', 'required', 'message', 'Each rule needs a reason of at least 3 characters.'));
    END IF;
    k := coalesce(r ->> 'task_code', '') || '|' || coalesce(r ->> 'scenario', '*') || '|' || (coalesce(r ->> 'rule', '') = 'sla_not_measured')::text;
    IF k = ANY (seen) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/rules/' || idx, 'code', 'duplicate', 'message', 'The same task and scenario appear twice.'));
    END IF;
    seen := seen || k;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := (SELECT coalesce(jsonb_agg(jsonb_build_object('task_code', x.task_code, 'scenario', x.scenario, 'rule', x.rule, 'flag_expr', x.flag_expr) ORDER BY x.task_code COLLATE "C", x.scenario NULLS FIRST, x.rule COLLATE "C"), '[]'::jsonb)
             FROM public.scenario_task_rules x WHERE x.workflow_id = wf AND x.is_active);
  nv := cur + 1;
  UPDATE public.scenario_task_rules SET is_active = false, retired_by = public.app_actor(), retired_at = now() WHERE workflow_id = wf AND is_active;
  INSERT INTO public.scenario_task_rules (workflow_id, task_code, scenario, rule, flag_expr, reason, version, created_by)
  SELECT wf, value ->> 'task_code', (value ->> 'scenario')::"DeliveryScenario", value ->> 'rule', value ->> 'flag_expr', btrim(value ->> 'reason'), nv, public.app_actor()
  FROM jsonb_array_elements(p_rules);
  UPDATE public.scenario_rule_state SET version = nv WHERE id;
  PERFORM public.calc_audit('scenario_rules_update', 'scenario_rules', 'v' || nv::text, jsonb_build_object('rules', before),
    jsonb_build_object('version', nv, 'rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('task_code', value ->> 'task_code', 'scenario', value ->> 'scenario', 'rule', value ->> 'rule', 'flag_expr', value ->> 'flag_expr')), '[]'::jsonb) FROM jsonb_array_elements(p_rules))),
    p_reason);
  RETURN nv;
END $$;

-- the doors of the Settings list
CREATE OR REPLACE FUNCTION public.scope_flags_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'flags', coalesce((SELECT jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'is_system', f.is_system,
                                                           'expr_cols', to_jsonb(f.expr_cols), 'is_active', f.is_active) ORDER BY f.sort_order, f.code) FROM public.scope_flags f), '[]'::jsonb),
    'site_columns', '["scope_tower_erection", "scope_site_adaption", "scope_gecol_power", "scope_hlc_fiber", "scope_te_full", "scope_te_ip_router_only"]'::jsonb,
    'version', (SELECT version FROM public.scope_flag_state WHERE id),
    'can_edit', (public.app_actor_is_admin('task_definitions', 'edit') AND public.app_actor_region_filter('task_definitions', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_scope_flags(p_flags jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur integer; before jsonb; e jsonb; i integer := 0; errs jsonb := '[]'::jsonb; seen text[] := ARRAY[]::text[]; o public.scope_flags%ROWTYPE; cols text[];
BEGIN
  PERFORM public.calc_require_admin('task_definitions', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT version INTO cur FROM public.scope_flag_state WHERE id FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur THEN PERFORM public.calc_err('precondition_failed'); END IF;
  IF p_flags IS NULL OR jsonb_typeof(p_flags) <> 'array' OR jsonb_array_length(p_flags) > 40 THEN
    errs := errs || public.reg_err_item('/flags', 'invalid', 'A list of at most 40 flags.');
  ELSE
    FOR e IN SELECT * FROM jsonb_array_elements(p_flags) LOOP
      i := i + 1;
      IF jsonb_typeof(e) <> 'object' OR coalesce(e ->> 'code', '') !~ '^[a-z][a-z0-9_]{1,40}$' THEN
        errs := errs || public.reg_err_item('/flags/' || i || '/code', 'invalid', 'A code of lower-case letters, digits and underscores.');
      ELSE
        IF (e ->> 'code') = ANY (seen) THEN errs := errs || public.reg_err_item('/flags/' || i, 'duplicate', 'One entry per code.'); END IF;
        seen := seen || (e ->> 'code');
        IF char_length(btrim(coalesce(e ->> 'label_en', ''))) NOT BETWEEN 1 AND 80 OR (e ? 'label_ar' AND char_length(btrim(e ->> 'label_ar')) > 80) THEN
          errs := errs || public.reg_err_item('/flags/' || i || '/label_en', 'invalid', 'A label of 1 to 80 characters.');
        END IF;
        SELECT * INTO o FROM public.scope_flags WHERE code = e ->> 'code';
        IF FOUND AND o.is_system THEN
          -- engine flag: only the labels change
          IF (e ? 'expr_cols') OR (e ? 'is_active') THEN errs := errs || public.reg_err_item('/flags/' || i || '/code', 'system_flag', 'The code and the definition of an engine flag are fixed; only its labels are editable.'); END IF;
        ELSE
          IF jsonb_typeof(e -> 'expr_cols') IS DISTINCT FROM 'array' OR jsonb_array_length(e -> 'expr_cols') = 0 OR jsonb_array_length(e -> 'expr_cols') > 6 THEN
            errs := errs || public.reg_err_item('/flags/' || i || '/expr_cols', 'invalid', 'One to six site scope columns.');
          ELSE
            cols := ARRAY(SELECT jsonb_array_elements_text(e -> 'expr_cols'));
            IF NOT (cols <@ ARRAY['scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber', 'scope_te_full', 'scope_te_ip_router_only']::text[]) THEN
              errs := errs || public.reg_err_item('/flags/' || i || '/expr_cols', 'unknown_column', 'A site scope column of the six.');
            END IF;
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.scope_flags_json() -> 'flags';
  FOR e IN SELECT * FROM jsonb_array_elements(p_flags) LOOP
    SELECT * INTO o FROM public.scope_flags WHERE code = e ->> 'code';
    IF FOUND THEN
      IF o.is_system THEN
        UPDATE public.scope_flags SET label_en = btrim(e ->> 'label_en'), label_ar = CASE WHEN e ? 'label_ar' THEN nullif(btrim(e ->> 'label_ar'), '') ELSE o.label_ar END, rev = o.rev + 1
         WHERE code = o.code AND (label_en, label_ar) IS DISTINCT FROM (btrim(e ->> 'label_en'), CASE WHEN e ? 'label_ar' THEN nullif(btrim(e ->> 'label_ar'), '') ELSE o.label_ar END);
      ELSE
        UPDATE public.scope_flags SET label_en = btrim(e ->> 'label_en'), label_ar = CASE WHEN e ? 'label_ar' THEN nullif(btrim(e ->> 'label_ar'), '') ELSE o.label_ar END,
          expr_cols = coalesce((SELECT ARRAY(SELECT x FROM (SELECT DISTINCT jsonb_array_elements_text(e -> 'expr_cols') AS x) d ORDER BY x)), o.expr_cols), is_active = coalesce((e ->> 'is_active')::boolean, o.is_active), rev = o.rev + 1
         WHERE code = o.code;
      END IF;
    ELSE
      INSERT INTO public.scope_flags (code, label_en, label_ar, is_system, expr_cols, is_active, sort_order)
      VALUES (e ->> 'code', btrim(e ->> 'label_en'), nullif(btrim(e ->> 'label_ar'), ''), false,
              ARRAY(SELECT x FROM (SELECT DISTINCT jsonb_array_elements_text(e -> 'expr_cols') AS x) d ORDER BY x), coalesce((e ->> 'is_active')::boolean, true),
              (SELECT coalesce(max(sort_order), 0) + 10 FROM public.scope_flags));
    END IF;
  END LOOP;
  IF (public.scope_flags_json() -> 'flags') IS DISTINCT FROM before THEN
    UPDATE public.scope_flag_state SET version = version + 1 WHERE id;
    PERFORM public.log_audit_write('scope_flags_update', 'setting', 'scope_flags', before, public.scope_flags_json() -> 'flags', p_reason);
  END IF;
  RETURN public.scope_flags_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE public.scope_flags OWNER TO pmis_definer;
  ALTER TABLE public.scope_flag_state OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['scope_flags_json()', 'admin_save_scope_flags(jsonb,text,integer)', 'site_flag(uuid,text)', 'admin_save_scenario_rules(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.scope_flags, public.scope_flag_state FROM pmis_app;
    FOREACH f IN ARRAY ARRAY['scope_flags_json()', 'admin_save_scope_flags(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0152): the scope flags are workflow settings data (KEEP), with contractor_rules.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''scope_flags''' IN def) = 0 THEN
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the master data anchor was not found'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''scope_flags'', ''scope_flag_state''');
  END IF;
  EXECUTE def;
END $$;
