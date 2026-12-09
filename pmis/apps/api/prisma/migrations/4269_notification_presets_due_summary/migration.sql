-- 4269_notification_presets_due_summary (contract 0.15.4269): per-channel notification presets + a daily due-date summary e-mail (FT-24).
-- WHAT. (1) One preset per channel (Inbox / e-mail / browser-desktop / mobile): Default, Focused, Mentions only, Custom, or off.
--   A preset is stored per person and channel; applying one resolves the bundle against the notification catalogue (notif_catalogue()) and,
--   for the two channels the policy layer enforces per kind (Inbox -> in_app, e-mail -> email), writes the resolved per-kind toggles into
--   notification_user_prefs.types — the same store the personal layer already reads — so the preset takes effect immediately. A mandatory
--   type is never turned off. Browser-desktop and mobile presets are stored and returned for the clients to honour (the push worker only
--   pushes on new unread in-app notices); they are not enforced server-side in this migration.
--   (2) A daily due-date summary e-mail: each person chooses on/off, the hour (Africa/Tripoli by default, or their own time zone) and the
--   scope (assigned to me, or assigned + tasks in sites I follow). The hourly policy tick mails the summary at the chosen hour through the
--   mail queue (kind due_date_summary, one mail per person per day via the queue dedup key). It reuses the digest frequency choice: a
--   person who set digests to off gets no summary.
-- WHY. Digests are in-app only and there is no preset bundle per channel; the review (FT-24) asked for both.
-- Additive. No permission, grant-to-role or audit-meaning change. The mail kind is added to the catalogue (patched in place, the migration
-- 0713 pattern) and is still not mailed until the job queues it. SAFE TO REPEAT.
-- Mirror: db/sql/4269_notification_presets_due_summary.sql (kept identical).

CREATE TABLE IF NOT EXISTS notification_channel_presets (
  user_id    uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  channel    text NOT NULL CHECK (channel IN ('inbox', 'email', 'browser', 'mobile')),
  preset     text NOT NULL CHECK (preset IN ('default', 'focused', 'mentions', 'custom', 'off')),
  types      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(types) = 'object'),
  version    integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, channel)
);

CREATE TABLE IF NOT EXISTS due_summary_settings (
  user_id    uuid PRIMARY KEY REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  enabled    boolean NOT NULL DEFAULT false,
  hour       smallint NOT NULL DEFAULT 8 CHECK (hour BETWEEN 0 AND 23),
  scope      text NOT NULL DEFAULT 'assigned' CHECK (scope IN ('assigned', 'followed')),
  timezone   text CHECK (timezone IS NULL OR length(timezone) BETWEEN 1 AND 64),
  version    integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE notification_channel_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_channel_presets FORCE ROW LEVEL SECURITY;
ALTER TABLE due_summary_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE due_summary_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON notification_channel_presets;
CREATE POLICY rls_select ON notification_channel_presets FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
DROP POLICY IF EXISTS rls_seed_write ON notification_channel_presets;
CREATE POLICY rls_seed_write ON notification_channel_presets FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DROP POLICY IF EXISTS rls_select ON due_summary_settings;
CREATE POLICY rls_select ON due_summary_settings FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
DROP POLICY IF EXISTS rls_seed_write ON due_summary_settings;
CREATE POLICY rls_seed_write ON due_summary_settings FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- The bundles, as catalogue codes (notif_catalogue() governs approvals, tasks, SLA, registers and security notices; mentions and assignments are not governed
-- types, so they are delivered under every preset). Focused keeps what needs the person to act. Mentions only and off keep only the mandatory types.
CREATE OR REPLACE FUNCTION notif_preset_codes(p_preset text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_preset
    WHEN 'focused' THEN ARRAY['task_submitted_review', 'task_submitted_approval', 'approval_overdue_reminder', 'approval_overdue_escalation', 'no_holder', 'task_rejected', 'sla_exceeded']
    ELSE NULL END
$$;

-- The caller's presets, one row per channel, with the default bundle when nothing was ever saved.
CREATE OR REPLACE FUNCTION notif_channel_presets() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('channels', jsonb_agg(jsonb_build_object(
           'channel', c.channel, 'preset', coalesce(p.preset, 'default'),
           'types', coalesce(p.types, '{}'::jsonb), 'version', coalesce(p.version, 0))
           ORDER BY c.ord))
  FROM (VALUES (1, 'inbox'), (2, 'email'), (3, 'browser'), (4, 'mobile')) c (ord, channel)
  LEFT JOIN public.notification_channel_presets p ON p.user_id = public.app_actor() AND p.channel = c.channel
$$;

-- Applies one preset for one channel and returns the caller's presets. Resolves the bundle against the catalogue, stores it, and for
-- Inbox/e-mail writes the resolved toggles into notification_user_prefs.types (only the kinds turned off are stored there, the 0582 rule).
CREATE OR REPLACE FUNCTION notif_channel_preset_set(p_channel text, p_preset text, p_types jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.notification_channel_presets%ROWTYPE; resolved jsonb := '{}'::jsonb;
        entry jsonb; code text; mandatory boolean; on_ boolean; key text; cur_types jsonb := '{}'::jsonb; obj jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_channel NOT IN ('inbox', 'email', 'browser', 'mobile') THEN RAISE EXCEPTION 'unknown channel %', p_channel USING ERRCODE = 'check_violation'; END IF;
  IF p_preset NOT IN ('default', 'focused', 'mentions', 'custom', 'off') THEN RAISE EXCEPTION 'unknown preset %', p_preset USING ERRCODE = 'check_violation'; END IF;
  IF p_preset = 'custom' THEN
    IF p_types IS NULL OR jsonb_typeof(p_types) <> 'object' OR p_types = '{}'::jsonb THEN
      RAISE EXCEPTION 'a custom preset needs its per-type toggles' USING ERRCODE = 'check_violation'; END IF;
    FOR code IN SELECT jsonb_object_keys(p_types) LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.notif_catalogue()) x WHERE x ->> 'code' = code) THEN
        RAISE EXCEPTION 'unknown notification type %', code USING ERRCODE = 'check_violation'; END IF;
    END LOOP;
  END IF;
  INSERT INTO public.notification_channel_presets (user_id, channel, preset) VALUES (a, p_channel, 'default')
    ON CONFLICT (user_id, channel) DO NOTHING;
  SELECT * INTO cur FROM public.notification_channel_presets x WHERE x.user_id = a AND x.channel = p_channel FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;

  FOR entry IN SELECT x FROM jsonb_array_elements(public.notif_catalogue()) x LOOP
    code := entry ->> 'code'; mandatory := coalesce((entry ->> 'mandatory')::boolean, false);
    on_ := CASE p_preset
      WHEN 'default' THEN true
      WHEN 'off' THEN mandatory
      WHEN 'focused' THEN mandatory OR code = ANY (public.notif_preset_codes('focused'))
      WHEN 'mentions' THEN mandatory
      ELSE coalesce((p_types ->> code)::boolean, false) OR mandatory END;
    resolved := resolved || jsonb_build_object(code, on_);
  END LOOP;
  UPDATE public.notification_channel_presets
     SET preset = p_preset, types = resolved, version = version + 1, updated_at = now()
   WHERE user_id = a AND channel = p_channel;

  IF p_channel IN ('inbox', 'email') THEN
    key := CASE p_channel WHEN 'inbox' THEN 'in_app' ELSE 'email' END;
    INSERT INTO public.notification_user_prefs (user_id) VALUES (a) ON CONFLICT (user_id) DO NOTHING;
    SELECT types INTO cur_types FROM public.notification_user_prefs WHERE user_id = a;
    FOR entry IN SELECT x FROM jsonb_array_elements(public.notif_catalogue()) x LOOP
      code := entry ->> 'code'; mandatory := coalesce((entry ->> 'mandatory')::boolean, false);
      IF NOT mandatory THEN
        on_ := coalesce((resolved ->> code)::boolean, true);
        obj := coalesce(cur_types -> code, '{}'::jsonb);
        IF on_ THEN
          obj := obj - key;
          cur_types := CASE WHEN obj = '{}'::jsonb THEN cur_types - code ELSE jsonb_set(cur_types, ARRAY[code], obj) END;
        ELSE
          cur_types := jsonb_set(cur_types, ARRAY[code], obj || jsonb_build_object(key, false, CASE key WHEN 'in_app' THEN 'email' ELSE 'in_app' END, coalesce((obj ->> CASE key WHEN 'in_app' THEN 'email' ELSE 'in_app' END)::boolean, true)));
        END IF;
      END IF;
    END LOOP;
    UPDATE public.notification_user_prefs SET types = cur_types WHERE user_id = a;
  END IF;
  RETURN public.notif_channel_presets();
END $$;

-- The caller's due-summary choice, with the defaults when nothing was ever saved.
CREATE OR REPLACE FUNCTION due_summary_settings_get() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', coalesce(s.enabled, false), 'hour', coalesce(s.hour, 8),
         'scope', coalesce(s.scope, 'assigned'), 'timezone', s.timezone, 'version', coalesce(s.version, 0))
  FROM (SELECT 1) z LEFT JOIN public.due_summary_settings s ON s.user_id = public.app_actor()
$$;

CREATE OR REPLACE FUNCTION due_summary_settings_set(p_enabled boolean, p_hour integer, p_scope text, p_timezone text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.due_summary_settings%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_hour IS NOT NULL AND (p_hour < 0 OR p_hour > 23) THEN RAISE EXCEPTION 'the hour must be 0-23' USING ERRCODE = 'check_violation'; END IF;
  IF p_scope IS NOT NULL AND p_scope NOT IN ('assigned', 'followed') THEN RAISE EXCEPTION 'unknown scope %', p_scope USING ERRCODE = 'check_violation'; END IF;
  IF p_timezone IS NOT NULL AND (length(p_timezone) < 1 OR length(p_timezone) > 64) THEN RAISE EXCEPTION 'bad time zone' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.due_summary_settings (user_id) VALUES (a) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO cur FROM public.due_summary_settings x WHERE x.user_id = a FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  UPDATE public.due_summary_settings
     SET enabled = coalesce(p_enabled, cur.enabled), hour = coalesce(p_hour, cur.hour), scope = coalesce(p_scope, cur.scope),
         timezone = p_timezone, version = version + 1, updated_at = now()
   WHERE user_id = a;
  RETURN public.due_summary_settings_get();
END $$;

-- The due summaries to mail right now (job only): one row per person whose chosen hour is the current hour in their time zone, who did
-- not turn digests off, and who has at least one open task overdue or due today/tomorrow. Assigned scope is the ball in their court;
-- followed scope adds the open tasks of the sites they follow. The mail queue dedupes by day (dedup key due_summary:<user>:<day>).
CREATE OR REPLACE FUNCTION due_summary_due() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Job only: it returns other people's tasks and addresses, so a signed-in person (an actor) is refused.
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (
  WITH today AS (SELECT public.cal_today() AS d),
  due AS (
    SELECT s.user_id, u.email,
           jsonb_agg(jsonb_build_object('task_id', t.id, 'site_code', s2.site_code, 'task_code', td.code,
             'name_en', td.name_en, 'due', coalesce(t.due_date, t.planned_date)::text,
             'bucket', CASE WHEN coalesce(t.due_date, t.planned_date) < (SELECT d FROM today) THEN 'overdue'
                            WHEN coalesce(t.due_date, t.planned_date) = (SELECT d FROM today) THEN 'today' ELSE 'tomorrow' END)
             ORDER BY coalesce(t.due_date, t.planned_date), td.code) AS items
    FROM public.due_summary_settings s
    JOIN public.users u ON u.id = s.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND u.email IS NOT NULL
    JOIN public.task_instances t ON t.state::text IN ('open', 'entry', 'in_review', 'in_approval')
      AND coalesce(t.due_date, t.planned_date) IS NOT NULL
      AND coalesce(t.due_date, t.planned_date) <= (SELECT d FROM today) + 1
      AND (t.ball_in_court_user_id = s.user_id
           OR (s.scope = 'followed' AND EXISTS (SELECT 1 FROM public.watches w WHERE w.user_id = s.user_id AND w.entity_type = 'site' AND w.entity_id = t.site_id)))
    JOIN public.task_definitions td ON td.id = t.task_def_id
    JOIN public.sites s2 ON s2.id = t.site_id
    WHERE s.enabled AND public.notif_digest_wanted(s.user_id, 'daily')
      AND extract(hour FROM now() AT TIME ZONE coalesce(s.timezone, 'Africa/Tripoli'))::integer = s.hour
    GROUP BY s.user_id, u.email
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'email', email, 'items', items)), '[]'::jsonb) FROM due
  );
END $$;

-- The scheduler registry row: the Settings job list can switch the summary off (a missing row means on, 1097).
INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('due_date_summary', 'Due-date summary e-mail', 'رسالة ملخص المواعيد المستحقة', 'hourly')
ON CONFLICT (code) DO NOTHING;

-- The mail kind catalogue gains due_date_summary (patched in place, the migration 1070 pattern, anchor checked); the job mails it, never an admin listing.
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''due_date_summary''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''due_date_summary''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

ALTER FUNCTION notif_preset_codes(text) OWNER TO pmis_definer;
ALTER FUNCTION notif_channel_presets() OWNER TO pmis_definer;
ALTER FUNCTION notif_channel_preset_set(text, text, jsonb, integer) OWNER TO pmis_definer;
ALTER FUNCTION due_summary_settings_get() OWNER TO pmis_definer;
ALTER FUNCTION due_summary_settings_set(boolean, integer, text, text, integer) OWNER TO pmis_definer;
ALTER FUNCTION due_summary_due() OWNER TO pmis_definer;
DO $$
BEGIN
  REVOKE ALL ON FUNCTION notif_preset_codes(text), notif_channel_presets(), notif_channel_preset_set(text, text, jsonb, integer),
    due_summary_settings_get(), due_summary_settings_set(boolean, integer, text, text, integer), due_summary_due() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION notif_preset_codes(text), notif_channel_presets(), notif_channel_preset_set(text, text, jsonb, integer),
    due_summary_settings_get(), due_summary_settings_set(boolean, integer, text, text, integer), due_summary_due() TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON notification_channel_presets, due_summary_settings TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON notification_channel_presets, due_summary_settings TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON notification_channel_presets, due_summary_settings FROM pmis_app;
    GRANT EXECUTE ON FUNCTION notif_channel_presets(), notif_channel_preset_set(text, text, jsonb, integer),
      due_summary_settings_get(), due_summary_settings_set(boolean, integer, text, text, integer), due_summary_due() TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): both tables are personal display and delivery preferences, kept by a reset (KEEP, like saved_views). data_reset_plan() is patched in
-- place, once, and raises when the anchor is gone (the 1629 pattern). The reset owner role gets SELECT, UPDATE on both, the sibling grant.
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''notification_channel_presets''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''notification_channel_presets'', ''due_summary_settings''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.notification_channel_presets, public.due_summary_settings TO pmis_reset_owner;
