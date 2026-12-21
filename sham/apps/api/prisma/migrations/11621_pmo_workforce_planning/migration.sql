-- 11621_pmo_workforce_planning: workforce planning demand/supply register and
-- settings (P1 point 21; rules in pmo-allocation/workforce-planning.rules.ts over
-- the allocation/capacity objects of 9669).
-- Mirror: prisma/migrations/11621_pmo_workforce_planning/migration.sql (byte-identical).
-- One row per skill and period: demand, internal supply, contractor FTE and
-- succession-ready FTE (people ready to step into the skill). Scenarios stay
-- previews; committing goes through request-and-commit. The register and the
-- settings are reached only through the definer doors below (state read for a
-- signed-in caller; settings and plan writes are System Admin / settings-edit
-- delegates with a reason, step-up at the API layer, If-Match on settings,
-- every write audited). No new permission key.
-- RESET. Plan rows are records (DELETE with project data); setting is KEEP.

CREATE TABLE IF NOT EXISTS public.pmo_workforce_plan (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  skill          text NOT NULL CHECK (char_length(btrim(skill)) BETWEEN 1 AND 80),
  period         text NOT NULL CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  demand_fte     numeric NOT NULL DEFAULT 0 CHECK (demand_fte >= 0),
  supply_fte     numeric NOT NULL DEFAULT 0 CHECK (supply_fte >= 0),
  contractor_fte numeric NOT NULL DEFAULT 0 CHECK (contractor_fte >= 0),
  succession_ready_fte numeric NOT NULL DEFAULT 0 CHECK (succession_ready_fte >= 0),
  scenario       text NOT NULL DEFAULT 'base' CHECK (char_length(btrim(scenario)) BETWEEN 1 AND 60),
  updated_by     uuid REFERENCES public.users (id),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario, skill, period)
);

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.workforce_planning',
  '{"enabled":false,"horizon_periods":6,"target_utilisation_pct":85,"overload_pct":100,"contractor_share_cap_pct":40}'::jsonb,
  'Workforce planning (migration 11621): demand vs supply by skill/period, hiring gap, contractor cap. Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Row security (RLS coverage gate): deny-all to the app roles; only the
-- definer owner may reach the register.
DO $$
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_workforce_plan ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_workforce_plan FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_workforce_plan_definer ON public.pmo_workforce_plan';
  EXECUTE 'CREATE POLICY pmo_workforce_plan_definer ON public.pmo_workforce_plan FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  EXECUTE 'ALTER TABLE public.pmo_workforce_plan OWNER TO pmis_definer';
END $$;

-- Data reset coverage (0152): workforce plan rows are operational records, deleted with
-- the sites part (docs/ops/data-reset.md already lists pmo_workforce_plan as DELETE).
-- data_reset_plan() and data_reset_core are patched in place, once, and raise
-- when their anchor is gone (the 9669 pattern).
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_workforce_plan''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_workforce_plan'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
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
      IF position('pmo_workforce_plan' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''pmo_workforce_plan'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.pmo_workforce_plan TO pmis_reset_owner;

-- ---------------------------------------------------------------------------
-- Doors. The table stays deny-all to the app roles; only these SECURITY
-- DEFINER functions reach it, and the setting changes only through its door.
-- ---------------------------------------------------------------------------

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DROP TRIGGER IF EXISTS b_settings_pmo_workforce ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_workforce_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_workforce_delete ON settings;
CREATE TRIGGER b_settings_pmo_workforce BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.workforce_planning') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_workforce_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.workforce_planning' OR NEW.key = 'pmo.workforce_planning') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_workforce_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.workforce_planning') EXECUTE FUNCTION settings_guarded_keys();

-- The setting as stored (only the door writes it); a damaged value reads as the default.
CREATE OR REPLACE FUNCTION public.pmo_workforce_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "horizon_periods": 6, "target_utilisation_pct": 85, "overload_pct": 100, "contractor_share_cap_pct": 40}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.workforce_planning';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_workforce_row_json(r public.pmo_workforce_plan) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'skill', r.skill, 'period', r.period, 'scenario', r.scenario,
    'demand_fte', r.demand_fte, 'supply_fte', r.supply_fte,
    'contractor_fte', r.contractor_fte, 'succession_ready_fte', r.succession_ready_fte,
    'updated_by', public.wfe_user_ref(r.updated_by), 'updated_at', r.updated_at)
$$;

-- Settings, the plan register and whether the caller may write, in one read.
CREATE OR REPLACE FUNCTION public.pmo_workforce_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.workforce_planning';
  RETURN public.pmo_workforce_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('pmo.workforce_planning'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'rows', coalesce((SELECT jsonb_agg(public.pmo_workforce_row_json(r) ORDER BY r.scenario, r.period, r.skill)
                        FROM public.pmo_workforce_plan r), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_workforce(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The workforce planning settings must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('enabled', 'horizon_periods', 'target_utilisation_pct', 'overload_pct', 'contractor_share_cap_pct');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'Workforce planning is on or off.');
  END IF;
  IF jsonb_typeof(p_body -> 'horizon_periods') <> 'number' OR (p_body ->> 'horizon_periods')::numeric NOT BETWEEN 1 AND 36
     OR (p_body ->> 'horizon_periods')::numeric <> trunc((p_body ->> 'horizon_periods')::numeric) THEN
    PERFORM public.wfe_err1('/horizon_periods', 'invalid', 'The horizon is a whole number of periods from 1 to 36.');
  END IF;
  IF jsonb_typeof(p_body -> 'target_utilisation_pct') <> 'number' OR (p_body ->> 'target_utilisation_pct')::numeric NOT BETWEEN 1 AND 100
     OR (p_body ->> 'target_utilisation_pct')::numeric <> trunc((p_body ->> 'target_utilisation_pct')::numeric) THEN
    PERFORM public.wfe_err1('/target_utilisation_pct', 'invalid', 'The target utilisation is a whole percent from 1 to 100.');
  END IF;
  IF jsonb_typeof(p_body -> 'overload_pct') <> 'number' OR (p_body ->> 'overload_pct')::numeric NOT BETWEEN 50 AND 300
     OR (p_body ->> 'overload_pct')::numeric <> trunc((p_body ->> 'overload_pct')::numeric) THEN
    PERFORM public.wfe_err1('/overload_pct', 'invalid', 'The overload threshold is a whole percent from 50 to 300.');
  END IF;
  IF jsonb_typeof(p_body -> 'contractor_share_cap_pct') <> 'number' OR (p_body ->> 'contractor_share_cap_pct')::numeric NOT BETWEEN 0 AND 100
     OR (p_body ->> 'contractor_share_cap_pct')::numeric <> trunc((p_body ->> 'contractor_share_cap_pct')::numeric) THEN
    PERFORM public.wfe_err1('/contractor_share_cap_pct', 'invalid', 'The contractor share cap is a whole percent from 0 to 100.');
  END IF;
  nxt := jsonb_build_object('enabled', (p_body -> 'enabled')::boolean,
                            'horizon_periods', (p_body ->> 'horizon_periods')::int,
                            'target_utilisation_pct', (p_body ->> 'target_utilisation_pct')::int,
                            'overload_pct', (p_body ->> 'overload_pct')::int,
                            'contractor_share_cap_pct', (p_body ->> 'contractor_share_cap_pct')::int);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.workforce_planning',
          '{"enabled":false,"horizon_periods":6,"target_utilisation_pct":85,"overload_pct":100,"contractor_share_cap_pct":40}'::jsonb,
          'Workforce planning (migration 11621). Changed only through admin_set_pmo_workforce.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.workforce_planning' FOR UPDATE;
  cur := public.pmo_workforce_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.workforce_planning') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the workforce planning settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.workforce_planning';
  PERFORM public.log_audit_write('pmo_workforce_update', 'setting', 'pmo.workforce_planning', cur, public.pmo_workforce_cfg(), btrim(p_reason));
  RETURN public.pmo_workforce_state();
END $$;

-- One plan row (skill x period x scenario) written by an admin with a reason.
-- The feature must be enabled in settings first; nothing is written while off.
CREATE OR REPLACE FUNCTION public.pmo_workforce_plan_upsert(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_workforce_plan%ROWTYPE; before jsonb; f text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_workforce_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Workforce planning is off in settings.'));
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The plan row must be an object.');
  END IF;
  IF char_length(btrim(coalesce(p_body ->> 'skill', ''))) NOT BETWEEN 1 AND 80 THEN
    PERFORM public.wfe_err1('/skill', 'invalid', 'A skill of 1 to 80 characters.');
  END IF;
  IF coalesce(p_body ->> 'period', '') !~ '^[0-9]{4}-[0-9]{2}$' THEN
    PERFORM public.wfe_err1('/period', 'invalid', 'A period like 2027-01.');
  END IF;
  IF char_length(btrim(coalesce(p_body ->> 'scenario', 'base'))) NOT BETWEEN 1 AND 60 THEN
    PERFORM public.wfe_err1('/scenario', 'invalid', 'A scenario of 1 to 60 characters.');
  END IF;
  FOREACH f IN ARRAY ARRAY['demand_fte', 'supply_fte', 'contractor_fte', 'succession_ready_fte'] LOOP
    IF jsonb_typeof(p_body -> f) <> 'number' OR (p_body ->> f)::numeric NOT BETWEEN 0 AND 100000 THEN
      PERFORM public.wfe_err1('/' || f, 'invalid', 'An FTE count from 0 to 100000.');
    END IF;
  END LOOP;
  SELECT * INTO r FROM public.pmo_workforce_plan
   WHERE scenario = btrim(coalesce(p_body ->> 'scenario', 'base'))
     AND skill = btrim(p_body ->> 'skill') AND period = p_body ->> 'period' FOR UPDATE;
  IF FOUND THEN before := public.pmo_workforce_row_json(r); END IF;
  INSERT INTO public.pmo_workforce_plan
    (skill, period, scenario, demand_fte, supply_fte, contractor_fte, succession_ready_fte, updated_by, updated_at)
  VALUES (btrim(p_body ->> 'skill'), p_body ->> 'period', btrim(coalesce(p_body ->> 'scenario', 'base')),
          (p_body ->> 'demand_fte')::numeric, (p_body ->> 'supply_fte')::numeric,
          (p_body ->> 'contractor_fte')::numeric, (p_body ->> 'succession_ready_fte')::numeric,
          public.app_actor(), clock_timestamp())
  ON CONFLICT (scenario, skill, period) DO UPDATE SET
    demand_fte = EXCLUDED.demand_fte, supply_fte = EXCLUDED.supply_fte,
    contractor_fte = EXCLUDED.contractor_fte, succession_ready_fte = EXCLUDED.succession_ready_fte,
    updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_workforce_plan_upsert', 'pmo_workforce_plan', r.id::text, before,
                                 public.pmo_workforce_row_json(r), btrim(p_reason));
  RETURN public.pmo_workforce_state();
END $$;

CREATE OR REPLACE FUNCTION public.pmo_workforce_plan_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_workforce_plan%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.pmo_workforce_plan WHERE id = p_id RETURNING * INTO r;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('pmo_workforce_plan_delete', 'pmo_workforce_plan', r.id::text,
                                 public.pmo_workforce_row_json(r), NULL, btrim(p_reason));
  RETURN public.pmo_workforce_state();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_workforce_cfg()', 'pmo_workforce_row_json(public.pmo_workforce_plan)',
                           'pmo_workforce_state()', 'admin_set_pmo_workforce(jsonb,text,integer)',
                           'pmo_workforce_plan_upsert(jsonb,text)', 'pmo_workforce_plan_delete(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_workforce_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_pmo_workforce(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_workforce_plan_upsert(jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_workforce_plan_delete(uuid, text) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_workforce_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_workforce_row_json(public.pmo_workforce_plan) FROM pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Dynamic reprioritization (P1 point 23), completed in this carrier: stored
-- settings (off by default, guarded key, admin door with reason/If-Match/
-- audit) and a decision register. Funding/risk/strategy signals propose a
-- new order in the API rules; nothing is applied here. An authorized human
-- approves an explicit subset (approver differs from proposer, reason
-- mandatory); the decision is recorded below and applying the approved
-- order stays with the existing commit/resolve doors. No new permission key.
-- RESET. Decision rows are records (DELETE with project data); setting KEEP.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pmo_reprioritization_decision (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposer_id    text NOT NULL CHECK (char_length(btrim(proposer_id)) BETWEEN 1 AND 120),
  approver_id    uuid REFERENCES public.users (id),
  status         text NOT NULL CHECK (status IN ('approved_pending_apply', 'rejected')),
  approved_ids   jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(approved_ids) = 'array'),
  rejected_ids   jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(rejected_ids) = 'array'),
  proposals      jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(proposals) = 'array'),
  reason         text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  created_at     timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.reprioritization',
  '{"enabled":false,"funding_weight":40,"risk_weight":35,"strategy_weight":25,"min_change_score":5,"max_rank_move":3}'::jsonb,
  'Dynamic reprioritization (migration 11621): funding/risk/strategy signals propose a priority order for human approval. Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_reprioritization_decision ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_reprioritization_decision FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_reprioritization_decision_definer ON public.pmo_reprioritization_decision';
  EXECUTE 'CREATE POLICY pmo_reprioritization_decision_definer ON public.pmo_reprioritization_decision FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  EXECUTE 'ALTER TABLE public.pmo_reprioritization_decision OWNER TO pmis_definer';
END $$;

DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_reprioritization_decision''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_reprioritization_decision'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 AND position('pmo_reprioritization_decision' IN def) = 0 THEN
      EXECUTE regexp_replace(def, marker, '''pmo_reprioritization_decision'', ' || marker);
    END IF;
  END LOOP;
END $$;

GRANT SELECT, DELETE ON public.pmo_reprioritization_decision TO pmis_reset_owner;

DROP TRIGGER IF EXISTS b_settings_pmo_reprioritization ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_reprioritization_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_reprioritization_delete ON settings;
CREATE TRIGGER b_settings_pmo_reprioritization BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.reprioritization') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_reprioritization_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.reprioritization' OR NEW.key = 'pmo.reprioritization') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_reprioritization_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.reprioritization') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.pmo_reprioritization_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "funding_weight": 40, "risk_weight": 35, "strategy_weight": 25, "min_change_score": 5, "max_rank_move": 3}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.reprioritization';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_reprioritization_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.reprioritization';
  RETURN public.pmo_reprioritization_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('pmo.reprioritization'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'proposer_id', d.proposer_id,
        'approver', public.wfe_user_ref(d.approver_id), 'status', d.status,
        'approved_ids', d.approved_ids, 'rejected_ids', d.rejected_ids,
        'proposals', d.proposals, 'reason', d.reason, 'created_at', d.created_at)
        ORDER BY d.created_at DESC)
      FROM (SELECT * FROM public.pmo_reprioritization_decision ORDER BY created_at DESC LIMIT 50) d), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_reprioritization(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text; f text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The reprioritization settings must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('enabled', 'funding_weight', 'risk_weight', 'strategy_weight', 'min_change_score', 'max_rank_move');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'Dynamic reprioritization is on or off.');
  END IF;
  FOREACH f IN ARRAY ARRAY['funding_weight', 'risk_weight', 'strategy_weight'] LOOP
    IF jsonb_typeof(p_body -> f) <> 'number' OR (p_body ->> f)::numeric NOT BETWEEN 0 AND 100 THEN
      PERFORM public.wfe_err1('/' || f, 'invalid', 'A signal weight from 0 to 100.');
    END IF;
  END LOOP;
  IF (p_body ->> 'funding_weight')::numeric + (p_body ->> 'risk_weight')::numeric
     + (p_body ->> 'strategy_weight')::numeric <= 0 THEN
    PERFORM public.wfe_err1('/funding_weight', 'invalid', 'At least one signal weight is above zero.');
  END IF;
  IF jsonb_typeof(p_body -> 'min_change_score') <> 'number'
     OR (p_body ->> 'min_change_score')::numeric NOT BETWEEN 0 AND 100 THEN
    PERFORM public.wfe_err1('/min_change_score', 'invalid', 'The change threshold is from 0 to 100.');
  END IF;
  IF jsonb_typeof(p_body -> 'max_rank_move') <> 'number'
     OR (p_body ->> 'max_rank_move')::numeric NOT BETWEEN 1 AND 50
     OR (p_body ->> 'max_rank_move')::numeric <> trunc((p_body ->> 'max_rank_move')::numeric) THEN
    PERFORM public.wfe_err1('/max_rank_move', 'invalid', 'The rank-move cap is a whole number from 1 to 50.');
  END IF;
  nxt := jsonb_build_object('enabled', (p_body -> 'enabled')::boolean,
                            'funding_weight', (p_body ->> 'funding_weight')::numeric,
                            'risk_weight', (p_body ->> 'risk_weight')::numeric,
                            'strategy_weight', (p_body ->> 'strategy_weight')::numeric,
                            'min_change_score', (p_body ->> 'min_change_score')::numeric,
                            'max_rank_move', (p_body ->> 'max_rank_move')::int);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.reprioritization',
          '{"enabled":false,"funding_weight":40,"risk_weight":35,"strategy_weight":25,"min_change_score":5,"max_rank_move":3}'::jsonb,
          'Dynamic reprioritization (migration 11621). Changed only through admin_set_pmo_reprioritization.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.reprioritization' FOR UPDATE;
  cur := public.pmo_reprioritization_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.reprioritization') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the reprioritization settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.reprioritization';
  PERFORM public.log_audit_write('pmo_reprioritization_update', 'setting', 'pmo.reprioritization', cur, public.pmo_reprioritization_cfg(), btrim(p_reason));
  RETURN public.pmo_reprioritization_state();
END $$;

-- Record one human decision. The feature must be enabled; the approver is
-- the signed-in caller and must differ from the proposer; nothing is applied.
CREATE OR REPLACE FUNCTION public.pmo_reprioritization_decision_record(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_reprioritization_decision%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_reprioritization_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Dynamic reprioritization is off in settings.'));
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR char_length(btrim(coalesce(p_body ->> 'proposer_id', ''))) NOT BETWEEN 1 AND 120
     OR coalesce(p_body ->> 'status', '') NOT IN ('approved_pending_apply', 'rejected')
     OR jsonb_typeof(p_body -> 'approved_ids') <> 'array'
     OR jsonb_typeof(p_body -> 'rejected_ids') <> 'array'
     OR jsonb_typeof(p_body -> 'proposals') <> 'array' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'A reprioritization decision with proposer, status and proposal lists.');
  END IF;
  IF btrim(p_body ->> 'proposer_id') = public.app_actor()::text THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The approver must differ from the proposer.'));
  END IF;
  INSERT INTO public.pmo_reprioritization_decision
    (proposer_id, approver_id, status, approved_ids, rejected_ids, proposals, reason)
  VALUES (btrim(p_body ->> 'proposer_id'), public.app_actor(), p_body ->> 'status',
          p_body -> 'approved_ids', p_body -> 'rejected_ids', p_body -> 'proposals', btrim(p_reason))
  RETURNING * INTO d;
  PERFORM public.log_audit_write('pmo_reprioritization_decision', 'pmo_reprioritization_decision', d.id::text, NULL,
    jsonb_build_object('status', d.status, 'approved_ids', d.approved_ids, 'proposer_id', d.proposer_id), btrim(p_reason));
  RETURN public.pmo_reprioritization_state() || jsonb_build_object('decision_id', d.id);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_reprioritization_cfg()', 'pmo_reprioritization_state()',
                           'admin_set_pmo_reprioritization(jsonb,text,integer)',
                           'pmo_reprioritization_decision_record(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_reprioritization_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_pmo_reprioritization(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_reprioritization_decision_record(jsonb, text) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_reprioritization_cfg() FROM pmis_app;
  END IF;
END $$;
