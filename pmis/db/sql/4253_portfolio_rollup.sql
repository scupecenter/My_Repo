-- 4253_portfolio_rollup (FT-02, contract 0.15.4253): a portfolio object — a named grouping of sites — with a roll-up grid
-- and portfolio-level status updates, on top of the existing dashboard / Project Status data.
--
-- Operational site grouping only (P0 point 1): this FT-02 grouping groups SITES for
-- leadership reporting; it is not the project portfolio model. The one portfolio model
-- is pmo_portfolios (#3913) over projects; nothing here defines, copies or feeds a
-- project portfolio, and grouping_kind is fixed to 'operational_site_group' so no row
-- can claim to be one. It holds no progress of its own. The grid (GET /portfolios/{id}) rolls
-- each member site up from the Project Status engine (dash_project_status, group_by 'site': progress %, planned %, SPI) plus the
-- site's own row (overall_status, region), its open-task workload and its task dates; the RAG colour of a row uses the saved
-- progress-RAG thresholds (dashboard.progress_rag, the SPI item) so one setting colours every figure. The portfolio's own status
-- is the latest weekly update posted to it (health on_track / at_risk / off_track), the same shape as the region/team weekly
-- status updates (030), kept apart so the weekly flow is untouched.
-- A site's priority and owner in a portfolio are judgements of that portfolio (portfolio_sites.priority / owner_id), not site
-- attributes: a site can sit in several portfolios with a different priority and owner in each. The row owner falls back to the
-- portfolio owner when no row owner is set. Membership changes and the portfolio itself are audited.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.portfolios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text CHECK (description IS NULL OR length(description) <= 2000),
  owner_id uuid NOT NULL REFERENCES public.users(id),
  created_by uuid NOT NULL REFERENCES public.users(id),
  version integer NOT NULL DEFAULT 1,
  grouping_kind text NOT NULL DEFAULT 'operational_site_group' CHECK (grouping_kind = 'operational_site_group'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.portfolios ADD COLUMN IF NOT EXISTS grouping_kind text NOT NULL DEFAULT 'operational_site_group'
  CHECK (grouping_kind = 'operational_site_group');
COMMENT ON TABLE public.portfolios IS 'FT-02: an operational grouping of sites for leadership roll-up reporting (grouping_kind operational_site_group). Not the project portfolio model (pmo_portfolios); holds no progress of its own; the grid is computed from the Project Status engine.';
CREATE OR REPLACE VIEW public.operational_site_groups AS
SELECT id, name, description, owner_id, grouping_kind, version, created_at, updated_at FROM public.portfolios;
COMMENT ON VIEW public.operational_site_groups IS 'The FT-02 operational site groups under their operational name; the project portfolio model is pmo_portfolios.';
CREATE INDEX IF NOT EXISTS portfolios_owner_idx ON public.portfolios (owner_id);

CREATE TABLE IF NOT EXISTS public.portfolio_sites (
  portfolio_id uuid NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  owner_id uuid REFERENCES public.users(id),
  added_by uuid NOT NULL REFERENCES public.users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (portfolio_id, site_id)
);
COMMENT ON TABLE public.portfolio_sites IS 'FT-02: the sites of a portfolio. priority and owner_id are judgements of this portfolio, not attributes of the site.';
CREATE INDEX IF NOT EXISTS portfolio_sites_site_idx ON public.portfolio_sites (site_id);

CREATE TABLE IF NOT EXISTS public.portfolio_status_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  week_start date NOT NULL CHECK (extract(dow FROM week_start) = 0),
  health text NOT NULL CHECK (health IN ('on_track', 'at_risk', 'off_track')),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 1 AND 4000),
  author_id uuid NOT NULL REFERENCES public.users(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.portfolio_status_updates IS 'FT-02: the weekly status updates of a portfolio (same shape as the region/team status_updates of 030). A new post for a week supersedes the earlier one; rows are never removed.';
CREATE INDEX IF NOT EXISTS portfolio_status_updates_portfolio_idx ON public.portfolio_status_updates (portfolio_id, week_start DESC, created_at DESC);

-- Row-level security: a portfolio and its rows are visible to anyone who may view the dashboard (the grid itself is then cut to
-- the caller's dashboard regions by the API). Writes go only through the SECURITY DEFINER doors below, mirroring 010/887.
ALTER TABLE public.portfolios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolios FORCE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_sites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_status_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_status_updates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.portfolios;
CREATE POLICY rls_select ON public.portfolios FOR SELECT USING (app_is_seeding() OR app_has_permission(app_actor(), 'dashboard', 'view'));
DROP POLICY IF EXISTS rls_select ON public.portfolio_sites;
CREATE POLICY rls_select ON public.portfolio_sites FOR SELECT USING (app_is_seeding() OR app_has_permission(app_actor(), 'dashboard', 'view'));
DROP POLICY IF EXISTS rls_select ON public.portfolio_status_updates;
CREATE POLICY rls_select ON public.portfolio_status_updates FOR SELECT USING (app_is_seeding() OR app_has_permission(app_actor(), 'dashboard', 'view'));
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['portfolios', 'portfolio_sites', 'portfolio_status_updates'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
  END LOOP;
END $$;

-- Portfolio status updates are never removed on their own (corrections are new posts, which the audit log keeps with before and
-- after). The one exception is deleting the portfolio itself: its status rows go with it by the ON DELETE CASCADE, and at that
-- point the parent row is already gone, which is how the trigger tells the cascade apart from a direct removal. Without this,
-- portfolio_delete could never delete a portfolio that has a status update (the cascade hit this trigger and answered 403).
-- SECURITY DEFINER (owner pmis_definer, BYPASSRLS) so the parent lookup is not narrowed by the caller's row-level security.
CREATE OR REPLACE FUNCTION public.portfolio_status_block_removal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.portfolios WHERE id = OLD.portfolio_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'portfolio status updates are never removed (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS portfolio_status_no_removal ON public.portfolio_status_updates;
CREATE TRIGGER portfolio_status_no_removal BEFORE DELETE ON public.portfolio_status_updates FOR EACH ROW EXECUTE FUNCTION public.portfolio_status_block_removal();
DROP TRIGGER IF EXISTS portfolio_status_no_truncation ON public.portfolio_status_updates;
CREATE TRIGGER portfolio_status_no_truncation BEFORE TRUNCATE ON public.portfolio_status_updates FOR EACH STATEMENT EXECUTE FUNCTION public.portfolio_status_block_removal();

-- A portfolio is written by a dashboard editor (a System Admin, or a delegation covering dashboard edit) — the same test the
-- API applies, so a bug there cannot widen anyone's rights. The owner of a portfolio (or of a row) must be an active user.
CREATE OR REPLACE FUNCTION public.portfolio_require_edit() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('dashboard', 'edit'::"PermissionAction") THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a dashboard editor writes portfolios.'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_check_owner(p_owner uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_owner AND status = 'active') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/owner_id', 'unknown_user', 'The owner is not an active user.'))));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_create(p_name text, p_description text, p_owner uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); pid uuid; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.portfolio_require_edit();
  IF p_name IS NULL OR length(btrim(p_name)) < 1 OR length(btrim(p_name)) > 200 THEN errs := errs || jsonb_build_array(public.reg_err_item('/name', 'required', 'A name of 1 to 200 characters.')); END IF;
  IF p_description IS NOT NULL AND length(p_description) > 2000 THEN errs := errs || jsonb_build_array(public.reg_err_item('/description', 'invalid', 'At most 2000 characters.')); END IF;
  IF p_owner IS NULL THEN errs := errs || jsonb_build_array(public.reg_err_item('/owner_id', 'required', 'An owner is required.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM public.portfolio_check_owner(p_owner);
  INSERT INTO public.portfolios (name, description, owner_id, created_by)
  VALUES (btrim(p_name), nullif(btrim(p_description), ''), p_owner, actor) RETURNING id INTO pid;
  PERFORM public.log_audit_write('portfolio_create', 'portfolio', pid::text, NULL, jsonb_build_object('name', btrim(p_name), 'owner_id', p_owner::text), NULL);
  RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_update(p_id uuid, p_name text, p_description text, p_owner uuid, p_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.portfolios%ROWTYPE; errs jsonb := '[]'::jsonb; before jsonb;
BEGIN
  PERFORM public.portfolio_require_edit();
  SELECT * INTO p FROM public.portfolios WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> p.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_name IS NULL OR length(btrim(p_name)) < 1 OR length(btrim(p_name)) > 200 THEN errs := errs || jsonb_build_array(public.reg_err_item('/name', 'required', 'A name of 1 to 200 characters.')); END IF;
  IF p_description IS NOT NULL AND length(p_description) > 2000 THEN errs := errs || jsonb_build_array(public.reg_err_item('/description', 'invalid', 'At most 2000 characters.')); END IF;
  IF p_owner IS NULL THEN errs := errs || jsonb_build_array(public.reg_err_item('/owner_id', 'required', 'An owner is required.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM public.portfolio_check_owner(p_owner);
  before := jsonb_build_object('name', p.name, 'description', p.description, 'owner_id', p.owner_id::text);
  UPDATE public.portfolios SET name = btrim(p_name), description = nullif(btrim(p_description), ''), owner_id = p_owner, version = version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('portfolio_update', 'portfolio', p_id::text, before, jsonb_build_object('name', btrim(p_name), 'description', nullif(btrim(p_description), ''), 'owner_id', p_owner::text), NULL);
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.portfolios%ROWTYPE;
BEGIN
  PERFORM public.portfolio_require_edit();
  SELECT * INTO p FROM public.portfolios WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.portfolios WHERE id = p_id;
  PERFORM public.log_audit_write('portfolio_delete', 'portfolio', p_id::text, jsonb_build_object('name', p.name, 'owner_id', p.owner_id::text), NULL, NULL);
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_add_site(p_id uuid, p_site uuid, p_priority text, p_owner uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  PERFORM public.portfolio_require_edit();
  IF NOT EXISTS (SELECT 1 FROM public.portfolios WHERE id = p_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  IF p_priority IS NOT NULL AND p_priority NOT IN ('low', 'medium', 'high', 'critical') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/priority', 'invalid', 'low, medium, high or critical.'))));
  END IF;
  PERFORM public.portfolio_check_owner(p_owner);
  IF EXISTS (SELECT 1 FROM public.portfolio_sites WHERE portfolio_id = p_id AND site_id = p_site) THEN RETURN; END IF; -- already a member: idempotent, no audit row
  INSERT INTO public.portfolio_sites (portfolio_id, site_id, priority, owner_id, added_by)
  VALUES (p_id, p_site, coalesce(p_priority, 'medium'), p_owner, actor);
  PERFORM public.log_audit_write('portfolio_site_add', 'portfolio', p_id::text, NULL, jsonb_build_object('site_id', p_site::text, 'priority', coalesce(p_priority, 'medium')), NULL);
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_set_site(p_id uuid, p_site uuid, p_priority text, p_owner uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m public.portfolio_sites%ROWTYPE;
BEGIN
  PERFORM public.portfolio_require_edit();
  SELECT * INTO m FROM public.portfolio_sites WHERE portfolio_id = p_id AND site_id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_priority IS NOT NULL AND p_priority NOT IN ('low', 'medium', 'high', 'critical') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/priority', 'invalid', 'low, medium, high or critical.'))));
  END IF;
  PERFORM public.portfolio_check_owner(p_owner);
  UPDATE public.portfolio_sites SET priority = coalesce(p_priority, priority), owner_id = p_owner WHERE portfolio_id = p_id AND site_id = p_site;
  PERFORM public.log_audit_write('portfolio_site_set', 'portfolio', p_id::text, jsonb_build_object('site_id', p_site::text, 'priority', m.priority), jsonb_build_object('site_id', p_site::text, 'priority', coalesce(p_priority, m.priority)), NULL);
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_remove_site(p_id uuid, p_site uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m public.portfolio_sites%ROWTYPE;
BEGIN
  PERFORM public.portfolio_require_edit();
  SELECT * INTO m FROM public.portfolio_sites WHERE portfolio_id = p_id AND site_id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.portfolio_sites WHERE portfolio_id = p_id AND site_id = p_site;
  PERFORM public.log_audit_write('portfolio_site_remove', 'portfolio', p_id::text, jsonb_build_object('site_id', p_site::text, 'priority', m.priority), NULL, NULL);
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_post_status(p_id uuid, p_health text, p_summary text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid uuid; errs jsonb := '[]'::jsonb; wk date;
BEGIN
  PERFORM public.portfolio_require_edit();
  IF NOT EXISTS (SELECT 1 FROM public.portfolios WHERE id = p_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_health IS NULL OR p_health NOT IN ('on_track', 'at_risk', 'off_track') THEN errs := errs || jsonb_build_array(public.reg_err_item('/health', 'invalid', 'on_track, at_risk or off_track.')); END IF;
  IF p_summary IS NULL OR length(btrim(p_summary)) < 1 OR length(btrim(p_summary)) > 4000 THEN errs := errs || jsonb_build_array(public.reg_err_item('/summary', 'required', 'A summary of 1 to 4000 characters.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  wk := public.cal_today() - extract(dow FROM public.cal_today())::int;
  INSERT INTO public.portfolio_status_updates (portfolio_id, week_start, health, summary, author_id)
  VALUES (p_id, wk, p_health, btrim(p_summary), actor) RETURNING id INTO sid;
  PERFORM public.log_audit_write('portfolio_status_post', 'portfolio', p_id::text, NULL, jsonb_build_object('health', p_health, 'summary', btrim(p_summary), 'week_start', wk::text), NULL);
  RETURN sid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['portfolio_require_edit()', 'portfolio_check_owner(uuid)', 'portfolio_create(text,text,uuid)',
    'portfolio_update(uuid,text,text,uuid,integer)', 'portfolio_delete(uuid)', 'portfolio_add_site(uuid,uuid,text,uuid)',
    'portfolio_set_site(uuid,uuid,text,uuid)', 'portfolio_remove_site(uuid,uuid)', 'portfolio_post_status(uuid,text,text)',
    'portfolio_status_block_removal()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.portfolio_create(text, text, uuid), public.portfolio_update(uuid, text, text, uuid, integer),
      public.portfolio_delete(uuid), public.portfolio_add_site(uuid, uuid, text, uuid), public.portfolio_set_site(uuid, uuid, text, uuid),
      public.portfolio_remove_site(uuid, uuid), public.portfolio_post_status(uuid, text, text) TO pmis_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.portfolios, public.portfolio_sites, public.portfolio_status_updates TO pmis_definer;
  GRANT SELECT ON public.users, public.sites TO pmis_definer;
  GRANT INSERT ON public.audit_log TO pmis_definer;
  GRANT USAGE ON SEQUENCE audit_log_id_seq TO pmis_definer;
END $$;

-- The screen in the side menu (My Work > Portfolios): its key in the catalogue that validates a saved menu layout (0081).
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('portfolios', 'work', 4253, '4253')
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152): portfolios, their site lists and their weekly status updates are leadership reporting data tied to users, so a reset keeps them (KEEP, next to
-- me_admin_requests; a portfolio_sites row still goes with its site by the cascade). data_reset_plan() is patched in place (0361 pattern), never redefined, once.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''portfolios''' IN def) = 0 THEN
    IF position('''me_admin_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: me_admin_requests was not found'; END IF;
    def := replace(def, '''me_admin_requests''', '''me_admin_requests'', ''portfolios'', ''portfolio_sites'', ''portfolio_status_updates''');
    EXECUTE def;
  END IF;
END $$;

-- The tables are written only through the portfolio_* doors (owner pmis_definer): the app role keeps row-scoped reads and loses direct writes.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.portfolios, public.portfolio_sites, public.portfolio_status_updates FROM sham_app, pmis_app;

GRANT SELECT, UPDATE ON public.portfolios, public.portfolio_sites, public.portfolio_status_updates TO pmis_reset_owner;

