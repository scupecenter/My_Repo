-- 1721_paste_limit (R3-4): the most cells one paste or fill in a table may write is editable in Settings > Screens > Interface.
-- Mirror: db/sql/1721_paste_limit.sql (kept byte-identical).
--
-- The wide table (E4) pastes or fills at most 500 cells at once; the number was fixed in the web code (WIDE_PASTE_MAX). It becomes the setting ui.paste_max_cells
-- (a whole number 50 to 5000, default 500). This migration adds only a guarded reader and a guarded writer, same shape as the forecast window setting:
--   1. paste_limit_json(): max_cells, version (the seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_paste_limit(max_cells, reason, version): admin.settings edit for all regions, a reason, If-Match, a whole number 50 to 5000, one audit
--      row `paste_limit_update` with before and after.
-- No table, no new role, no new permission key. Execute follows the existing readers / admin_save_* convention (pmis_app only).

CREATE OR REPLACE FUNCTION paste_limit_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; w int;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'ui.paste_max_cells';
  w := coalesce((s.value #>> '{}')::int, 500);
  RETURN jsonb_build_object(
    'max_cells', w,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_paste_limit(p_max_cells integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.paste_max_cells', '500', 'R3-4: the most cells (50 to 5000) one paste or fill in a table may write at once.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.paste_max_cells' FOR UPDATE;
  cur := public.paste_limit_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_max_cells IS NULL OR p_max_cells < 50 OR p_max_cells > 5000 THEN
    errs := errs || public.reg_err_item('/max_cells', 'invalid', 'A whole number from 50 to 5000.');
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = to_jsonb(p_max_cells), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'ui.paste_max_cells';
  after := public.paste_limit_json();
  PERFORM public.log_audit_write('paste_limit_update', 'setting', 'ui.paste_max_cells', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['paste_limit_json()', 'admin_save_paste_limit(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['paste_limit_json()', 'admin_save_paste_limit(integer,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
