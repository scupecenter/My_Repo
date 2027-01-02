-- ---------------------------------------------------------------------------------------------------------------------
-- 1821_bi_feed_daily_budget: a daily call budget for the BI feed, in the same setting. OFF by default (0 = no budget).
-- Mirror: db/sql/1821_bi_feed_daily_budget.sql (kept identical to prisma/migrations/1821_bi_feed_daily_budget/migration.sql). Stacked on 1701_bi_feed.
-- 1. integrations.bi_feed gains daily_calls (0 to 100000; 0 means no daily budget). Same audited door, System Admin only, reason and version as before.
-- 2. bi_feed_gate() counts the caller's bi_feed_read audit rows of the current UTC day and refuses with rate_limited once the budget is spent.
--    The count rides the audit rows the feed already writes (1701); no new table. The 0890 per-token limit of 120 calls a minute still applies first.
-- 3. bi_feed_budget() answers {budget, used} so GET /bi/datasets can show the caller where the day stands.
-- No new table, no view, no table grant beyond the definer's read of audit_log, no role, no permission key. Function EXECUTE follows the 1701 convention.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT ON audit_log TO pmis_definer;

-- The setting gains daily_calls; everything else parses exactly as in 1701.
CREATE OR REPLACE FUNCTION bi_feed_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en boolean := false; cap int := 1000; dc int := 0; owners jsonb := '[]'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.bi_feed';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN en := (v ->> 'enabled')::boolean; END IF;
  IF jsonb_typeof(v -> 'row_cap') = 'number' AND (v ->> 'row_cap') ~ '^[0-9]+$' AND (v ->> 'row_cap')::int BETWEEN 100 AND 5000 THEN cap := (v ->> 'row_cap')::int; END IF;
  IF jsonb_typeof(v -> 'daily_calls') = 'number' AND (v ->> 'daily_calls') ~ '^[0-9]+$' AND (v ->> 'daily_calls')::int BETWEEN 0 AND 100000 THEN dc := (v ->> 'daily_calls')::int; END IF;
  IF jsonb_typeof(v -> 'owner_ids') = 'array' THEN owners := v -> 'owner_ids'; END IF;
  RETURN jsonb_build_object('enabled', en, 'row_cap', cap, 'daily_calls', dc, 'owner_ids', owners);
END $$;

CREATE OR REPLACE FUNCTION bi_feed_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.bi_feed_cfg();
BEGIN
  PERFORM public.bi_feed_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.bi_feed';
  RETURN jsonb_build_object('enabled', c -> 'enabled', 'row_cap', c -> 'row_cap', 'daily_calls', c -> 'daily_calls', 'owner_ids', c -> 'owner_ids',
    'owners', coalesce((SELECT jsonb_agg(public.wfe_user_ref(u.id) ORDER BY u.id)
                          FROM public.users u WHERE u.id::text IN (SELECT jsonb_array_elements_text(c -> 'owner_ids'))), '[]'::jsonb),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('integrations.bi_feed'), 'can_edit', true);
END $$;

-- The door gains p_daily_calls; the 1701 signature is dropped so only one door stands.
DROP FUNCTION IF EXISTS admin_set_bi_feed(boolean, integer, uuid[], text, integer);
CREATE FUNCTION admin_set_bi_feed(p_enabled boolean, p_row_cap integer, p_daily_calls integer, p_owner_ids uuid[], p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; ids uuid[] := coalesce(p_owner_ids, ARRAY[]::uuid[]);
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the BI feed is on.'); END IF;
  IF p_row_cap IS NULL OR p_row_cap NOT BETWEEN 100 AND 5000 THEN PERFORM public.wfe_err1('/row_cap', 'invalid', 'row_cap is 100 to 5000.'); END IF;
  IF p_daily_calls IS NULL OR p_daily_calls NOT BETWEEN 0 AND 100000 THEN PERFORM public.wfe_err1('/daily_calls', 'invalid', 'daily_calls is 0 (no budget) to 100000.'); END IF;
  IF cardinality(ids) > 20 THEN PERFORM public.wfe_err1('/owner_ids', 'invalid', 'At most 20 owner accounts.'); END IF;
  IF p_enabled AND cardinality(ids) = 0 THEN PERFORM public.wfe_err1('/owner_ids', 'required', 'Name at least one owner account before switching the feed on.'); END IF;
  -- an owner is an active ordinary account: never a System Admin, never a break-glass account
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT EXISTS (
       SELECT 1 FROM public.users u WHERE u.id = x AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND NOT public.app_user_is_system_admin(u.id))) THEN
    PERFORM public.wfe_err1('/owner_ids', 'not_allowed', 'An owner is an active account that is not a System Admin.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_feed', '{"enabled": false, "row_cap": 1000, "daily_calls": 0, "owner_ids": []}'::jsonb,
          'Reporting feed for BI tools (1701): off by default. Changed only through admin_set_bi_feed.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_feed' FOR UPDATE;
  cur := public.bi_feed_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'row_cap')::int = p_row_cap AND (cur ->> 'daily_calls')::int = p_daily_calls
     AND (SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) FROM jsonb_array_elements_text(cur -> 'owner_ids') x)
       = (SELECT coalesce(array_agg(x::text ORDER BY x::text), ARRAY[]::text[]) FROM unnest(ids) x) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the BI feed settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'row_cap', p_row_cap, 'daily_calls', p_daily_calls, 'owner_ids', to_jsonb(ARRAY(SELECT x::text FROM unnest(ids) x ORDER BY x::text))),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_feed';
  res := public.bi_feed_state();
  PERFORM public.log_audit_write('bi_feed_update', 'setting', 'integrations.bi_feed',
    jsonb_build_object('enabled', cur -> 'enabled', 'row_cap', cur -> 'row_cap', 'daily_calls', cur -> 'daily_calls', 'owner_ids', cur -> 'owner_ids'),
    jsonb_build_object('enabled', res -> 'enabled', 'row_cap', res -> 'row_cap', 'daily_calls', res -> 'daily_calls', 'owner_ids', res -> 'owner_ids'), btrim(p_reason));
  RETURN res;
END $$;

-- The gate: the 1701 checks, then the daily budget of the caller over the current UTC day (the audit rows the feed already writes).
CREATE OR REPLACE FUNCTION bi_feed_gate() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.bi_feed_cfg(); a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The BI feed is switched off (Settings > Data > BI feed).'));
  END IF;
  IF NOT (c -> 'owner_ids') ? a::text THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account is not an owner of the BI feed.'));
  END IF;
  IF (c ->> 'daily_calls')::int > 0
     AND (SELECT count(*) FROM public.audit_log WHERE action = 'bi_feed_read' AND actor_id = a
            AND at >= (date_trunc('day', now() AT TIME ZONE 'UTC')) AT TIME ZONE 'UTC') >= (c ->> 'daily_calls')::int THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('detail', 'The daily call budget of the BI feed is spent; it opens again at midnight UTC.'));
  END IF;
  RETURN (c ->> 'row_cap')::int;
END $$;

-- Where the caller's day stands: the budget (0 = none) and the reads already counted against it today (UTC).
CREATE OR REPLACE FUNCTION bi_feed_budget() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.bi_feed_cfg(); a uuid := public.app_actor(); n int := 0;
BEGIN
  IF (c ->> 'daily_calls')::int > 0 AND a IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.audit_log WHERE action = 'bi_feed_read' AND actor_id = a
      AND at >= (date_trunc('day', now() AT TIME ZONE 'UTC')) AT TIME ZONE 'UTC';
  END IF;
  RETURN jsonb_build_object('budget', (c ->> 'daily_calls')::int, 'used', n);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_feed_cfg()', 'bi_feed_state()', 'admin_set_bi_feed(boolean,integer,integer,uuid[],text,integer)', 'bi_feed_gate()', 'bi_feed_budget()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION bi_feed_state(), admin_set_bi_feed(boolean, integer, integer, uuid[], text, integer), bi_feed_gate(), bi_feed_budget() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bi_feed_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'integrations.bi_feed', 'daily_calls', 0,
          'read', jsonb_build_array('bi_feed_state', 'bi_feed_budget'), 'write', jsonb_build_array('admin_set_bi_feed'), 'gate', 'bi_feed_gate'),
        'BI feed daily call budget (migration 1821): 0 = no budget, the day is UTC.');
