-- 11710: Report Center advanced points (contract 0.15.11710). Additive.
-- Mirror: db/sql/11710_report_advanced.sql (kept byte-identical).
--
-- The genuinely new layer over the ready reports (10810): governed visual
-- calculated fields, report comparison, custom packs, one saved layout for
-- screen/print/export/schedule, and run performance analytics. Existing
-- carriers keep their own work and are not rebuilt: certification, lineage
-- and quality status (10321), reports settings/source index/library (9906),
-- scheduling and alerts (0896/0900), saved-view calculated fields (10262),
-- schedule subscriptions (10303), per-user layouts (10101), layout templates
-- and print preview (10322), board pack (11619).
-- ADR 0016 section 7 holds: no public report link, no drag-and-drop designer.
-- A pack holds section definitions only (report keys, parameters, layout,
-- calculated-field trees, narrative) and no figures: running it reads every
-- section under the reader's own grants, and a section the reader may not
-- read is named missing, never silently dropped. Telemetry holds counts and
-- durations only, never row values. Door tables: RLS on, functions only.
-- Data reset: KEEP.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.advanced',
  '{"calculated_enabled":false,"max_calculated_fields":20,"compare_enabled":true,"compare_max_rows":5000,"packs_enabled":false,"max_packs_per_owner":30,"max_pack_sections":20,"layout_consistency_enabled":true,"performance_enabled":true,"performance_retention_days":180,"slow_run_ms":3000,"unused_days":90}'::jsonb,
  'Report Center advanced (migration 11710): visual calculated fields, comparison, custom packs, layout consistency and performance analytics. Calculated fields and packs are off until a System Admin enables them.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_advanced ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_advanced_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_advanced_delete ON settings;
CREATE TRIGGER b_settings_reports_advanced BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.advanced') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_advanced_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.advanced' OR NEW.key = 'reports.advanced') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_advanced_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.advanced') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION reports_advanced_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"calculated_enabled":false,"max_calculated_fields":20,"compare_enabled":true,"compare_max_rows":5000,"packs_enabled":false,"max_packs_per_owner":30,"max_pack_sections":20,"layout_consistency_enabled":true,"performance_enabled":true,"performance_retention_days":180,"slow_run_ms":3000,"unused_days":90}'::jsonb;
  bad text; out jsonb := '{}'::jsonb; k text;
  bools text[] := ARRAY['calculated_enabled','compare_enabled','packs_enabled','layout_consistency_enabled','performance_enabled'];
  nums jsonb := '{"max_calculated_fields":[1,20],"compare_max_rows":[100,5000],"max_packs_per_owner":[1,200],"max_pack_sections":[1,50],"performance_retention_days":[7,3650],"slow_run_ms":[100,120000],"unused_days":[1,3650]}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The advanced report settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN (SELECT jsonb_object_keys(d));
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY bools LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(nums) LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric)
       AND (p ->> k)::numeric BETWEEN (nums -> k ->> 0)::numeric AND (nums -> k ->> 1)::numeric THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number in its allowed range.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION reports_advanced_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.reports_advanced_normalize(
    coalesce((SELECT value -> 'advanced' FROM public.settings WHERE key = 'reports.config'),
             (SELECT value FROM public.settings WHERE key = 'reports.advanced')), false)
$$;

CREATE OR REPLACE FUNCTION reports_advanced_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.advanced';
  RETURN public.reports_advanced_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('reports.advanced'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_advanced(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.reports_advanced_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.advanced', public.reports_advanced_normalize(NULL, false), 'Report Center advanced (11710).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.advanced' FOR UPDATE;
  cur := public.reports_advanced_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.advanced') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the advanced report settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.advanced';
  PERFORM public.log_audit_write('reports_advanced_update', 'setting', 'reports.advanced', cur, nxt, btrim(p_reason));
  RETURN public.reports_advanced_state();
END $$;

CREATE TABLE IF NOT EXISTS report_packs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  name_ar    text CHECK (name_ar IS NULL OR char_length(name_ar) <= 80),
  sections   jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sections) = 'array' AND pg_column_size(sections) <= 64000),
  shared     boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  removed_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS report_packs_by_owner ON report_packs (owner_id) WHERE removed_at IS NULL;
COMMENT ON TABLE report_packs IS 'Report Center custom packs (11710): ordered section definitions over ready reports, private or shared read-only. No figures. Door table; hidden, never deleted.';

CREATE TABLE IF NOT EXISTS report_run_telemetry (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key  text NOT NULL CHECK (char_length(report_key) BETWEEN 1 AND 60),
  actor_id    uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE SET NULL,
  duration_ms integer NOT NULL CHECK (duration_ms BETWEEN 0 AND 3600000),
  row_count   integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  truncated   boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed')),
  created_at  timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_run_telemetry_by_report ON report_run_telemetry (report_key, created_at DESC);
COMMENT ON TABLE report_run_telemetry IS 'Report Center performance analytics (11710): run counts, durations and row counts only, never row values. Door table.';

ALTER TABLE report_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_packs FORCE ROW LEVEL SECURITY;
ALTER TABLE report_run_telemetry ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_run_telemetry FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_packs' AND policyname = 'report_packs_door') THEN
    CREATE POLICY report_packs_door ON report_packs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_run_telemetry' AND policyname = 'report_run_telemetry_door') THEN
    CREATE POLICY report_run_telemetry_door ON report_run_telemetry FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_pack_json(d public.report_packs, a uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'name', d.name, 'name_ar', d.name_ar, 'sections', d.sections,
    'shared', d.shared, 'mine', d.owner_id = a,
    'owner_name', (SELECT u.display_name FROM public.users u WHERE u.id = d.owner_id), 'updated_at', d.updated_at)
$$;

CREATE OR REPLACE FUNCTION report_pack_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(public.report_pack_json(d, a) ORDER BY (d.owner_id = a) DESC, d.name, d.created_at)
    FROM public.report_packs d WHERE d.removed_at IS NULL AND (d.owner_id = a OR d.shared)), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION report_pack_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_packs%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.report_packs d WHERE d.id = p_id AND d.removed_at IS NULL AND (d.owner_id = a OR d.shared);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.report_pack_json(rec, a);
END $$;

CREATE OR REPLACE FUNCTION report_pack_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_packs%ROWTYPE; cfg jsonb := public.reports_advanced_cfg();
  nm text := btrim(coalesce(p_item ->> 'name', '')); secs jsonb := coalesce(p_item -> 'sections', '[]'::jsonb);
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((cfg ->> 'packs_enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/packs_enabled', 'disabled', 'Custom packs are off in Settings > Reports > Advanced.')));
  END IF;
  IF char_length(nm) NOT BETWEEN 1 AND 80 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name', 'invalid', 'A name of 1 to 80 characters.')));
  END IF;
  IF jsonb_typeof(secs) <> 'array' OR jsonb_array_length(secs) < 1
     OR jsonb_array_length(secs) > (cfg ->> 'max_pack_sections')::int OR pg_column_size(secs) > 64000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/sections', 'invalid', 'A pack holds 1 to the configured maximum of sections.')));
  END IF;
  IF p_item ? 'id' THEN
    UPDATE public.report_packs d SET name = nm, name_ar = NULLIF(btrim(coalesce(p_item ->> 'name_ar', '')), ''),
      sections = secs, shared = coalesce((p_item ->> 'shared')::boolean, false), updated_at = now()
    WHERE d.id = (p_item ->> 'id')::uuid AND d.owner_id = a AND d.removed_at IS NULL RETURNING * INTO rec;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    IF (SELECT count(*) FROM public.report_packs d WHERE d.owner_id = a AND d.removed_at IS NULL) >= (cfg ->> 'max_packs_per_owner')::int THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name', 'too_many', 'The configured maximum of packs per person is reached.')));
    END IF;
    INSERT INTO public.report_packs (owner_id, name, name_ar, sections, shared)
    VALUES (a, nm, NULLIF(btrim(coalesce(p_item ->> 'name_ar', '')), ''), secs, coalesce((p_item ->> 'shared')::boolean, false)) RETURNING * INTO rec;
  END IF;
  PERFORM public.log_audit_write('report_pack_save', 'report_pack', rec.id::text, NULL,
    jsonb_build_object('sections', jsonb_array_length(rec.sections), 'shared', rec.shared), NULL);
  RETURN public.report_pack_json(rec, a);
END $$;

CREATE OR REPLACE FUNCTION report_pack_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_packs d SET removed_at = now(), shared = false WHERE d.id = p_id AND d.owner_id = a AND d.removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_pack_remove', 'report_pack', p_id::text, NULL, NULL, NULL);
END $$;

-- Record one run. Counts and durations only; retention is applied here so no
-- separate job is needed and the table cannot grow without bound.
CREATE OR REPLACE FUNCTION report_run_telemetry_record(p_key text, p_duration_ms integer, p_rows integer, p_truncated boolean, p_status text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.reports_advanced_cfg();
BEGIN
  IF coalesce((cfg ->> 'performance_enabled')::boolean, false) IS NOT TRUE THEN RETURN; END IF;
  INSERT INTO public.report_run_telemetry (report_key, actor_id, duration_ms, row_count, truncated, status)
  VALUES (left(coalesce(p_key, ''), 60), public.app_actor(), greatest(0, least(coalesce(p_duration_ms, 0), 3600000)),
          greatest(0, coalesce(p_rows, 0)), coalesce(p_truncated, false),
          CASE WHEN p_status = 'failed' THEN 'failed' ELSE 'ok' END);
  DELETE FROM public.report_run_telemetry
   WHERE created_at < now() - make_interval(days => (cfg ->> 'performance_retention_days')::int);
END $$;

CREATE OR REPLACE FUNCTION report_performance_json(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.reports_advanced_cfg(); days int := greatest(1, least(coalesce(p_days, 30), 3650));
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('settings', 'edit') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report performance analytics: settings edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('days', days, 'settings', cfg,
    'items', coalesce((SELECT jsonb_agg(x ORDER BY x.runs DESC, x.report_key) FROM (
      SELECT t.report_key,
        count(*)::int AS runs,
        count(*) FILTER (WHERE t.status = 'failed')::int AS failures,
        count(*) FILTER (WHERE t.truncated)::int AS truncated_runs,
        count(DISTINCT t.actor_id)::int AS users,
        round(avg(t.duration_ms))::int AS avg_ms,
        round(percentile_cont(0.95) WITHIN GROUP (ORDER BY t.duration_ms))::int AS p95_ms,
        max(t.duration_ms)::int AS max_ms,
        round(avg(t.row_count))::int AS avg_rows,
        max(t.created_at) AS last_run_at
      FROM public.report_run_telemetry t
      WHERE t.created_at >= now() - make_interval(days => days)
      GROUP BY t.report_key) x), '[]'::jsonb));
END $$;

-- data reset: KEEP, patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_packs''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''report_packs'', ''report_run_telemetry''');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.report_packs OWNER TO pmis_definer;
ALTER TABLE public.report_run_telemetry OWNER TO pmis_definer;
REVOKE ALL ON public.report_packs FROM PUBLIC;
REVOKE ALL ON public.report_run_telemetry FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.report_packs TO pmis_definer;
GRANT SELECT, INSERT, DELETE ON public.report_run_telemetry TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_packs TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.report_run_telemetry TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'reports_advanced_normalize(jsonb,boolean)', 'reports_advanced_cfg()', 'reports_advanced_state()',
    'admin_set_reports_advanced(jsonb,text,integer)',
    'report_pack_list()', 'report_pack_get(uuid)', 'report_pack_save(jsonb)', 'report_pack_remove(uuid)',
    'report_run_telemetry_record(text,integer,integer,boolean,text)', 'report_performance_json(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_advanced_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_reports_advanced(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_pack_list() TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_pack_get(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_pack_save(jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_pack_remove(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_run_telemetry_record(text, integer, integer, boolean, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_performance_json(integer) TO pmis_app;
    REVOKE ALL ON FUNCTION reports_advanced_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION reports_advanced_cfg() FROM pmis_app;
  END IF;
END $$;
