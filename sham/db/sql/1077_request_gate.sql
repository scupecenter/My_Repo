-- 1077_request_gate (decX10): a site that has no approved procurement or no access request stays visible in the Plan page and the
-- Create plan list, with a warning that says why; only the field-trip request is blocked (the 422 of 0825, unchanged by default).
-- The two conditions become switches in the existing Settings > My Work > Daily Plan (daily_plan.settings.request_gate
-- {procurement, access}), both on by default, so today's behaviour does not change until an admin switches one off.
-- Additive: two helper functions, and field_trip_request / field_trip_status / dp_cfg / admin_set_daily_plan_settings are patched IN PLACE and
-- idempotently (anchor checks raise when the text moved). No table, no permission change, nothing is hidden or deleted.
-- Mirror: db/sql/1077_request_gate.sql (kept byte-identical to apps/api/prisma/migrations/1077_request_gate/migration.sql).

SELECT set_config('app.region_ids', '*', true);

-- 1. The switch value (true when the stored setting does not say otherwise).
CREATE OR REPLACE FUNCTION trip_gate(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((public.dp_cfg() -> 'request_gate' ->> p_kind)::boolean, true)
$$;

-- 2. What stops a field-trip request at one site now (the switches applied): the same two tests the request door makes.
CREATE OR REPLACE FUNCTION trip_blockers(p_site uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'procurement', public.trip_gate('procurement')
      AND EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN ('procurement', 'procurement_hlc') AND r.site_id = p_site AND r.state <> 'voided')
      AND NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN ('procurement', 'procurement_hlc') AND r.site_id = p_site AND r.state = 'approved'),
    'access', public.trip_gate('access')
      AND NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN ('permits_hse', 'permits_hse_te', 'permits_hse_acq', 'permits_hse_om')
                      AND r.site_id = p_site AND r.state <> 'voided' AND coalesce(r.data ->> 'request_kind', 'access_permit') = 'access_permit'))
$$;

DO $$
DECLARE
  def text;
  n integer;
  a1 text := 'IF EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN (''procurement'', ''procurement_hlc'')';
  a2 text := 'IF NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN (''permits_hse'', ''permits_hse_te''';
  s1 text := '  RETURN jsonb_build_object(';
  o1 text := '''open_problems'', prob.n,';
  c1 text := '''discipline_view'', ''{"enabled": true}''::jsonb,';
  k1 text := '''reminder_hour'', ''discipline_view'') THEN';
  v1 text := '  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', errs)); END IF;';
  v_add text := $blk$  -- the request gate (1077): the two switches of the field-trip request door (optional: absent keeps the stored value)
  IF p_body ? 'request_gate' THEN
    IF jsonb_typeof(p_body -> 'request_gate') IS DISTINCT FROM 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'request_gate') kk WHERE kk NOT IN ('procurement', 'access'))
       OR (p_body -> 'request_gate' ? 'procurement' AND jsonb_typeof(p_body -> 'request_gate' -> 'procurement') IS DISTINCT FROM 'boolean')
       OR (p_body -> 'request_gate' ? 'access' AND jsonb_typeof(p_body -> 'request_gate' -> 'access') IS DISTINCT FROM 'boolean') THEN
      errs := errs || public.reg_err_item('/request_gate', 'invalid', 'An object {procurement: true|false, access: true|false}: which prerequisites block a field-trip request.');
    END IF;
  END IF;
$blk$;
  n1 text := '''version'', (cur ->> ''version'')::integer + 1);';
  n_add text := '''request_gate'', jsonb_build_object(''procurement'', coalesce((p_body -> ''request_gate'' ->> ''procurement'')::boolean, (cur -> ''request_gate'' ->> ''procurement'')::boolean, true), ''access'', coalesce((p_body -> ''request_gate'' ->> ''access'')::boolean, (cur -> ''request_gate'' ->> ''access'')::boolean, true)),
                           ''version'', (cur ->> ''version'')::integer + 1);';
BEGIN
  -- field_trip_request: the two prerequisite tests honour the switches
  def := pg_get_functiondef('public.field_trip_request(uuid, uuid, uuid[], date, date, boolean, boolean, boolean, text, text)'::regprocedure);
  IF position('trip_gate' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a1, ''))) / length(a1) <> 1 THEN RAISE EXCEPTION 'field_trip_request(): the procurement test is not where it was'; END IF;
    IF (length(def) - length(replace(def, a2, ''))) / length(a2) <> 1 THEN RAISE EXCEPTION 'field_trip_request(): the access test is not where it was'; END IF;
    EXECUTE replace(replace(def, a1, 'IF public.trip_gate(''procurement'') AND EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN (''procurement'', ''procurement_hlc'')'),
                    a2, 'IF public.trip_gate(''access'') AND NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN (''permits_hse'', ''permits_hse_te''');
  END IF;

  -- field_trip_status: the answer gains blockers {procurement, access} (true = the request door is closed for that reason)
  def := pg_get_functiondef('public.field_trip_status(uuid)'::regprocedure);
  IF position('trip_blockers' IN def) = 0 THEN
    IF (length(def) - length(replace(def, s1, ''))) / length(s1) <> 1 THEN RAISE EXCEPTION 'field_trip_status(): the result anchor is not where it was'; END IF;
    EXECUTE replace(def, s1, '  RETURN jsonb_build_object(''blockers'', public.trip_blockers(p_site),');
  END IF;

  -- dp_needs_action: every Create-plan candidate carries its blockers (the site stays in the list)
  def := pg_get_functiondef('public.dp_needs_action(integer)'::regprocedure);
  IF position('trip_blockers' IN def) = 0 THEN
    IF (length(def) - length(replace(def, o1, ''))) / length(o1) <> 1 THEN RAISE EXCEPTION 'dp_needs_action(): the open_problems anchor is not where it was'; END IF;
    EXECUTE replace(def, o1, o1 || ' ''blockers'', public.trip_blockers(s.id),');
  END IF;

  -- dp_cfg: the default of the switches (the stored value wins, as for every daily-plan setting)
  def := pg_get_functiondef('public.dp_cfg()'::regprocedure);
  IF position('request_gate' IN def) = 0 THEN
    IF position(c1 IN def) = 0 THEN RAISE EXCEPTION 'dp_cfg() has no discipline_view default to patch'; END IF;
    EXECUTE replace(def, c1, c1 || ' ''request_gate'', ''{"procurement": true, "access": true}''::jsonb,');
  END IF;

  -- admin_set_daily_plan_settings: the closed body accepts request_gate (optional) and keeps it in the stored value
  def := pg_get_functiondef('public.admin_set_daily_plan_settings(jsonb, text, integer)'::regprocedure);
  IF position('request_gate' IN def) = 0 THEN
    IF position(k1 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_daily_plan_settings(): the key list is not where it was'; END IF;
    IF position(v1 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_daily_plan_settings(): the validation tail is not where it was'; END IF;
    IF position(n1 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_daily_plan_settings(): the stored value is not where it was'; END IF;
    EXECUTE replace(replace(replace(def, k1, '''reminder_hour'', ''discipline_view'', ''request_gate'') THEN'), v1, v_add || v1), n1, n_add);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['trip_gate(text)', 'trip_blockers(uuid)', 'field_trip_request(uuid, uuid, uuid[], date, date, boolean, boolean, boolean, text, text)',
                           'field_trip_status(uuid)', 'dp_needs_action(integer)', 'dp_cfg()', 'admin_set_daily_plan_settings(jsonb, text, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF f NOT LIKE 'trip\_%' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('request_gate_applied', 'workflow', NULL,
        jsonb_build_object('daily_plan.settings', 'request_gate {procurement, access}, both on by default'),
        'The field-trip request prerequisites became two switches in Settings > My Work > Daily Plan (migration 1077, decision decX10).');
