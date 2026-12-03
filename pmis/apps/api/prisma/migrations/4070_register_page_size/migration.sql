-- 4070 (SET-DEEP-21, contract 0.15.4070): the organization default page size of a register's records list, edited under
-- Settings > Registers > Columns. One key (registers.page_size) in the existing public.settings store: no new table, no new
-- permission, no grant change. Unset means today's behaviour (a page of 100 on the web, the API default of 50 when no limit is
-- sent). Mirror: db/sql/4070_register_page_size.sql (kept identical).
--
-- The door follows the log_retention pattern (044): any signed-in person reads (the records list of every register reads it),
-- only a System Admin or an all-regions delegate of admin.settings writes, with a reason, If-Match and an audit line.

CREATE OR REPLACE FUNCTION public.register_page_size_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('page_size', coalesce((v ->> 'page_size')::int, 100),
    'version', coalesce((v ->> 'version')::int, 1), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'registers.page_size'), '{}'::jsonb) AS v) x
  LEFT JOIN public.settings s ON s.key = 'registers.page_size'
$$;

CREATE OR REPLACE FUNCTION public.admin_save_register_page_size(p_page_size integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; nv int;
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RAISE EXCEPTION 'register page size: admin.settings edit required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason is required.'); END IF;
  IF p_page_size IS NULL OR p_page_size < 10 OR p_page_size > 200 THEN errs := errs || jsonb_build_object('path', '/page_size', 'code', 'out_of_range', 'message', 'From 10 to 200 rows a page.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'registers.page_size' FOR UPDATE;
  cur := public.register_page_size_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The page size changed since you read it.')); END IF;
  nv := (cur ->> 'version')::int + 1;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('registers.page_size', jsonb_build_object('page_size', p_page_size, 'version', nv), 'Register records page size', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('register_page_size_set', 'setting', 'registers.page_size',
    jsonb_build_object('page_size', (cur ->> 'page_size')::int, 'version', (cur ->> 'version')::int),
    jsonb_build_object('page_size', p_page_size, 'version', nv), p_reason);
  RETURN public.register_page_size_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_page_size_json()', 'admin_save_register_page_size(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['register_page_size_json()', 'admin_save_register_page_size(integer,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
