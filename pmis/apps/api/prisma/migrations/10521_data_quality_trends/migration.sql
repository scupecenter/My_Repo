-- 10521_data_quality_trends: freshness check + threshold alerts + daily trend snapshots (C5-8, migration 10521).
-- Mirror: db/sql/10521_data_quality_trends.sql (kept identical to prisma/migrations/10521_data_quality_trends/migration.sql).
--
-- The Data quality board (0476) stays read-only for the five checks, but after each board run the service now writes one idempotent snapshot row per
-- check per day (and one per register for the freshness check) and evaluates the thresholds: that is the only write the report makes, and only when
-- the caller sees all regions (a region-scoped caller still sees live counts, but a partial count must never become a global snapshot or alert).
-- Setting data_quality.trends (own normalize/cfg/state/admin setter + guard triggers + audit data_quality_trends_update; the 0476 normalize is NOT
-- patched — M5-5 patches it concurrently, and two full-function replacements would wipe each other):
--   freshness_enabled (off), freshness_default_days (30), freshness_days (register_key -> days), thresholds (check -> number),
--   threshold_warn_pct (80), summary_frequency (daily|weekly), threshold_notify (off), snapshot_retention_days (365),
--   pmo_register_keys (admin-configured register keys whose freshness is tracked as PMO), maintenance_mute_until (null = no mute).
-- Tables: data_quality_snapshots (check + date + count, scope general|pmo, register_key; '' means the whole check) and data_quality_alerts
-- (one row per check+scope+register+severity per day, at most). Doors: data_quality_snapshot_write, data_quality_trend_series,
-- data_quality_threshold_check, data_quality_notify_reviewers, data_quality_snapshot_prune, data_quality_alerts_json.
-- The freshness check itself (register_stale) lives in DataQualityService.report(): current register_records whose updated_at is older than X days
-- (X per register from this setting, default 30), same report gate and region scope, one index on (register_key, updated_at) WHERE is_current.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('data_quality.trends',
        '{"freshness_enabled": false, "freshness_default_days": 30, "freshness_days": {}, "thresholds": {}, "threshold_warn_pct": 80, "summary_frequency": "weekly", "threshold_notify": false, "snapshot_retention_days": 365, "pmo_register_keys": [], "maintenance_mute_until": null}'::jsonb,
        'C5-8 (10521): the Data quality trends settings (freshness, thresholds, snapshots). Changed only through admin_set_data_quality_trends.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_data_quality_trends ON settings;
DROP TRIGGER IF EXISTS b_settings_data_quality_trends_update ON settings;
DROP TRIGGER IF EXISTS b_settings_data_quality_trends_delete ON settings;
CREATE TRIGGER b_settings_data_quality_trends BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'data_quality.trends') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_data_quality_trends_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'data_quality.trends' OR NEW.key = 'data_quality.trends') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_data_quality_trends_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'data_quality.trends') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION data_quality_trends_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"freshness_enabled": false, "freshness_default_days": 30, "freshness_days": {}, "thresholds": {}, "threshold_warn_pct": 80, "summary_frequency": "weekly", "threshold_notify": false, "snapshot_retention_days": 365, "pmo_register_keys": [], "maintenance_mute_until": null}'::jsonb;
  chk text[] := ARRAY['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale'];
  bad text; out jsonb := '{}'::jsonb; arr jsonb; el jsonb; k text; v text; n numeric; mute timestamptz;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The Data quality trends settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('freshness_enabled', 'freshness_default_days', 'freshness_days', 'thresholds', 'threshold_warn_pct', 'summary_frequency', 'threshold_notify', 'snapshot_retention_days', 'pmo_register_keys', 'maintenance_mute_until');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['freshness_enabled', 'threshold_notify'] LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['freshness_default_days', 'threshold_warn_pct', 'snapshot_retention_days'] LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric)
       AND (p ->> k)::numeric BETWEEN (CASE WHEN k = 'freshness_default_days' THEN 1 WHEN k = 'threshold_warn_pct' THEN 1 ELSE 30 END)
                                  AND (CASE WHEN k = 'freshness_default_days' THEN 365 WHEN k = 'threshold_warn_pct' THEN 99 ELSE 1825 END) THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number in its range.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  IF (p ->> 'summary_frequency') IN ('daily', 'weekly') THEN out := out || jsonb_build_object('summary_frequency', p ->> 'summary_frequency');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/summary_frequency', 'invalid', 'summary_frequency is daily or weekly.');
  ELSE out := out || jsonb_build_object('summary_frequency', d ->> 'summary_frequency'); END IF;
  -- freshness_days: register_key -> days (1 to 365), at most 100 registers. Keys are register keys, never SQL: only a-z, digits and _.
  IF jsonb_typeof(p -> 'freshness_days') = 'object' AND (SELECT count(*) FROM jsonb_object_keys(p -> 'freshness_days')) <= 100 THEN
    arr := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each_text(p -> 'freshness_days') LOOP
      IF k ~ '^[a-z][a-z0-9_]{0,79}$' AND v ~ '^[0-9]+$' AND v::numeric = trunc(v::numeric) AND v::numeric BETWEEN 1 AND 365 THEN
        arr := arr || jsonb_build_object(k, v::int);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/freshness_days', 'invalid', 'Each freshness_days value is a whole number of days from 1 to 365, keyed by a register key.');
      END IF;
    END LOOP;
    out := out || jsonb_build_object('freshness_days', arr);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/freshness_days', 'invalid', 'freshness_days is an object of at most 100 register keys.');
  ELSE out := out || jsonb_build_object('freshness_days', '{}'::jsonb); END IF;
  -- thresholds: check -> number above 0, at most one per check.
  IF jsonb_typeof(p -> 'thresholds') = 'object' AND (SELECT count(*) FROM jsonb_object_keys(p -> 'thresholds')) <= 20 THEN
    arr := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each_text(p -> 'thresholds') LOOP
      IF k = ANY (chk) AND v ~ '^[0-9]+(\.[0-9]+)?$' AND v::numeric > 0 AND v::numeric <= 1000000 THEN
        arr := arr || jsonb_build_object(k, v::numeric);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/thresholds', 'invalid', 'Each threshold is a number above 0, keyed by a check.');
      END IF;
    END LOOP;
    out := out || jsonb_build_object('thresholds', arr);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/thresholds', 'invalid', 'thresholds is an object of at most 20 checks.');
  ELSE out := out || jsonb_build_object('thresholds', '{}'::jsonb); END IF;
  -- pmo_register_keys: register keys, each once, at most 50.
  IF jsonb_typeof(p -> 'pmo_register_keys') = 'array' AND jsonb_array_length(p -> 'pmo_register_keys') <= 50 THEN
    arr := '[]'::jsonb;
    FOR el IN SELECT value FROM jsonb_array_elements(p -> 'pmo_register_keys') LOOP
      IF jsonb_typeof(el) = 'string' AND (el #>> '{}') ~ '^[a-z][a-z0-9_]{0,79}$' AND NOT arr @> jsonb_build_array(el) THEN arr := arr || jsonb_build_array(el);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/pmo_register_keys', 'invalid', 'Each PMO register key is a register key, once.');
      END IF;
    END LOOP;
    out := out || jsonb_build_object('pmo_register_keys', arr);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/pmo_register_keys', 'invalid', 'pmo_register_keys is a list.');
  ELSE out := out || jsonb_build_object('pmo_register_keys', '[]'::jsonb); END IF;
  -- maintenance_mute_until: null, or an ISO timestamp that parses.
  IF p -> 'maintenance_mute_until' IS NULL OR p ->> 'maintenance_mute_until' IS NULL THEN out := out || jsonb_build_object('maintenance_mute_until', NULL);
  ELSIF jsonb_typeof(p -> 'maintenance_mute_until') = 'string' THEN
    BEGIN
      mute := (p ->> 'maintenance_mute_until')::timestamptz;
      out := out || jsonb_build_object('maintenance_mute_until', to_char(mute AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
    EXCEPTION WHEN OTHERS THEN
      IF p_strict THEN PERFORM public.wfe_err1('/maintenance_mute_until', 'invalid', 'maintenance_mute_until is an ISO timestamp, or null.'); END IF;
      out := out || jsonb_build_object('maintenance_mute_until', NULL);
    END;
  ELSIF p_strict THEN PERFORM public.wfe_err1('/maintenance_mute_until', 'invalid', 'maintenance_mute_until is an ISO timestamp, or null.');
  ELSE out := out || jsonb_build_object('maintenance_mute_until', NULL); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION data_quality_trends_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.data_quality_trends_normalize((SELECT value FROM public.settings WHERE key = 'data_quality.trends'), false)
$$;

CREATE OR REPLACE FUNCTION data_quality_trends_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'data_quality.trends';
  RETURN public.data_quality_trends_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('data_quality.trends'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_data_quality_trends(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.data_quality_trends_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('data_quality.trends', public.data_quality_trends_normalize(NULL, false), 'C5-8 (10521): the Data quality trends settings. Changed only through admin_set_data_quality_trends.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'data_quality.trends' FOR UPDATE;
  cur := public.data_quality_trends_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('data_quality.trends') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the Data quality trends settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'data_quality.trends';
  res := public.data_quality_trends_state();
  PERFORM public.log_audit_write('data_quality_trends_update', 'setting', 'data_quality.trends', cur, public.data_quality_trends_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['data_quality_trends_normalize(jsonb,boolean)', 'data_quality_trends_cfg()', 'data_quality_trends_state()', 'admin_set_data_quality_trends(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_trends_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_data_quality_trends(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION data_quality_trends_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION data_quality_trends_cfg() FROM pmis_app;
  END IF;
END $$;

-- The freshness check scans all current register records: one index on (register_key, updated_at) for the current ones, before building.
CREATE INDEX IF NOT EXISTS data_quality_register_records_freshness_idx ON register_records (register_key, updated_at) WHERE is_current;

CREATE TABLE data_quality_snapshots (
  check_key text NOT NULL,
  snapshot_date date NOT NULL,
  count int NOT NULL CHECK (count >= 0),
  scope text NOT NULL DEFAULT 'general' CHECK (scope IN ('general', 'pmo')),
  register_key text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (check_key, snapshot_date, scope, register_key)
);
CREATE TABLE data_quality_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  check_key text NOT NULL,
  counted_at timestamptz NOT NULL DEFAULT now(),
  count int NOT NULL CHECK (count >= 0),
  threshold numeric NOT NULL CHECK (threshold > 0),
  severity text NOT NULL CHECK (severity IN ('warning', 'critical')),
  notified boolean NOT NULL DEFAULT false,
  muted boolean NOT NULL DEFAULT false,
  scope text NOT NULL DEFAULT 'general' CHECK (scope IN ('general', 'pmo')),
  register_key text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX data_quality_alerts_check_idx ON data_quality_alerts (check_key, counted_at DESC);
ALTER TABLE data_quality_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_quality_alerts ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER data_quality_snapshots_no_truncate BEFORE TRUNCATE ON data_quality_snapshots FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();
CREATE TRIGGER data_quality_alerts_no_truncate BEFORE TRUNCATE ON data_quality_alerts FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();
CREATE TRIGGER data_quality_snapshots_guard BEFORE INSERT OR UPDATE OR DELETE ON data_quality_snapshots FOR EACH ROW
  WHEN (current_user NOT IN ('pmis_definer', 'sham_definer')) EXECUTE FUNCTION log_block_mutation();
CREATE TRIGGER data_quality_alerts_guard BEFORE INSERT OR UPDATE OR DELETE ON data_quality_alerts FOR EACH ROW
  WHEN (current_user NOT IN ('pmis_definer', 'sham_definer')) EXECUTE FUNCTION log_block_mutation();

-- The doors below are SECURITY DEFINER owned by pmis_definer, so the tables belong to it too (RLS is bypassed for the owner, and the guard
-- trigger lets only its own doors write). Nobody else touches the tables directly.
DO $$
BEGIN
  ALTER TABLE data_quality_snapshots OWNER TO pmis_definer;
  ALTER TABLE data_quality_alerts OWNER TO pmis_definer;
  REVOKE ALL ON TABLE data_quality_snapshots FROM PUBLIC;
  REVOKE ALL ON TABLE data_quality_alerts FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON data_quality_snapshots TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON data_quality_alerts TO pmis_definer;
END $$;

-- One snapshot row per check per day (idempotent: a re-run of the board overwrites the day, never doubles it). p_date is the day the snapshot
-- belongs to (today when null): the board always writes today; the parameter exists for backfills and for the tests.
CREATE OR REPLACE FUNCTION data_quality_snapshot_write(p_check text, p_count int, p_scope text DEFAULT 'general', p_register text DEFAULT '', p_date date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_check NOT IN ('site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale')
    THEN PERFORM public.wfe_err1('/check', 'invalid', 'check is one of the data quality checks.'); END IF;
  IF p_scope NOT IN ('general', 'pmo') THEN PERFORM public.wfe_err1('/scope', 'invalid', 'scope is general or pmo.'); END IF;
  IF p_count IS NULL OR p_count < 0 THEN PERFORM public.wfe_err1('/count', 'invalid', 'count is 0 or more.'); END IF;
  INSERT INTO public.data_quality_snapshots (check_key, snapshot_date, count, scope, register_key)
  VALUES (p_check, coalesce(p_date, CURRENT_DATE), p_count, p_scope, coalesce(p_register, ''))
  ON CONFLICT (check_key, snapshot_date, scope, register_key) DO UPDATE SET count = EXCLUDED.count, created_at = now();
END $$;

-- The time series of one check (oldest first). At most 400 days: the retention is 365, plus a margin.
CREATE OR REPLACE FUNCTION data_quality_trend_series(p_check text, p_scope text DEFAULT 'general', p_register text DEFAULT '', p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f date := coalesce(p_from, CURRENT_DATE - 90); t date := coalesce(p_to, CURRENT_DATE);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_check NOT IN ('site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale')
    THEN PERFORM public.wfe_err1('/check', 'invalid', 'check is one of the data quality checks.'); END IF;
  IF p_scope NOT IN ('general', 'pmo') THEN PERFORM public.wfe_err1('/scope', 'invalid', 'scope is general or pmo.'); END IF;
  IF t < f OR (t - f) > 400 THEN PERFORM public.wfe_err1('/to', 'invalid', 'The series covers at most 400 days.'); END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('date', s.snapshot_date, 'count', s.count) ORDER BY s.snapshot_date)
                     FROM public.data_quality_snapshots s
                    WHERE s.check_key = p_check AND s.scope = p_scope AND s.register_key = coalesce(p_register, '')
                      AND s.snapshot_date BETWEEN f AND t), '[]'::jsonb);
END $$;

-- The reviewer notice for a threshold breach: System Admins through the notifications engine
-- (notify_emit, kind data_quality_threshold, dedupe by title) — never a raw notifications insert.
-- One DQ engine: checks/snapshots/alerts live here; anomaly detection (#3987) reads these snapshots.
CREATE OR REPLACE FUNCTION data_quality_notify_reviewers(p_check text, p_count int, p_threshold numeric, p_severity text, p_scope text DEFAULT 'general') RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE recips uuid[]; n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(array_agg(DISTINCT gm.user_id), '{}'::uuid[]) INTO recips
    FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL;
  IF coalesce(array_length(recips, 1), 0) = 0 THEN RETURN 0; END IF;
  n := public.notify_emit(recips, 'data_quality_threshold',
    left('Data quality: ' || p_check || ' reached ' || greatest(coalesce(p_count, 0), 0) || ' (threshold ' || p_threshold || ')', 200),
    left('The ' || p_check || ' check is ' || p_severity || ' at ' || greatest(coalesce(p_count, 0), 0) || ' against a threshold of ' || p_threshold
         || ' (' || p_scope || ' scope). See the Data quality board.', 500),
    '/admin/settings/data/quality', NULL, NULL, 'admin.settings', 'title', NULL);
  RETURN coalesce(n, 0);
END $$;

-- Evaluate one count against its threshold. Warning at threshold_warn_pct% of the threshold, critical at the breach; at most one alert row per
-- check+scope+register+severity per day; the notice goes out once per alert row, only when threshold_notify is on and the maintenance window is not
-- muting alerts. Returns null when there is no threshold or the count is below the warning line.
CREATE OR REPLACE FUNCTION data_quality_threshold_check(p_check text, p_count int, p_scope text DEFAULT 'general', p_register text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; thr numeric; warn_at numeric; sev text; muted boolean; aid uuid; notified boolean := false;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_check NOT IN ('site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale')
    THEN PERFORM public.wfe_err1('/check', 'invalid', 'check is one of the data quality checks.'); END IF;
  IF p_scope NOT IN ('general', 'pmo') THEN PERFORM public.wfe_err1('/scope', 'invalid', 'scope is general or pmo.'); END IF;
  IF p_count IS NULL OR p_count < 0 THEN PERFORM public.wfe_err1('/count', 'invalid', 'count is 0 or more.'); END IF;
  cfg := public.data_quality_trends_cfg();
  IF jsonb_typeof(cfg -> 'thresholds' -> p_check) <> 'number' THEN RETURN NULL; END IF;
  thr := (cfg -> 'thresholds' ->> p_check)::numeric;
  warn_at := thr * (cfg ->> 'threshold_warn_pct')::numeric / 100;
  IF p_count < warn_at THEN RETURN NULL; END IF;
  sev := CASE WHEN p_count >= thr THEN 'critical' ELSE 'warning' END;
  muted := (cfg ->> 'maintenance_mute_until') IS NOT NULL AND (cfg ->> 'maintenance_mute_until')::timestamptz > now();
  INSERT INTO public.data_quality_alerts (check_key, count, threshold, severity, notified, muted, scope, register_key)
  SELECT p_check, p_count, thr, sev, false, muted, p_scope, coalesce(p_register, '')
  WHERE NOT EXISTS (SELECT 1 FROM public.data_quality_alerts a
                     WHERE a.check_key = p_check AND a.scope = p_scope AND a.register_key = coalesce(p_register, '')
                       AND a.severity = sev AND a.counted_at::date = CURRENT_DATE)
  RETURNING id INTO aid;
  IF aid IS NOT NULL AND (cfg ->> 'threshold_notify')::boolean AND NOT muted THEN
    PERFORM public.data_quality_notify_reviewers(p_check, p_count, thr, sev, p_scope);
    UPDATE public.data_quality_alerts SET notified = true WHERE id = aid;
    notified := true;
  END IF;
  RETURN jsonb_build_object('severity', sev, 'threshold', thr, 'notified', notified, 'muted', muted);
END $$;

-- The alert list for the board: a settings viewer only.
CREATE OR REPLACE FUNCTION data_quality_alerts_json(p_check text DEFAULT NULL, p_limit int DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  IF p_check IS NOT NULL AND p_check NOT IN ('site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale')
    THEN PERFORM public.wfe_err1('/check', 'invalid', 'check is one of the data quality checks.'); END IF;
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'check_key', a.check_key, 'counted_at', a.counted_at, 'count', a.count,
      'threshold', a.threshold, 'severity', a.severity, 'notified', a.notified, 'muted', a.muted, 'scope', a.scope, 'register_key', a.register_key)
      ORDER BY a.counted_at DESC)
      FROM (SELECT * FROM public.data_quality_alerts WHERE (p_check IS NULL OR check_key = p_check) ORDER BY counted_at DESC LIMIT lim) a), '[]'::jsonb),
    'counts', (SELECT jsonb_object_agg(severity, n) FROM (SELECT severity, count(*)::int AS n FROM public.data_quality_alerts
      WHERE (p_check IS NULL OR check_key = p_check) GROUP BY severity) x));
END $$;

-- Retention: snapshots older than 90 days keep one row per check+scope+register per ISO week (the latest day of the week); anything older than the
-- retention is deleted. Called by an admin (the manual endpoint); returns what it removed.
CREATE OR REPLACE FUNCTION data_quality_snapshot_prune() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE retention int; rolled int; deleted int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  retention := (public.data_quality_trends_cfg() ->> 'snapshot_retention_days')::int;
  DELETE FROM public.data_quality_snapshots s
   WHERE s.snapshot_date < CURRENT_DATE - 90
     AND EXISTS (SELECT 1 FROM public.data_quality_snapshots s2
                  WHERE s2.check_key = s.check_key AND s2.scope = s.scope AND s2.register_key = s.register_key
                    AND date_trunc('week', s2.snapshot_date) = date_trunc('week', s.snapshot_date)
                    AND s2.snapshot_date > s.snapshot_date);
  GET DIAGNOSTICS rolled = ROW_COUNT;
  DELETE FROM public.data_quality_snapshots WHERE snapshot_date < CURRENT_DATE - retention;
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN jsonb_build_object('deleted', deleted, 'rolled_up', rolled);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['data_quality_snapshot_write(text,integer,text,text,date)', 'data_quality_trend_series(text,text,text,date,date)',
    'data_quality_threshold_check(text,integer,text,text)', 'data_quality_notify_reviewers(text,integer,numeric,text,text)',
    'data_quality_snapshot_prune()', 'data_quality_alerts_json(text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_snapshot_write(text, integer, text, text, date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_trend_series(text, text, text, date, date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_threshold_check(text, integer, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_notify_reviewers(text, integer, numeric, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_snapshot_prune() TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_alerts_json(text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_quality_trends_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'data_quality.trends', 'read', 'data_quality_trends_state', 'write', 'admin_set_data_quality_trends',
          'tables', jsonb_build_array('data_quality_snapshots', 'data_quality_alerts'),
          'doors', jsonb_build_array('data_quality_snapshot_write', 'data_quality_trend_series', 'data_quality_threshold_check', 'data_quality_notify_reviewers', 'data_quality_snapshot_prune', 'data_quality_alerts_json'),
          'audit', jsonb_build_array('data_quality_trends_update')),
        'C5-8: freshness check + threshold alerts + daily trend snapshots (general + PMO) for the Data quality board (migration 10521).');

-- Data reset coverage (0152): KEEP (append-only derived history of the board counts and its threshold alerts; a reset never deletes them,
-- like security_alerts). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''data_quality_snapshots''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''data_quality_snapshots'', ''data_quality_alerts''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.data_quality_snapshots, public.data_quality_alerts TO pmis_reset_owner;
