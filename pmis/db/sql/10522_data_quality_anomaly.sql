-- 10522_data_quality_anomaly: automatic anomaly detection in quality checks (C5-9, migration 10522).
-- Mirror: db/sql/10522_data_quality_anomaly.sql (kept identical to prisma/migrations/10522_data_quality_anomaly/migration.sql).
--
-- A rolling baseline (mean + standard deviation) over the daily snapshots of C5-8, per check: when the latest count leaves the expected range the
-- board marks the check anomalous and shows the expected range and the deviation. Three kinds are covered: a jump in the count (spike), a collapse
-- of the count (collapse), and a stop of the updates (stalled — the latest snapshot is older than 2 days). One open anomaly per check, scope,
-- register and kind (a re-run refreshes it, never doubles it); the notice goes through the unified notifications (off by default); a maintenance
-- window mutes the notices during known bulk imports; anomaly events are written to the system log; checks are read-only reports, so a failed
-- check never blocks a write.
-- The scan consumes the C5-8 snapshots, but it is written to work before C5-8 lands: when the snapshots table does not exist yet it answers
-- null (to_regclass guard), and the service only calls it when this setting is on. The setting is data_quality.anomaly (own normalize/cfg/state/
-- admin setter + guard triggers + audit data_quality_anomaly_update; the 0476 and 10521 normalizes are NOT patched).
-- Table: data_quality_anomalies. Doors: data_quality_anomaly_scan, data_quality_anomaly_notify, data_quality_anomalies_json,
-- data_quality_anomaly_acknowledge.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('data_quality.anomaly',
        '{"enabled": false, "sensitivity": {}, "default_sensitivity": 2.5, "notify": false, "maintenance_until": null, "min_history_days": 14, "baseline_days": 30}'::jsonb,
        'C5-9 (10522): the Data quality anomaly settings (rolling baseline, per-check sensitivity, maintenance mute). Changed only through admin_set_data_quality_anomaly.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_data_quality_anomaly ON settings;
DROP TRIGGER IF EXISTS b_settings_data_quality_anomaly_update ON settings;
DROP TRIGGER IF EXISTS b_settings_data_quality_anomaly_delete ON settings;
CREATE TRIGGER b_settings_data_quality_anomaly BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'data_quality.anomaly') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_data_quality_anomaly_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'data_quality.anomaly' OR NEW.key = 'data_quality.anomaly') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_data_quality_anomaly_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'data_quality.anomaly') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION data_quality_anomaly_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled": false, "sensitivity": {}, "default_sensitivity": 2.5, "notify": false, "maintenance_until": null, "min_history_days": 14, "baseline_days": 30}'::jsonb;
  chk text[] := ARRAY['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale'];
  bad text; out jsonb := '{}'::jsonb; arr jsonb; k text; v text; n numeric; mute timestamptz;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The Data quality anomaly settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled', 'sensitivity', 'default_sensitivity', 'notify', 'maintenance_until', 'min_history_days', 'baseline_days');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled', 'notify'] LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  IF jsonb_typeof(p -> 'default_sensitivity') = 'number' AND (p ->> 'default_sensitivity')::numeric BETWEEN 0.5 AND 10 THEN
    out := out || jsonb_build_object('default_sensitivity', (p ->> 'default_sensitivity')::numeric);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/default_sensitivity', 'invalid', 'default_sensitivity is a number from 0.5 to 10.');
  ELSE out := out || jsonb_build_object('default_sensitivity', 2.5); END IF;
  FOREACH k IN ARRAY ARRAY['min_history_days', 'baseline_days'] LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric)
       AND (p ->> k)::numeric BETWEEN (CASE WHEN k = 'min_history_days' THEN 7 ELSE 7 END)
                                  AND (CASE WHEN k = 'min_history_days' THEN 90 ELSE 180 END) THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number in its range.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  -- sensitivity: check -> z (0.5 to 10), at most one per check.
  IF jsonb_typeof(p -> 'sensitivity') = 'object' AND (SELECT count(*) FROM jsonb_object_keys(p -> 'sensitivity')) <= 20 THEN
    arr := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each_text(p -> 'sensitivity') LOOP
      IF k = ANY (chk) AND v ~ '^[0-9]+(\.[0-9]+)?$' AND v::numeric BETWEEN 0.5 AND 10 THEN
        arr := arr || jsonb_build_object(k, v::numeric);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/sensitivity', 'invalid', 'Each sensitivity is a number from 0.5 to 10, keyed by a check.');
      END IF;
    END LOOP;
    out := out || jsonb_build_object('sensitivity', arr);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/sensitivity', 'invalid', 'sensitivity is an object of at most 20 checks.');
  ELSE out := out || jsonb_build_object('sensitivity', '{}'::jsonb); END IF;
  -- maintenance_until: null, or an ISO timestamp that parses.
  IF p -> 'maintenance_until' IS NULL OR p ->> 'maintenance_until' IS NULL THEN out := out || jsonb_build_object('maintenance_until', NULL);
  ELSIF jsonb_typeof(p -> 'maintenance_until') = 'string' THEN
    BEGIN
      mute := (p ->> 'maintenance_until')::timestamptz;
      out := out || jsonb_build_object('maintenance_until', to_char(mute AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
    EXCEPTION WHEN OTHERS THEN
      IF p_strict THEN PERFORM public.wfe_err1('/maintenance_until', 'invalid', 'maintenance_until is an ISO timestamp, or null.'); END IF;
      out := out || jsonb_build_object('maintenance_until', NULL);
    END;
  ELSIF p_strict THEN PERFORM public.wfe_err1('/maintenance_until', 'invalid', 'maintenance_until is an ISO timestamp, or null.');
  ELSE out := out || jsonb_build_object('maintenance_until', NULL); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION data_quality_anomaly_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.data_quality_anomaly_normalize((SELECT value FROM public.settings WHERE key = 'data_quality.anomaly'), false)
$$;

CREATE OR REPLACE FUNCTION data_quality_anomaly_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'data_quality.anomaly';
  RETURN public.data_quality_anomaly_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('data_quality.anomaly'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_data_quality_anomaly(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.data_quality_anomaly_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('data_quality.anomaly', public.data_quality_anomaly_normalize(NULL, false), 'C5-9 (10522): the Data quality anomaly settings. Changed only through admin_set_data_quality_anomaly.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'data_quality.anomaly' FOR UPDATE;
  cur := public.data_quality_anomaly_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('data_quality.anomaly') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the Data quality anomaly settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'data_quality.anomaly';
  res := public.data_quality_anomaly_state();
  PERFORM public.log_audit_write('data_quality_anomaly_update', 'setting', 'data_quality.anomaly', cur, public.data_quality_anomaly_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['data_quality_anomaly_normalize(jsonb,boolean)', 'data_quality_anomaly_cfg()', 'data_quality_anomaly_state()', 'admin_set_data_quality_anomaly(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_anomaly_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_data_quality_anomaly(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION data_quality_anomaly_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION data_quality_anomaly_cfg() FROM pmis_app;
  END IF;
END $$;

CREATE TABLE data_quality_anomalies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  check_key text NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT now(),
  count int NOT NULL CHECK (count >= 0),
  expected_low numeric,
  expected_high numeric,
  mean numeric,
  stddev numeric,
  z numeric,
  kind text NOT NULL CHECK (kind IN ('spike', 'collapse', 'stalled')),
  severity text NOT NULL CHECK (severity IN ('warning', 'critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'muted')),
  scope text NOT NULL DEFAULT 'general' CHECK (scope IN ('general', 'pmo')),
  register_key text NOT NULL DEFAULT '',
  notified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX data_quality_anomalies_check_idx ON data_quality_anomalies (check_key, detected_at DESC);
ALTER TABLE data_quality_anomalies ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER data_quality_anomalies_no_truncate BEFORE TRUNCATE ON data_quality_anomalies FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();
CREATE TRIGGER data_quality_anomalies_guard BEFORE INSERT OR UPDATE OR DELETE ON data_quality_anomalies FOR EACH ROW
  WHEN (current_user NOT IN ('pmis_definer', 'sham_definer')) EXECUTE FUNCTION log_block_mutation();

-- The doors below are SECURITY DEFINER owned by pmis_definer, so the table belongs to it too (RLS is bypassed for the owner, and the guard
-- trigger lets only its own doors write). Nobody else touches the table directly.
DO $$
BEGIN
  ALTER TABLE data_quality_anomalies OWNER TO pmis_definer;
  REVOKE ALL ON TABLE data_quality_anomalies FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON data_quality_anomalies TO pmis_definer;
END $$;

-- The reviewer notice for an anomaly: System Admins through the notifications engine
-- (notify_emit, kind data_quality_anomaly, dedupe by title) — never a raw notifications insert.
-- One DQ engine: this scan reads the snapshots of #3976; it owns no second snapshot store.
CREATE OR REPLACE FUNCTION data_quality_anomaly_notify(p_check text, p_kind text, p_count int, p_expected_low numeric, p_expected_high numeric, p_scope text DEFAULT 'general') RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE recips uuid[]; n integer;
BEGIN
  SELECT coalesce(array_agg(DISTINCT gm.user_id), '{}'::uuid[]) INTO recips
    FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL;
  IF coalesce(array_length(recips, 1), 0) = 0 THEN RETURN 0; END IF;
  n := public.notify_emit(recips, 'data_quality_anomaly',
    left('Data quality anomaly: ' || p_check || ' ' || p_kind || ' at ' || greatest(coalesce(p_count, 0), 0), 200),
    left('The ' || p_check || ' check ' || (CASE WHEN p_kind = 'spike' THEN 'jumped' WHEN p_kind = 'collapse' THEN 'collapsed' ELSE 'stopped updating' END)
         || ' to ' || greatest(coalesce(p_count, 0), 0)
         || (CASE WHEN p_expected_low IS NULL THEN '' ELSE ' (expected ' || p_expected_low || ' to ' || p_expected_high || ')' END)
         || ' (' || p_scope || ' scope). See the Data quality board.', 500),
    '/admin/settings/data/quality', NULL, NULL, 'admin.settings', 'title', NULL);
  RETURN coalesce(n, 0);
END $$;

-- The anomaly scan of one check. Returns null when there is nothing to flag (disabled, no snapshots yet, too little history, inside the expected
-- range). One open anomaly per check, scope, register and kind: a re-run refreshes it with the latest count and range, never doubles it. The
-- notice goes out once per anomaly, only when notify is on and the maintenance window is not muting. A new anomaly is written to the system log.
CREATE OR REPLACE FUNCTION data_quality_anomaly_scan(p_check text, p_scope text DEFAULT 'general', p_register text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; sens numeric; baseline int; minhist int; muted boolean;
  latest_count int; latest_date date; n_hist bigint; mean_v numeric; sd_v numeric; z_v numeric;
  kind_v text; sev text; exp_low numeric; exp_high numeric; aid uuid; is_new boolean := false; row public.data_quality_anomalies%ROWTYPE;
BEGIN
  IF p_check NOT IN ('site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale')
    THEN PERFORM public.wfe_err1('/check', 'invalid', 'check is one of the data quality checks.'); END IF;
  IF p_scope NOT IN ('general', 'pmo') THEN PERFORM public.wfe_err1('/scope', 'invalid', 'scope is general or pmo.'); END IF;
  -- Before C5-8 lands there is no snapshots table: nothing to scan, no error.
  IF to_regclass('public.data_quality_snapshots') IS NULL THEN RETURN NULL; END IF;
  cfg := public.data_quality_anomaly_cfg();
  IF NOT (cfg ->> 'enabled')::boolean THEN RETURN NULL; END IF;
  sens := coalesce((cfg -> 'sensitivity' ->> p_check)::numeric, (cfg ->> 'default_sensitivity')::numeric);
  baseline := (cfg ->> 'baseline_days')::int;
  minhist := (cfg ->> 'min_history_days')::int;
  muted := (cfg ->> 'maintenance_until') IS NOT NULL AND (cfg ->> 'maintenance_until')::timestamptz > now();
  SELECT s.count, s.snapshot_date INTO latest_count, latest_date FROM public.data_quality_snapshots s
   WHERE s.check_key = p_check AND s.scope = p_scope AND s.register_key = coalesce(p_register, '')
   ORDER BY s.snapshot_date DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Stalled: the board stopped writing snapshots for this check. The range, when there is history, is the last known one.
  IF latest_date < CURRENT_DATE - 2 THEN
    SELECT count(*), avg(s.count), stddev_pop(s.count) INTO n_hist, mean_v, sd_v
      FROM (SELECT count FROM public.data_quality_snapshots WHERE check_key = p_check AND scope = p_scope AND register_key = coalesce(p_register, '')
             AND snapshot_date <= latest_date ORDER BY snapshot_date DESC LIMIT baseline) s;
    IF n_hist >= minhist THEN
      sd_v := greatest(coalesce(sd_v, 0), 1);
      exp_low := mean_v - sens * sd_v; exp_high := mean_v + sens * sd_v;
    END IF;
    kind_v := 'stalled'; sev := 'warning'; z_v := NULL;
  ELSE
    SELECT count(*), avg(s.count), stddev_pop(s.count) INTO n_hist, mean_v, sd_v
      FROM (SELECT count FROM public.data_quality_snapshots WHERE check_key = p_check AND scope = p_scope AND register_key = coalesce(p_register, '')
             AND snapshot_date < latest_date ORDER BY snapshot_date DESC LIMIT baseline) s;
    IF n_hist < minhist THEN RETURN NULL; END IF;
    sd_v := greatest(coalesce(sd_v, 0), 1);
    z_v := (latest_count - mean_v) / sd_v;
    IF abs(z_v) <= sens THEN RETURN NULL; END IF;
    kind_v := CASE WHEN latest_count > mean_v THEN 'spike' ELSE 'collapse' END;
    sev := CASE WHEN abs(z_v) >= 2 * sens THEN 'critical' ELSE 'warning' END;
    exp_low := mean_v - sens * sd_v; exp_high := mean_v + sens * sd_v;
  END IF;
  SELECT * INTO row FROM public.data_quality_anomalies
   WHERE check_key = p_check AND scope = p_scope AND register_key = coalesce(p_register, '') AND kind = kind_v AND status = 'open'
   ORDER BY detected_at DESC LIMIT 1;
  IF FOUND THEN
    UPDATE public.data_quality_anomalies SET count = latest_count, expected_low = exp_low, expected_high = exp_high,
      mean = mean_v, stddev = sd_v, z = z_v, severity = sev, detected_at = now(), status = CASE WHEN muted THEN 'muted' ELSE 'open' END
    WHERE id = row.id RETURNING * INTO row;
  ELSE
    INSERT INTO public.data_quality_anomalies (check_key, count, expected_low, expected_high, mean, stddev, z, kind, severity, status, scope, register_key, notified)
    VALUES (p_check, latest_count, exp_low, exp_high, mean_v, sd_v, z_v, kind_v, sev, CASE WHEN muted THEN 'muted' ELSE 'open' END, p_scope, coalesce(p_register, ''), false)
    RETURNING * INTO row;
    is_new := true;
  END IF;
  IF is_new THEN
    PERFORM public.log_system_write(CASE WHEN sev = 'critical' THEN 'error' ELSE 'warning' END, 'data_quality',
      CASE WHEN exp_low IS NULL THEN format('Anomaly in %s: %s at %s', p_check, kind_v, latest_count)
           ELSE format('Anomaly in %s: %s at %s (expected %s to %s)', p_check, kind_v, latest_count, exp_low, exp_high) END,
      jsonb_build_object('check', p_check, 'kind', kind_v, 'count', latest_count, 'expected_low', exp_low, 'expected_high', exp_high, 'z', z_v, 'scope', p_scope, 'register_key', coalesce(p_register, '')),
      public.app_actor(), NULL);
  END IF;
  IF is_new AND (cfg ->> 'notify')::boolean AND NOT muted THEN
    PERFORM public.data_quality_anomaly_notify(p_check, kind_v, latest_count, exp_low, exp_high, p_scope);
    UPDATE public.data_quality_anomalies SET notified = true WHERE id = row.id;
    row.notified := true;
  END IF;
  RETURN jsonb_build_object('id', row.id, 'check_key', row.check_key, 'detected_at', row.detected_at, 'count', row.count,
    'expected_low', row.expected_low, 'expected_high', row.expected_high, 'mean', row.mean, 'stddev', row.stddev, 'z', row.z,
    'kind', row.kind, 'severity', row.severity, 'status', row.status, 'scope', row.scope, 'register_key', row.register_key, 'notified', row.notified);
END $$;

-- The anomaly list for the board: a settings viewer only.
CREATE OR REPLACE FUNCTION data_quality_anomalies_json(p_check text DEFAULT NULL, p_status text DEFAULT NULL, p_limit int DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  IF p_check IS NOT NULL AND p_check NOT IN ('site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_stale')
    THEN PERFORM public.wfe_err1('/check', 'invalid', 'check is one of the data quality checks.'); END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('open', 'acknowledged', 'muted')
    THEN PERFORM public.wfe_err1('/status', 'invalid', 'status is open, acknowledged or muted.'); END IF;
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'check_key', a.check_key, 'detected_at', a.detected_at, 'count', a.count,
      'expected_low', a.expected_low, 'expected_high', a.expected_high, 'mean', a.mean, 'stddev', a.stddev, 'z', a.z,
      'kind', a.kind, 'severity', a.severity, 'status', a.status, 'scope', a.scope, 'register_key', a.register_key, 'notified', a.notified)
      ORDER BY a.detected_at DESC)
      FROM (SELECT * FROM public.data_quality_anomalies
             WHERE (p_check IS NULL OR check_key = p_check) AND (p_status IS NULL OR status = p_status)
             ORDER BY detected_at DESC LIMIT lim) a), '[]'::jsonb),
    'counts', (SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*)::int AS n FROM public.data_quality_anomalies
      WHERE (p_check IS NULL OR check_key = p_check) GROUP BY status) x));
END $$;

-- Acknowledge one open anomaly (a settings editor only; audited). Idempotent: an already acknowledged anomaly answers itself.
CREATE OR REPLACE FUNCTION data_quality_anomaly_acknowledge(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.data_quality_anomalies%ROWTYPE; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  SELECT * INTO row FROM public.data_quality_anomalies WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/id', 'not_found', 'No anomaly with that id.'); END IF;
  IF row.status = 'acknowledged' THEN
    RETURN jsonb_build_object('id', row.id, 'check_key', row.check_key, 'detected_at', row.detected_at, 'count', row.count,
      'expected_low', row.expected_low, 'expected_high', row.expected_high, 'mean', row.mean, 'stddev', row.stddev, 'z', row.z,
      'kind', row.kind, 'severity', row.severity, 'status', row.status, 'scope', row.scope, 'register_key', row.register_key, 'notified', row.notified);
  END IF;
  before := to_jsonb(row);
  UPDATE public.data_quality_anomalies SET status = 'acknowledged' WHERE id = p_id RETURNING * INTO row;
  PERFORM public.log_audit_write('data_quality_anomaly_acknowledged', 'anomaly', p_id::text, before, to_jsonb(row), 'Acknowledged from the Data quality board.');
  RETURN jsonb_build_object('id', row.id, 'check_key', row.check_key, 'detected_at', row.detected_at, 'count', row.count,
    'expected_low', row.expected_low, 'expected_high', row.expected_high, 'mean', row.mean, 'stddev', row.stddev, 'z', row.z,
    'kind', row.kind, 'severity', row.severity, 'status', row.status, 'scope', row.scope, 'register_key', row.register_key, 'notified', row.notified);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['data_quality_anomaly_scan(text,text,text)', 'data_quality_anomaly_notify(text,text,integer,numeric,numeric,text)',
    'data_quality_anomalies_json(text,text,integer)', 'data_quality_anomaly_acknowledge(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_anomaly_scan(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_anomaly_notify(text, text, integer, numeric, numeric, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_anomalies_json(text, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_quality_anomaly_acknowledge(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_quality_anomaly_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'data_quality.anomaly', 'read', 'data_quality_anomaly_state', 'write', 'admin_set_data_quality_anomaly',
          'tables', jsonb_build_array('data_quality_anomalies'),
          'doors', jsonb_build_array('data_quality_anomaly_scan', 'data_quality_anomaly_notify', 'data_quality_anomalies_json', 'data_quality_anomaly_acknowledge'),
          'audit', jsonb_build_array('data_quality_anomaly_update', 'data_quality_anomaly_acknowledged')),
        'C5-9: automatic anomaly detection in quality checks (rolling baseline over the daily snapshots) for the Data quality board (migration 10522).');

-- Data reset coverage (0152): KEEP (append-only anomaly history of the board counts; a reset never deletes it, like security_alerts).
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''data_quality_anomalies''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''data_quality_anomalies''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.data_quality_anomalies TO pmis_reset_owner;
