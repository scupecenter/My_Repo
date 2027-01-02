-- 8072_connect_presence: presence in Connect (design docs/spec/connect-presence.md, auto-adopted 2026-12-10).
-- Mirror: db/sql/8072_connect_presence.sql (kept identical to prisma/migrations/8072_connect_presence/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 2120_meetings / 8056_msg_open / 8071_connect_channel_threads: the base owns
-- the messaging store, the guarded settings doors and the notification pipeline. This file adds presence and nothing else:
-- the guarded setting connect.features.presence (Settings > Connect > Presence), automatic activity (last_active_at on
-- user_presence, the presence_touch heartbeat), honest visibility (a personal override in users.ui_prefs -> 'connect' next to
-- the 0242 sidebar, and nobody reads as absence of a dot, never a "hidden" badge), and the settings door. Everything new is
-- OFF until connect.features.presence is turned on; while off nothing is collected or shown. Additive. No new permission key,
-- role or grant.
--
-- Deviations from the design, all reuses of what 2120 already shipped (the design's "no table exists yet" was written before
-- 2120 landed on the chain):
--   * user_presence (2120) is evolved, not created: it gains last_active_at only. The design's state/status_note/
--     status_clear_at are 2120's status/message/until. No new table, so no data-reset change (the KEEP row exists from 2120).
--   * The doors keep their 2120 names, upgraded in place: presence_set (the design's msg_presence_set, same arguments) and
--     presence_of (the read door). presence_touch is new (2120 had no heartbeat).
--   * presence_of now gates on the master switch and filters by visibility: a meetings picker shows no presence while the
--     door is off (the design's "while off, no presence is collected or shown, anywhere").
--   * A never-active user derives as Away (honest), not Available.
--   * The away threshold is GREATEST(away_after_minutes * 60, offline_grace_seconds): one timestamp cannot tell "app open but
--     idle" from "app closed", so the grace works as a floor under the idle window (an admin who lowers the window under the
--     grace gets the grace). Recorded for the owner.
--   * 'everyone' and 'organization' read the same today: Connect has no external contacts yet (that is design 7/8).
--   * RLS on user_presence tightens to definer-only (the design's policy); reads go through presence_of.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.presence', '{"enabled": false}'::jsonb,
  'Connect presence (8072): the master door, the automatic-away window, the offline grace, the organization visibility default and the last-seen option. Changed only through admin_set_connect_presence.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_presence ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_presence_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_presence_delete ON public.settings;
CREATE TRIGGER b_settings_connect_presence BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.presence') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_presence_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.presence' OR NEW.key = 'connect.features.presence') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_presence_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.presence') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.connect_presence() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "away_after_minutes": 10, "offline_grace_seconds": 60, "default_visibility": "organization", "show_last_seen": false}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.presence';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','show_last_seen'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'away_after_minutes') = 'number' AND (v ->> 'away_after_minutes')::numeric BETWEEN 1 AND 60 THEN
    out := jsonb_set(out, ARRAY['away_after_minutes'], v -> 'away_after_minutes'); END IF;
  IF jsonb_typeof(v -> 'offline_grace_seconds') = 'number' AND (v ->> 'offline_grace_seconds')::numeric BETWEEN 10 AND 300 THEN
    out := jsonb_set(out, ARRAY['offline_grace_seconds'], v -> 'offline_grace_seconds'); END IF;
  IF v ->> 'default_visibility' IN ('everyone','organization','nobody') THEN
    out := jsonb_set(out, ARRAY['default_visibility'], v -> 'default_visibility'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_presence_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_presence() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.connect_presence_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.presence';
  RETURN public.connect_presence() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.presence'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_connect_presence(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; cur jsonb; k text;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    RAISE EXCEPTION 'not allowed to edit settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A settings patch must be an object.')); END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Give a reason for the settings change.')); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','away_after_minutes','offline_grace_seconds','default_visibility','show_last_seen')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown presence option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','show_last_seen'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'away_after_minutes' AND (jsonb_typeof(p_value -> 'away_after_minutes') <> 'number'
      OR (p_value ->> 'away_after_minutes')::int NOT BETWEEN 1 AND 60) THEN
    PERFORM public.wfe_err1('/away_after_minutes', 'invalid', 'The idle window is 1 to 60 minutes.');
  END IF;
  IF p_value ? 'offline_grace_seconds' AND (jsonb_typeof(p_value -> 'offline_grace_seconds') <> 'number'
      OR (p_value ->> 'offline_grace_seconds')::int NOT BETWEEN 10 AND 300) THEN
    PERFORM public.wfe_err1('/offline_grace_seconds', 'invalid', 'The offline grace is 10 to 300 seconds.');
  END IF;
  IF p_value ? 'default_visibility' AND (jsonb_typeof(p_value -> 'default_visibility') <> 'string'
      OR NOT ((p_value ->> 'default_visibility') IN ('everyone','organization','nobody'))) THEN
    PERFORM public.wfe_err1('/default_visibility', 'invalid', 'The default visibility is everyone, organization or nobody.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.presence', '{"enabled": false}'::jsonb,
    'Connect presence (8072): the master door, the automatic-away window, the offline grace, the organization visibility default and the last-seen option. Changed only through admin_set_connect_presence.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.presence';
  cur := public.connect_presence();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.presence') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The presence settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.presence';
  PERFORM public.log_audit_write('connect_presence_update', 'setting', 'connect.features.presence', before, public.connect_presence(), btrim(p_reason));
  RETURN public.connect_presence_state();
END $$;

-- 2. The table: 2120's user_presence gains the activity timestamp only. RLS tightens to definer-only (the design): reads go
-- through presence_of, writes through presence_set / presence_touch. The 2120 app_grants REVOKE line and the KEEP row stand.
ALTER TABLE public.user_presence ADD COLUMN IF NOT EXISTS last_active_at timestamptz;
DROP POLICY IF EXISTS rls_select ON public.user_presence;

-- 3. The doors. presence_set (2120 shape, upgraded): the master switch must be on; the four states stay settable (Available
-- clears a hold; Away set by hand does not hold - any activity flips it back, like the automatic Away); Busy and DND hold
-- until p_until; the note is plain text capped at 140; setting your status is itself activity. An until in the past is
-- refused; Available carries no until.
CREATE OR REPLACE FUNCTION public.presence_set(p_status text, p_message text DEFAULT NULL, p_until timestamptz DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_presence_open() THEN RAISE EXCEPTION 'presence is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('available', 'busy', 'away', 'dnd') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Status is available, busy, away or dnd.'));
  END IF;
  IF p_message IS NOT NULL AND char_length(btrim(p_message)) > 140 THEN
    RAISE EXCEPTION 'a status note is 140 characters at most' USING ERRCODE = 'check_violation'; END IF;
  IF p_until IS NOT NULL AND p_until <= now() THEN
    RAISE EXCEPTION 'the clear-after time is in the past' USING ERRCODE = 'check_violation'; END IF;
  IF p_status = 'available' THEN p_until := NULL; END IF;
  INSERT INTO public.user_presence (user_id, status, message, until, last_active_at, updated_at)
  VALUES (a, p_status, NULLIF(btrim(coalesce(p_message, '')), ''), p_until, now(), now())
  ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, message = EXCLUDED.message, until = EXCLUDED.until,
    last_active_at = now(), updated_at = now();
END $$;

-- presence_touch: the heartbeat the web app calls on activity while the door is on. While off it collects nothing (a silent
-- no-op, so a stale open tab never errors). Activity flips a non-held state back to Available; Busy and DND hold.
CREATE OR REPLACE FUNCTION public.presence_touch() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_presence_open() THEN RETURN; END IF;
  INSERT INTO public.user_presence (user_id, status, last_active_at, updated_at)
  VALUES (a, 'available', now(), now())
  ON CONFLICT (user_id) DO UPDATE SET last_active_at = now(), updated_at = now(),
    status = CASE WHEN user_presence.status IN ('busy','dnd')
                    AND (user_presence.until IS NULL OR user_presence.until > now())
                  THEN user_presence.status ELSE 'available' END;
END $$;

-- presence_of (2120 shape, upgraded): while the door is off nobody's presence shows. A held Busy/DND stands until its until;
-- anything else derives from activity: active inside the window reads Available, otherwise Away (a never-active user reads
-- Away). The note hides once its until passes. Visibility: the person's own ui_prefs.connect.presence_visibility, else the
-- organization default; 'nobody' reads as absence (no row), never a "hidden" badge. last_active_at rides only while
-- show_last_seen is on. At most 200 users.
CREATE OR REPLACE FUNCTION public.presence_of(p_users uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; thr int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_presence_open() THEN RETURN '{}'::jsonb; END IF;
  IF coalesce(array_length(p_users, 1), 0) > 200 THEN
    RAISE EXCEPTION 'presence reads at most 200 users' USING ERRCODE = 'invalid_parameter_value'; END IF;
  f := public.connect_presence();
  thr := greatest((f ->> 'away_after_minutes')::int * 60, (f ->> 'offline_grace_seconds')::int);
  -- last_active_at is ABSENT (not null) while show_last_seen is off: the key marks the organization's choice.
  RETURN (SELECT coalesce(jsonb_object_agg(u.id::text, jsonb_build_object(
           'status', CASE WHEN p.status IN ('busy','dnd') AND (p.until IS NULL OR p.until > now()) THEN p.status
                          WHEN p.last_active_at IS NOT NULL AND p.last_active_at > now() - make_interval(secs => thr) THEN 'available'
                          ELSE 'away' END,
           'message', CASE WHEN p.message IS NOT NULL AND (p.until IS NULL OR p.until > now()) THEN p.message END)
           || CASE WHEN (f ->> 'show_last_seen')::boolean THEN jsonb_build_object('last_active_at', p.last_active_at) ELSE '{}'::jsonb END), '{}'::jsonb)
  FROM unnest(coalesce(p_users, ARRAY[]::uuid[])) u(id)
  JOIN public.users usr ON usr.id = u.id
  LEFT JOIN public.user_presence p ON p.user_id = u.id
  -- My own row always reads (my menu and my dot are mine); `nobody` hides me from OTHERS.
  WHERE u.id = public.app_actor() OR coalesce(NULLIF(usr.ui_prefs -> 'connect' ->> 'presence_visibility', ''), f ->> 'default_visibility') <> 'nobody');
END $$;

-- 4. The personal override: ui_prefs gains the key `connect` next to `sidebar` (0242 shape): ui_connect_check validates it,
-- and idm_update_own_profile (last defined in 0242) merges it with the same independent replace semantics. Today the connect
-- object holds only presence_visibility (everyone / organization / nobody). Presence itself is never an audit row; a
-- visibility change rides the per-key profile_updated audit like every ui_prefs key.
CREATE OR REPLACE FUNCTION public.ui_connect_check(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE o jsonb := '{}'::jsonb; bad text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN o; END IF;
  IF jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'profile: ui_prefs.connect must be an object'; END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
   WHERE key NOT IN ('presence_visibility');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'profile: ui_prefs.connect: unknown key: %', bad; END IF;
  IF p ? 'presence_visibility' THEN
    IF jsonb_typeof(p -> 'presence_visibility') <> 'string'
       OR NOT ((p ->> 'presence_visibility') IN ('everyone','organization','nobody')) THEN
      RAISE EXCEPTION 'profile: ui_prefs.connect: presence_visibility must be everyone, organization or nobody';
    END IF;
    o := o || jsonb_build_object('presence_visibility', p ->> 'presence_visibility');
  END IF;
  RETURN o;
END $$;

CREATE OR REPLACE FUNCTION idm_update_own_profile(p_changes jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.idm_self_actor(); u public.users%ROWTYPE; n int; bad text; b jsonb := '{}'::jsonb; aft jsonb := '{}'::jsonb;
        v_name text; v_locale text; v_theme text; v_brand text; v_prefs jsonb; v_side jsonb; v_conn jsonb; k text; bsub jsonb; asub jsonb;
BEGIN
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' THEN RAISE EXCEPTION 'profile: changes must be an object'; END IF;
  IF p_changes ? 'phone' THEN
    RAISE EXCEPTION 'profile: phone cannot be changed on your own account directly: ask for a phone change, an administrator approves it'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_changes) key
   WHERE key NOT IN ('display_name', 'locale', 'theme', 'ui_brand', 'ui_prefs');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'profile: % cannot be changed on your own account: an administrator changes it', bad USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO u FROM public.users WHERE id = a AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user not found'; END IF;
  v_name := u.display_name; v_locale := u.locale; v_theme := u.theme; v_brand := u.ui_brand; v_prefs := u.ui_prefs;
  IF p_changes ? 'display_name' THEN
    v_name := btrim(p_changes ->> 'display_name');
    IF jsonb_typeof(p_changes -> 'display_name') <> 'string' OR v_name = '' OR length(v_name) > 200 THEN
      RAISE EXCEPTION 'profile: display_name must have 1 to 200 characters';
    END IF;
  END IF;
  IF p_changes ? 'locale' THEN
    v_locale := p_changes ->> 'locale';
    IF v_locale IS NULL OR v_locale NOT IN ('en', 'ar') THEN RAISE EXCEPTION 'profile: locale must be en or ar'; END IF;
  END IF;
  IF p_changes ? 'theme' THEN
    v_theme := p_changes ->> 'theme';
    IF v_theme IS NULL OR v_theme NOT IN ('light', 'dark') THEN RAISE EXCEPTION 'profile: theme must be light or dark'; END IF;
  END IF;
  -- 0130: the personal design; null = follow the organization default. A personal design is refused while the admin does not allow one.
  IF p_changes ? 'ui_brand' THEN
    IF jsonb_typeof(p_changes -> 'ui_brand') = 'null' THEN
      v_brand := NULL;
    ELSIF jsonb_typeof(p_changes -> 'ui_brand') <> 'string' OR NOT ((p_changes ->> 'ui_brand') = ANY (public.ui_brands())) THEN
      RAISE EXCEPTION 'profile: ui_brand must be null or one of the UI designs';
    ELSE
      v_brand := p_changes ->> 'ui_brand';
      IF NOT (public.ui_identity_cfg() ->> 'allow_user_choice')::boolean THEN
        RAISE EXCEPTION 'profile: ui_brand_locked: the administrator set one design for everyone' USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
  END IF;
  -- 0196: the personal appearance dimensions (any subset). An unknown dimension or a bad value is an error; while the admin does
  -- not allow a personal choice a dimension is refused, an empty object (back to the defaults) stays allowed.
  -- 0242: the key `sidebar` (an object, ui_nav_check) sits next to the dimensions; a body without it keeps the stored sidebar,
  -- and a sidebar-only change stays allowed while the appearance is locked.
  -- 8072: the key `connect` (an object, ui_connect_check) sits next to `sidebar` with the same semantics; it holds the
  -- personal presence visibility override.
  IF p_changes ? 'ui_prefs' THEN
    IF jsonb_typeof(p_changes -> 'ui_prefs') <> 'object' THEN RAISE EXCEPTION 'profile: ui_prefs must be an object of appearance dimensions'; END IF;
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_changes -> 'ui_prefs') key
     WHERE key NOT IN ('sidebar','connect') AND NOT (public.ui_pref_options() ? key);
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'profile: ui_prefs: unknown appearance dimension: %', bad; END IF;
    FOR k IN SELECT jsonb_object_keys(p_changes -> 'ui_prefs') LOOP
      CONTINUE WHEN k IN ('sidebar','connect');
      IF jsonb_typeof(p_changes -> 'ui_prefs' -> k) <> 'string'
         OR NOT ((p_changes -> 'ui_prefs' ->> k) IN (SELECT jsonb_array_elements_text(public.ui_pref_options() -> k))) THEN
        RAISE EXCEPTION 'profile: ui_prefs: % has a value outside the allowed list', k;
      END IF;
    END LOOP;
    IF p_changes -> 'ui_prefs' ? 'sidebar' THEN
      v_side := public.ui_nav_check(p_changes -> 'ui_prefs' -> 'sidebar');
    ELSE
      v_side := coalesce(u.ui_prefs -> 'sidebar', '{}'::jsonb);
    END IF;
    IF p_changes -> 'ui_prefs' ? 'connect' THEN
      v_conn := public.ui_connect_check(p_changes -> 'ui_prefs' -> 'connect');
    ELSE
      v_conn := coalesce(u.ui_prefs -> 'connect', '{}'::jsonb);
    END IF;
    -- a sidebar/connect-only body keeps the stored dimensions; any other body replaces them (the appearance form sends the
    -- whole set, an empty object returns every dimension to the organization defaults)
    IF (p_changes -> 'ui_prefs' ? 'sidebar' OR p_changes -> 'ui_prefs' ? 'connect')
       AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(p_changes -> 'ui_prefs') dk WHERE public.ui_pref_options() ? dk) THEN
      v_prefs := public.ui_prefs_sanitize(u.ui_prefs);
    ELSE
      v_prefs := public.ui_prefs_sanitize(p_changes -> 'ui_prefs');
    END IF;
    IF v_side <> '{}'::jsonb THEN v_prefs := v_prefs || jsonb_build_object('sidebar', v_side); END IF;
    IF v_conn <> '{}'::jsonb THEN v_prefs := v_prefs || jsonb_build_object('connect', v_conn); END IF;
    -- the lock judges the body's dimensions, not the kept ones: a sidebar/connect-only body stays allowed
    IF NOT (public.ui_identity_cfg() ->> 'allow_user_choice')::boolean
       AND EXISTS (SELECT 1 FROM jsonb_object_keys(p_changes -> 'ui_prefs') kk WHERE public.ui_pref_options() ? kk) THEN
      RAISE EXCEPTION 'profile: ui_prefs_locked: the administrator set one appearance for everyone' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF v_name IS DISTINCT FROM u.display_name THEN b := b || jsonb_build_object('display_name', u.display_name); aft := aft || jsonb_build_object('display_name', v_name); END IF;
  IF v_locale IS DISTINCT FROM u.locale THEN b := b || jsonb_build_object('locale', u.locale); aft := aft || jsonb_build_object('locale', v_locale); END IF;
  IF v_theme IS DISTINCT FROM u.theme THEN b := b || jsonb_build_object('theme', u.theme); aft := aft || jsonb_build_object('theme', v_theme); END IF;
  IF v_brand IS DISTINCT FROM u.ui_brand THEN b := b || jsonb_build_object('ui_brand', u.ui_brand); aft := aft || jsonb_build_object('ui_brand', v_brand); END IF;
  IF v_prefs IS DISTINCT FROM u.ui_prefs THEN
    bsub := '{}'::jsonb; asub := '{}'::jsonb;
    FOR k IN SELECT DISTINCT key FROM (SELECT jsonb_object_keys(v_prefs) UNION SELECT jsonb_object_keys(u.ui_prefs)) s(key) LOOP
      IF (v_prefs -> k) IS DISTINCT FROM (u.ui_prefs -> k) THEN
        bsub := bsub || jsonb_build_object(k, u.ui_prefs -> k);
        asub := asub || jsonb_build_object(k, v_prefs -> k);
      END IF;
    END LOOP;
    IF asub <> '{}'::jsonb THEN b := b || jsonb_build_object('ui_prefs', bsub); aft := aft || jsonb_build_object('ui_prefs', asub); END IF;
  END IF;
  IF aft = '{}'::jsonb THEN RETURN 0; END IF;
  UPDATE public.users SET display_name = v_name, locale = v_locale, theme = v_theme, ui_brand = v_brand, ui_prefs = v_prefs, updated_at = now() WHERE id = a;
  PERFORM public.log_audit_write('profile_updated', 'user', a::text, b, aft || jsonb_build_object('via', 'self_service'), NULL);
  SELECT count(*)::int INTO n FROM jsonb_object_keys(aft);
  RETURN n;
END $$;

-- 5. EXECUTE on the doors, same shape as 2120/8056/8069/8071. New functions lose the default PUBLIC execute (9403 canon).
-- CREATE OR REPLACE keeps the owner and grants of presence_set / presence_of / idm_update_own_profile, so only the new
-- functions get grants here. The definer roles get EXECUTE on the new functions too (definer-to-definer calls:
-- idm_update_own_profile calls ui_connect_check, presence_* call connect_presence_open).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_presence()', 'connect_presence_open()', 'connect_presence_state()',
    'admin_set_connect_presence(jsonb,text,integer)', 'presence_touch()', 'ui_connect_check(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.connect_presence() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_presence_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_presence_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_presence(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.presence_touch() TO pmis_app;
    REVOKE ALL ON FUNCTION public.ui_connect_check(jsonb) FROM sham_app, pmis_app;
  END IF;
  FOREACH f IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_presence() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_presence_open() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_presence_state() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_set_connect_presence(jsonb, text, integer) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.presence_touch() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ui_connect_check(jsonb) TO %I', f);
    END IF;
  END LOOP;
  -- ui_connect_check is called from idm_update_own_profile (owner pmis_identity_owner), like ui_nav_check of 0242.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    GRANT EXECUTE ON FUNCTION public.ui_connect_check(jsonb) TO pmis_identity_owner;
  END IF;
END $$;
