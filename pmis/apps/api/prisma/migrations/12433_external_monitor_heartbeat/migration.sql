-- 12433_external_monitor_heartbeat (architecture item 21): settings-activated outbound heartbeat.
-- Mirror: db/sql/12433_external_monitor_heartbeat.sql (kept byte-identical).
--
-- OFF by default. An admin enters an https URL and an interval in Settings
-- (observability.external_monitor) and switches it on; the worker then POSTs
-- status/version/uptime only — no secrets, no record data, no settings values.
-- Activation is settings-only: no code change and no restart. The job registry
-- code external_monitor is the second, independent switch (Logs > Job runs);
-- the pass itself runs through the one worker gate (gated/external_monitor);
-- the settings switch is the activation lock, off by default.
-- The URL must be https without embedded credentials, enforced here at the
-- write door and again in the API rules (fail closed on both sides).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('observability.external_monitor',
  '{"enabled": false, "url": "", "interval_minutes": 15, "timeout_ms": 5000}'::jsonb,
  'External monitoring heartbeat (migration 12433): off by default; when an admin enables it with an https URL, the worker POSTs status/version/uptime only. Changed only through admin_set_external_monitor_settings.',
  now())
ON CONFLICT (key) DO NOTHING;

-- The no-session reader the worker uses (the URL is an admin-chosen monitor
-- endpoint, not a secret; it is still never logged or sent anywhere else).
CREATE OR REPLACE FUNCTION public.external_monitor_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'observability.external_monitor';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false)
               AND coalesce(v ->> 'url', '') ~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$',
    'url', coalesce(v ->> 'url', ''),
    'interval_minutes', least(greatest(coalesce((v ->> 'interval_minutes')::int, 15), 1), 1440),
    'timeout_ms', least(greatest(coalesce((v ->> 'timeout_ms')::int, 5000), 1000), 30000));
END $$;

CREATE OR REPLACE FUNCTION public.external_monitor_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view')
          OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.external_monitor_cfg() || jsonb_build_object(
    'can_edit', public.app_actor_is_admin('admin.settings', 'edit'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_external_monitor_settings(p jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text;
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'a reason of 3 to 1000 characters is required' USING ERRCODE = 'check_violation';
  END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'invalid external monitor settings' USING ERRCODE = 'check_violation';
  END IF;
  SELECT string_agg(key, ', ') INTO bad FROM jsonb_object_keys(p) key
   WHERE key <> ALL (ARRAY['enabled', 'url', 'interval_minutes', 'timeout_ms']);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown external monitor settings: %', bad USING ERRCODE = 'check_violation';
  END IF;
  cur := public.external_monitor_cfg();
  nxt := cur;
  IF p ? 'enabled' THEN
    IF jsonb_typeof(p -> 'enabled') <> 'boolean' THEN
      RAISE EXCEPTION 'invalid external monitor settings: enabled is true or false' USING ERRCODE = 'check_violation';
    END IF;
    nxt := jsonb_set(nxt, ARRAY['enabled'], p -> 'enabled');
  END IF;
  IF p ? 'url' THEN
    IF jsonb_typeof(p -> 'url') <> 'string' OR char_length(p ->> 'url') > 500
       OR (btrim(p ->> 'url') <> '' AND btrim(p ->> 'url') !~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$') THEN
      RAISE EXCEPTION 'invalid external monitor settings: url is an https URL without credentials, or empty' USING ERRCODE = 'check_violation';
    END IF;
    nxt := jsonb_set(nxt, ARRAY['url'], to_jsonb(btrim(p ->> 'url')));
  END IF;
  IF p ? 'interval_minutes' THEN
    IF jsonb_typeof(p -> 'interval_minutes') <> 'number'
       OR (p ->> 'interval_minutes') !~ '^[0-9]{1,9}$'
       OR (p ->> 'interval_minutes')::int NOT BETWEEN 1 AND 1440 THEN
      RAISE EXCEPTION 'invalid external monitor settings: interval_minutes is 1 to 1440' USING ERRCODE = 'check_violation';
    END IF;
    nxt := jsonb_set(nxt, ARRAY['interval_minutes'], p -> 'interval_minutes');
  END IF;
  IF p ? 'timeout_ms' THEN
    IF jsonb_typeof(p -> 'timeout_ms') <> 'number'
       OR (p ->> 'timeout_ms') !~ '^[0-9]{1,9}$'
       OR (p ->> 'timeout_ms')::int NOT BETWEEN 1000 AND 30000 THEN
      RAISE EXCEPTION 'invalid external monitor settings: timeout_ms is 1000 to 30000' USING ERRCODE = 'check_violation';
    END IF;
    nxt := jsonb_set(nxt, ARRAY['timeout_ms'], p -> 'timeout_ms');
  END IF;
  IF coalesce((nxt ->> 'enabled')::boolean, false) AND btrim(coalesce(nxt ->> 'url', '')) = '' THEN
    RAISE EXCEPTION 'invalid external monitor settings: an https url is required to enable the heartbeat' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('observability.external_monitor', nxt,
    'External monitoring heartbeat (migration 12433): off by default; when an admin enables it with an https URL, the worker POSTs status/version/uptime only. Changed only through admin_set_external_monitor_settings.',
    public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('external_monitor_settings_update', 'setting',
    'observability.external_monitor', cur, nxt, btrim(p_reason));
  RETURN public.external_monitor_settings_json();
END $$;

-- Registry switch for the pass, seeded ON: the settings switch above is the
-- activation lock (off by default), this row only lets an admin pause the
-- loop itself from Logs > Job runs.
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('external_monitor', 'External monitoring heartbeat (settings-activated, off by default)', 'نبضة المراقبة الخارجية (تفعيل من الإعدادات، مغلقة افتراضيًا)', 'minutes', true)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- Central settings registry (9639): declare the key once with its complete
-- seed default, global scope, owner door, screen, audit policy, consumers.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('observability.external_monitor', 'observability', 'object', '{"enabled": false, "url": "", "interval_minutes": 15, "timeout_ms": 5000}'::jsonb, 'admin_set_external_monitor_settings', '/settings/system-health', 'External monitoring heartbeat (migration 12433): off by default; settings-activated https URL + interval; payload is status/version/uptime only, no secrets or record data.', 'settings registry external monitor key (12433): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","url","interval_minutes","timeout_ms"]}'::jsonb, '{"control":"json","section":"observability","label_en":"External monitoring heartbeat","label_ar":"نبضة المراقبة الخارجية","order":113}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/system-health","en":"System health settings","ar":"إعدادات سلامة النظام"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['external_monitor_cfg()', 'external_monitor_settings_json()',
    'admin_set_external_monitor_settings(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.external_monitor_cfg(),
      public.external_monitor_settings_json(),
      public.admin_set_external_monitor_settings(jsonb,text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_monitor_heartbeat_applied', 'workflow', NULL,
  jsonb_build_object('migration', 12433, 'note', 'Settings-activated outbound heartbeat, off by default, https URL + interval, payload status/version/uptime only.'),
  'External monitor heartbeat (migration 12433, architecture item 21).');
