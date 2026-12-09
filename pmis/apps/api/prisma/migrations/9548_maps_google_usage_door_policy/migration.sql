-- 9548_maps_google_usage_door_policy (SEC-3453-CAP-IMPROVEMENT): the monthly Google Maps cap policy moves inside the doors.
-- Mirror: db/sql/9548_maps_google_usage_door_policy.sql (kept byte-identical to prisma/migrations/9548_maps_google_usage_door_policy/migration.sql). Needs 9446.
--
-- 9446 kept the count in the table but the doors took the cap, the hard stop and the alert percent from the CALLER: any session with EXECUTE could pass a
-- policy of its own (a higher cap, the hard stop off). This migration replaces the doors so the policy is read inside the door from the stored
-- ui.features setting, the design the dropped 9374 had:
--   * door maps_google_usage_add(feature): counts ONE call under a row lock and says whether it is allowed (no bulk count, so no caller can burn the cap
--     in one go). It reads the cap, the hard stop and the alert percent from the stored setting itself (a caller cannot pass them) and takes the month
--     from the database clock. Same defaults as the API (caps 10000, 10000, 10000, 100000; alert 80 percent; hard stop on). At a cap with the hard stop
--     on it counts nothing and answers allowed false. It returns the alert flag once per month and feature, the first time the alert percent is reached.
--     The old six-argument add(month, feature, n, cap, hard_stop, alert_percent) is dropped; the API caller is updated in the same change;
--   * door maps_google_usage_get(month): the counts of one month, for GET /maps/google/usage. It now checks admin.settings view itself, behind the
--     same gate the API already applies, so the door is safe even when called without the API in front.
-- Known and accepted (9374's tradeoff, kept): like rl_hit, the counting door runs without a signed-in actor, so any pmis_app session can add one call at
-- a time to a counter; it can never lower a count, change a cap or read another table, and the cap itself comes from the stored setting. The 9446 actor
-- check on the counting door goes away with this; the state door is stricter than 9446 (admin.settings instead of any actor).
-- Table, policies and grants are unchanged (9446): row security on and forced, the table closed to pmis_app, EXECUTE on the two doors only. Data reset:
-- KEEP (patched by 9446, unchanged). Idempotent. Nothing deleted from existing tables.

DROP FUNCTION IF EXISTS public.maps_google_usage_add(text, text, integer, bigint, boolean, integer);

-- Counts one call of a feature in the current month. Returns {allowed, used, cap, month, alert_now}.
CREATE OR REPLACE FUNCTION maps_google_usage_add(p_feature text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  g jsonb; k text; cap bigint; pct integer; hard boolean; m text; prev bigint; u bigint; was boolean; fresh boolean;
BEGIN
  IF p_feature IS NULL OR p_feature NOT IN ('geocoding', 'places', 'routes', 'tiles') THEN
    RAISE EXCEPTION 'maps_google_usage_add: bad arguments' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(value #> '{sections,map,google}', '{}'::jsonb) INTO g FROM public.settings WHERE key = 'ui.features';
  g := coalesce(g, '{}'::jsonb);
  IF jsonb_typeof(g) <> 'object' THEN g := '{}'::jsonb; END IF;
  k := 'cap_' || p_feature;
  cap := CASE WHEN jsonb_typeof(g -> k) = 'number' AND (g ->> k) ~ '^[0-9]{1,9}$' THEN (g ->> k)::bigint
              WHEN p_feature = 'tiles' THEN 100000 ELSE 10000 END;
  pct := CASE WHEN jsonb_typeof(g -> 'alert_percent') = 'number' AND (g ->> 'alert_percent') ~ '^[0-9]{1,3}$' AND (g ->> 'alert_percent')::integer BETWEEN 1 AND 100
              THEN (g ->> 'alert_percent')::integer ELSE 80 END;
  hard := CASE WHEN g -> 'hard_stop' = 'false'::jsonb THEN false ELSE true END;
  m := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM');
  INSERT INTO public.maps_google_usage (month, feature) VALUES (m, p_feature) ON CONFLICT (month, feature) DO NOTHING;
  SELECT used, alerted INTO prev, was FROM public.maps_google_usage WHERE month = m AND feature = p_feature FOR UPDATE;
  IF cap > 0 AND hard AND prev + 1 > cap THEN
    RETURN jsonb_build_object('allowed', false, 'used', prev, 'cap', cap, 'month', m, 'alert_now', false);
  END IF;
  u := prev + 1;
  fresh := cap > 0 AND NOT was AND u * 100 >= cap * pct;
  UPDATE public.maps_google_usage SET used = u, alerted = alerted OR fresh, updated_at = clock_timestamp() WHERE month = m AND feature = p_feature;
  RETURN jsonb_build_object('allowed', true, 'used', u, 'cap', cap, 'month', m, 'alert_now', fresh);
END $$;

-- The counts of one month, for the admin screen. admin.settings view, checked in the door itself.
CREATE OR REPLACE FUNCTION maps_google_usage_get(p_month text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'maps_google_usage_get: bad month' USING ERRCODE = '22023'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'maps usage: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(jsonb_object_agg(u.feature, u.used), '{}'::jsonb) INTO r FROM public.maps_google_usage u WHERE u.month = p_month;
  RETURN r;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['maps_google_usage_add(text)', 'maps_google_usage_get(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
