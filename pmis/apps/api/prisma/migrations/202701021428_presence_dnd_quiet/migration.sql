-- 202701021428_presence_dnd_quiet (contract 0.15.9414). M7, the quiet-hours half: the status "Do not disturb" acts as quiet hours, and the person may turn on auto-Away on idle.
-- Mirror: db/sql/202701021428_presence_dnd_quiet.sql (kept identical). Stacks on 2120_meetings (user_presence, presence_set, presence_of) and 0583_notification_personal.
--
--   1. Do not disturb = quiet time. notif_user_quiet() (0583) is patched in place: a person whose status is "dnd" (and whose "until" has not passed) is in quiet time.
--      Same effect as the scheduled do-not-disturb of 0583: e-mail written in quiet time is not sent, push waits, the bell always receives. A mandatory kind
--      (notif_kind_mandatory: no_holder, security_alert, mfa_exemption) bypasses it, as it bypasses every personal rule. The org switch allow_personal = false still
--      turns every personal rule off. Nothing is stored for this: the status is the only input, so it is OFF for everybody until a person picks it.
--   2. Auto-Away on idle, per person, OFF by default: user_presence gains auto_away (default false), auto_away_minutes (default 10, 1 to 240) and last_active.
--      The web reports activity through presence_touch() (at most one write a minute per person). While the status is "available", auto_away is on and the last
--      activity is older than the minutes, presence_of() shows "away" (flag auto = true). A status the person picked (busy, away, dnd) is never changed.
--      Choosing a status counts as activity.
--   3. Doors: presence_prefs_set(auto_away, minutes), presence_touch(), presence_mine(). presence_set() and presence_of() are replaced (same signature).
-- Additive: columns with defaults on an existing table, function replacements. No new table, no permission, no grant to a role on a table, no RLS change.
-- SAFE TO REPEAT.

ALTER TABLE public.user_presence ADD COLUMN IF NOT EXISTS auto_away boolean NOT NULL DEFAULT false;
ALTER TABLE public.user_presence ADD COLUMN IF NOT EXISTS auto_away_minutes smallint NOT NULL DEFAULT 10;
ALTER TABLE public.user_presence ADD COLUMN IF NOT EXISTS last_active timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.user_presence'::regclass AND conname = 'user_presence_auto_away_minutes_range') THEN
    ALTER TABLE public.user_presence ADD CONSTRAINT user_presence_auto_away_minutes_range CHECK (auto_away_minutes BETWEEN 1 AND 240);
  END IF;
END $$;

-- 1. Do not disturb acts as quiet hours (patched in place, once; raises when the anchor is gone).
DO $$
DECLARE def text; anchor text := E'  SELECT * INTO p FROM public.notification_user_prefs x WHERE x.user_id = p_user;\n';
BEGIN
  def := pg_get_functiondef('public.notif_user_quiet(uuid,timestamptz)'::regprocedure);
  IF position('user_presence' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_user_quiet: the prefs lookup was not found'; END IF;
    def := replace(def, anchor,
      E'  IF EXISTS (SELECT 1 FROM public.user_presence up WHERE up.user_id = p_user AND up.status = ''dnd'' AND (up.until IS NULL OR up.until > p_at)) THEN RETURN true; END IF;\n' || anchor);
    EXECUTE def;
  END IF;
END $$;

-- 2. The status door: choosing a status counts as activity. Same signature as 2120.
CREATE OR REPLACE FUNCTION public.presence_set(p_status text, p_message text DEFAULT NULL, p_until timestamptz DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('available', 'busy', 'away', 'dnd') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Status is available, busy, away or dnd.'));
  END IF;
  IF p_until IS NOT NULL AND p_until <= now() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The end time of a status must be in the future.'));
  END IF;
  INSERT INTO public.user_presence (user_id, status, message, until, updated_at, last_active)
  VALUES (a, p_status, NULLIF(btrim(coalesce(p_message, '')), ''), p_until, now(), now())
  ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, message = EXCLUDED.message, until = EXCLUDED.until, updated_at = now(), last_active = now();
END $$;

-- The person's own auto-Away choice. The row is created on first use (status available).
CREATE OR REPLACE FUNCTION public.presence_prefs_set(p_auto_away boolean, p_minutes integer DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_auto_away IS NULL OR (p_minutes IS NOT NULL AND p_minutes NOT BETWEEN 1 AND 240) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'auto_away is true or false; the minutes are 1 to 240.'));
  END IF;
  INSERT INTO public.user_presence (user_id, auto_away, auto_away_minutes, last_active)
  VALUES (a, p_auto_away, coalesce(p_minutes, 10), now())
  ON CONFLICT (user_id) DO UPDATE SET auto_away = EXCLUDED.auto_away, auto_away_minutes = coalesce(p_minutes, public.user_presence.auto_away_minutes), updated_at = now(), last_active = now();
END $$;

-- Activity ping from the web (at most one write a minute per person). Does nothing for a person with no row or with auto-Away off.
CREATE OR REPLACE FUNCTION public.presence_touch() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.user_presence SET last_active = now()
   WHERE user_id = a AND auto_away AND (last_active IS NULL OR last_active < now() - interval '1 minute');
END $$;

-- The status of a list of users, for pickers and chat. An expired "until" falls back to available. Auto-Away shows "away" (auto = true).
CREATE OR REPLACE FUNCTION public.presence_of(p_users uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH x AS (
    SELECT u.id, p.status, p.message, p.until, p.auto_away, p.auto_away_minutes, p.last_active,
           (p.until IS NOT NULL AND p.until <= now()) AS expired
      FROM unnest(coalesce(p_users, ARRAY[]::uuid[])) u(id)
      LEFT JOIN public.user_presence p ON p.user_id = u.id)
  SELECT coalesce(jsonb_object_agg(x.id::text, jsonb_build_object(
           'status', CASE WHEN x.expired THEN 'available'
                          WHEN coalesce(x.status, 'available') = 'available' AND x.auto_away AND x.last_active IS NOT NULL
                               AND x.last_active < now() - make_interval(mins => x.auto_away_minutes::int) THEN 'away'
                          ELSE coalesce(x.status, 'available') END,
           'message', CASE WHEN x.expired THEN NULL ELSE x.message END,
           'until', CASE WHEN x.expired THEN NULL ELSE x.until END,
           'auto', (NOT coalesce(x.expired, false) AND coalesce(x.status, 'available') = 'available' AND coalesce(x.auto_away, false) AND x.last_active IS NOT NULL
                    AND x.last_active < now() - make_interval(mins => x.auto_away_minutes::int)))), '{}'::jsonb)
  FROM x
$$;

-- The caller's own status and auto-Away choice.
CREATE OR REPLACE FUNCTION public.presence_mine() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object(
        'status', CASE WHEN p.until IS NOT NULL AND p.until <= now() THEN 'available' ELSE p.status END,
        'message', CASE WHEN p.until IS NOT NULL AND p.until <= now() THEN NULL ELSE p.message END,
        'until', CASE WHEN p.until IS NOT NULL AND p.until <= now() THEN NULL ELSE p.until END,
        'auto_away', p.auto_away, 'auto_away_minutes', p.auto_away_minutes)
       FROM public.user_presence p WHERE p.user_id = public.app_actor()),
    jsonb_build_object('status', 'available', 'message', NULL, 'until', NULL, 'auto_away', false, 'auto_away_minutes', 10))
$$;

-- Ownership and grants: the doors belong to the definer role; notif_user_quiet (definer) reads the status table.
GRANT SELECT ON public.user_presence TO sham_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['presence_set(text,text,timestamptz)', 'presence_of(uuid[])', 'presence_prefs_set(boolean,integer)', 'presence_touch()', 'presence_mine()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
  END LOOP;
END $$;

-- Data reset plan (house pattern 0370): the 2120 tables are KEEP like messages (docs/ops/data-reset.md). Without a row in
-- data_reset_plan() the coverage guard of data_reset_core refuses any reset ("tables without a decision"). Patched in place,
-- idempotent; the anchor must be found exactly once. Stacks on 2110, whose patch adds message_thread_prefs to the same list.
DO $$
DECLARE def text; anchor text := $q$'message_thread_prefs',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_meetings' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: message_thread_prefs anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'message_thread_prefs', 'connect_meetings', 'connect_meeting_participants', 'connect_meeting_decisions', 'user_presence',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.connect_meetings TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.connect_meeting_participants TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.connect_meeting_decisions TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.user_presence TO pmis_reset_owner;
  END IF;
END $$;
