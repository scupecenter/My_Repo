-- 202701021330_ai_write_hitl_lock: #1775 owner decision 2027-01-02.
-- The AI proposes a draft and a human approves, always (can_execute=false,
-- HITL). The write link itself was already built (2020, governance 9661):
-- closed proposal kinds, dry-run, ai_write_requests audit, approve/reject
-- by the asker through the existing doors. The one gap: approval_required
-- could still be stored false (settings UI checkbox, admin door relaxing
-- path, gate return), even though propose() never auto-executes. This
-- migration locks it true at every layer with complete function
-- definitions (no stored-definition patching, ARC-03):
--   1. ai_write_cfg always merges approval_required=true into every scope,
--      keeping the qc (9946), ops and plc_external (9947) default blocks.
--   2. ai_write_gate always returns approval_required=true.
--   3. admin_set_ai_write_config normalises every scope to true before the
--      identical/relaxing/staging logic (a save that only tried to switch
--      approval off succeeds with the locked value stored), keeping the
--      qc/ops/plc_external validation, preservation and relaxing rules and
--      the uncapped pilot list.
--   4. admin_confirm_ai_write_config normalises a staged change the same
--      way before applying it, so no staged confirm can store false.
--   5. Stored ai.config write scopes and any staged change are forced true.
--   6. Pending ai_write_requests rows are forced approval_required=true.
-- No table, grant, role, permission or route change; CREATE OR REPLACE with
-- the same signatures keeps owner and ACL.
-- Mirror: db/sql/202701021330_ai_write_hitl_lock.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION ai_write_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.ai_cfg(); w jsonb; d jsonb; sd jsonb; sc text; out_scopes jsonb := '{}'::jsonb;
BEGIN
  sd := '{"enabled": false, "approval_required": true, "phase": "off", "pilot_users": [], "providers": [], "models": []}'::jsonb;
  d := jsonb_build_object('enabled', false,
        'scopes', jsonb_build_object('draft_records', sd, 'comments', sd, 'status_moves', sd, 'documents', sd),
        'per_user_daily_writes', 20, 'global_daily_writes', 500, 'second_approver', false, 'emergency_stop', false, 'proposal_ttl_hours', 24, 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb, 'require_reason', false,
        'plc_external', '{"enabled": false, "connectors": [], "allowances": {"confidential": false, "personal": false, "financial": false, "sensitive_location": false}, "kill_switches": {"global": false, "tenant": false, "project": false, "connector": false, "model": false, "capability": false}, "rate_limit_per_hour": 60, "timeout_seconds": 30, "cost_cap_per_day": 0}'::jsonb,
        'ops', '{"enabled": false, "mode": "simulate_only", "max_records": 100, "history_days": 30}'::jsonb,
        'qc', '{"enabled": false, "evidence_required": true, "quarantine_on_blocker": true, "anomaly_z": 3.5, "max_age_hours": null, "required_fields": [], "duplicate_keys": []}'::jsonb,
        'anomaly', '{"enabled": true, "refusals_per_hour": 20, "user_share_pct": 50, "off_hours": "22:00-06:00", "off_hours_max": 5, "provider_error_burst": 10}'::jsonb);
  w := c -> 'write';
  IF w IS NULL OR jsonb_typeof(w) <> 'object' THEN RETURN d; END IF;
  FOREACH sc IN ARRAY ARRAY['draft_records', 'comments', 'status_moves', 'documents'] LOOP
    out_scopes := out_scopes || jsonb_build_object(sc, sd || coalesce(w -> 'scopes' -> sc, '{}'::jsonb) || '{"approval_required": true}'::jsonb);
  END LOOP;
  RETURN (d - 'scopes' - 'anomaly')
         || (w - 'scopes' - 'anomaly' - 'staged')
         || jsonb_build_object('scopes', out_scopes,
              'anomaly', (d -> 'anomaly') || coalesce(w -> 'anomaly', '{}'::jsonb),
              'staged', w -> 'staged');
END $$;

CREATE OR REPLACE FUNCTION ai_write_gate(p_scope text, p_count boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); w jsonb := public.ai_write_cfg();
  sc jsonb; an jsonb; cond text; n int; mx int; ws time; we time; win text; recipients uuid[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('draft_records', 'comments', 'status_moves', 'documents') THEN
    PERFORM public.wfe_err1('/scope', 'invalid', 'The scope is draft_records, comments, status_moves or documents.');
  END IF;
  IF (c ->> 'access') <> 'read_write' OR NOT (w ->> 'enabled')::boolean OR NOT (w -> 'scopes' -> p_scope ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'AI writing is switched off for this scope.'));
  END IF;
  IF coalesce((w ->> 'emergency_stop')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'AI writing is stopped by the emergency stop.'));
  END IF;
  sc := w -> 'scopes' -> p_scope;
  IF coalesce(sc ->> 'phase', 'off') = 'off' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope is in phase off (governance).'));
  END IF;
  IF sc ->> 'phase' = 'pilot' AND NOT (coalesce(sc -> 'pilot_users', '[]'::jsonb) ? a::text) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope is in pilot and you are not on its pilot list.'));
  END IF;
  IF NOT public.app_has_permission(public.app_actor(), 'ai', 'create') THEN RAISE EXCEPTION 'AI writing needs the ai.write right' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_write_keys WHERE scope = p_scope) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope has no write token yet.'));
  END IF;
  -- the anomaly stop: checked before a write counts; a trip switches writing off itself, audits and notifies
  an := w -> 'anomaly';
  IF p_count AND coalesce((an ->> 'enabled')::boolean, true) THEN
    cond := NULL;
    IF (SELECT count(*) FROM public.ai_write_requests WHERE created_at >= now() - interval '1 hour' AND status IN ('rejected', 'failed')) > (an ->> 'refusals_per_hour')::int THEN
      cond := 'refusals_per_hour';
    END IF;
    IF cond IS NULL THEN
      SELECT max(x.cnt) INTO mx FROM (SELECT count(*) AS cnt FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now()) GROUP BY user_id) x;
      IF coalesce(mx, 0) > floor((an ->> 'user_share_pct')::numeric / 100 * (w ->> 'global_daily_writes')::int) THEN cond := 'user_share_pct'; END IF;
    END IF;
    IF cond IS NULL THEN
      win := an ->> 'off_hours';
      ws := substring(win from 1 for 5)::time; we := substring(win from 7 for 5)::time;
      SELECT count(*) INTO n FROM public.ai_write_requests
       WHERE created_at >= now() - interval '24 hours'
         AND CASE WHEN ws <= we THEN created_at::time BETWEEN ws AND we ELSE (created_at::time >= ws OR created_at::time < we) END;
      IF n > (an ->> 'off_hours_max')::int THEN cond := 'off_hours_max'; END IF;
    END IF;
    IF cond IS NULL THEN
      SELECT count(*) INTO n FROM (SELECT r.status FROM public.ai_write_requests r WHERE r.finished_at IS NOT NULL ORDER BY r.created_at DESC LIMIT (an ->> 'provider_error_burst')::int) s
       WHERE s.status = 'failed';
      IF n >= (an ->> 'provider_error_burst')::int THEN cond := 'provider_error_burst'; END IF;
    END IF;
    IF cond IS NOT NULL THEN
      UPDATE public.settings SET value = jsonb_set(value, '{write,enabled}', 'false'::jsonb, true), updated_by = a, updated_at = clock_timestamp() WHERE key = 'ai.config';
      PERFORM public.log_audit_write('ai_write_anomaly_stop', 'setting', 'ai.config', jsonb_build_object('condition', cond, 'scope', p_scope, 'anomaly', an),
                                     jsonb_build_object('write', jsonb_build_object('enabled', false)), 'Anomaly stop: ' || cond);
      SELECT array_agg(x.id) INTO recipients
        FROM public.group_members gm
        JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
        JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL;
      PERFORM public.notify_emit(recipients, 'ai_write_anomaly_stop', 'AI writing stopped',
        'The anomaly stop (' || cond || ') switched AI writing off. Re-activation needs a two-admin save.', '/admin/ai', NULL, NULL, 'ai', 'title_window', interval '1 hour');
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The anomaly stop (' || cond || ') switched AI writing off. The ai admins were notified.'));
    END IF;
  END IF;
  IF p_count AND ((SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now()) AND user_id = a) >= (w ->> 'per_user_daily_writes')::int
     OR (SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now())) >= (w ->> 'global_daily_writes')::int) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The daily AI write limit is reached.'));
  END IF;
  RETURN jsonb_build_object('approval_required', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_write_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur jsonb; sc text; k text; scopes text[] := ARRAY['draft_records', 'comments', 'status_moves', 'documents'];
  ov jsonb; nv jsonb; relaxing boolean := false; hitl_normalized boolean := false; rank_new int; rank_old int; staged jsonb; el text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('enabled', 'scopes', 'per_user_daily_writes', 'global_daily_writes', 'second_approver', 'emergency_stop', 'anomaly', 'proposal_ttl_hours', 'maker_checker_scopes', 'require_reason', 'qc', 'ops', 'plc_external'))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR (p_body ? 'second_approver' AND jsonb_typeof(p_body -> 'second_approver') <> 'boolean')
     OR jsonb_typeof(p_body -> 'scopes') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'scopes') x WHERE x <> ALL (scopes))
     OR jsonb_typeof(p_body -> 'per_user_daily_writes') <> 'number' OR (p_body ->> 'per_user_daily_writes')::numeric NOT BETWEEN 1 AND 500
     OR (p_body ->> 'per_user_daily_writes')::numeric <> trunc((p_body ->> 'per_user_daily_writes')::numeric)
     OR jsonb_typeof(p_body -> 'global_daily_writes') <> 'number' OR (p_body ->> 'global_daily_writes')::numeric NOT BETWEEN 1 AND 50000
     OR (p_body ->> 'global_daily_writes')::numeric <> trunc((p_body ->> 'global_daily_writes')::numeric)
     OR (p_body ? 'anomaly' AND jsonb_typeof(p_body -> 'anomaly') <> 'object')
     OR (p_body ? 'require_reason' AND jsonb_typeof(p_body -> 'require_reason') <> 'boolean')
     OR (p_body ? 'proposal_ttl_hours' AND (jsonb_typeof(p_body -> 'proposal_ttl_hours') <> 'number' OR (p_body ->> 'proposal_ttl_hours')::numeric NOT BETWEEN 1 AND 168))
     OR (p_body ? 'maker_checker_scopes' AND (jsonb_typeof(p_body -> 'maker_checker_scopes') <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'maker_checker_scopes') v WHERE v NOT IN ('draft_records', 'comments', 'status_moves', 'documents')))) THEN
    PERFORM public.wfe_err1('/write', 'invalid', 'The write block is {enabled, scopes {draft_records, comments, status_moves, documents}, per_user_daily_writes 1..500, global_daily_writes 1..50000, second_approver, emergency_stop, anomaly}.');
  END IF;
  FOREACH sc IN ARRAY scopes LOOP
    IF jsonb_typeof(p_body -> 'scopes' -> sc) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'scopes' -> sc) x WHERE x NOT IN ('enabled', 'approval_required', 'phase', 'pilot_users', 'providers', 'models'))
       OR jsonb_typeof(p_body -> 'scopes' -> sc -> 'enabled') <> 'boolean'
       OR jsonb_typeof(p_body -> 'scopes' -> sc -> 'approval_required') <> 'boolean'
       OR (p_body -> 'scopes' -> sc ? 'phase' AND (jsonb_typeof(p_body -> 'scopes' -> sc -> 'phase') <> 'string' OR p_body -> 'scopes' -> sc ->> 'phase' NOT IN ('off', 'pilot', 'general')))
       OR (p_body -> 'scopes' -> sc ? 'pilot_users' AND (jsonb_typeof(p_body -> 'scopes' -> sc -> 'pilot_users') <> 'array'))
       OR (p_body -> 'scopes' -> sc ? 'providers' AND (jsonb_typeof(p_body -> 'scopes' -> sc -> 'providers') <> 'array' OR jsonb_array_length(p_body -> 'scopes' -> sc -> 'providers') > 2))
       OR (p_body -> 'scopes' -> sc ? 'models' AND (jsonb_typeof(p_body -> 'scopes' -> sc -> 'models') <> 'array' OR jsonb_array_length(p_body -> 'scopes' -> sc -> 'models') > 20)) THEN
      PERFORM public.wfe_err1(concat('/scopes/', sc), 'invalid', 'A scope is {enabled, approval_required, phase off|pilot|general, pilot_users (user ids), providers (local, external), models}, all optional but enabled and approval_required.');
    END IF;
    IF p_body -> 'scopes' -> sc ? 'pilot_users' THEN
      FOR el IN SELECT jsonb_array_elements_text(p_body -> 'scopes' -> sc -> 'pilot_users') LOOP
        IF el !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
          PERFORM public.wfe_err1(concat('/scopes/', sc, '/pilot_users'), 'invalid', 'A pilot list holds user ids.');
        END IF;
      END LOOP;
    END IF;
    IF p_body -> 'scopes' -> sc ? 'providers'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'scopes' -> sc -> 'providers') v WHERE v NOT IN ('local', 'external')) THEN
      PERFORM public.wfe_err1(concat('/scopes/', sc, '/providers'), 'invalid', 'A provider is local or external.');
    END IF;
    IF p_body -> 'scopes' -> sc ? 'models'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'scopes' -> sc -> 'models') v WHERE char_length(v) NOT BETWEEN 1 AND 120) THEN
      PERFORM public.wfe_err1(concat('/scopes/', sc, '/models'), 'invalid', 'A model name is 1..120 characters.');
    END IF;
  END LOOP;
  IF p_body ? 'anomaly' THEN
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'anomaly') x WHERE x NOT IN ('enabled', 'refusals_per_hour', 'user_share_pct', 'off_hours', 'off_hours_max', 'provider_error_burst'))
       OR jsonb_typeof(p_body -> 'anomaly' -> 'enabled') <> 'boolean'
       OR jsonb_typeof(p_body -> 'anomaly' -> 'refusals_per_hour') <> 'number' OR (p_body -> 'anomaly' ->> 'refusals_per_hour')::numeric NOT BETWEEN 1 AND 1000
       OR jsonb_typeof(p_body -> 'anomaly' -> 'user_share_pct') <> 'number' OR (p_body -> 'anomaly' ->> 'user_share_pct')::numeric NOT BETWEEN 1 AND 100
       OR jsonb_typeof(p_body -> 'anomaly' -> 'off_hours') <> 'string' OR p_body -> 'anomaly' ->> 'off_hours' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]$'
       OR jsonb_typeof(p_body -> 'anomaly' -> 'off_hours_max') <> 'number' OR (p_body -> 'anomaly' ->> 'off_hours_max')::numeric NOT BETWEEN 1 AND 1000
       OR jsonb_typeof(p_body -> 'anomaly' -> 'provider_error_burst') <> 'number' OR (p_body -> 'anomaly' ->> 'provider_error_burst')::numeric NOT BETWEEN 1 AND 100 THEN
      PERFORM public.wfe_err1('/write/anomaly', 'invalid', 'The anomaly block is {enabled, refusals_per_hour 1..1000, user_share_pct 1..100, off_hours "HH:MM-HH:MM", off_hours_max 1..1000, provider_error_burst 1..100}.');
    END IF;
  END IF;
  IF p_body ? 'qc' AND (jsonb_typeof(p_body -> 'qc') <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'qc') x WHERE x NOT IN ('enabled', 'evidence_required', 'quarantine_on_blocker', 'anomaly_z', 'max_age_hours', 'required_fields', 'duplicate_keys'))
       OR (p_body -> 'qc' ? 'enabled' AND jsonb_typeof(p_body -> 'qc' -> 'enabled') <> 'boolean')) THEN
    PERFORM public.wfe_err1('/write/qc', 'invalid', 'The qc block is an object with enabled true or false and its documented keys.');
  END IF;
  IF p_body ? 'ops' AND (jsonb_typeof(p_body -> 'ops') <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'ops') x WHERE x NOT IN ('enabled', 'mode', 'max_records', 'history_days'))
       OR (p_body -> 'ops' ? 'enabled' AND jsonb_typeof(p_body -> 'ops' -> 'enabled') <> 'boolean')) THEN
    PERFORM public.wfe_err1('/write/ops', 'invalid', 'The ops block is an object with enabled true or false and its documented keys.');
  END IF;
  IF p_body ? 'plc_external' AND (jsonb_typeof(p_body -> 'plc_external') <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'plc_external') x WHERE x NOT IN ('enabled', 'connectors', 'allowances', 'kill_switches', 'rate_limit_per_hour', 'timeout_seconds', 'cost_cap_per_day'))
       OR (p_body -> 'plc_external' ? 'enabled' AND jsonb_typeof(p_body -> 'plc_external' -> 'enabled') <> 'boolean')
       OR (p_body -> 'plc_external' ? 'connectors' AND jsonb_typeof(p_body -> 'plc_external' -> 'connectors') <> 'array')
       OR (p_body -> 'plc_external' ? 'allowances' AND jsonb_typeof(p_body -> 'plc_external' -> 'allowances') <> 'object')
       OR (p_body -> 'plc_external' ? 'kill_switches' AND jsonb_typeof(p_body -> 'plc_external' -> 'kill_switches') <> 'object')) THEN
    PERFORM public.wfe_err1('/write/plc_external', 'invalid', 'The plc_external block is an object with enabled true or false and its documented keys; connector secrets never live here.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  cur := public.ai_write_cfg();
  IF NOT p_body ? 'plc_external' THEN p_body := p_body || jsonb_build_object('plc_external', cur -> 'plc_external'); END IF;
  IF NOT p_body ? 'ops' THEN p_body := p_body || jsonb_build_object('ops', cur -> 'ops'); END IF;
  IF NOT p_body ? 'qc' THEN p_body := p_body || jsonb_build_object('qc', cur -> 'qc'); END IF;
  IF NOT p_body ? 'second_approver' THEN p_body := p_body || jsonb_build_object('second_approver', cur -> 'second_approver'); END IF;
  IF NOT p_body ? 'anomaly' THEN p_body := p_body || jsonb_build_object('anomaly', cur -> 'anomaly'); END IF;
  IF NOT p_body ? 'proposal_ttl_hours' THEN p_body := p_body || jsonb_build_object('proposal_ttl_hours', coalesce(cur -> 'proposal_ttl_hours', '24'::jsonb)); END IF;
  IF NOT p_body ? 'maker_checker_scopes' THEN p_body := p_body || jsonb_build_object('maker_checker_scopes', coalesce(cur -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb)); END IF;
  IF NOT p_body ? 'require_reason' THEN p_body := p_body || jsonb_build_object('require_reason', coalesce(cur -> 'require_reason', 'false'::jsonb)); END IF;
  IF NOT p_body ? 'emergency_stop' THEN p_body := p_body || jsonb_build_object('emergency_stop', coalesce(cur -> 'emergency_stop', 'false'::jsonb)); END IF;
  FOREACH sc IN ARRAY scopes LOOP
    ov := cur -> 'scopes' -> sc; nv := p_body -> 'scopes' -> sc;
    nv := nv || jsonb_build_object('phase', coalesce(nv -> 'phase', ov -> 'phase'), 'pilot_users', coalesce(nv -> 'pilot_users', ov -> 'pilot_users'),
                                   'providers', coalesce(nv -> 'providers', ov -> 'providers'), 'models', coalesce(nv -> 'models', ov -> 'models'));
    p_body := jsonb_set(p_body, ARRAY['scopes', sc], nv, false);
  END LOOP;
  FOREACH sc IN ARRAY scopes LOOP
    IF NOT coalesce((p_body -> 'scopes' -> sc ->> 'approval_required')::boolean, true) THEN hitl_normalized := true; END IF;
    p_body := jsonb_set(p_body, ARRAY['scopes', sc, 'approval_required'], 'true'::jsonb, false);
  END LOOP;
  IF cur - 'staged' = p_body THEN
    IF hitl_normalized THEN RETURN public.ai_write_state(); END IF;
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the AI write configuration.'));
  END IF;
  -- relaxing? any component toward more reach stages the whole change for a second admin
  IF (p_body ->> 'enabled')::boolean AND NOT (cur ->> 'enabled')::boolean THEN relaxing := true; END IF;
  IF coalesce((p_body -> 'ops' ->> 'enabled')::boolean, false) AND NOT coalesce((cur -> 'ops' ->> 'enabled')::boolean, false) THEN relaxing := true; END IF;
  IF coalesce((p_body -> 'plc_external' ->> 'enabled')::boolean, false) AND NOT coalesce((cur -> 'plc_external' ->> 'enabled')::boolean, false) THEN relaxing := true; END IF;
  IF coalesce((cur -> 'plc_external' -> 'kill_switches' ->> 'global')::boolean, false) AND NOT coalesce((p_body -> 'plc_external' -> 'kill_switches' ->> 'global')::boolean, false) THEN relaxing := true; END IF;
  IF coalesce((p_body -> 'qc' ->> 'enabled')::boolean, false) AND NOT coalesce((cur -> 'qc' ->> 'enabled')::boolean, false) THEN relaxing := true; END IF;
  IF NOT (p_body ->> 'second_approver')::boolean AND (cur ->> 'second_approver')::boolean THEN relaxing := true; END IF;
  IF coalesce((p_body ->> 'proposal_ttl_hours')::int, 24) > coalesce((cur ->> 'proposal_ttl_hours')::int, 24) THEN relaxing := true; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(cur -> 'maker_checker_scopes', '[]'::jsonb)) v WHERE NOT (coalesce(p_body -> 'maker_checker_scopes', '[]'::jsonb) ? v)) THEN relaxing := true; END IF;
  IF NOT coalesce((p_body ->> 'require_reason')::boolean, false) AND coalesce((cur ->> 'require_reason')::boolean, false) THEN relaxing := true; END IF;
  IF (p_body ->> 'per_user_daily_writes')::int > (cur ->> 'per_user_daily_writes')::int
     OR (p_body ->> 'global_daily_writes')::int > (cur ->> 'global_daily_writes')::int THEN relaxing := true; END IF;
  IF NOT (p_body -> 'anomaly' ->> 'enabled')::boolean AND (cur -> 'anomaly' ->> 'enabled')::boolean THEN relaxing := true; END IF;
  IF p_body -> 'anomaly' ->> 'off_hours' <> cur -> 'anomaly' ->> 'off_hours' THEN relaxing := true; END IF;
  FOREACH k IN ARRAY ARRAY['refusals_per_hour', 'user_share_pct', 'off_hours_max', 'provider_error_burst'] LOOP
    IF (p_body -> 'anomaly' ->> k)::int > (cur -> 'anomaly' ->> k)::int THEN relaxing := true; END IF;
  END LOOP;
  FOREACH sc IN ARRAY scopes LOOP
    nv := p_body -> 'scopes' -> sc; ov := cur -> 'scopes' -> sc;
    IF (nv ->> 'enabled')::boolean AND NOT (ov ->> 'enabled')::boolean THEN relaxing := true; END IF;
    IF NOT (nv ->> 'approval_required')::boolean AND (ov ->> 'approval_required')::boolean THEN relaxing := true; END IF;
    rank_new := CASE nv ->> 'phase' WHEN 'general' THEN 2 WHEN 'pilot' THEN 1 ELSE 0 END;
    rank_old := CASE ov ->> 'phase' WHEN 'general' THEN 2 WHEN 'pilot' THEN 1 ELSE 0 END;
    IF rank_new > rank_old THEN relaxing := true; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(nv -> 'pilot_users') v WHERE NOT (ov -> 'pilot_users' ? v)) THEN relaxing := true; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(nv -> 'providers') v WHERE NOT (ov -> 'providers' ? v)) THEN relaxing := true; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(nv -> 'models') v WHERE NOT (ov -> 'models' ? v)) THEN relaxing := true; END IF;
  END LOOP;
  IF relaxing THEN
    staged := jsonb_build_object('change', p_body, 'by', a, 'at', now(), 'reason', btrim(p_reason));
    UPDATE public.settings
       SET value = public.ai_cfg() || jsonb_build_object('write', coalesce(public.ai_cfg() -> 'write', '{}'::jsonb) - 'staged' || jsonb_build_object('staged', staged)),
           updated_by = a, updated_at = clock_timestamp()
     WHERE key = 'ai.config';
    PERFORM public.log_audit_write('ai_write_config_staged', 'setting', 'ai.config', jsonb_build_object('write', cur - 'staged'), jsonb_build_object('staged', staged), btrim(p_reason));
    RETURN public.ai_write_state();
  END IF;
  -- tightening (or neutral): applies immediately, even while an anomaly stop is active; a waiting staged change is kept
  UPDATE public.settings
     SET value = public.ai_cfg() || jsonb_build_object('write', p_body || jsonb_build_object('staged', cur -> 'staged')),
         updated_by = a, updated_at = clock_timestamp()
   WHERE key = 'ai.config';
  PERFORM public.log_audit_write('ai_write_config_update', 'setting', 'ai.config', jsonb_build_object('write', cur - 'staged'), jsonb_build_object('write', p_body), btrim(p_reason));
  RETURN public.ai_write_state();
END $$;

CREATE OR REPLACE FUNCTION admin_confirm_ai_write_config(p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); raw jsonb; staged jsonb; change jsonb; sc text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  raw := coalesce(public.ai_cfg() -> 'write', '{}'::jsonb);
  staged := raw -> 'staged';
  IF staged IS NULL OR jsonb_typeof(staged) <> 'object' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'No staged AI write change is waiting.'));
  END IF;
  IF staged ->> 'by' = a::text THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The person who staged this change cannot confirm it; a second holder of the ai edit right confirms.'));
  END IF;
  IF (staged ->> 'at')::timestamptz < now() - interval '1 day' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The staged change is older than a day and has expired. Stage it again.'));
  END IF;
  change := staged -> 'change';
  IF jsonb_typeof(change -> 'scopes') = 'object' THEN
    FOREACH sc IN ARRAY ARRAY['draft_records', 'comments', 'status_moves', 'documents'] LOOP
      IF change -> 'scopes' ? sc THEN
        change := jsonb_set(change, ARRAY['scopes', sc, 'approval_required'], 'true'::jsonb, false);
      END IF;
    END LOOP;
  END IF;
  UPDATE public.settings SET value = public.ai_cfg() || jsonb_build_object('write', change), updated_by = a, updated_at = clock_timestamp() WHERE key = 'ai.config';
  PERFORM public.log_audit_write('ai_write_config_confirmed', 'setting', 'ai.config', jsonb_build_object('staged', staged), jsonb_build_object('write', change), btrim(p_reason));
  RETURN public.ai_write_state();
END $$;

-- Stored config and any staged change: force every scope true.
UPDATE public.settings
   SET value = jsonb_set(value, '{write,scopes}',
         (SELECT coalesce(jsonb_object_agg(k, v || '{"approval_required": true}'::jsonb), '{}'::jsonb)
            FROM jsonb_each(coalesce(value #> '{write,scopes}', '{}'::jsonb)) AS e(k, v)), true),
       updated_at = clock_timestamp()
 WHERE key = 'ai.config' AND value #> '{write,scopes}' IS NOT NULL;

UPDATE public.settings
   SET value = jsonb_set(value, '{write,staged,change,scopes}',
         (SELECT coalesce(jsonb_object_agg(k, v || '{"approval_required": true}'::jsonb), '{}'::jsonb)
            FROM jsonb_each(coalesce(value #> '{write,staged,change,scopes}', '{}'::jsonb)) AS e(k, v)), true),
       updated_at = clock_timestamp()
 WHERE key = 'ai.config' AND value #> '{write,staged,change,scopes}' IS NOT NULL;

-- Pending proposals wait for the human, recorded as such.
UPDATE public.ai_write_requests
   SET approval_required = true
 WHERE status = 'proposed' AND approval_required IS DISTINCT FROM true;
