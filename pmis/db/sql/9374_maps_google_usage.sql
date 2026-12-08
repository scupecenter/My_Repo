-- 9374_maps_google_usage (contract 0.15.8900 follow-up, SEC-3453-CAP-IMPROVEMENT): the monthly Google Maps counters are kept in the database.
-- Mirror: db/sql/9374_maps_google_usage.sql (kept byte-identical to prisma/migrations/9374_maps_google_usage/migration.sql).
--
-- Migration 8900 counted the monthly calls per feature in the memory of the API process, so a restart set every counter back to zero and several API
-- processes each had their own count: the cap could be passed after a restart. This keeps the count in one small table, one row per month and feature:
--   * table maps_google_usage (month 'YYYY-MM' in UTC, feature geocoding|places|routes|tiles, used, alerted flag, updated_at);
--   * door maps_google_usage_hit(feature): counts ONE call under a row lock and says whether it is allowed (no bulk count, so no caller can burn the cap in one go). It reads the cap, the hard stop and the
--     alert percent from the stored ui.features setting itself (a caller cannot pass them), and takes the month from the database clock. Same defaults as the
--     API (caps 10000, 10000, 10000, 100000; alert 80 percent; hard stop on). At a cap with the hard stop on it counts nothing and answers allowed false.
--     It returns the alert flag once per month and feature, the first time the alert percent is reached. The API calls it on the plain client, outside the
--     request transaction (like rl_hit), so a rolled-back request still counts and the row lock is not held while Google answers;
--   * door maps_google_usage_state(): the counts of the current month, for GET /maps/google/usage. It checks admin.settings view itself.
-- Row-level security is on and forced; the table is closed to pmis_app (no right at all, only the two doors below, owner pmis_definer). No permission, role
-- or setting change; the only grant to pmis_app is EXECUTE on the two doors. Data reset: KEEP (operational counters, no site data).
-- Known and accepted: like rl_hit, the counting door runs without an actor, so any pmis_app session can add one call at a time to a counter; it can never lower a
-- count, change a cap or read another table, and the cap itself still comes from the stored setting. Idempotent. Nothing deleted from existing tables.

CREATE TABLE IF NOT EXISTS maps_google_usage (
  month      text        NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  feature    text        NOT NULL CHECK (feature IN ('geocoding', 'places', 'routes', 'tiles')),
  used       bigint      NOT NULL DEFAULT 0 CHECK (used >= 0),
  alerted    boolean     NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, feature)
);

ALTER TABLE maps_google_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE maps_google_usage FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS maps_google_usage_definer ON maps_google_usage;
CREATE POLICY maps_google_usage_definer ON maps_google_usage TO pmis_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS maps_google_usage_reset ON maps_google_usage;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY maps_google_usage_reset ON maps_google_usage FOR SELECT TO pmis_reset_owner USING (true)';
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON public.maps_google_usage TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON maps_google_usage FROM pmis_app;
  END IF;
END $$;

-- Counts one call of a feature in the current month. Returns {allowed, used, cap, month, alert}.
CREATE OR REPLACE FUNCTION maps_google_usage_hit(p_feature text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  g jsonb; k text; cap bigint; pct integer; hard boolean; m text; prev bigint; u bigint; was boolean; fresh boolean;
BEGIN
  IF p_feature IS NULL OR p_feature NOT IN ('geocoding', 'places', 'routes', 'tiles') THEN
    RAISE EXCEPTION 'maps_google_usage_hit: bad arguments' USING ERRCODE = '22023';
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
    RETURN jsonb_build_object('allowed', false, 'used', prev, 'cap', cap, 'month', m, 'alert', false);
  END IF;
  u := prev + 1;
  fresh := cap > 0 AND NOT was AND u * 100 >= cap * pct;
  UPDATE public.maps_google_usage SET used = u, alerted = alerted OR fresh, updated_at = clock_timestamp() WHERE month = m AND feature = p_feature;
  RETURN jsonb_build_object('allowed', true, 'used', u, 'cap', cap, 'month', m, 'alert', fresh);
END $$;

-- The counts of the current month, for the admin screen. admin.settings view.
CREATE OR REPLACE FUNCTION maps_google_usage_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM');
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'maps usage: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('month', m, 'used', jsonb_build_object(
    'geocoding', coalesce((SELECT used FROM public.maps_google_usage WHERE month = m AND feature = 'geocoding'), 0),
    'places',    coalesce((SELECT used FROM public.maps_google_usage WHERE month = m AND feature = 'places'), 0),
    'routes',    coalesce((SELECT used FROM public.maps_google_usage WHERE month = m AND feature = 'routes'), 0),
    'tiles',     coalesce((SELECT used FROM public.maps_google_usage WHERE month = m AND feature = 'tiles'), 0)));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['maps_google_usage_hit(text)', 'maps_google_usage_state()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: KEEP (operational counters, no site data). data_reset_plan() is patched in place and idempotently, never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''maps_google_usage''' IN def) = 0 THEN
    IF position('''link_triggers''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''link_triggers''', '''link_triggers'', ''maps_google_usage''');
    EXECUTE def;
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.maps_google_usage TO pmis_reset_owner;
  END IF;
END $$;
