-- 1445_search_comments (contract 0.15.1445, ENG-3): a Settings option to include comments in the global search. Off by default.
-- Mirror: db/sql/1445_search_comments.sql (kept identical).
--
-- This migration adds only the setting search.include_comments ({"enabled": false}), a reader and a guarded writer. It changes no table, no role, no profile, no grant on data
-- and no row level security policy. The search group itself (which comments a caller may find) is a separate step that needs the owner's explicit yes.
--   1. search_comments_json(): enabled, version (the seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_search_comments(enabled, reason, version): admin.settings edit for all regions, a reason, If-Match, a boolean; one audit row `search_comments_update`.

CREATE OR REPLACE FUNCTION search_comments_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'search.include_comments';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_search_comments(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'On or off.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('search.include_comments', '{"enabled": false}'::jsonb, 'ENG-3: include comments in the global search (off by default).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'search.include_comments' FOR UPDATE;
  cur := public.search_comments_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'search.include_comments';
  after := public.search_comments_json();
  PERFORM public.log_audit_write('search_comments_update', 'setting', 'search.include_comments', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['search_comments_json()', 'admin_save_search_comments(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
