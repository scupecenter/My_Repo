-- 7611_wh_summary_need_days (AUD-RG-WH-SUMMARY-SHORTFALL): the window of the Need and Shortfall columns of the Warehouse stock summary, one setting with an audited Settings door.
-- Mirror: db/sql/7611_wh_summary_need_days.sql (kept identical to prisma/migrations/7611_wh_summary_need_days/migration.sql).
--
-- warehouse.summary_need_days = a whole number of days, 1 to 365, default 90 (the default of GET /warehouse/demand). Reuse: the `settings` table and the audited definer pattern of
-- admin_save_job_hours (2772). No table, no permission key, no role, no reset-plan change.
--   1. wh_summary_need_days_json(): {need_days, version, updated_at, updated_by}; version = seconds of the last change, 0 when never changed.
--   2. admin_save_wh_summary_need_days(days, reason, version): warehouse_items edit for all regions (the right of the other Warehouse settings doors), a reason, If-Match; audit row
--      `wh_summary_need_days_update` with before and after.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('warehouse.summary_need_days', '90', 'Days ahead of planned site work that the Need and Shortfall columns of the Warehouse stock summary count (1 to 365).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION wh_summary_need_days_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d int := 90;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'warehouse.summary_need_days';
  IF s.value IS NOT NULL AND jsonb_typeof(s.value) = 'number' AND (s.value #>> '{}') ~ '^[0-9]+$' AND (s.value #>> '{}')::int BETWEEN 1 AND 365 THEN d := (s.value #>> '{}')::int; END IF;
  RETURN jsonb_build_object('need_days', d,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_wh_summary_need_days(p_days integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.summary_need_days', '90', 'Days ahead of planned site work that the Need and Shortfall columns of the Warehouse stock summary count (1 to 365).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.summary_need_days' FOR UPDATE;
  cur := public.wh_summary_need_days_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/need_days', 'invalid', 'A whole number of days, 1 to 365.')));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_days), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.summary_need_days';
  after := public.wh_summary_need_days_json();
  PERFORM public.log_audit_write('wh_summary_need_days_update', 'setting', 'warehouse.summary_need_days',
    jsonb_build_object('need_days', cur -> 'need_days'), jsonb_build_object('need_days', after -> 'need_days'), btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_summary_need_days_json()', 'admin_save_wh_summary_need_days(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
