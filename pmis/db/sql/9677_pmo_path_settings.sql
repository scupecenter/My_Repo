-- 9677_pmo_path_settings: PMO bundle J-2, item 2 (the pmo.path settings document + path metrics).
-- Mirror: db/sql/9677_pmo_path_settings.sql (kept byte-identical to prisma/migrations/9677_pmo_path_settings/migration.sql).
--
-- WHAT THIS ADDS. The pmo.path settings document — separate from J-1's pmo.settings on purpose:
-- J-1's writer drops unknown sections, so extending its document would silently lose these keys.
-- The document holds the path's parameters; the tick on/off switches live in pmo_ticks (9673), the
-- demand threshold lives in pmo.demand (9675), and the PMO type lives in pmo.type — one home per
-- setting, no duplicates. Every value has a Settings UI (the PmoPathSettings page), a toggle where
-- it gates behaviour, and a default that is OFF where it gates behaviour:
--   demand.intake_max_open_per_site 5, demand.auto_create true, demand.dedup_window_days 90;
--   gates.notify_on_decision true, gates.due_default_days 14, gates.late_threshold_days 7,
--   gates.kill_requires_manual_execution true (a kill is never executed by a job in this bundle);
--   automation.enabled false (the registry emits nothing until a System Admin switches a flow on);
--   ticks.contract.notice_days 30, ticks.contract.auto_terminate_expired false;
--   governance.board_seat_default member;
--   approvals.pmo_areas_enabled true.
-- pmo_path_metrics() is the path's counter surface: demands by status, projects created from
-- demands, gate decisions delivered / failed / kill-recorded / hold-recorded, automation flows and
-- fires, tick runs in the last 24 hours, settlements by status, and the last reconciliation.
-- DEPENDENCIES. 9670–9676 (every table the metrics read), J-1 (the pmo.settings writer pattern
-- this writer follows), #3863 (pmo.demand — the threshold is NOT duplicated here).
-- RESET. None: a settings document is configuration.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.path',
  '{"version": 1, "demand": {"intake_max_open_per_site": 5, "auto_create": true, "dedup_window_days": 90}, "gates": {"notify_on_decision": true, "due_default_days": 14, "late_threshold_days": 7, "kill_requires_manual_execution": true}, "automation": {"enabled": false}, "ticks": {"contract": {"notice_days": 30, "auto_terminate_expired": false}}, "governance": {"board_seat_default": "member"}, "approvals": {"pmo_areas_enabled": true}}'::jsonb,
  'PMO path settings (bundle J-2): demand intake, gate delivery, automation, tick parameters, governance and approvals.',
  now())
ON CONFLICT (key) DO NOTHING;

-- Reads one dotted path out of the pmo.path document (pmo_path_setting('gates.late_threshold_days')
-- returns 7). NULL when the document or the path is missing — every caller supplies its default.
CREATE OR REPLACE FUNCTION public.pmo_path_setting(p_path text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE doc jsonb; node jsonb; seg text;
BEGIN
  SELECT value INTO doc FROM public.settings WHERE key = 'pmo.path';
  IF doc IS NULL THEN RETURN NULL; END IF;
  node := doc;
  FOREACH seg IN ARRAY string_to_array(p_path, '.') LOOP
    IF jsonb_typeof(node) <> 'object' THEN RETURN NULL; END IF;
    node := node -> seg;
    IF node IS NULL THEN RETURN NULL; END IF;
  END LOOP;
  RETURN node;
END $$;

-- The whole pmo.path document, for the API read. The seeded defaults when the row is missing.
CREATE OR REPLACE FUNCTION public.pmo_path_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'pmo.path'),
    '{"version": 1, "demand": {"intake_max_open_per_site": 5, "auto_create": true, "dedup_window_days": 90}, "gates": {"notify_on_decision": true, "due_default_days": 14, "late_threshold_days": 7, "kill_requires_manual_execution": true}, "automation": {"enabled": false}, "ticks": {"contract": {"notice_days": 30, "auto_terminate_expired": false}}, "governance": {"board_seat_default": "member"}, "approvals": {"pmo_areas_enabled": true}}'::jsonb)
$$;

-- True when a jsonb value is a whole number inside [p_min, p_max]. Never raises on bad input.
CREATE OR REPLACE FUNCTION public.pmo_path_int_ok(v jsonb, p_min int, p_max int) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN v IS NULL THEN false
    WHEN jsonb_typeof(v) <> 'number' THEN false
    WHEN v::text ~ '^-?[0-9]+$' THEN (v::text)::int BETWEEN p_min AND p_max
    ELSE false END
$$;

-- Validates a pmo.path write: known sections only, and every value inside its range.
CREATE OR REPLACE FUNCTION public.pmo_path_settings_validate(p jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'A settings object.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('demand', 'gates', 'automation', 'ticks', 'governance', 'approvals') THEN
      errs := errs || jsonb_build_object('path', '/' || k, 'code', 'invalid', 'message', 'Unknown section.');
    END IF;
  END LOOP;
  IF p ? 'demand' THEN
    IF jsonb_typeof(p -> 'demand') <> 'object' THEN errs := errs || jsonb_build_object('path', '/demand', 'code', 'invalid', 'message', 'An object.');
    ELSE
      IF (p -> 'demand' ? 'intake_max_open_per_site') AND NOT public.pmo_path_int_ok(p -> 'demand' -> 'intake_max_open_per_site', 1, 50) THEN errs := errs || jsonb_build_object('path', '/demand/intake_max_open_per_site', 'code', 'invalid', 'message', '1 to 50.'); END IF;
      IF (p -> 'demand' ? 'auto_create') AND jsonb_typeof(p -> 'demand' -> 'auto_create') <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/demand/auto_create', 'code', 'invalid', 'message', 'true or false.'); END IF;
      IF (p -> 'demand' ? 'dedup_window_days') AND NOT public.pmo_path_int_ok(p -> 'demand' -> 'dedup_window_days', 0, 365) THEN errs := errs || jsonb_build_object('path', '/demand/dedup_window_days', 'code', 'invalid', 'message', '0 to 365.'); END IF;
      IF (p -> 'demand' ? 'min_total_score') THEN errs := errs || jsonb_build_object('path', '/demand/min_total_score', 'code', 'invalid', 'message', 'The threshold lives in pmo.demand, not here.'); END IF;
    END IF;
  END IF;
  IF p ? 'gates' THEN
    IF jsonb_typeof(p -> 'gates') <> 'object' THEN errs := errs || jsonb_build_object('path', '/gates', 'code', 'invalid', 'message', 'An object.');
    ELSE
      IF (p -> 'gates' ? 'notify_on_decision') AND jsonb_typeof(p -> 'gates' -> 'notify_on_decision') <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/gates/notify_on_decision', 'code', 'invalid', 'message', 'true or false.'); END IF;
      IF (p -> 'gates' ? 'due_default_days') AND NOT public.pmo_path_int_ok(p -> 'gates' -> 'due_default_days', 1, 90) THEN errs := errs || jsonb_build_object('path', '/gates/due_default_days', 'code', 'invalid', 'message', '1 to 90.'); END IF;
      IF (p -> 'gates' ? 'late_threshold_days') AND NOT public.pmo_path_int_ok(p -> 'gates' -> 'late_threshold_days', 1, 30) THEN errs := errs || jsonb_build_object('path', '/gates/late_threshold_days', 'code', 'invalid', 'message', '1 to 30.'); END IF;
      IF (p -> 'gates' ? 'kill_requires_manual_execution') AND jsonb_typeof(p -> 'gates' -> 'kill_requires_manual_execution') <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/gates/kill_requires_manual_execution', 'code', 'invalid', 'message', 'true or false.'); END IF;
    END IF;
  END IF;
  IF p ? 'automation' THEN
    IF jsonb_typeof(p -> 'automation') <> 'object' THEN errs := errs || jsonb_build_object('path', '/automation', 'code', 'invalid', 'message', 'An object.');
    ELSIF (p -> 'automation' ? 'enabled') AND jsonb_typeof(p -> 'automation' -> 'enabled') <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/automation/enabled', 'code', 'invalid', 'message', 'true or false.'); END IF;
  END IF;
  IF p ? 'ticks' THEN
    IF jsonb_typeof(p -> 'ticks') <> 'object' THEN errs := errs || jsonb_build_object('path', '/ticks', 'code', 'invalid', 'message', 'An object.');
    ELSIF (p -> 'ticks' ? 'contract') THEN
      IF jsonb_typeof(p -> 'ticks' -> 'contract') <> 'object' THEN errs := errs || jsonb_build_object('path', '/ticks/contract', 'code', 'invalid', 'message', 'An object.');
      ELSE
        IF (p -> 'ticks' -> 'contract' ? 'notice_days') AND NOT public.pmo_path_int_ok(p -> 'ticks' -> 'contract' -> 'notice_days', 1, 365) THEN errs := errs || jsonb_build_object('path', '/ticks/contract/notice_days', 'code', 'invalid', 'message', '1 to 365.'); END IF;
        IF (p -> 'ticks' -> 'contract' ? 'auto_terminate_expired') AND jsonb_typeof(p -> 'ticks' -> 'contract' -> 'auto_terminate_expired') <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/ticks/contract/auto_terminate_expired', 'code', 'invalid', 'message', 'true or false.'); END IF;
      END IF;
    END IF;
  END IF;
  IF p ? 'governance' THEN
    IF jsonb_typeof(p -> 'governance') <> 'object' THEN errs := errs || jsonb_build_object('path', '/governance', 'code', 'invalid', 'message', 'An object.');
    ELSIF (p -> 'governance' ? 'board_seat_default') AND (p -> 'governance' ->> 'board_seat_default') NOT IN ('chair', 'member') THEN errs := errs || jsonb_build_object('path', '/governance/board_seat_default', 'code', 'invalid', 'message', 'chair or member.'); END IF;
  END IF;
  IF p ? 'approvals' THEN
    IF jsonb_typeof(p -> 'approvals') <> 'object' THEN errs := errs || jsonb_build_object('path', '/approvals', 'code', 'invalid', 'message', 'An object.');
    ELSIF (p -> 'approvals' ? 'pmo_areas_enabled') AND jsonb_typeof(p -> 'approvals' -> 'pmo_areas_enabled') <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/approvals/pmo_areas_enabled', 'code', 'invalid', 'message', 'true or false.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
END $$;

-- Deep-merges a patch into a document, key by key: only the keys sent change, the rest of the
-- document is kept. A partial PUT can never drop a sibling key.
CREATE OR REPLACE FUNCTION public.pmo_path_deep_merge(p_base jsonb, p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_doc jsonb := coalesce(p_base, '{}'::jsonb); k text; bv jsonb; pv jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN RETURN out_doc; END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    bv := out_doc -> k; pv := p_patch -> k;
    IF jsonb_typeof(bv) = 'object' AND jsonb_typeof(pv) = 'object' THEN
      out_doc := jsonb_set(out_doc, ARRAY[k], public.pmo_path_deep_merge(bv, pv));
    ELSE
      out_doc := jsonb_set(out_doc, ARRAY[k], pv);
    END IF;
  END LOOP;
  RETURN out_doc;
END $$;

-- Saves the pmo.path document (System Admin, reason, optimistic version — the J-1 writer pattern).
-- Only the keys sent change; the rest of the document is kept; the version rises by one.
CREATE OR REPLACE FUNCTION public.admin_save_pmo_path_settings(p_settings jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  current_doc jsonb; new_doc jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.pmo_path_settings_validate(p_settings);
  SELECT value INTO current_doc FROM public.settings WHERE key = 'pmo.path' FOR UPDATE;
  IF current_doc IS NULL THEN
    current_doc := public.pmo_path_settings_json();
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('pmo.path', current_doc, 'PMO path settings (bundle J-2).', now())
    ON CONFLICT (key) DO NOTHING;
    SELECT value INTO current_doc FROM public.settings WHERE key = 'pmo.path' FOR UPDATE;
  END IF;
  IF p_version IS NOT NULL AND p_version <> coalesce((current_doc ->> 'version')::int, 1) THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them. Reload and try again.', 'current_version', coalesce((current_doc ->> 'version')::int, 1)));
  END IF;
  new_doc := public.pmo_path_deep_merge(current_doc, p_settings);
  new_doc := jsonb_set(new_doc, '{version}', to_jsonb(coalesce((current_doc ->> 'version')::int, 1) + 1));
  UPDATE public.settings SET value = new_doc, updated_at = now() WHERE key = 'pmo.path';
  PERFORM public.log_audit_write('admin_save_pmo_path_settings', 'settings', 'pmo.path', current_doc, new_doc, why);
  RETURN jsonb_build_object('settings', new_doc, 'version', (new_doc ->> 'version')::int);
END $$;

-- The path's counters, in one read: demands, projects from demands, gate delivery, automation,
-- ticks, settlements and the last reconciliation.
CREATE OR REPLACE FUNCTION public.pmo_path_metrics() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'demands_by_status', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      FROM (SELECT status, count(*) AS n FROM public.pmo_demands GROUP BY status) s),
    'demands_total', (SELECT count(*) FROM public.pmo_demands),
    'projects_from_demands', (SELECT count(*) FROM public.pmo_demand_projects),
    'gate_decisions_total', (SELECT count(*) FROM public.pmo_stage_gate_decisions),
    'gate_deliveries', (SELECT coalesce(jsonb_object_agg(execution_state, n), '{}'::jsonb)
      FROM (SELECT execution_state, count(*) AS n FROM public.pmo_gate_decision_deliveries GROUP BY execution_state) s),
    'gate_kill_recorded', (SELECT count(*) FROM public.pmo_gate_execution_queue WHERE requested_action = 'kill' AND state = 'pending_manual'),
    'gate_hold_recorded', (SELECT count(*) FROM public.pmo_gate_execution_queue WHERE requested_action = 'hold' AND state = 'pending_manual'),
    'automation_flows', (SELECT count(*) FROM public.automation_flows WHERE trigger ->> 'kind' = 'pmo_event'),
    'automation_flows_enabled', (SELECT count(*) FROM public.automation_flows WHERE trigger ->> 'kind' = 'pmo_event' AND enabled),
    'automation_fires', (SELECT count(*) FROM public.automation_flow_fires),
    'tick_runs_24h', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      FROM (SELECT status, count(*) AS n FROM public.pmo_tick_runs WHERE started_at >= now() - interval '24 hours' GROUP BY status) s),
    'settlements_by_status', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      FROM (SELECT status, count(*) AS n FROM public.pmo_settlements GROUP BY status) s),
    'last_reconciliation', (SELECT to_jsonb(r) FROM (SELECT * FROM public.pmo_reconciliation_runs ORDER BY created_at DESC LIMIT 1) r),
    'measured_at', now())
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_path_setting(text)', 'pmo_path_settings_json()', 'pmo_path_int_ok(jsonb,int,int)', 'pmo_path_settings_validate(jsonb)', 'pmo_path_deep_merge(jsonb,jsonb)',
    'admin_save_pmo_path_settings(jsonb,text,integer)', 'pmo_path_metrics()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_path_setting(text)', 'pmo_path_settings_json()',
      'admin_save_pmo_path_settings(jsonb,text,integer)', 'pmo_path_metrics()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_settings_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pmo.path', 'version', 1,
          'doors', jsonb_build_array('pmo_path_setting', 'pmo_path_settings_json', 'pmo_path_deep_merge', 'admin_save_pmo_path_settings', 'pmo_path_metrics')),
        'PMO path: the pmo.path settings document and the path metrics (migration 9677).');
