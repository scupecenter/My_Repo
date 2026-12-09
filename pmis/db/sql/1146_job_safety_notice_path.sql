-- 1146_job_safety_notice_path: job safety on System Health, and one notice path.
--
-- Additive. No security or permission logic is changed.
--   1. Setting jobs.health (editable in Settings): enabled, daily_grace_minutes, tick_grace_minutes. Off switch included.
--   2. job_health_json(): for the 02:00 daily job and the hourly notification tick: last run, outcome, the latest time the next run is due, and a missed flag.
--      A run is missed when nothing started within the interval plus the grace. A job with no run on record is "never", not missed.
--   3. job_missed_check(): writes the notice kind job_missed to the active System Admins, once per job and day. It writes to the notifications table, so the
--      notification policy (switch, channels, matrix, rate cap) and the outbound webhooks apply to it like to every other notice.
--   4. notif_catalogue() gains the type job_missed (category system, System Admins only). Patched in place from the stored text, idempotent.
--   5. outbound_retry(id): puts a dead webhook delivery (or all dead ones when no id) back in the queue. admin.settings edit, all regions.
-- Security alerts keep their own path (sec_alert_raise); they already enter the same notifications table as a mandatory kind.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('jobs.health', '{"enabled": true, "daily_grace_minutes": 180, "tick_grace_minutes": 30}'::jsonb,
        'System Health job safety: the grace after which a missed run of the daily job or the hourly tick is reported', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION job_health_rows() RETURNS TABLE (name text, every_minutes integer, grace_minutes integer, last_started timestamptz, last_outcome text,
  last_ok timestamptz, due_by timestamptz, missed boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'jobs.health'), '{}'::jsonb);
        dg integer := CASE WHEN (c ->> 'daily_grace_minutes') ~ '^[0-9]{1,5}$' THEN (c ->> 'daily_grace_minutes')::integer ELSE 180 END;
        tg integer := CASE WHEN (c ->> 'tick_grace_minutes') ~ '^[0-9]{1,5}$' THEN (c ->> 'tick_grace_minutes')::integer ELSE 30 END;
BEGIN
  RETURN QUERY
  SELECT j.n, j.ev, j.gr,
         (SELECT r.started_at FROM public.job_runs r WHERE r.name = j.n ORDER BY r.started_at DESC LIMIT 1),
         (SELECT r.outcome FROM public.job_runs r WHERE r.name = j.n ORDER BY r.started_at DESC LIMIT 1),
         (SELECT r.started_at FROM public.job_runs r WHERE r.name = j.n AND r.outcome = 'ok' ORDER BY r.started_at DESC LIMIT 1),
         NULL::timestamptz, false
  FROM (VALUES ('daily'::text, 1440, dg), ('notification_policy'::text, 60, tg)) AS j(n, ev, gr);
END $$;

CREATE OR REPLACE FUNCTION job_health_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'jobs.health'), '{}'::jsonb);
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'job health: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('enabled', coalesce(CASE WHEN jsonb_typeof(c -> 'enabled') = 'boolean' THEN (c ->> 'enabled')::boolean END, true),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('name', h.name, 'every_minutes', h.every_minutes, 'grace_minutes', h.grace_minutes,
        'last_started_at', h.last_started, 'last_outcome', h.last_outcome, 'last_ok_at', h.last_ok,
        'due_by', h.last_started + make_interval(mins => h.every_minutes + h.grace_minutes),
        'state', CASE WHEN h.last_started IS NULL THEN 'never'
                      WHEN h.last_outcome <> 'running' AND h.last_started + make_interval(mins => h.every_minutes + h.grace_minutes) < clock_timestamp() THEN 'missed'
                      ELSE 'on_time' END) ORDER BY h.name) FROM public.job_health_rows() h), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION job_missed_check() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'jobs.health'), '{}'::jsonb);
        h record; u uuid; n integer := 0; ttl text; today text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD');
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'job_missed_check' THEN RAISE EXCEPTION 'not the job_missed_check job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule (writer): the named signed job; its only caller is the job runner
  IF coalesce(CASE WHEN jsonb_typeof(c -> 'enabled') = 'boolean' THEN (c ->> 'enabled')::boolean END, true) IS NOT TRUE THEN RETURN 0; END IF;
  FOR h IN SELECT * FROM public.job_health_rows() r
           WHERE r.last_started IS NOT NULL AND r.last_outcome <> 'running'
             AND r.last_started + make_interval(mins => r.every_minutes + r.grace_minutes) < clock_timestamp() LOOP
    ttl := 'Background job did not run on time: ' || h.name || ' (' || today || ')';
    FOR u IN SELECT DISTINCT gm.user_id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' LOOP
      IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = u AND x.kind = 'job_missed' AND x.title = ttl) THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        VALUES (u, 'in_app', 'job_missed', ttl, 'Last run: ' || to_char(h.last_started AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', '/settings/system-health');
        n := n + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.notif_catalogue()'::regprocedure) INTO def;
  IF def NOT LIKE '%job_missed%' THEN
    def := replace(def, E'\n  ) AS t(ord, code', E',\n    (26, ''job_missed'', ''system'', ''Background job did not run on time'', ''مهمة خلفية لم تعمل في وقتها'', ''job_missed'', ARRAY[''system_admins''], true, false, false, false)\n  ) AS t(ord, code');
    IF def NOT LIKE '%job_missed%' THEN RAISE EXCEPTION 'notif_catalogue: unexpected definition'; END IF;
    EXECUTE def;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION outbound_retry(p_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  UPDATE public.outbound_deliveries SET status = 'queued', attempts = 0, next_attempt_at = now(), last_error = NULL, last_status = NULL
   WHERE status = 'dead' AND (p_id IS NULL OR id = p_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['job_health_rows()', 'job_health_json()', 'job_missed_check()', 'outbound_retry(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON job_runs TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['job_health_json()', 'job_missed_check()', 'outbound_retry(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
