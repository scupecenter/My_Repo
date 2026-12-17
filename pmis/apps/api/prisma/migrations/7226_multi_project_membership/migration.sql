-- 7226_multi_project_membership (contract 0.15.7226): Multi Project membership, picker and switcher preparation.
-- Mirror: db/sql/7226_multi_project_membership.sql (kept byte-identical).
-- Additive and off by default: project_members, full multi_project.config settings, a permission-filtered project
-- directory for the post-login picker, and an own-default-project door for the switcher. Project isolation in the
-- signed RLS context is a later slice; this slice changes no existing answer while the setting is off.

CREATE TABLE IF NOT EXISTS project_members (
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS project_members_user_idx ON project_members (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS project_members_one_default_idx ON project_members (user_id) WHERE is_default;

-- Every currently active user keeps access to the seeded program project as their default, so enabling the picker
-- later cannot strand an existing user. New users are added by the membership administration slice.
INSERT INTO project_members (project_id, user_id, is_default)
SELECT p.id, u.id, true FROM projects p CROSS JOIN users u
WHERE p.code = 'program' AND u.status = 'active' AND u.deleted_at IS NULL
ON CONFLICT (project_id, user_id) DO NOTHING;

ALTER TABLE project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_members_read ON project_members;
CREATE POLICY project_members_read ON project_members FOR SELECT
  USING (user_id = public.app_actor() OR public.app_actor_is_system_admin() OR public.app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON project_members;
CREATE POLICY rls_seed_write ON project_members FOR ALL
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON project_members TO pmis_app;
  END IF;
END $$;

-- Membership is configuration: data reset keeps it, like projects.
DO $$
DECLARE def text; n integer; a text := '''projects''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''project_members''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, a, ''))) / length(a);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: the projects keep anchor matched % times, expected exactly 1', n; END IF;
    def := replace(def, '''projects''', '''projects'', ''project_members''');
  END IF;
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION multi_project_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'multi_project.config';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'picker_after_login', coalesce((v ->> 'picker_after_login')::boolean, false),
    'switcher_visible', coalesce((v ->> 'switcher_visible')::boolean, true),
    'default_project_code', coalesce(v ->> 'default_project_code', 'program'),
    'allow_cross_project_links', coalesce((v ->> 'allow_cross_project_links')::boolean, false),
    'portfolio_readonly', coalesce((v ->> 'portfolio_readonly')::boolean, true),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_multi_project(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'required', 'A settings object is required.')));
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','picker_after_login','switcher_visible','allow_cross_project_links','portfolio_readonly'] LOOP
    IF jsonb_typeof(p_value -> k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'required', k || ' (true or false) is required.')));
    END IF;
  END LOOP;
  IF coalesce(p_value ->> 'default_project_code', '') = '' OR NOT EXISTS (
    SELECT 1 FROM public.projects WHERE code = p_value ->> 'default_project_code' AND is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_project_code', 'required', 'An active default project code is required.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('multi_project.config', '{}'::jsonb, 'Multi Project: picker after login, switcher, default project and cross-project rules. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'multi_project.config' FOR UPDATE;
  cur := public.multi_project_json(); v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
    'enabled', (p_value ->> 'enabled')::boolean,
    'picker_after_login', (p_value ->> 'picker_after_login')::boolean,
    'switcher_visible', (p_value ->> 'switcher_visible')::boolean,
    'default_project_code', p_value ->> 'default_project_code',
    'allow_cross_project_links', (p_value ->> 'allow_cross_project_links')::boolean,
    'portfolio_readonly', (p_value ->> 'portfolio_readonly')::boolean),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'multi_project.config';
  after := public.multi_project_json();
  PERFORM public.log_audit_write('multi_project_update', 'setting', 'multi_project.config', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

-- The picker directory: active projects the caller is a member of; a System Admin sees every active project.
-- Site counts follow the caller's existing site visibility. No project is exposed by guessing a code.
CREATE OR REPLACE FUNCTION project_directory_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); admin boolean := public.app_actor_is_system_admin(); cfg jsonb := public.multi_project_json();
BEGIN
  RETURN jsonb_build_object(
    'settings', cfg - 'updated_by',
    'current_project_code', coalesce(
      (SELECT p.code FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
       WHERE m.user_id = actor AND m.is_default AND p.is_active LIMIT 1),
      cfg ->> 'default_project_code'),
    'projects', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'is_active', p.is_active,
        'is_member', m.user_id IS NOT NULL, 'is_default', coalesce(m.is_default, false),
        'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id))
        ORDER BY coalesce(m.is_default, false) DESC, p.code)
      FROM public.projects p
      LEFT JOIN public.project_members m ON m.project_id = p.id AND m.user_id = actor
      WHERE p.is_active AND (admin OR m.user_id IS NOT NULL)), '[]'::jsonb));
END
$$;

-- The switcher door: a user may make only a project they belong to their default. Audited.
CREATE OR REPLACE FUNCTION set_default_project(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); pid uuid; before text;
BEGIN
  SELECT p.id INTO pid FROM public.projects p
  JOIN public.project_members m ON m.project_id = p.id AND m.user_id = actor
  WHERE p.code = p_code AND p.is_active;
  IF pid IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'required', 'A project you belong to is required.')));
  END IF;
  SELECT p.code INTO before FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
  WHERE m.user_id = actor AND m.is_default LIMIT 1;
  UPDATE public.project_members SET is_default = (project_id = pid) WHERE user_id = actor;
  PERFORM public.log_audit_write('project_default_update', 'user', actor::text,
    jsonb_build_object('code', before), jsonb_build_object('code', p_code), 'Project switcher default');
  RETURN public.project_directory_json();
END
$$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.project_members TO pmis_reset_owner;
  END IF;
  -- The portfolio rollup reads membership as its definer owner.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT ON public.project_members TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.project_members TO sham_definer;
  END IF;
END $$;
