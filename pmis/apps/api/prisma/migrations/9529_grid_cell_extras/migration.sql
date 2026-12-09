-- 9529_grid_cell_extras (batch 5, plans 2026-11-15 F18.7): the Site Master grid learns "changed since my last visit".
--
--   1. grid_visits: one row per person and grid view (site-master:<menu>), the last time the view was opened. Written by
--      grid_visit_mark, read by grid_visit_get and grid_changes_since.
--   2. grid_changes_since(view): the task and site field changes after the caller's last visit of the view, read from
--      audit_field_changes (044). The app roles cannot read that table (app_grants: the log tables are door-read only), so this
--      door applies the caller's region scope itself and returns only the highlight (site, task, field, at) - never the values.
--      The values stay behind the audit readers' own rule (logs field-history, B4).
-- No permission key, no grant or role change beyond the new doors. Additive, SAFE TO REPEAT.
-- Mirror: db/sql/9529_grid_cell_extras.sql (kept byte-identical to prisma/migrations/9529_grid_cell_extras/migration.sql).

CREATE TABLE IF NOT EXISTS public.grid_visits (
  user_id    uuid        NOT NULL REFERENCES public.users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  view_key   text        NOT NULL CHECK (view_key ~ '^[a-z0-9_.:-]{1,60}$'),
  visited_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, view_key)
);

ALTER TABLE public.grid_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grid_visits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.grid_visits;
CREATE POLICY rls_seed_write ON public.grid_visits FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

GRANT SELECT, INSERT, UPDATE ON public.grid_visits TO pmis_definer;
DO $$
BEGIN
  REVOKE ALL ON public.grid_visits FROM sham_app, pmis_app;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN GRANT SELECT, UPDATE ON public.grid_visits TO sham_reset_owner; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.grid_visits TO pmis_reset_owner; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.grid_visit_get(p_view text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'grid_visit_get: a signed-in person is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT g.visited_at INTO v FROM public.grid_visits g WHERE g.user_id = public.app_actor() AND g.view_key = p_view;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.grid_visit_mark(p_view text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'grid_visit_mark: a signed-in person is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_view IS NULL OR p_view !~ '^[a-z0-9_.:-]{1,60}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/view', 'invalid', '1 to 60 characters: small letters, digits and _ . : -')));
  END IF;
  INSERT INTO public.grid_visits (user_id, view_key, visited_at) VALUES (public.app_actor(), p_view, now())
  ON CONFLICT (user_id, view_key) DO UPDATE SET visited_at = now();
  RETURN jsonb_build_object('view', p_view, 'visited_at', now());
END $$;

-- The changes after the caller's last visit of the view, newest first, at most 5000. Empty before the first visit.
CREATE OR REPLACE FUNCTION public.grid_changes_since(p_view text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE last_visit timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'grid_changes_since: a signed-in person is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT g.visited_at INTO last_visit FROM public.grid_visits g WHERE g.user_id = public.app_actor() AND g.view_key = p_view;
  IF last_visit IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('site_id', x.site_id, 'task_id', x.task_id, 'field', x.field, 'at', x.at) ORDER BY x.at DESC)
    FROM (
      SELECT afc.site_id, CASE WHEN afc.entity_type = 'task' THEN afc.entity_id::uuid END AS task_id, afc.field, afc.at
      FROM public.audit_field_changes afc
      WHERE afc.at > last_visit
        AND afc.entity_type IN ('task', 'site')
        AND afc.site_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.sites s WHERE s.id = afc.site_id AND public.app_region_read(s.is_global, s.region_id))
      ORDER BY afc.at DESC
      LIMIT 5000
    ) x), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['grid_visit_get(text)', 'grid_visit_mark(text)', 'grid_changes_since(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f); END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): per-person view state tied to users (who are deactivated, never deleted), so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''grid_visits''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''grid_visits''');
  END IF;
  EXECUTE def;
END $$;
