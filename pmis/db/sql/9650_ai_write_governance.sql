-- 9650: AI write governance (stacked on 2020). Design: docs/spec/ai-write-governance.md, adopted 2026-12-10 with all five owner
-- questions settled per their recommendations (review table: yes; stage-and-confirm pair: yes; anomaly defaults as below; 90-day
-- key rotation surfacing: yes; pilot phase with a named-people list: yes). Everything stays off by default: no scope leaves
-- phase `off` and the anomaly stop cannot trip while the write side is off.
-- Mirror of this file: apps/api/prisma/migrations/9650_ai_write_governance/migration.sql (kept byte-identical).
--
-- WHAT.
--   * ai.config.write gains per-scope phase (off|pilot|general), pilot_users (uuid list), providers and models (allowlists),
--     and the anomaly block {enabled, refusals_per_hour, user_share_pct, off_hours, off_hours_max, provider_error_burst} with the
--     adopted defaults {true, 20, 50, '22:00-06:00', 5, 10}. Old stored blocks keep working: ai_write_cfg() deep-merges defaults.
--     Every value changes only through the full settings door (ai edit for all regions, reason, If-Match, audit) - no new key.
--   * Two-admin save (rule 2/8/9): a RELAXING change (toward on, toward general, added pilot people, wider provider/model
--     allowlists, higher caps or anomaly thresholds, second_approver off, anomaly off, a changed off-hours window) is STAGED, not
--     applied; admin_confirm_ai_write_config by a SECOND holder of the ai edit right (never the stager; reason; If-Match) applies
--     it. A staged change older than a day is expired. Tightening always applies immediately, even while an anomaly stop is
--     active (break-glass). Re-activation after a stop is enabled false->true, hence relaxing, hence two-admin.
--   * Anomaly stop (rule 6): ai_write_gate (now VOLATILE) checks the anomaly block before a write counts. On a trip it sets
--     write.enabled false itself, writes an audit row and notifies the System Admins in-app (dedupe one hour). Refusals are the
--     rejected+failed proposals of the last hour; the provider burst is the newest N settled proposals all failed; the off-hours
--     count is the last 24 hours inside the window (the window is local server time).
--   * Table ai_governance_reviews (rule 7): one row per monthly governance review (what was checked, by whom, the findings),
--     written by governance_review_mark (ai edit, reason, audit). KEEP, never deleted by the product, exempt from the sweep.
--   * State door: per-scope key age and rotation_due (90 days), the staged change, the last review, weekly proposal counts by
--     status and the top refusal reasons (30 days). Non-admins see their usable scopes honour phase and pilot membership.
--   * Proposals: the scope's provider and model allowlists are enforced in ai_write_propose; an empty allowlist allows nothing.
--   * Table rules: RLS on + forced (door policy for pmis_definer), KEEP in data_reset_plan(), pmis_reset_owner grant.

SELECT set_config('app.region_ids', '*', true);

-- 1. The review table (owner question 1).
CREATE TABLE IF NOT EXISTS ai_governance_reviews (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewer   uuid NOT NULL,
  checked    jsonb NOT NULL DEFAULT '[]'::jsonb,
  findings   text NOT NULL CHECK (char_length(findings) BETWEEN 1 AND 4000),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE ai_governance_reviews IS 'AI write governance (9650): one row per monthly governance review (what was checked, by whom, the findings). KEEP, never deleted by the product, exempt from the retention sweep.';

ALTER TABLE ai_governance_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_governance_reviews FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_governance_reviews' AND policyname = 'ai_governance_reviews_door') THEN
    CREATE POLICY ai_governance_reviews_door ON ai_governance_reviews FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 2. The write block as stored, with the governance defaults deep-merged per scope and for the anomaly block. `staged` is the
--    two-admin holding slot: written only by the setter, applied only by the confirmer, never accepted from a client body.
CREATE OR REPLACE FUNCTION ai_write_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.ai_cfg(); w jsonb; d jsonb; sd jsonb; sc text; out_scopes jsonb := '{}'::jsonb;
BEGIN
  sd := '{"enabled": false, "approval_required": true, "phase": "off", "pilot_users": [], "providers": [], "models": []}'::jsonb;
  d := jsonb_build_object('enabled', false,
        'scopes', jsonb_build_object('draft_records', sd, 'comments', sd, 'status_moves', sd, 'documents', sd),
        'per_user_daily_writes', 20, 'global_daily_writes', 500, 'second_approver', false, 'emergency_stop', false, 'proposal_ttl_hours', 24, 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb, 'require_reason', false,
        'anomaly', '{"enabled": true, "refusals_per_hour": 20, "user_share_pct": 50, "off_hours": "22:00-06:00", "off_hours_max": 5, "provider_error_burst": 10}'::jsonb);
  w := c -> 'write';
  IF w IS NULL OR jsonb_typeof(w) <> 'object' THEN RETURN d; END IF;
  FOREACH sc IN ARRAY ARRAY['draft_records', 'comments', 'status_moves', 'documents'] LOOP
    out_scopes := out_scopes || jsonb_build_object(sc, sd || coalesce(w -> 'scopes' -> sc, '{}'::jsonb));
  END LOOP;
  RETURN (d - 'scopes' - 'anomaly')
         || (w - 'scopes' - 'anomaly' - 'staged')
         || jsonb_build_object('scopes', out_scopes,
              'anomaly', (d -> 'anomaly') || coalesce(w -> 'anomaly', '{}'::jsonb),
              'staged', w -> 'staged');
END $$;

-- 3. The one gate every write step passes, now with the phase/pilot check and the anomaly stop. VOLATILE: a trip writes.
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
  RETURN jsonb_build_object('approval_required', p_scope = 'status_moves' OR (sc ->> 'approval_required')::boolean);
END $$;

-- 4. The settings door, extended: the governance keys are validated, a relaxing change is staged instead of applied, a
--    tightening change applies at once (and keeps any waiting staged change untouched).
CREATE OR REPLACE FUNCTION admin_set_ai_write_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur jsonb; sc text; k text; scopes text[] := ARRAY['draft_records', 'comments', 'status_moves', 'documents'];
  ov jsonb; nv jsonb; relaxing boolean := false; rank_new int; rank_old int; staged jsonb; el text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('enabled', 'scopes', 'per_user_daily_writes', 'global_daily_writes', 'second_approver', 'emergency_stop', 'anomaly', 'proposal_ttl_hours', 'maker_checker_scopes', 'require_reason'))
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
       OR (p_body -> 'scopes' -> sc ? 'pilot_users' AND (jsonb_typeof(p_body -> 'scopes' -> sc -> 'pilot_users') <> 'array' OR jsonb_array_length(p_body -> 'scopes' -> sc -> 'pilot_users') > 200))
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
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  cur := public.ai_write_cfg();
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
  IF cur - 'staged' = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the AI write configuration.')); END IF;
  -- relaxing? any component toward more reach stages the whole change for a second admin
  IF (p_body ->> 'enabled')::boolean AND NOT (cur ->> 'enabled')::boolean THEN relaxing := true; END IF;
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

-- 5. The second half of the two-admin save: a SECOND holder of the ai edit right applies the staged change. Never the stager;
--    a staged change older than a day is expired (stage it again).
CREATE OR REPLACE FUNCTION admin_confirm_ai_write_config(p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); raw jsonb; staged jsonb; change jsonb;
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
  UPDATE public.settings SET value = public.ai_cfg() || jsonb_build_object('write', change), updated_by = a, updated_at = clock_timestamp() WHERE key = 'ai.config';
  PERFORM public.log_audit_write('ai_write_config_confirmed', 'setting', 'ai.config', jsonb_build_object('staged', staged), jsonb_build_object('write', change), btrim(p_reason));
  RETURN public.ai_write_state();
END $$;

-- 6. The monthly governance review (rule 7): what was checked, the findings; the reviewer is the caller. KEEP, never deleted.
CREATE OR REPLACE FUNCTION governance_review_mark(p_checked jsonb, p_findings text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_checked IS NULL OR jsonb_typeof(p_checked) <> 'array' OR jsonb_array_length(p_checked) NOT BETWEEN 1 AND 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_checked) v WHERE char_length(v) NOT BETWEEN 1 AND 200) THEN
    PERFORM public.wfe_err1('/checked', 'invalid', 'checked is a list of what was checked (1..50 short entries).');
  END IF;
  IF p_findings IS NULL OR char_length(btrim(p_findings)) NOT BETWEEN 1 AND 4000 THEN
    PERFORM public.wfe_err1('/findings', 'invalid', 'The findings are required (at most 4000 characters).');
  END IF;
  INSERT INTO public.ai_governance_reviews (reviewer, checked, findings) VALUES (a, p_checked, btrim(p_findings)) RETURNING id INTO rid;
  PERFORM public.log_audit_write('ai_governance_review_mark', 'ai_governance_review', rid::text, NULL, jsonb_build_object('checked', p_checked), btrim(p_reason));
  RETURN jsonb_build_object('id', rid, 'created_at', clock_timestamp());
END $$;

-- 7. The state door, extended for the weekly read: key ages with rotation_due (90 days), the staged change, the last review,
--    weekly proposal counts by status and the top refusal reasons (30 days). Non-admin scopes honour phase and pilot membership.
CREATE OR REPLACE FUNCTION ai_write_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.ai_cfg(); w jsonb := public.ai_write_cfg(); adm boolean; usable boolean; sc text; sj jsonb := '{}'::jsonb; scfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('ai', 'edit');
  usable := (c ->> 'access') = 'read_write' AND (w ->> 'enabled')::boolean AND NOT coalesce((w ->> 'emergency_stop')::boolean, false);
  FOREACH sc IN ARRAY ARRAY['draft_records', 'comments', 'status_moves', 'documents'] LOOP
    scfg := w -> 'scopes' -> sc;
    sj := sj || jsonb_build_object(sc, usable AND (scfg ->> 'enabled')::boolean AND coalesce(scfg ->> 'phase', 'off') <> 'off'
      AND (scfg ->> 'phase' = 'general' OR (coalesce(scfg -> 'pilot_users', '[]'::jsonb) ? public.app_actor()::text))
      AND EXISTS (SELECT 1 FROM public.ai_write_keys k WHERE k.scope = sc));
  END LOOP;
  IF NOT adm THEN
    RETURN jsonb_build_object('can_write', public.app_has_permission(public.app_actor(), 'ai', 'create') AND usable, 'scopes', sj, 'can_edit', false, 'second_approver', (w ->> 'second_approver')::boolean, 'proposal_ttl_hours', coalesce((w ->> 'proposal_ttl_hours')::int, 24), 'maker_checker_scopes', coalesce(w -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb), 'require_reason', coalesce((w ->> 'require_reason')::boolean, false));
  END IF;
  RETURN jsonb_build_object(
    'can_write', public.app_has_permission(public.app_actor(), 'ai', 'create') AND usable, 'scopes', sj, 'can_edit', public.app_actor_region_filter('ai', 'edit') IS NULL,
    'second_approver', (w ->> 'second_approver')::boolean, 'write', w, 'access', c -> 'access', 'version', public.settings_etag('ai.config'),
    'has_key', (SELECT coalesce(jsonb_object_agg(k.scope, true), '{}'::jsonb) FROM public.ai_write_keys k),
    'keys', (SELECT coalesce(jsonb_object_agg(k.scope, jsonb_build_object('age_days', floor(extract(epoch FROM (now() - k.updated_at)) / 86400)::int, 'rotation_due', k.updated_at < now() - interval '90 days')), '{}'::jsonb) FROM public.ai_write_keys k),
    'staged', w -> 'staged',
    'last_review', (SELECT jsonb_build_object('id', r.id, 'reviewer', public.wfe_user_ref(r.reviewer), 'created_at', r.created_at, 'checked', r.checked, 'findings', r.findings)
                      FROM public.ai_governance_reviews r ORDER BY r.created_at DESC LIMIT 1),
    'weekly', jsonb_build_object(
      'by_status', (SELECT coalesce(jsonb_object_agg(s.status, s.cnt), '{}'::jsonb) FROM (SELECT q.status, count(*) AS cnt FROM public.ai_write_requests q WHERE q.created_at >= now() - interval '7 days' GROUP BY q.status) s),
      'top_refusals', (SELECT coalesce(jsonb_agg(jsonb_build_object('reason', t.reason, 'count', t.cnt)), '[]'::jsonb)
                         FROM (SELECT coalesce(nullif(q.decision_reason, ''), '(no reason)') AS reason, count(*) AS cnt FROM public.ai_write_requests q
                                WHERE q.status = 'rejected' AND q.created_at >= now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 5) t)),
    'usage', jsonb_build_object(
      'today', (SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now())),
      'mine_today', (SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now()) AND user_id = public.app_actor())));
END $$;

-- 8. Proposals honour the scope's provider and model allowlists; an empty allowlist allows nothing (rule 3).
CREATE OR REPLACE FUNCTION ai_write_propose(p_client_id text, p_scope text, p_kind text, p_target jsonb, p_payload jsonb, p_dry jsonb, p_instruction text, p_provider text, p_model text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); g jsonb; r public.ai_write_requests%ROWTYPE; scfg jsonb;
BEGIN
  g := public.ai_write_gate(p_scope, true);
  scfg := public.ai_write_cfg() -> 'scopes' -> p_scope;
  IF p_provider IS NULL OR jsonb_array_length(coalesce(scfg -> 'providers', '[]'::jsonb)) = 0 OR NOT (scfg -> 'providers' ? p_provider) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope allows no such provider (governance allowlist).'));
  END IF;
  IF p_model IS NULL OR jsonb_array_length(coalesce(scfg -> 'models', '[]'::jsonb)) = 0 OR NOT (scfg -> 'models' ? p_model) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope allows no such model (governance allowlist).'));
  END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE user_id = a AND client_id = p_client_id;
  IF NOT FOUND THEN
    INSERT INTO public.ai_write_requests (user_id, client_id, scope, kind, target, payload, dry_run, instruction, approval_required, provider, model)
    VALUES (a, p_client_id, p_scope, p_kind, coalesce(p_target, '{}'::jsonb), coalesce(p_payload, '{}'::jsonb), coalesce(p_dry, '{}'::jsonb),
            CASE WHEN (public.ai_cfg() ->> 'keep_text')::boolean THEN left(p_instruction, 4000) END, (g ->> 'approval_required')::boolean, p_provider, left(p_model, 120))
    RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_write_proposed', 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind, 'target', r.target, 'approval_required', r.approval_required), 'AI write proposal');
  END IF;
  RETURN to_jsonb(r) - 'user_id';
END $$;

-- 9. data reset: the review table is KEEP, patched in place after the 2020 keep-list entry
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_governance_reviews''' IN def) = 0 THEN
    IF position('''ai_write_keys'', ''ai_write_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the 2020 keep-list anchor was not found'; END IF;
    EXECUTE replace(def, '''ai_write_keys'', ''ai_write_requests''', '''ai_write_keys'', ''ai_write_requests'', ''ai_governance_reviews''');
  END IF;
END $$;

ALTER TABLE public.ai_governance_reviews OWNER TO pmis_definer;
REVOKE ALL ON public.ai_governance_reviews FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.ai_governance_reviews TO pmis_definer;
GRANT SELECT, UPDATE ON public.ai_governance_reviews TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_write_cfg()', 'ai_write_state()', 'admin_set_ai_write_config(jsonb,text,integer)', 'admin_confirm_ai_write_config(text,integer)',
                           'ai_write_gate(text,boolean)', 'ai_write_propose(text,text,text,jsonb,jsonb,jsonb,text,text,text)', 'governance_review_mark(jsonb,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app, pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'REVOKE ALL ON public.ai_governance_reviews FROM sham_app, pmis_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_write_governance_migration', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'tables', jsonb_build_array('ai_governance_reviews'),
                           'doors', jsonb_build_array('ai_write_cfg', 'ai_write_state', 'admin_set_ai_write_config', 'admin_confirm_ai_write_config', 'ai_write_gate', 'ai_write_propose', 'governance_review_mark')),
        'AI write governance (migration 9650). Everything stays off by default.');
