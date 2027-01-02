-- 99962_automation_control_tower: one declared settings key over
-- the four existing rule engines (automation flows 4297, alert rules 0342,
-- derive rules 0363, link triggers 0629), silent-failure monitoring for jobs /
-- loops / connectors / automation, and the Automation Control Tower read model.
-- Mirror: db/sql/99962_automation_control_tower.sql (kept byte-identical).
-- No existing door, table or behaviour changes: every engine keeps its own save
-- door and evaluation; the unified settings only carry the shared switch,
-- priority and thresholds, all defaulting to today's behaviour (all on).
-- Silent-failure scan runs only as its own job (silent_failure_monitor, seeded
-- ON in job_registry, switchable with reason/version/audit like every loop).
-- A subject that never ran is reported unknown in the tower, never alerted:
-- only a heartbeat/success that existed and went stale raises an alert, once,
-- re-notified at most every alert_repeat_hours, resolved automatically when
-- the subject is fresh again. Notifications go through notify_admins only.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('automation.control_tower',
  '{"enabled": true, "silent_enabled": true, "notify_admins": true, "heartbeat_stale_minutes": 180, "success_stale_hours": 48, "connector_stale_hours": 48, "alert_repeat_hours": 24, "scan_interval_minutes": 15, "engines": {"automation_flows": {"enabled": true, "priority": 10}, "alert_rules": {"enabled": true, "priority": 20}, "derive_rules": {"enabled": true, "priority": 30}, "link_triggers": {"enabled": true, "priority": 40}}}'::jsonb,
  'Automation Control Tower: unified rule-engine switches/priorities and silent-failure thresholds (99962). Changed only through the settings-engine write door (admin_save_setting).', now())
ON CONFLICT (key) DO NOTHING;

-- Central settings registry (9639): declare the seeded key once with its complete
-- seed default, owner door, screen and consumers, so completeness stays empty.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('automation.control_tower', 'automation', 'object', '{"enabled": true, "silent_enabled": true, "notify_admins": true, "heartbeat_stale_minutes": 180, "success_stale_hours": 48, "connector_stale_hours": 48, "alert_repeat_hours": 24, "scan_interval_minutes": 15, "engines": {"automation_flows": {"enabled": true, "priority": 10}, "alert_rules": {"enabled": true, "priority": 20}, "derive_rules": {"enabled": true, "priority": 30}, "link_triggers": {"enabled": true, "priority": 40}}}'::jsonb, 'admin_save_setting', '/settings/alerts/automation', 'Automation Control Tower (migration 99962): unified rule-engine switches and priorities plus silent-failure thresholds for jobs, loops, connectors and automation. Defaults preserve today''s behaviour (all on).',
   'automation control tower (99962): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","silent_enabled","notify_admins","heartbeat_stale_minutes","success_stale_hours","connector_stale_hours","alert_repeat_hours","scan_interval_minutes","engines"]}'::jsonb, '{"control":"json","section":"alerts/automation","label_en":"Automation Control Tower","label_ar":"برج مراقبة الأتمتة","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/automation","en":"Automation screen, Control Tower section","ar":"شاشة الأتمتة، قسم برج المراقبة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.automation_silent_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('job_heartbeat','job_success','connector_seen','automation_success')),
  subject_key text NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','resolved')),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_notified_at timestamptz,
  resolved_at timestamptz,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (kind, subject_key)
);
CREATE INDEX IF NOT EXISTS automation_silent_alerts_state_idx
  ON public.automation_silent_alerts (state, last_seen_at DESC);
ALTER TABLE public.automation_silent_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_silent_alerts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.automation_silent_alerts FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'REVOKE ALL ON public.automation_silent_alerts FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.automation_silent_alerts FROM sham_app';
  END IF;
END $$;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('silent_failure_monitor', 'Silent failure monitor (jobs, loops, connectors, automation)',
        'مراقبة الفشل الصامت (مهام وحلقات وموصلات وأتمتة)', 'minutes')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION automation_tower_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; e jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'automation.control_tower';
  e := coalesce(v -> 'engines', '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'silent_enabled', coalesce((v ->> 'silent_enabled')::boolean, true),
    'notify_admins', coalesce((v ->> 'notify_admins')::boolean, true),
    'heartbeat_stale_minutes', least(greatest(coalesce((v ->> 'heartbeat_stale_minutes')::int, 180), 5), 10080),
    'success_stale_hours', least(greatest(coalesce((v ->> 'success_stale_hours')::int, 48), 1), 720),
    'connector_stale_hours', least(greatest(coalesce((v ->> 'connector_stale_hours')::int, 48), 1), 720),
    'alert_repeat_hours', least(greatest(coalesce((v ->> 'alert_repeat_hours')::int, 24), 1), 720),
    'scan_interval_minutes', least(greatest(coalesce((v ->> 'scan_interval_minutes')::int, 15), 1), 1440),
    'engines', jsonb_build_object(
      'automation_flows', jsonb_build_object('enabled', coalesce((e -> 'automation_flows' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'automation_flows' ->> 'priority')::int, 10), 1), 999)),
      'alert_rules', jsonb_build_object('enabled', coalesce((e -> 'alert_rules' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'alert_rules' ->> 'priority')::int, 20), 1), 999)),
      'derive_rules', jsonb_build_object('enabled', coalesce((e -> 'derive_rules' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'derive_rules' ->> 'priority')::int, 30), 1), 999)),
      'link_triggers', jsonb_build_object('enabled', coalesce((e -> 'link_triggers' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'link_triggers' ->> 'priority')::int, 40), 1), 999))));
END $$;

CREATE OR REPLACE FUNCTION automation_tower_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.automation_tower_cfg() || jsonb_build_object(
    'can_edit', public.app_actor_is_admin('settings', 'edit'));
END $$;

-- No per-feature write door (decision 520 guardrail 2): automation.control_tower
-- is declared in settings_registry above and written only through the one
-- settings-engine door (admin_save_setting), which enforces the declaration,
-- the declared audit policy (reason, step-up, confirm) and the audit row.
-- The tower service merges its partial body over automation_tower_cfg() and
-- validates bounds before that write; automation_tower_cfg() clamps on read.

-- One silent-failure subject: upsert the alert, notify at most once per repeat
-- window, audit every opening. Returns 1 when a notification was sent.
CREATE OR REPLACE FUNCTION automation_silent_raise(p_kind text, p_subject text, p_detail jsonb, p_cfg jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; notify boolean;
BEGIN
  INSERT INTO public.automation_silent_alerts (kind, subject_key, detail)
  VALUES (p_kind, p_subject, p_detail)
  ON CONFLICT (kind, subject_key) DO UPDATE
    SET state = 'open', resolved_at = NULL, last_seen_at = now(), detail = EXCLUDED.detail,
        first_seen_at = CASE WHEN public.automation_silent_alerts.state = 'resolved'
                             THEN now() ELSE public.automation_silent_alerts.first_seen_at END,
        last_notified_at = CASE WHEN public.automation_silent_alerts.state = 'resolved'
                                THEN NULL ELSE public.automation_silent_alerts.last_notified_at END
  RETURNING * INTO a;
  notify := coalesce((p_cfg ->> 'notify_admins')::boolean, true)
    AND (a.last_notified_at IS NULL
         OR a.last_notified_at <= now() - make_interval(hours => (p_cfg ->> 'alert_repeat_hours')::int));
  IF notify THEN
    BEGIN
      IF to_regprocedure('public.notify_admins(text,text,uuid,text,text,text)') IS NOT NULL THEN
        PERFORM public.notify_admins('automation_silent_failure', 'automation_silent_alert', a.id,
          'Silent failure: ' || p_kind || ' ' || p_subject,
          'No heartbeat/success within the configured threshold. Open the Automation Control Tower.',
          '/admin/settings/alerts/automation');
      END IF;
    EXCEPTION WHEN OTHERS THEN notify := false;
    END;
    IF notify THEN
      UPDATE public.automation_silent_alerts SET last_notified_at = now() WHERE id = a.id;
      PERFORM public.log_audit_write('automation_silent_failure', 'automation_silent_alert',
        a.id::text, NULL, p_detail || jsonb_build_object('kind', p_kind, 'subject', p_subject), NULL);
      RETURN 1;
    END IF;
  END IF;
  RETURN 0;
END $$;

CREATE OR REPLACE FUNCTION silent_failure_scan() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; r record; n bigint := 0; stale boolean;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'silent_failure_monitor' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'The silent failure scan runs only as its own background job.';
  END IF;
  cfg := public.automation_tower_cfg();
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'silent_enabled')::boolean THEN RETURN 0; END IF;
  -- Jobs / loops / automation passes: registry rows switched ON, judged by job_runs.
  FOR r IN
    SELECT jr.code,
           (SELECT max(started_at) FROM public.job_runs x WHERE x.name = jr.code) AS last_heartbeat,
           (SELECT max(finished_at) FROM public.job_runs x WHERE x.name = jr.code AND x.outcome = 'ok') AS last_success
      FROM public.job_registry jr
     WHERE jr.is_active AND jr.code <> 'silent_failure_monitor'
  LOOP
    IF r.last_heartbeat IS NOT NULL
       AND r.last_heartbeat < now() - make_interval(mins => (cfg ->> 'heartbeat_stale_minutes')::int)
       AND r.code NOT IN (SELECT code FROM public.job_registry WHERE cadence IN ('daily','weekly')) THEN
      n := n + public.automation_silent_raise('job_heartbeat', r.code,
        jsonb_build_object('last_heartbeat', r.last_heartbeat, 'threshold_minutes', (cfg ->> 'heartbeat_stale_minutes')::int), cfg);
    ELSE
      UPDATE public.automation_silent_alerts SET state = 'resolved', resolved_at = now()
       WHERE kind = 'job_heartbeat' AND subject_key = r.code AND state = 'open';
    END IF;
    stale := r.last_success IS NOT NULL
      AND r.last_success < now() - make_interval(hours => (cfg ->> 'success_stale_hours')::int);
    IF stale THEN
      n := n + public.automation_silent_raise(
        CASE WHEN r.code IN ('automation_flows','alert_rules','link_triggers','automation_event_bus')
             THEN 'automation_success' ELSE 'job_success' END, r.code,
        jsonb_build_object('last_success', r.last_success, 'threshold_hours', (cfg ->> 'success_stale_hours')::int), cfg);
    ELSE
      UPDATE public.automation_silent_alerts SET state = 'resolved', resolved_at = now()
       WHERE kind IN ('job_success','automation_success') AND subject_key = r.code AND state = 'open';
    END IF;
  END LOOP;
  -- Connectors: seen before, then silent beyond the threshold.
  IF to_regclass('public.pmo_connectors') IS NOT NULL THEN
    FOR r IN SELECT key, last_seen_at, health, state FROM public.pmo_connectors LOOP
      IF r.last_seen_at IS NOT NULL
         AND r.last_seen_at < now() - make_interval(hours => (cfg ->> 'connector_stale_hours')::int) THEN
        n := n + public.automation_silent_raise('connector_seen', r.key,
          jsonb_build_object('last_seen_at', r.last_seen_at, 'health', r.health, 'state', r.state,
                             'threshold_hours', (cfg ->> 'connector_stale_hours')::int), cfg);
      ELSE
        UPDATE public.automation_silent_alerts SET state = 'resolved', resolved_at = now()
         WHERE kind = 'connector_seen' AND subject_key = r.key AND state = 'open';
      END IF;
    END LOOP;
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION automation_silent_alerts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'open', (SELECT count(*) FROM public.automation_silent_alerts WHERE state = 'open'),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.last_seen_at DESC)
      FROM (SELECT id, kind, subject_key, state, first_seen_at, last_seen_at, last_notified_at, resolved_at, detail
              FROM public.automation_silent_alerts ORDER BY (state = 'open') DESC, last_seen_at DESC LIMIT 200) x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION automation_health_word() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT (public.automation_tower_cfg() ->> 'enabled')::boolean THEN 'disabled'
              WHEN EXISTS (SELECT 1 FROM public.automation_silent_alerts WHERE state = 'open') THEN 'degraded'
              ELSE 'ok' END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_tower_cfg()','automation_tower_settings_json()',
    'automation_silent_raise(text,text,jsonb,jsonb)',
    'silent_failure_scan()','automation_silent_alerts_json()','automation_health_word()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION automation_tower_cfg(), automation_tower_settings_json(), '
      || 'silent_failure_scan(), '
      || 'automation_silent_alerts_json(), automation_health_word() TO sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION automation_tower_cfg(), automation_tower_settings_json(), '
      || 'silent_failure_scan(), '
      || 'automation_silent_alerts_json(), automation_health_word() TO sham_app';
  END IF;
END $$;

-- Data reset coverage: automation_silent_alerts is KEEP (silent-failure alert
-- state and history, like security_alerts; a reset never deletes it).
-- data_reset_plan() is patched in place (0361 pattern), never redefined;
-- docs/ops/data-reset.md carries the same decision row.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_silent_alerts''' IN def) = 0 THEN
    IF position('''data_quality_alerts''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: data_quality_alerts anchor was not found'; END IF;
    def := replace(def, '''data_quality_alerts''', '''data_quality_alerts'', ''automation_silent_alerts''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.automation_silent_alerts TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('automation_control_tower_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'automation.control_tower',
    'engines', jsonb_build_array('automation_flows','alert_rules','derive_rules','link_triggers'),
    'job', 'silent_failure_monitor'),
  'Unified rule-engine settings, silent-failure monitoring and Automation Control Tower, defaults preserve behaviour (migration 99962).');
