-- 10541_health_score_alerts (C5-10, v2): score-change alerts for the health
-- badge intelligence, and the setting that drives them. The alert fires when
-- the recorded score changes band or moves by at least the threshold points,
-- and notifies the site followers (project alerts go to the System Admins,
-- the only well-defined audience for the global rollup). One notification per
-- user, site and day: later moves the same day update the unread
-- notification's body instead of sending another, and the daily digest row
-- counts them. No scheduler and no background job: the check runs inside the
-- trend endpoint right after the snapshot is recorded.
-- Mirror: pmis/apps/api/prisma/migrations/10541_health_score_alerts/migration.sql
-- (kept byte-identical). Additive: one table, four functions, one setting
-- seed, grants. No existing table, permission, role, grant or default changes.

INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.health_alerts',
    '{"enabled":false,"threshold":10,"stale_days":7,"version":0,"updated_at":null,"updated_by":null}'::jsonb,
    'Health score change alerts: off by default; a band change or a move of at least the threshold points notifies the site followers (one notification per user, site and day).',
    now())
  ON CONFLICT (key) DO NOTHING;

-- One row per user, site (or project) and day: the first and last score of
-- the day, how many moves the day saw, and the notification it produced.
CREATE TABLE IF NOT EXISTS public.health_score_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  site_id uuid REFERENCES public.sites(id) ON DELETE CASCADE,
  project_key text,
  day date NOT NULL DEFAULT CURRENT_DATE,
  first_score integer NOT NULL,
  first_band text NOT NULL CHECK (first_band IN ('green', 'amber', 'red')),
  last_score integer NOT NULL,
  last_band text NOT NULL CHECK (last_band IN ('green', 'amber', 'red')),
  changes integer NOT NULL DEFAULT 1 CHECK (changes >= 1),
  notification_id uuid REFERENCES public.notifications(id) ON DELETE SET NULL,
  last_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (site_id IS NOT NULL OR project_key IS NOT NULL),
  CHECK (NOT (site_id IS NOT NULL AND project_key IS NOT NULL)),
  UNIQUE (user_id, site_id, day),
  UNIQUE (user_id, project_key, day)
);
CREATE INDEX IF NOT EXISTS health_score_alerts_user_day_idx
  ON public.health_score_alerts (user_id, day DESC);

-- Check a site's move against its previous day and, when the setting is on
-- and the move qualifies, notify the site followers (one notification per
-- user and day; later moves update the unread notification's body). Returns
-- {sent, reason, recipients, notified}.
CREATE OR REPLACE FUNCTION public.health_score_alert_check(
  p_site uuid, p_region integer, p_score integer, p_band text,
  p_prev_score integer, p_prev_band text, p_computed_at timestamptz DEFAULT now()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_cfg jsonb := public.calc_setting('dashboard.health_alerts', '{"enabled":false,"threshold":10,"stale_days":7}'::jsonb);
  v_enabled boolean := COALESCE((v_cfg->>'enabled')::boolean, false);
  v_threshold integer := COALESCE((v_cfg->>'threshold')::integer, 10);
  v_site record;
  v_recipients uuid[];
  v_user uuid;
  v_title text;
  v_body text;
  v_link text;
  v_sent integer := 0;
  v_notified integer := 0;
  v_notif uuid;
  v_changes integer;
BEGIN
  IF p_prev_score IS NULL THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'no_previous');
  END IF;
  IF NOT v_enabled THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'disabled');
  END IF;
  IF p_band IS NOT DISTINCT FROM p_prev_band AND abs(p_score - p_prev_score) < v_threshold THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'below_threshold');
  END IF;
  SELECT site_code, name INTO v_site FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/site_id', 'not_found', 'the site does not exist')));
  END IF;
  SELECT COALESCE(array_agg(DISTINCT w.user_id), '{}'::uuid[])
    INTO v_recipients
    FROM public.watches w
    WHERE w.entity_type = 'site' AND w.entity_id = p_site
      AND public.wf_user_in_scope(w.user_id, p_region);
  IF array_length(v_recipients, 1) IS NULL THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'no_recipients');
  END IF;
  v_title := 'Health score changed: ' || v_site.site_code || ' ' || v_site.name;
  v_body := 'Health score changed from ' || p_prev_score || ' (' || p_prev_band || ') to ' || p_score || ' (' || p_band || ') on ' || CURRENT_DATE::text || '.';
  v_link := '/sites/' || p_site::text;
  PERFORM public.log_audit_write('health_score_alert', 'site', p_site::text,
    jsonb_build_object('score', p_prev_score, 'band', p_prev_band),
    jsonb_build_object('score', p_score, 'band', p_band, 'recipients', array_length(v_recipients, 1)),
    'health score change alert');
  FOREACH v_user IN ARRAY v_recipients LOOP
    INSERT INTO public.health_score_alerts (user_id, site_id, day, first_score, first_band, last_score, last_band, changes)
      VALUES (v_user, p_site, CURRENT_DATE, p_prev_score, p_prev_band, p_score, p_band, 1)
      ON CONFLICT (user_id, site_id, day) DO UPDATE SET
        last_score = EXCLUDED.last_score, last_band = EXCLUDED.last_band,
        changes = public.health_score_alerts.changes + 1, updated_at = now()
      RETURNING notification_id, changes INTO v_notif, v_changes;
    IF v_notif IS NULL THEN
      v_sent := public.notify_emit(ARRAY[v_user], 'health_score_changed', v_title, v_body, v_link, p_site, p_region, 'sites', 'title_window', INTERVAL '1 day');
      v_notified := v_notified + v_sent;
      IF v_sent > 0 THEN
        SELECT id INTO v_notif FROM public.notifications
          WHERE user_id = v_user AND kind = 'health_score_changed' AND title = v_title
            AND created_at::date = CURRENT_DATE
          ORDER BY created_at DESC LIMIT 1;
        IF v_notif IS NOT NULL THEN
          UPDATE public.health_score_alerts SET notification_id = v_notif, last_notified_at = now()
            WHERE user_id = v_user AND site_id = p_site AND day = CURRENT_DATE;
        END IF;
      END IF;
    ELSE
      UPDATE public.notifications SET body = v_body WHERE id = v_notif AND read_at IS NULL;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('sent', v_notified > 0, 'recipients', array_length(v_recipients, 1), 'notified', v_notified);
END;
$$;

-- Check the project rollup's move against its previous day and, when the
-- setting is on and the move qualifies, notify the System Admins (the only
-- well-defined audience for the global rollup). Same one-per-day rule.
CREATE OR REPLACE FUNCTION public.health_score_alert_check_project(
  p_key text, p_score integer, p_band text,
  p_prev_score integer, p_prev_band text, p_computed_at timestamptz DEFAULT now()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_cfg jsonb := public.calc_setting('dashboard.health_alerts', '{"enabled":false,"threshold":10,"stale_days":7}'::jsonb);
  v_enabled boolean := COALESCE((v_cfg->>'enabled')::boolean, false);
  v_threshold integer := COALESCE((v_cfg->>'threshold')::integer, 10);
  v_recipients uuid[];
  v_user uuid;
  v_title text;
  v_body text;
  v_link text;
  v_sent integer := 0;
  v_notified integer := 0;
  v_notif uuid;
  v_changes integer;
BEGIN
  IF p_prev_score IS NULL THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'no_previous');
  END IF;
  IF NOT v_enabled THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'disabled');
  END IF;
  IF p_band IS NOT DISTINCT FROM p_prev_band AND abs(p_score - p_prev_score) < v_threshold THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'below_threshold');
  END IF;
  SELECT COALESCE(array_agg(u), '{}'::uuid[]) INTO v_recipients FROM public.notify_admin_ids() AS u;
  IF array_length(v_recipients, 1) IS NULL THEN
    RETURN jsonb_build_object('sent', false, 'reason', 'no_recipients');
  END IF;
  v_title := 'Health score changed: Project';
  v_body := 'Health score changed from ' || p_prev_score || ' (' || p_prev_band || ') to ' || p_score || ' (' || p_band || ') on ' || CURRENT_DATE::text || '.';
  v_link := '/dashboard';
  PERFORM public.log_audit_write('health_score_alert', 'project', p_key,
    jsonb_build_object('score', p_prev_score, 'band', p_prev_band),
    jsonb_build_object('score', p_score, 'band', p_band, 'recipients', array_length(v_recipients, 1)),
    'health score change alert');
  FOREACH v_user IN ARRAY v_recipients LOOP
    INSERT INTO public.health_score_alerts (user_id, project_key, day, first_score, first_band, last_score, last_band, changes)
      VALUES (v_user, p_key, CURRENT_DATE, p_prev_score, p_prev_band, p_score, p_band, 1)
      ON CONFLICT (user_id, project_key, day) DO UPDATE SET
        last_score = EXCLUDED.last_score, last_band = EXCLUDED.last_band,
        changes = public.health_score_alerts.changes + 1, updated_at = now()
      RETURNING notification_id, changes INTO v_notif, v_changes;
    IF v_notif IS NULL THEN
      v_sent := public.notify_emit(ARRAY[v_user], 'health_score_changed', v_title, v_body, v_link, NULL, NULL, 'dashboard', 'title_window', INTERVAL '1 day');
      v_notified := v_notified + v_sent;
      IF v_sent > 0 THEN
        SELECT id INTO v_notif FROM public.notifications
          WHERE user_id = v_user AND kind = 'health_score_changed' AND title = v_title
            AND created_at::date = CURRENT_DATE
          ORDER BY created_at DESC LIMIT 1;
        IF v_notif IS NOT NULL THEN
          UPDATE public.health_score_alerts SET notification_id = v_notif, last_notified_at = now()
            WHERE user_id = v_user AND project_key = p_key AND day = CURRENT_DATE;
        END IF;
      END IF;
    ELSE
      UPDATE public.notifications SET body = v_body WHERE id = v_notif AND read_at IS NULL;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('sent', v_notified > 0, 'recipients', array_length(v_recipients, 1), 'notified', v_notified);
END;
$$;

-- Read the health alerts setting (dashboard.view). Defaults: off, threshold
-- 10 points, stale after 7 days.
CREATE OR REPLACE FUNCTION public.health_alerts_json()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_cfg jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.app_has_permission(v_actor, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_cfg := public.calc_setting('dashboard.health_alerts', '{"enabled":false,"threshold":10,"stale_days":7,"version":0,"updated_at":null,"updated_by":null}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', COALESCE((v_cfg->>'enabled')::boolean, false),
    'threshold', COALESCE((v_cfg->>'threshold')::integer, 10),
    'stale_days', COALESCE((v_cfg->>'stale_days')::integer, 7),
    'version', COALESCE((v_cfg->>'version')::integer, 0),
    'updated_at', v_cfg->>'updated_at',
    'updated_by', v_cfg->>'updated_by');
END;
$$;

-- Save the health alerts setting (admin.settings edit, reason, If-Match
-- version, audited). The version moves by one per save; a stale version is
-- refused, exactly like the health bands (0574).
CREATE OR REPLACE FUNCTION public.admin_save_health_alerts(
  p_enabled boolean, p_threshold integer, p_stale_days integer,
  p_reason text, p_version integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_now integer;
  v_version integer;
  v_before jsonb;
  v_after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_threshold IS NULL OR p_threshold < 1 OR p_threshold > 100
    OR p_stale_days IS NULL OR p_stale_days < 1 OR p_stale_days > 30 THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(
      public.reg_err_item('/threshold', 'invalid', 'threshold is a whole number from 1 to 100 and stale days from 1 to 30')));
  END IF;
  v_before := public.calc_setting('dashboard.health_alerts', '{"enabled":false,"threshold":10,"stale_days":7,"version":0,"updated_at":null,"updated_by":null}'::jsonb);
  v_now := COALESCE((v_before->>'version')::integer, 0);
  IF p_version IS DISTINCT FROM v_now THEN
    RAISE EXCEPTION 'stale_version' USING ERRCODE = '40001';
  END IF;
  v_version := v_now + 1;
  v_after := jsonb_build_object('enabled', p_enabled, 'threshold', p_threshold, 'stale_days', p_stale_days,
    'version', v_version, 'updated_at', now()::text, 'updated_by', v_actor::text);
  INSERT INTO public.settings (key, value, description)
    VALUES ('dashboard.health_alerts', v_after,
      'Health score change alerts: off by default; a band change or a move of at least the threshold points notifies the site followers (one notification per user, site and day).')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  PERFORM public.log_audit_write('health_alerts_update', 'settings', 'dashboard.health_alerts', v_before, v_after, p_reason);
  RETURN v_after;
END;
$$;

ALTER TABLE public.health_score_alerts OWNER TO pmis_definer;
ALTER FUNCTION public.health_score_alert_check(uuid, integer, integer, text, integer, text, timestamptz) OWNER TO pmis_definer;
ALTER FUNCTION public.health_score_alert_check_project(text, integer, text, integer, text, timestamptz) OWNER TO pmis_definer;
ALTER FUNCTION public.health_alerts_json() OWNER TO pmis_definer;
ALTER FUNCTION public.admin_save_health_alerts(boolean, integer, integer, text, integer) OWNER TO pmis_definer;

ALTER TABLE public.health_score_alerts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.health_score_alerts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.health_score_alerts TO pmis_definer;
REVOKE ALL ON public.health_score_alerts FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.health_score_alert_check(uuid, integer, integer, text, integer, text, timestamptz) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.health_score_alert_check_project(text, integer, text, integer, text, timestamptz) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.health_alerts_json() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.admin_save_health_alerts(boolean, integer, integer, text, integer) TO pmis_app;

-- Data reset coverage (0152): the daily alert digests are derived rows, so
-- they go with the KPI part like the frozen company scores.
DO $$
DECLARE def text;
  anchor text := '(''progress_snapshots'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''health_score_alerts''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor progress_snapshots was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''health_score_alerts'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('health_score_alerts' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''health_score_alerts'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.health_score_alerts TO pmis_reset_owner;
