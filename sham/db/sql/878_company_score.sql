-- 0878 (spec: docs/plans/specs/k5-company-score-engine.md): company score engine, storage for the settings and the bounded manual adjustment.
-- Mirror: db/sql/878_company_score.sql (kept byte-identical). Additive: two new tables, six new functions. No existing table, permission, role, grant or default changes.
--   company_score_config      one row: the factor weights (sum 100), the manual adjustment bound, the delay ceiling in days, the start grace in days, the cost ceiling in percent; ETag version; audited changes.
--   company_score_adjustments append only: a bounded manual adjustment of the total with a required reason; the latest wins.
-- Nothing about the factors is typed: they are computed on read from the SLA of the tasks, the access permits, the issues, snags, inspections, orders and contracts.
-- The tables are never granted to the app role: they are read and written only through the functions below (definer). The score itself is computed on read.

CREATE TABLE company_score_config (
  id            integer PRIMARY KEY CHECK (id = 1),
  weights       jsonb NOT NULL,
  adjust_bound  integer NOT NULL DEFAULT 10 CHECK (adjust_bound IN (5, 10, 20, 100)), -- plus or minus 5, 10 or 20 points; 100 = no limit (the total stays between 0 and 100)
  delay_ceiling integer NOT NULL CHECK (delay_ceiling BETWEEN 1 AND 3650),
  grace_days    integer NOT NULL DEFAULT 7 CHECK (grace_days BETWEEN 0 AND 365),
  cost_ceiling_pct integer NOT NULL DEFAULT 10 CHECK (cost_ceiling_pct BETWEEN 1 AND 100),
  version       integer NOT NULL DEFAULT 1,
  updated_by    uuid REFERENCES users (id),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO company_score_config (id, weights, adjust_bound, delay_ceiling)
VALUES (1, '{"schedule": 25, "quality": 25, "snags": 10, "delays": 10, "cost_of_delay": 10, "completed_work": 10, "compliance": 5, "responsiveness": 5}'::jsonb, 10, 30);

CREATE TABLE company_score_adjustments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id   uuid NOT NULL REFERENCES external_parties (id) ON DELETE RESTRICT,
  points     integer NOT NULL CHECK (points BETWEEN -50 AND 50),
  reason     text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  entered_by uuid NOT NULL REFERENCES users (id),
  entered_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX company_score_adjustments_idx ON company_score_adjustments (party_id, entered_at DESC);

GRANT SELECT, INSERT, UPDATE ON company_score_config TO pmis_definer;
GRANT SELECT, INSERT ON company_score_adjustments TO pmis_definer;
GRANT SELECT ON audit_log TO pmis_definer;
GRANT SELECT ON external_parties, users TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON company_score_config, company_score_adjustments FROM pmis_app;
  END IF;
END $$;

-- The configuration with its version and whether the caller may change it.
CREATE OR REPLACE FUNCTION company_score_config_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('weights', c.weights, 'adjust_bound', c.adjust_bound, 'delay_ceiling', c.delay_ceiling, 'grace_days', c.grace_days, 'cost_ceiling_pct', c.cost_ceiling_pct, 'version', c.version,
    'updated_at', c.updated_at, 'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL))
  FROM public.company_score_config c WHERE c.id = 1
$$;

CREATE OR REPLACE FUNCTION admin_set_company_score_config(p_weights jsonb, p_adjust_bound integer, p_delay_ceiling integer, p_grace_days integer, p_cost_ceiling_pct integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; total numeric := 0; cur public.company_score_config%ROWTYPE; before jsonb; res jsonb;
  codes text[] := ARRAY['schedule', 'quality', 'snags', 'delays', 'cost_of_delay', 'completed_work', 'compliance', 'responsiveness'];
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_weights IS NULL OR jsonb_typeof(p_weights) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/weights', 'invalid', 'An object.')));
  END IF;
  FOREACH k IN ARRAY codes LOOP
    IF jsonb_typeof(p_weights -> k) IS DISTINCT FROM 'number' OR (p_weights ->> k) !~ '^[0-9]{1,3}$' OR (p_weights ->> k)::int > 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/weights/' || k, 'out_of_range', 'A whole number from 0 to 100.')));
    END IF;
    total := total + (p_weights ->> k)::int;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(p_weights) LOOP
    IF NOT (k = ANY (codes)) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/weights/' || left(k, 40), 'unknown_key', 'Unknown factor.'))); END IF;
  END LOOP;
  IF total <> 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/weights', 'sum_not_100', 'The weights add up to 100.')));
  END IF;
  IF p_adjust_bound IS NULL OR p_adjust_bound NOT IN (5, 10, 20, 100) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/adjust_bound', 'out_of_range', '5, 10, 20 or 100 (no limit).')));
  END IF;
  IF p_delay_ceiling IS NULL OR p_delay_ceiling < 1 OR p_delay_ceiling > 3650 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/delay_ceiling', 'out_of_range', 'A whole number from 1 to 3650 days.')));
  END IF;
  IF p_grace_days IS NULL OR p_grace_days < 0 OR p_grace_days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/grace_days', 'out_of_range', 'A whole number from 0 to 365 days.')));
  END IF;
  IF p_cost_ceiling_pct IS NULL OR p_cost_ceiling_pct < 1 OR p_cost_ceiling_pct > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cost_ceiling_pct', 'out_of_range', 'A whole number from 1 to 100.')));
  END IF;
  SELECT * INTO cur FROM public.company_score_config WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The configuration changed: reload it.')); END IF;
  before := jsonb_build_object('weights', cur.weights, 'adjust_bound', cur.adjust_bound, 'delay_ceiling', cur.delay_ceiling, 'grace_days', cur.grace_days, 'cost_ceiling_pct', cur.cost_ceiling_pct);
  UPDATE public.company_score_config SET weights = p_weights, adjust_bound = p_adjust_bound, delay_ceiling = p_delay_ceiling, grace_days = p_grace_days, cost_ceiling_pct = p_cost_ceiling_pct, version = version + 1,
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = 1;
  res := jsonb_build_object('weights', p_weights, 'adjust_bound', p_adjust_bound, 'delay_ceiling', p_delay_ceiling, 'grace_days', p_grace_days, 'cost_ceiling_pct', p_cost_ceiling_pct);
  PERFORM public.log_audit_write('company_score_config', 'company_score', '1', before, res, btrim(p_reason));
  RETURN public.company_score_config_json();
END $$;

-- The bounded manual adjustment of the total (points within the configured bound), reason required. Append only; 0 points clears it.
CREATE OR REPLACE FUNCTION company_score_set_adjustment(p_party uuid, p_points integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid := gen_random_uuid(); b integer;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.external_parties WHERE id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  SELECT adjust_bound INTO b FROM public.company_score_config WHERE id = 1;
  IF p_points IS NULL OR abs(p_points) > b THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/points', 'out_of_range', format('Between -%s and %s points.', b, b))));
  END IF;
  INSERT INTO public.company_score_adjustments (id, party_id, points, reason, entered_by) VALUES (nid, p_party, p_points, btrim(p_reason), public.app_actor());
  PERFORM public.log_audit_write('company_score_adjustment', 'company_score_adjustment', nid::text, NULL, jsonb_build_object('party_id', p_party, 'points', p_points), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'party_id', p_party, 'points', p_points, 'reason', btrim(p_reason));
END $$;

-- The latest manual adjustment of every company (or one), as the engine reads it.
CREATE OR REPLACE FUNCTION company_score_manual_json(p_party uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('adjustments', coalesce((SELECT jsonb_agg(jsonb_build_object('party_id', a.party_id, 'points', a.points, 'reason', a.reason,
               'entered_at', a.entered_at, 'entered_by', u.display_name))
             FROM (SELECT DISTINCT ON (party_id) * FROM public.company_score_adjustments WHERE p_party IS NULL OR party_id = p_party ORDER BY party_id, entered_at DESC, id) a
             LEFT JOIN public.users u ON u.id = a.entered_by WHERE a.points <> 0), '[]'::jsonb))
$$;

-- The first time each task was given to its company, from the audit log (the date the party was set on the task). Only the task id and the date leave this function.
CREATE OR REPLACE FUNCTION company_score_assign_dates() RETURNS TABLE (task_id uuid, assigned_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.entity_id::uuid, min(a.at) FROM public.audit_log a
   WHERE a.entity_type IN ('task', 'task_instance') AND a.entity_id ~ '^[0-9a-f-]{36}$' AND (a.after ->> 'external_party_id') IS NOT NULL
   GROUP BY a.entity_id
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['company_score_config_json()', 'admin_set_company_score_config(jsonb,integer,integer,integer,integer,text,integer)',
                           'company_score_set_adjustment(uuid,integer,text)', 'company_score_manual_json(uuid)', 'company_score_assign_dates()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_score_config_json(), admin_set_company_score_config(jsonb, integer, integer, integer, integer, text, integer), company_score_set_adjustment(uuid, integer, text), company_score_manual_json(uuid), company_score_assign_dates() TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): settings and manual adjustments with the master data (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''company_score_config''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''company_score_config'', ''company_score_adjustments''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.company_score_config, public.company_score_adjustments TO pmis_reset_owner;
