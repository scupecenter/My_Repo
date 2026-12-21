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
--   ticks.portfolio_review cadence 90 / notice 14 / escalation 7 days, notify_board and
--   include_benefits/gates/finance/demands true (the tick itself is OFF in pmo_ticks);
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
  '{"version": 1, "demand": {"intake_max_open_per_site": 5, "auto_create": true, "dedup_window_days": 90}, "gates": {"notify_on_decision": true, "due_default_days": 14, "late_threshold_days": 7, "kill_requires_manual_execution": true}, "automation": {"enabled": false}, "ticks": {"contract": {"notice_days": 30, "auto_terminate_expired": false}, "portfolio_review": {"cadence_days": 90, "notice_days": 14, "escalation_days": 7, "notify_board": true, "include_benefits": true, "include_gates": true, "include_finance": true, "include_demands": true}}, "governance": {"board_seat_default": "member"}, "approvals": {"pmo_areas_enabled": true}}'::jsonb,
  'PMO path settings (bundle J-2): demand intake, gate delivery, automation, tick parameters, governance and approvals.',
  now())
ON CONFLICT (key) DO NOTHING;

-- The central settings registry (9639) declares pmo.path once, with the complete seed default
-- above, so the completeness check stays empty and an admin sees the key in one place (the
-- 9658/9687 pattern). Global scope only: every reader reads the settings table.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.path', 'pmo', 'object', '{"version": 1, "demand": {"intake_max_open_per_site": 5, "auto_create": true, "dedup_window_days": 90}, "gates": {"notify_on_decision": true, "due_default_days": 14, "late_threshold_days": 7, "kill_requires_manual_execution": true}, "automation": {"enabled": false}, "ticks": {"contract": {"notice_days": 30, "auto_terminate_expired": false}, "portfolio_review": {"cadence_days": 90, "notice_days": 14, "escalation_days": 7, "notify_board": true, "include_benefits": true, "include_gates": true, "include_finance": true, "include_demands": true}}, "governance": {"board_seat_default": "member"}, "approvals": {"pmo_areas_enabled": true}}'::jsonb, 'admin_save_pmo_path_settings', '/settings/data/pmo-path', 'PMO path settings (migration 9677): demand intake, gate delivery, automation, tick parameters, governance and approvals. Automation is OFF by default.', 'settings registry PMO path key (9677): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","demand","gates","automation","ticks","governance","approvals"]}'::jsonb, '{"control":"json","section":"data/pmo-path","label_en":"PMO path settings","label_ar":"إعدادات مسار مكتب إدارة المشاريع","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/data/pmo-path","en":"PMO path settings screen","ar":"شاشة إعدادات مسار مكتب إدارة المشاريع"}]'::jsonb)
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
    '{"version": 1, "demand": {"intake_max_open_per_site": 5, "auto_create": true, "dedup_window_days": 90}, "gates": {"notify_on_decision": true, "due_default_days": 14, "late_threshold_days": 7, "kill_requires_manual_execution": true}, "automation": {"enabled": false}, "ticks": {"contract": {"notice_days": 30, "auto_terminate_expired": false}, "portfolio_review": {"cadence_days": 90, "notice_days": 14, "escalation_days": 7, "notify_board": true, "include_benefits": true, "include_gates": true, "include_finance": true, "include_demands": true}}, "governance": {"board_seat_default": "member"}, "approvals": {"pmo_areas_enabled": true}}'::jsonb)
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
    ELSE
      IF (p -> 'ticks' ? 'portfolio_review') THEN
        IF jsonb_typeof(p -> 'ticks' -> 'portfolio_review') <> 'object' THEN errs := errs || jsonb_build_object('path', '/ticks/portfolio_review', 'code', 'invalid', 'message', 'An object.');
        ELSE
          IF (p -> 'ticks' -> 'portfolio_review' ? 'cadence_days') AND NOT public.pmo_path_int_ok(p -> 'ticks' -> 'portfolio_review' -> 'cadence_days', 7, 365) THEN errs := errs || jsonb_build_object('path', '/ticks/portfolio_review/cadence_days', 'code', 'invalid', 'message', '7 to 365.'); END IF;
          IF (p -> 'ticks' -> 'portfolio_review' ? 'notice_days') AND NOT public.pmo_path_int_ok(p -> 'ticks' -> 'portfolio_review' -> 'notice_days', 0, 90) THEN errs := errs || jsonb_build_object('path', '/ticks/portfolio_review/notice_days', 'code', 'invalid', 'message', '0 to 90.'); END IF;
          IF (p -> 'ticks' -> 'portfolio_review' ? 'escalation_days') AND NOT public.pmo_path_int_ok(p -> 'ticks' -> 'portfolio_review' -> 'escalation_days', 0, 90) THEN errs := errs || jsonb_build_object('path', '/ticks/portfolio_review/escalation_days', 'code', 'invalid', 'message', '0 to 90.'); END IF;
          FOREACH k IN ARRAY ARRAY['notify_board', 'include_benefits', 'include_gates', 'include_finance', 'include_demands'] LOOP
            IF (p -> 'ticks' -> 'portfolio_review' ? k) AND jsonb_typeof(p -> 'ticks' -> 'portfolio_review' -> k) <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/ticks/portfolio_review/' || k, 'code', 'invalid', 'message', 'true or false.'); END IF;
          END LOOP;
        END IF;
      END IF;
      IF (p -> 'ticks' ? 'contract') THEN
      IF jsonb_typeof(p -> 'ticks' -> 'contract') <> 'object' THEN errs := errs || jsonb_build_object('path', '/ticks/contract', 'code', 'invalid', 'message', 'An object.');
      ELSE
        IF (p -> 'ticks' -> 'contract' ? 'notice_days') AND NOT public.pmo_path_int_ok(p -> 'ticks' -> 'contract' -> 'notice_days', 1, 365) THEN errs := errs || jsonb_build_object('path', '/ticks/contract/notice_days', 'code', 'invalid', 'message', '1 to 365.'); END IF;
        IF (p -> 'ticks' -> 'contract' ? 'auto_terminate_expired') AND jsonb_typeof(p -> 'ticks' -> 'contract' -> 'auto_terminate_expired') <> 'boolean' THEN errs := errs || jsonb_build_object('path', '/ticks/contract/auto_terminate_expired', 'code', 'invalid', 'message', 'true or false.'); END IF;
      END IF;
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
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gate_total bigint := 0; flows_n bigint := 0; flows_on bigint := 0; fires_n bigint := 0;
BEGIN
  -- The gate decisions table is created by a later-numbered migration (9795);
  -- the automation registry is 4297. Both are read only when present, so this
  -- migration applies in number order on a fresh database.
  IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.pmo_stage_gate_decisions' INTO gate_total;
  END IF;
  IF to_regclass('public.automation_flows') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*) FROM public.automation_flows WHERE trigger ->> 'kind' = 'pmo_event'$q$ INTO flows_n;
    EXECUTE $q$SELECT count(*) FROM public.automation_flows WHERE trigger ->> 'kind' = 'pmo_event' AND enabled$q$ INTO flows_on;
  END IF;
  IF to_regclass('public.automation_flow_fires') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.automation_flow_fires' INTO fires_n;
  END IF;
  RETURN jsonb_build_object(
    'demands_by_status', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      FROM (SELECT status, count(*) AS n FROM public.pmo_demands GROUP BY status) s),
    'demands_total', (SELECT count(*) FROM public.pmo_demands),
    'projects_from_demands', (SELECT count(*) FROM public.pmo_demand_projects),
    'gate_decisions_total', gate_total,
    'gate_deliveries', (SELECT coalesce(jsonb_object_agg(execution_state, n), '{}'::jsonb)
      FROM (SELECT execution_state, count(*) AS n FROM public.pmo_gate_decision_deliveries GROUP BY execution_state) s),
    'gate_kill_recorded', (SELECT count(*) FROM public.pmo_gate_execution_queue WHERE requested_action = 'kill' AND state = 'pending_manual'),
    'gate_hold_recorded', (SELECT count(*) FROM public.pmo_gate_execution_queue WHERE requested_action = 'hold' AND state = 'pending_manual'),
    'automation_flows', flows_n,
    'automation_flows_enabled', flows_on,
    'automation_fires', fires_n,
    'tick_runs_24h', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      FROM (SELECT status, count(*) AS n FROM public.pmo_tick_runs WHERE started_at >= now() - interval '24 hours' GROUP BY status) s),
    'settlements_by_status', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      FROM (SELECT status, count(*) AS n FROM public.pmo_settlements GROUP BY status) s),
    'last_reconciliation', (SELECT to_jsonb(r) FROM (SELECT * FROM public.pmo_reconciliation_runs ORDER BY created_at DESC LIMIT 1) r),
    'measured_at', now());
END $$;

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

-- Canonical PMO settings doors (architecture priority 1, 2026-12-12).
-- ONE definition of pmo_settings_json() / admin_save_pmo_settings(jsonb,text,integer):
-- the canonical text lives in #3916 (migration 9677); the identical text is carried in
-- #3863 (9612), #3871 (9795) and #3913 (9643) only so each of those branches applies
-- standalone before #3916 merges. Whichever copy applies last, the live functions are
-- byte-identical, so no section is ever silently overwritten by a divergent definition.
-- The document is the union of the three former documents, one home per section:
--   pmo.settings  -> version + export/allocation/reports/rounding/reconciliation/
--                    strategy/contracts/metrics (#3913)
--   pmo.demand    -> pmo_type (live from pmo.type), scoring_criteria, funding_ceiling,
--                    min_total_score, demand_version (#3863, threshold #3916/9675);
--                    served only to admin.settings viewers, as before
--   pmo.maturity  -> type, maturity_target_level, definitions, levels, can_edit,
--                    maturity_version (#3871)
-- admin_save_pmo_settings dispatches on payload shape: a demand payload
-- (pmo_type/scoring_criteria/funding_ceiling/min_total_score) writes pmo.demand under
-- the System Admin rule; a sections payload writes pmo.settings under the
-- admin.settings-edit rule. A payload mixing both is refused, so the single
-- If-Match version always names exactly one document. Extra keys already stored in
-- pmo.demand (for example min_total_score from 9675) are preserved on save.
CREATE OR REPLACE FUNCTION public.pmo_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  doc jsonb; demand jsonb; mat jsonb; mat_at timestamptz; mat_by uuid; live_type text;
  defs jsonb := '[]'::jsonb; lvls jsonb := '[]'::jsonb; target int;
  can_demand boolean;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- #3913 document (pmo.settings), documented defaults when the row is missing.
  SELECT jsonb_build_object(
    'version', coalesce((value ->> 'version')::int, 0),
    'export', coalesce(value -> 'export', '{"default_format":"xlsx","notify_on_done":false,"include_audit":false}'::jsonb),
    'allocation', coalesce(value -> 'allocation', '{"default_weekly_hours":40,"allow_overload":false}'::jsonb),
    'reports', coalesce(value -> 'reports', '{"default_scope":"all","include_unverified":false}'::jsonb),
    'rounding', coalesce(value -> 'rounding', '{"deviation_bound":0.01}'::jsonb),
    'reconciliation', coalesce(value -> 'reconciliation', '{"enabled":true}'::jsonb),
    'strategy', coalesce(value -> 'strategy', '{"fit_weight":30}'::jsonb),
    'contracts', coalesce(value -> 'contracts', '{"contractor_freshness_days":365}'::jsonb),
    'metrics', coalesce(value -> 'metrics', '{"scope_default":"all"}'::jsonb),
    'portfolio', coalesce(value -> 'portfolio', '{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}'::jsonb),
    'updated_at', updated_at,
    'updated_by', updated_by)
  INTO doc FROM public.settings WHERE key = 'pmo.settings';
  doc := coalesce(doc, jsonb_build_object('version', 0,
    'export', '{"default_format":"xlsx","notify_on_done":false,"include_audit":false}'::jsonb,
    'allocation', '{"default_weekly_hours":40,"allow_overload":false}'::jsonb,
    'reports', '{"default_scope":"all","include_unverified":false}'::jsonb,
    'rounding', '{"deviation_bound":0.01}'::jsonb,
    'reconciliation', '{"enabled":true}'::jsonb,
    'strategy', '{"fit_weight":30}'::jsonb,
    'contracts', '{"contractor_freshness_days":365}'::jsonb,
    'metrics', '{"scope_default":"all"}'::jsonb,
    'portfolio', '{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}'::jsonb,
    'updated_at', NULL::timestamptz,
    'updated_by', NULL::uuid));
  -- #3871 document (pmo.maturity + stage-gate definitions/levels when present).
  SELECT value, updated_at, updated_by INTO mat, mat_at, mat_by FROM public.settings WHERE key = 'pmo.maturity';
  target := coalesce(nullif((mat ->> 'target_level'), '')::int, 3);
  IF target < 1 OR target > 5 THEN target := 3; END IF;
  IF to_regprocedure('public.pmo_stage_gate_definitions_json()') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_stage_gate_definitions_json()' INTO defs;
  END IF;
  IF to_regprocedure('public.pmo_maturity_levels_json()') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_maturity_levels_json()' INTO lvls;
  END IF;
  SELECT s.value #>> '{}' INTO live_type FROM public.settings s WHERE s.key = 'pmo.type';
  doc := doc || jsonb_build_object(
    'type', CASE WHEN live_type IN ('supportive', 'controlling', 'directive', 'strategic') THEN live_type ELSE NULL END,
    'maturity_target_level', target,
    'maturity_version', public.settings_etag('pmo.maturity'),
    'maturity_updated_at', mat_at,
    'maturity_updated_by', mat_by,
    'can_edit', (public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'definitions', coalesce(defs, '[]'::jsonb),
    'levels', coalesce(lvls, '[]'::jsonb));
  -- #3863 document (pmo.demand), admin.settings viewers only, as before.
  can_demand := public.app_actor_is_admin('admin.settings', 'view')
             OR public.app_actor_is_admin('admin.settings', 'edit');
  IF can_demand THEN
    SELECT value INTO demand FROM public.settings WHERE key = 'pmo.demand';
    demand := coalesce(demand, '{}'::jsonb);
    doc := doc || jsonb_build_object(
      'pmo_type', CASE WHEN live_type IN ('supportive', 'controlling', 'directive', 'strategic')
                       THEN live_type ELSE 'controlling' END,
      'scoring_criteria', coalesce(demand -> 'scoring_criteria', '[]'::jsonb),
      'funding_ceiling', demand -> 'funding_ceiling',
      'min_total_score', coalesce((demand ->> 'min_total_score')::numeric, 3.00),
      'demand_version', coalesce((demand ->> 'version')::int, 1));
  END IF;
  RETURN doc;
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_pmo_settings(p_json jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor(); cur jsonb; before jsonb; after jsonb; v int;
  errs jsonb := '[]'::jsonb; crit jsonb; codes text[] := '{}'; w int := 0; c jsonb;
  ceiling numeric; live_type text; nv jsonb; is_demand boolean; is_sections boolean;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF p_json IS NULL OR jsonb_typeof(p_json) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'A settings document is required.'))));
  END IF;
  is_demand := p_json ?| ARRAY['pmo_type', 'scoring_criteria', 'funding_ceiling', 'min_total_score'];
  is_sections := p_json ?| ARRAY['export', 'allocation', 'reports', 'rounding', 'reconciliation', 'strategy', 'contracts', 'metrics', 'portfolio'];
  IF is_demand AND is_sections THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Save the demand settings and the PMO sections separately; one version names one document.'))));
  END IF;
  IF is_demand THEN
    -- #3863 write: System Admin only, criteria weights add to 100, type has one home.
    IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
      RAISE EXCEPTION 'pmo demand settings: System Admin only' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT (p_json ? 'pmo_type') OR NOT (p_json ? 'scoring_criteria') OR NOT (p_json ? 'funding_ceiling') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'pmo_type, scoring_criteria and funding_ceiling are required.'))));
    END IF;
    IF NOT ((p_json ->> 'pmo_type') IN ('supportive', 'controlling', 'directive', 'strategic')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/pmo_type', 'code', 'invalid', 'message', 'supportive, controlling, directive or strategic.'))));
    END IF;
    SELECT s.value #>> '{}' INTO live_type FROM public.settings s WHERE s.key = 'pmo.type';
    IF live_type IN ('supportive', 'controlling', 'directive', 'strategic')
       AND (p_json ->> 'pmo_type') <> live_type THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/pmo_type', 'code', 'invalid', 'message', 'The PMO type lives in the PMO type settings (PMO-13); change it there.'))));
    END IF;
    crit := p_json -> 'scoring_criteria';
    IF jsonb_typeof(crit) <> 'array' OR jsonb_array_length(crit) < 1 OR jsonb_array_length(crit) > 12 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria', 'code', 'invalid', 'message', '1 to 12 criteria.'))));
    END IF;
    FOR c IN SELECT jsonb_array_elements(crit) LOOP
      IF (c ->> 'code') IS NULL OR (c ->> 'code') !~ '^[a-z][a-z0-9_]{1,40}$' OR (c ->> 'code') = ANY (codes) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/code', 'code', 'invalid', 'message', 'Each criterion needs a unique code such as strategic_fit.'))));
      END IF;
      codes := codes || (c ->> 'code');
      IF (c ->> 'label_en') IS NULL OR char_length(btrim(c ->> 'label_en')) < 1 OR char_length(c ->> 'label_en') > 80 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/label_en', 'code', 'invalid', 'message', 'Each criterion needs a label of 1 to 80 characters.'))));
      END IF;
      IF (c ->> 'weight') IS NULL OR (c ->> 'weight')::int < 1 OR (c ->> 'weight')::int > 100 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/weight', 'code', 'out_of_range', 'message', 'Each weight is 1 to 100.'))));
      END IF;
      w := w + (c ->> 'weight')::int;
    END LOOP;
    IF w <> 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria', 'code', 'invalid', 'message', 'The weights must add to 100.'))));
    END IF;
    ceiling := (p_json ->> 'funding_ceiling')::numeric;
    IF ceiling IS NOT NULL AND ceiling < 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_ceiling', 'code', 'out_of_range', 'message', 'The ceiling is 0 or more, or empty for no ceiling.'))));
    END IF;
    IF (p_json ->> 'min_total_score') IS NOT NULL
       AND ((p_json ->> 'min_total_score')::numeric < 0 OR (p_json ->> 'min_total_score')::numeric > 5) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/min_total_score', 'code', 'out_of_range', 'message', 'The minimum score is 0 to 5 (0 disables the minimum).'))));
    END IF;
    INSERT INTO public.settings (key, value, description, updated_at)
      VALUES ('pmo.demand', '{"version":1}'::jsonb, 'PMO demand settings (canonical door, migration 9677).', now())
      ON CONFLICT (key) DO NOTHING;
    SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'pmo.demand' FOR UPDATE;
    v := coalesce((cur ->> 'version')::int, 1);
    IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := cur;
    -- Preserve every other stored key (min_total_score from 9675 above all):
    -- a save never silently drops a setting another migration added.
    nv := coalesce(cur, '{}'::jsonb) || jsonb_build_object(
      'scoring_criteria', crit, 'funding_ceiling', ceiling, 'version', v + 1)
      || CASE WHEN p_json ? 'min_total_score'
              THEN jsonb_build_object('min_total_score', (p_json ->> 'min_total_score')::numeric)
              ELSE '{}'::jsonb END;
    UPDATE public.settings SET value = nv, updated_by = a, updated_at = clock_timestamp() WHERE key = 'pmo.demand';
    PERFORM public.log_audit_write('pmo_settings_update', 'setting', 'pmo.demand', before, nv, btrim(p_reason));
    RETURN public.pmo_settings_json();
  END IF;
  -- #3913 write: the pmo.settings sections, admin.settings edit, partial merge.
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('pmo.settings', '{"version":0}'::jsonb, 'PMO settings document (migration 9643).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.settings' FOR UPDATE;
  cur := public.pmo_settings_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (p_json -> 'export' ->> 'default_format') IS NOT NULL AND (p_json -> 'export' ->> 'default_format') NOT IN ('xlsx', 'csv') THEN
    errs := errs || public.reg_err_item('/export/default_format', 'invalid', 'xlsx or csv.');
  END IF;
  IF (p_json -> 'allocation' ->> 'default_weekly_hours') IS NOT NULL AND ((p_json -> 'allocation' ->> 'default_weekly_hours')::numeric < 1 OR (p_json -> 'allocation' ->> 'default_weekly_hours')::numeric > 168) THEN
    errs := errs || public.reg_err_item('/allocation/default_weekly_hours', 'invalid', '1 to 168 hours.');
  END IF;
  IF (p_json -> 'rounding' ->> 'deviation_bound') IS NOT NULL AND ((p_json -> 'rounding' ->> 'deviation_bound')::numeric < 0 OR (p_json -> 'rounding' ->> 'deviation_bound')::numeric > 1) THEN
    errs := errs || public.reg_err_item('/rounding/deviation_bound', 'invalid', '0 to 1.');
  END IF;
  IF (p_json -> 'strategy' ->> 'fit_weight') IS NOT NULL AND ((p_json -> 'strategy' ->> 'fit_weight')::numeric < 0 OR (p_json -> 'strategy' ->> 'fit_weight')::numeric > 100) THEN
    errs := errs || public.reg_err_item('/strategy/fit_weight', 'invalid', '0 to 100.');
  END IF;
  IF (p_json -> 'contracts' ->> 'contractor_freshness_days') IS NOT NULL AND ((p_json -> 'contracts' ->> 'contractor_freshness_days')::numeric < 1 OR (p_json -> 'contracts' ->> 'contractor_freshness_days')::numeric > 3650) THEN
    errs := errs || public.reg_err_item('/contracts/contractor_freshness_days', 'invalid', '1 to 3650 days.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
      'version', v + 1,
      'export', (cur -> 'export') || coalesce(p_json -> 'export', '{}'::jsonb),
      'allocation', (cur -> 'allocation') || coalesce(p_json -> 'allocation', '{}'::jsonb),
      'reports', (cur -> 'reports') || coalesce(p_json -> 'reports', '{}'::jsonb),
      'rounding', (cur -> 'rounding') || coalesce(p_json -> 'rounding', '{}'::jsonb),
      'reconciliation', (cur -> 'reconciliation') || coalesce(p_json -> 'reconciliation', '{}'::jsonb),
      'strategy', (cur -> 'strategy') || coalesce(p_json -> 'strategy', '{}'::jsonb),
      'contracts', (cur -> 'contracts') || coalesce(p_json -> 'contracts', '{}'::jsonb),
      'metrics', (cur -> 'metrics') || coalesce(p_json -> 'metrics', '{}'::jsonb),
      'portfolio', (cur -> 'portfolio') || coalesce(p_json -> 'portfolio', '{}'::jsonb)),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'pmo.settings';
  after := public.pmo_settings_json();
  PERFORM public.log_audit_write('pmo_settings_update', 'setting', 'pmo.settings', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_settings_json()', 'admin_save_pmo_settings(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_settings_canonical_applied', 'workflow', NULL,
        jsonb_build_object('doors', jsonb_build_array('pmo_settings_json', 'admin_save_pmo_settings'),
          'home', 'migration 9677 (#3916)', 'identical_copies', jsonb_build_array(9612, 9643, 9795),
          'versions', jsonb_build_array('version', 'demand_version', 'maturity_version')),
        'Architecture priority 1: one canonical PMO settings definition (migration 9677).');
