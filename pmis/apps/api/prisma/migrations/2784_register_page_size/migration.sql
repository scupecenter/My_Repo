-- 2784_register_page_size (contract 0.15.4070, settings review SET-DEEP-21): the page size of the register record lists, one setting.
-- Mirror: db/sql/2784_register_page_size.sql (kept identical to prisma/migrations/2784_register_page_size/migration.sql).
--
-- Why: every register record list fetched 100 rows a page, fixed in the code. The setting registers.page_size = the rows a page,
-- a whole number 10 to 500; the default 100 is the size the code used before, so nothing changes until an admin saves.
-- Reuse: the `settings` table and the audited definer pattern of 2772 (jobs.hours). No table, no permission key, no role.
-- Two functions, owner pmis_definer, EXECUTE to pmis_app (the pattern of every settings door):
--   1. register_page_size_json(): any signed-in user (every register list reads it). The size merged over the default, version
--      (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_register_page_size(page_size, reason, version): admin.settings edit for all regions, a reason, If-Match;
--      one audit row `register_page_size_update`. Bounds 10 to 500, a whole number (422 names /page_size).

CREATE OR REPLACE FUNCTION register_page_size_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'register page size: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'registers.page_size';
  RETURN jsonb_build_object('page_size', coalesce((SELECT (v #>> '{}')::int FROM (SELECT s.value -> 'page_size' AS v) x
                                                  WHERE jsonb_typeof(s.value -> 'page_size') = 'number'), 100),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_register_page_size(p_page_size integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('registers.page_size', '{}'::jsonb, 'Settings review SET-DEEP-21: the rows a page in the register record lists (10 to 500). The default 100 is the size the code used before.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'registers.page_size' FOR UPDATE;
  cur := public.register_page_size_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_page_size IS NULL OR p_page_size NOT BETWEEN 10 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/page_size', 'invalid', 'A whole number 10 to 500.')));
  END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('page_size', p_page_size), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'registers.page_size';
  after := public.register_page_size_json();
  PERFORM public.log_audit_write('register_page_size_update', 'setting', 'registers.page_size', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_page_size_json()', 'admin_save_register_page_size(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
