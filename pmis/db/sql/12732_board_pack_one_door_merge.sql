-- 12732_board_pack_one_door_merge: one settings document, one save door
-- (item 250). reports.board_pack carried two disjoint field sets written by
-- two doors: 11619 wrote enabled/max_sections/require_decisions_section/
-- require_exceptions_section and wiped the 11722 scheduling fields
-- (cadence/day_of_month/hour_utc/format/sections/recipients), while 11722
-- replaced the whole value and wiped the 11619 fields. Both doors now
-- delegate to board_pack_merge_save, which merges the patch over the stored
-- document (defaults || stored || patch), so no save can lose the other
-- door's fields. `enabled` stays shared; off by default.
-- Mirror: db/sql/12732_board_pack_one_door_merge.sql (byte-identical).
-- RESET: configuration (KEEP).
SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

-- The full union of both doors' defaults, completed into the stored
-- document without touching updated_at/updated_by (no version bump, and
-- every stored value wins over its default: zero loss).
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.board_pack',
  '{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true,"cadence":"monthly","day_of_month":1,"hour_utc":6,"format":"markdown","sections":["portfolio","finance","risk","benefits","decisions"],"recipients":[]}'::jsonb,
  'Board pack (12732): one merged settings document. Off by default.', NULL, now())
ON CONFLICT (key) DO UPDATE SET value =
  '{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true,"cadence":"monthly","day_of_month":1,"hour_utc":6,"format":"markdown","sections":["portfolio","finance","risk","benefits","decisions"],"recipients":[]}'::jsonb
  || public.settings.value;

CREATE OR REPLACE FUNCTION public.board_pack_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true,"cadence":"monthly","day_of_month":1,"hour_utc":6,"format":"markdown","sections":["portfolio","finance","risk","benefits","decisions"],"recipients":[]}'::jsonb $$;

-- 11619 read door: the whole union document over the defaults.
CREATE OR REPLACE FUNCTION reports_board_pack_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.board_pack_defaults()
    || coalesce((SELECT value FROM public.settings WHERE key = 'reports.board_pack'), '{}'::jsonb) $$;

-- 11722 read door: same union document, same version semantics as before.
CREATE OR REPLACE FUNCTION public.board_pack_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'reports.board_pack';
  RETURN jsonb_build_object('settings', public.board_pack_defaults() || coalesce(s.value,'{}'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END, 'updated_by', s.updated_by);
END $$;

-- The one save door: merge the patch over the stored document under the row
-- lock, audit the full old and new documents, return the merged document.
-- Callers validate their own fields and version before delegating.
CREATE OR REPLACE FUNCTION public.board_pack_merge_save(p_patch jsonb, p_reason text, p_audit_action text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; merged jsonb;
BEGIN
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.board_pack', public.board_pack_defaults(), 'Board pack (12732).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.board_pack' FOR UPDATE;
  cur := public.reports_board_pack_cfg();
  merged := cur || p_patch;
  UPDATE public.settings SET value = merged,
    updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'reports.board_pack';
  PERFORM public.log_audit_write(p_audit_action, 'setting', 'reports.board_pack', cur, merged, btrim(p_reason));
  RETURN merged;
END $$;

-- 11619 write door: same validation and version check, merge instead of replace.
CREATE OR REPLACE FUNCTION admin_set_reports_board_pack(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object'
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_body -> 'require_decisions_section') <> 'boolean'
     OR jsonb_typeof(p_body -> 'require_exceptions_section') <> 'boolean'
     OR jsonb_typeof(p_body -> 'max_sections') <> 'number'
     OR (p_body ->> 'max_sections')::numeric <> trunc((p_body ->> 'max_sections')::numeric)
     OR (p_body ->> 'max_sections')::int NOT BETWEEN 1 AND 50
     OR (p_body ? 'cadence' AND coalesce(p_body ->> 'cadence','') NOT IN ('weekly','monthly'))
     OR (p_body ? 'day_of_month' AND (jsonb_typeof(p_body -> 'day_of_month') <> 'number'
         OR (p_body ->> 'day_of_month')::numeric <> trunc((p_body ->> 'day_of_month')::numeric)
         OR (p_body ->> 'day_of_month')::int NOT BETWEEN 1 AND 28))
     OR (p_body ? 'hour_utc' AND (jsonb_typeof(p_body -> 'hour_utc') <> 'number'
         OR (p_body ->> 'hour_utc')::numeric <> trunc((p_body ->> 'hour_utc')::numeric)
         OR (p_body ->> 'hour_utc')::int NOT BETWEEN 0 AND 23))
     OR (p_body ? 'format' AND coalesce(p_body ->> 'format','') NOT IN ('markdown','html'))
     OR (p_body ? 'sections' AND jsonb_typeof(p_body -> 'sections') <> 'array')
     OR (p_body ? 'recipients' AND jsonb_typeof(p_body -> 'recipients') <> 'array') THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The board pack settings are enabled, max_sections (1 to 50) and the two required-section switches.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.board_pack', public.reports_board_pack_cfg(), 'Board pack (11619).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.board_pack' FOR UPDATE;
  cur := public.reports_board_pack_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.board_pack') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur @> p_body THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the board pack settings.'));
  END IF;
  PERFORM public.board_pack_merge_save(
    (SELECT coalesce(jsonb_object_agg(k, p_body -> k), '{}'::jsonb)
       FROM unnest(ARRAY['enabled','max_sections','require_decisions_section','require_exceptions_section',
         'cadence','day_of_month','hour_utc','format','sections','recipients']) AS k
      WHERE p_body ? k),
    p_reason, 'reports_board_pack_update');
  RETURN public.reports_board_pack_state();
END $$;

-- 11722 write door: same validation and version check, merge instead of replace.
CREATE OR REPLACE FUNCTION public.admin_save_board_pack_settings(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key,value,description,updated_at) VALUES ('reports.board_pack','{}'::jsonb,'Board pack (11722). Off by default.',now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.board_pack' FOR UPDATE;
  cur := public.board_pack_settings_json(); v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_value) <> 'object'
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR coalesce(p_value ->> 'cadence','') NOT IN ('weekly','monthly')
     OR (p_value ? 'day_of_month' AND (jsonb_typeof(p_value -> 'day_of_month') <> 'number'
         OR (p_value ->> 'day_of_month')::numeric <> trunc((p_value ->> 'day_of_month')::numeric)
         OR (p_value ->> 'day_of_month')::int NOT BETWEEN 1 AND 28))
     OR (p_value ? 'hour_utc' AND (jsonb_typeof(p_value -> 'hour_utc') <> 'number'
         OR (p_value ->> 'hour_utc')::numeric <> trunc((p_value ->> 'hour_utc')::numeric)
         OR (p_value ->> 'hour_utc')::int NOT BETWEEN 0 AND 23))
     OR (p_value ? 'format' AND coalesce(p_value ->> 'format','') NOT IN ('markdown','html'))
     OR (p_value ? 'sections' AND jsonb_typeof(p_value -> 'sections') <> 'array')
     OR (p_value ? 'recipients' AND jsonb_typeof(p_value -> 'recipients') <> 'array')
     OR (p_value ? 'max_sections' AND (jsonb_typeof(p_value -> 'max_sections') <> 'number'
         OR (p_value ->> 'max_sections')::numeric <> trunc((p_value ->> 'max_sections')::numeric)
         OR (p_value ->> 'max_sections')::int NOT BETWEEN 1 AND 50))
     OR (p_value ? 'require_decisions_section' AND jsonb_typeof(p_value -> 'require_decisions_section') <> 'boolean')
     OR (p_value ? 'require_exceptions_section' AND jsonb_typeof(p_value -> 'require_exceptions_section') <> 'boolean') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/','out_of_range','Board pack settings are out of range.')));
  END IF;
  PERFORM public.board_pack_merge_save(
    (SELECT coalesce(jsonb_object_agg(k, p_value -> k), '{}'::jsonb)
       FROM unnest(ARRAY['enabled','cadence','day_of_month','hour_utc','format','sections','recipients',
         'max_sections','require_decisions_section','require_exceptions_section']) AS k
      WHERE p_value ? k),
    p_reason, 'board_pack_settings_update');
  RETURN public.board_pack_settings_json();
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['board_pack_defaults()', 'reports_board_pack_cfg()',
    'board_pack_settings_json()', 'board_pack_merge_save(jsonb,text,text)',
    'admin_set_reports_board_pack(jsonb,text,integer)',
    'admin_save_board_pack_settings(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f); END IF;
  END LOOP;
END $$;
