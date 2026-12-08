-- 4074 (SET-PROP-8, contract 0.15.4074): the organization default SORT of a register's records list, the second half of the
-- list defaults (page size is 4070). Edited under Settings > Registers > Columns. One key (registers.default_sort) in the
-- existing public.settings store: no new table, no new permission, no grant change. Unset means today's behaviour (newest
-- first by creation time). Mirror: db/sql/4074_register_default_sort.sql (kept identical).
--
-- Same door as 4070: any signed-in person reads it (the records list of every register reads it), only a System Admin or an
-- all-regions delegate of admin.settings writes, with a reason, If-Match and an audit line.

CREATE OR REPLACE FUNCTION public.register_default_sort_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('sort', coalesce(v ->> 'sort', 'newest'),
    'version', coalesce((v ->> 'version')::int, 1), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'registers.default_sort'), '{}'::jsonb) AS v) x
  LEFT JOIN public.settings s ON s.key = 'registers.default_sort');
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_register_default_sort(p_sort text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; nv int;
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RAISE EXCEPTION 'register default sort: admin.settings edit required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason is required.'); END IF;
  IF p_sort IS NULL OR p_sort NOT IN ('newest', 'oldest') THEN errs := errs || jsonb_build_object('path', '/sort', 'code', 'invalid', 'message', 'Newest first or oldest first.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'registers.default_sort' FOR UPDATE;
  cur := public.register_default_sort_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The default sort changed since you read it.')); END IF;
  nv := (cur ->> 'version')::int + 1;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('registers.default_sort', jsonb_build_object('sort', p_sort, 'version', nv), 'Register records default sort', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('register_default_sort_set', 'setting', 'registers.default_sort',
    jsonb_build_object('sort', cur ->> 'sort', 'version', (cur ->> 'version')::int),
    jsonb_build_object('sort', p_sort, 'version', nv), p_reason);
  RETURN public.register_default_sort_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_default_sort_json()', 'admin_save_register_default_sort(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['register_default_sort_json()', 'admin_save_register_default_sort(text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
