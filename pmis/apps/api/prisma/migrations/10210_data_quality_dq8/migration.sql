-- 10210_data_quality_dq8: the Data quality report gains three checks (DI-8, #934, contract 0.15.10210).
-- Mirror: db/sql/10210_data_quality_dq8.sql (kept identical to prisma/migrations/10210_data_quality_dq8/migration.sql).
--
-- data_quality_normalize gains register_required_empty, intake_waiting and pmo_data_freshness in its closed check list ONLY: the stored setting
-- and its default checks list are untouched, so the three new checks default OFF (R5-23) and an admin switches each on in Settings > Data > Quality.
-- pmo_data_freshness_rows() answers the PMO-data freshness rows (P5-4): an approved baseline older than 90 days, and a site whose latest approved
-- baseline has no cost match yet or a match older than 30 days (the EVM data age, read from pmo_baseline_cost_matches of bundle J-3, migration
-- 9681). It answers no rows at all until the PMO tables land: each branch is guarded by to_regclass and returns early.
-- No stored value is changed, no table is added, no reset-plan change.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('data_quality.report',
        '{"enabled": true, "checks": ["site_required_empty", "dates_out_of_order", "site_without_contractor", "orphan_ids", "missing_photos"], "required_site_fields": ["latitude", "longitude", "site_type"], "max_rows": 100}'::jsonb,
        'D3 (0476): the Data quality report settings. Changed only through admin_set_data_quality.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_data_quality ON settings;
DROP TRIGGER IF EXISTS b_settings_data_quality_update ON settings;
DROP TRIGGER IF EXISTS b_settings_data_quality_delete ON settings;
CREATE TRIGGER b_settings_data_quality BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'data_quality.report') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_data_quality_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'data_quality.report' OR NEW.key = 'data_quality.report') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_data_quality_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'data_quality.report') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION data_quality_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled": true, "checks": ["site_required_empty", "dates_out_of_order", "site_without_contractor", "orphan_ids", "missing_photos"], "required_site_fields": ["latitude", "longitude", "site_type"], "max_rows": 100}'::jsonb;
  chk text[] := ARRAY['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness'];
  flds text[] := ARRAY['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'];
  bad text; out jsonb := '{}'::jsonb; arr jsonb; el jsonb; k text; allowed text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The Data quality settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled', 'checks', 'required_site_fields', 'max_rows');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'enabled') = 'boolean' THEN out := out || jsonb_build_object('enabled', p -> 'enabled');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/enabled', 'invalid', 'enabled is true or false.');
  ELSE out := out || jsonb_build_object('enabled', d -> 'enabled'); END IF;
  IF jsonb_typeof(p -> 'max_rows') = 'number' AND (p ->> 'max_rows')::numeric = trunc((p ->> 'max_rows')::numeric) AND (p ->> 'max_rows')::numeric BETWEEN 10 AND 500 THEN
    out := out || jsonb_build_object('max_rows', (p ->> 'max_rows')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/max_rows', 'invalid', 'max_rows is a whole number from 10 to 500.');
  ELSE out := out || jsonb_build_object('max_rows', 100); END IF;
  FOREACH k IN ARRAY ARRAY['checks', 'required_site_fields'] LOOP
    allowed := CASE WHEN k = 'checks' THEN chk ELSE flds END;
    arr := '[]'::jsonb;
    IF jsonb_typeof(p -> k) = 'array' AND jsonb_array_length(p -> k) <= 20 THEN
      FOR el IN SELECT value FROM jsonb_array_elements(p -> k) LOOP
        IF jsonb_typeof(el) = 'string' AND (el #>> '{}') = ANY (allowed) AND NOT arr @> jsonb_build_array(el) THEN arr := arr || jsonb_build_array(el);
        ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('Each value is one of: %s, once.', array_to_string(allowed, ', '))); END IF;
      END LOOP;
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('%s is a list.', k));
    ELSE arr := d -> k; END IF;
    out := out || jsonb_build_object(k, arr);
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION data_quality_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.data_quality_normalize((SELECT value FROM public.settings WHERE key = 'data_quality.report'), false)
$$;

CREATE OR REPLACE FUNCTION data_quality_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'data_quality.report';
  RETURN public.data_quality_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('data_quality.report'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_data_quality(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.data_quality_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('data_quality.report', public.data_quality_normalize(NULL, false), 'D3 (0476): the Data quality report settings. Changed only through admin_set_data_quality.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'data_quality.report' FOR UPDATE;
  cur := public.data_quality_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('data_quality.report') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the Data quality settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'data_quality.report';
  res := public.data_quality_state();
  PERFORM public.log_audit_write('data_quality_update', 'setting', 'data_quality.report', cur, public.data_quality_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['data_quality_normalize(jsonb,boolean)', 'data_quality_cfg()', 'data_quality_state()', 'admin_set_data_quality(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_data_quality(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION data_quality_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION data_quality_cfg() FROM pmis_app;
  END IF;
END $$;

-- (The 0476 audit row data_quality_applied is not re-inserted: this migration only extends the check list.)

-- The orphan check reads fk_orphan_report() (0182), which no user role may call: this door answers it to a settings viewer (System Admin or a
-- delegate), as constraint names and counts only (never a row).
CREATE OR REPLACE FUNCTION data_quality_orphans() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('constraint', r.constraint_name, 'orphans', r.orphans, 'validated', r.validated) ORDER BY r.constraint_name)
                     FROM public.fk_orphan_report() r WHERE r.orphans > 0), '[]'::jsonb);
END $$;
ALTER FUNCTION data_quality_orphans() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION data_quality_orphans() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION data_quality_orphans() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION data_quality_orphans() TO pmis_app; END IF;
END $$;

-- The PMO-data freshness rows (P5-4, DI-8): baseline age and EVM data age. Guarded: with no baseline_versions table
-- (bundle J-3 not landed yet) the function answers no rows; the EVM branch also needs baseline_entries and
-- pmo_baseline_cost_matches (9681). Baselines carry no region, so the rows are not region-scoped: the report's sites-view
-- gate still applies to the whole report. Thresholds: a baseline is stale 90 days after approval; a cost match is stale
-- after 30 days. A site with an approved baseline but no match at all counts as stale from its approval date.
CREATE OR REPLACE FUNCTION pmo_data_freshness_rows() RETURNS TABLE(
  kind text, baseline_id uuid, project_id uuid, label text, approved_at timestamptz, age_days integer,
  stale_since date, site_id uuid, site_code text, match_age_days integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regclass('public.baseline_versions') IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT 'baseline_age'::text, v.id, v.project_id, v.label, v.approved_at,
      (CURRENT_DATE - v.approved_at::date)::int, (v.approved_at::date + 90),
      NULL::uuid, NULL::text, NULL::int
    FROM public.baseline_versions v
    WHERE v.status = 'approved' AND v.approved_at IS NOT NULL AND v.approved_at < now() - interval '90 days';
  IF to_regclass('public.baseline_entries') IS NULL OR to_regclass('public.pmo_baseline_cost_matches') IS NULL THEN RETURN; END IF;
  RETURN QUERY
    WITH latest AS (
      SELECT DISTINCT ON (e.site_id) e.site_id, v.id AS version_id, v.label, v.project_id, v.approved_at
      FROM public.baseline_entries e JOIN public.baseline_versions v ON v.id = e.version_id
      WHERE v.status = 'approved'
      ORDER BY e.site_id, v.version DESC
    )
    SELECT 'evm_stale'::text, l.version_id, l.project_id, l.label, l.approved_at,
      (CURRENT_DATE - coalesce(m.matched_at::date, l.approved_at::date))::int,
      (l.approved_at::date + 90), l.site_id, s.site_code,
      (CURRENT_DATE - m.matched_at::date)::int
    FROM latest l JOIN public.sites s ON s.id = l.site_id
    LEFT JOIN public.pmo_baseline_cost_matches m ON m.version_id = l.version_id AND m.site_id = l.site_id
    WHERE m.id IS NULL OR m.matched_at < now() - interval '30 days';
END $$;
ALTER FUNCTION pmo_data_freshness_rows() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION pmo_data_freshness_rows() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pmo_data_freshness_rows() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION pmo_data_freshness_rows() TO pmis_app; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_quality_dq8_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'data_quality.report', 'checks_added', jsonb_build_array('register_required_empty', 'intake_waiting', 'pmo_data_freshness'), 'read', 'pmo_data_freshness_rows', 'audit', jsonb_build_array('data_quality_update')),
        'DI-8: the Data quality report gains three checks, all off by default, and the PMO-data freshness rows (migration 10210).');

-- One DQ engine: the check catalogue is defined once here. The report (this PR), the trends board
-- (#3976) and anomaly detection (#3987) are surfaces over these checks; snapshots are written once
-- by the trends surface and alerts go through notify_emit. A check key is never redefined per surface.
CREATE OR REPLACE FUNCTION data_quality_check_catalogue() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('key','site_required_empty','surfaces',jsonb_build_array('report','trends','anomaly')),
    jsonb_build_object('key','dates_out_of_order','surfaces',jsonb_build_array('report','trends','anomaly')),
    jsonb_build_object('key','site_without_contractor','surfaces',jsonb_build_array('report','trends','anomaly')),
    jsonb_build_object('key','orphan_ids','surfaces',jsonb_build_array('report','trends','anomaly')),
    jsonb_build_object('key','missing_photos','surfaces',jsonb_build_array('report','trends','anomaly')),
    jsonb_build_object('key','register_stale','surfaces',jsonb_build_array('trends','anomaly')),
    jsonb_build_object('key','register_required_empty','surfaces',jsonb_build_array('report')),
    jsonb_build_object('key','intake_waiting','surfaces',jsonb_build_array('report')),
    jsonb_build_object('key','pmo_data_freshness','surfaces',jsonb_build_array('report')))
$$;
ALTER FUNCTION data_quality_check_catalogue() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION data_quality_check_catalogue() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION data_quality_check_catalogue() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION data_quality_check_catalogue() TO pmis_app;
  END IF;
END $$;
