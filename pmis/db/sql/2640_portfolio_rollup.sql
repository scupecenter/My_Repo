-- 2640_portfolio_rollup (contract 0.15.2003): N-133, the portfolio rollup foundation.
-- Mirror: db/sql/2640_portfolio_rollup.sql (kept byte-identical).
--
-- One portfolio layer above the project:
--   1. The table `projects`: the carrier of the project as an access scope. Row-level security is on and forced; for now every
--      row is readable by every role (policy `projects_read`, same answers as before), writes are the migration role only
--      (`rls_seed_write`). Membership and scope are not added here. Rows are managed by migration for now.
--   2. A nullable `sites.project_id` (ON DELETE RESTRICT: a project with sites cannot be dropped by mistake).
--   3. One seeded project `program` that takes every existing site, so the rollup shows real figures from day one.
--   4. portfolio_json() / admin_save_portfolio(value, reason, version): the on/off switch `dashboard.portfolio`, read and
--      guarded write in the shape of progress_rag_json / admin_save_progress_rag (0573), audited as `portfolio_update`.
--   5. portfolio_rollup(ref): per project and per project x region the same weighted figures the dashboard's
--      dash_ps_rows (058) computes, over the same temp tables built by dash_build_items, for the sites of the caller's
--      dashboard scope, plus site counts and the best and worst site of each project. dash_ps_rows itself stays
--      byte-stable for the dashboard; the grouping differs, so the aggregation is repeated here with the same math.
-- The screen and the hub tile stay hidden until an admin turns the setting on; nothing changes on deploy.

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_ar text,
  is_active boolean NOT NULL DEFAULT true
);

ALTER TABLE sites ADD COLUMN IF NOT EXISTS project_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_project_id_fkey') THEN
    ALTER TABLE sites ADD CONSTRAINT sites_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS sites_project_id_idx ON sites (project_id);

INSERT INTO projects (code, name_en, name_ar) VALUES ('program', 'Program', 'البرنامج') ON CONFLICT (code) DO NOTHING;
-- sites has forced row-level security; this runs as the migration role, which sees every region.
SELECT set_config('app.region_ids', '*', true);
UPDATE sites s SET project_id = p.id FROM projects p WHERE p.code = 'program' AND s.project_id IS NULL;

-- Row-level security (the project becomes an access scope): on and forced, read stays open to every role, writes only by the migration role.
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS projects_read ON projects;
CREATE POLICY projects_read ON projects FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON projects;
CREATE POLICY rls_seed_write ON projects FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- data reset (0152): the projects are configuration (KEEP). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''projects''' IN def) = 0 THEN
    IF position('''link_triggers''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''link_triggers''', '''link_triggers'', ''projects''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.projects TO pmis_reset_owner;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON projects TO pmis_app;
  END IF;
END $$;

-- The on/off switch. Read shape mirrors progress_rag_json (0573): value, version (seconds of the last change, 0 when never
-- saved), updated_at and updated_by.
CREATE OR REPLACE FUNCTION portfolio_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.portfolio';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

-- Guarded write: admin.settings edit for all regions, reason, If-Match, one audit row `portfolio_update` with before and after.
CREATE OR REPLACE FUNCTION admin_save_portfolio(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.portfolio', '{}'::jsonb, 'N-133: the portfolio rollup screen and its dashboard hub tile. Shown only when enabled.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.portfolio' FOR UPDATE;
  cur := public.portfolio_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'enabled (true or false) is required.')));
  END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('enabled', (p_value ->> 'enabled')::boolean), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'dashboard.portfolio';
  after := public.portfolio_json();
  PERFORM public.log_audit_write('portfolio_update', 'setting', 'dashboard.portfolio', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

-- The rollup. p_ref: the reference date (default today). Scope: the sites dash_build_items selects for the caller's dashboard
-- regions and permissions, cancelled sites left out (as in dash_ps_rows). Grouping: project (sites.project_id; '' = not yet
-- assigned), then project x region, then project x site for the best and worst performers. The two-level weighting (item
-- weights inside the activity, activity weights across activities) is the math of dash_ps_rows (058), repeated here because
-- dash_ps_rows groups only by region, site or all and stays byte-stable for the dashboard. Central items are left out, as in
-- the dashboard's region and site rows (they count only project-wide).
CREATE OR REPLACE FUNCTION portfolio_rollup(p_ref date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref, current_date); ws uuid; out_ jsonb;
BEGIN
  ws := public.weight_set_in_force('project_status', ref);
  PERFORM public.dash_build_items(ref, ws, false);
  WITH s0 AS (
    SELECT ds.id AS site_id, s.site_code, s.region_id, s.project_id
    FROM _dsite ds JOIN public.sites s ON s.id = ds.id
    WHERE NOT ds.cancelled
      -- a project's figures reach only its members and System Admins (project_members, as the projects read policy); sites of no project stay in
      AND (s.project_id IS NULL OR public.app_actor_is_system_admin()
           OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = s.project_id AND m.user_id = public.app_actor()))
  ),
  ic AS (
    SELECT coalesce(s0.project_id::text, '') AS proj, s0.region_id, s0.site_code, c.act, c.item,
           sum(c.done) AS done, sum(c.applic) AS applic, sum(c.planned) AS planned, sum(c.plan_known) AS plan_known
    FROM _dic c JOIN s0 ON s0.site_id = c.site_id
    GROUP BY 1, 2, 3, 4, 5
  ),
  it AS (
    SELECT ic.proj, ic.region_id, ic.site_code, ic.act, w.iw, w.aw,
           least(1, ic.done::numeric / ic.applic) AS pct,
           CASE WHEN ic.plan_known = ic.applic THEN least(1, ic.planned::numeric / ic.applic) END AS ppct
    FROM ic JOIN _dwi w ON w.item = ic.item
    WHERE ic.applic > 0 AND w.iw > 0 AND NOT w.central
  ),
  act AS (
    SELECT proj, region_id, site_code, act, max(aw) AS aw, sum(iw) AS sw,
           sum(iw * pct) / sum(iw) AS apct,
           CASE WHEN count(*) FILTER (WHERE ppct IS NULL) = 0 THEN sum(iw * ppct) / sum(iw) END AS pplan
    FROM it GROUP BY 1, 2, 3, 4
  ),
  cp AS (SELECT coalesce(project_id::text, '') AS proj, count(*) AS sites FROM s0 GROUP BY 1),
  cr AS (SELECT coalesce(project_id::text, '') AS proj, region_id, count(*) AS sites FROM s0 GROUP BY 1, 2),
  ap AS (
    SELECT proj, sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL) = 0 THEN sum(aw * pplan) / sum(aw) END AS planned
    FROM act GROUP BY proj
  ),
  ar AS (
    SELECT proj, region_id, sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL) = 0 THEN sum(aw * pplan) / sum(aw) END AS planned
    FROM act GROUP BY proj, region_id
  ),
  tp AS (SELECT cp.proj, cp.sites, ap.actual, ap.planned FROM cp LEFT JOIN ap ON ap.proj = cp.proj),
  tr AS (SELECT cr.proj, cr.region_id, cr.sites, ar.actual, ar.planned FROM cr LEFT JOIN ar ON ar.proj = cr.proj AND ar.region_id = cr.region_id),
  ts AS (
    SELECT proj, site_code, sum(aw * apct) / sum(aw) AS actual
    FROM act GROUP BY proj, site_code
  ),
  bw AS (
    SELECT DISTINCT ON (proj, kind) proj, kind, site_code, actual
    FROM (SELECT proj, site_code, actual, 'best' AS kind FROM ts
          UNION ALL SELECT proj, site_code, actual, 'worst' AS kind FROM ts) x
    ORDER BY proj, kind, CASE WHEN kind = 'best' THEN -actual ELSE actual END, site_code
  )
  SELECT jsonb_build_object('ref_date', ref, 'weight_set_id', ws, 'projects', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'project', CASE WHEN tp.proj = '' THEN NULL ELSE jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar) END,
      'sites', tp.sites,
      'progress_pct', round(tp.actual * 100, 3),
      'planned_pct', round(tp.planned * 100, 3),
      'spi', CASE WHEN tp.planned > 0 THEN round(tp.actual / tp.planned, 3) END,
      'regions', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'region_id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
                 'sites', tr.sites,
                 'progress_pct', round(tr.actual * 100, 3),
                 'planned_pct', round(tr.planned * 100, 3),
                 'spi', CASE WHEN tr.planned > 0 THEN round(tr.actual / tr.planned, 3) END
               ) ORDER BY r.id) FROM tr JOIN public.regions r ON r.id = tr.region_id WHERE tr.proj = tp.proj), '[]'::jsonb),
      'best_site', (SELECT jsonb_build_object('site_code', b.site_code, 'progress_pct', round(b.actual * 100, 3)) FROM bw b WHERE b.proj = tp.proj AND b.kind = 'best'),
      'worst_site', (SELECT jsonb_build_object('site_code', w2.site_code, 'progress_pct', round(w2.actual * 100, 3)) FROM bw w2 WHERE w2.proj = tp.proj AND w2.kind = 'worst')
    ) ORDER BY p.code NULLS LAST) FROM tp LEFT JOIN public.projects p ON p.id::text = tp.proj
  ), '[]'::jsonb)) INTO out_;
  RETURN out_;
END
$$;

-- The rollup's runnable door for the API (pmis_app): builds the dashboard temp tables for the caller's regions, then rolls up.
-- portfolio_rollup stays STABLE for definer-side callers that already built the facts; this wrapper is VOLATILE because the builders are.
CREATE OR REPLACE FUNCTION portfolio_rollup_run(p_ref date DEFAULT NULL, p_scope integer[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE scope_ integer[];
BEGIN
  -- The region scope comes from the caller's own rights (module dashboard, view), never from the argument; p_scope is kept for the signature only and ignored (NULL = every region would otherwise be one call away for pmis_app).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'portfolio: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  scope_ := public.wf_actor_regions('dashboard', 'view');
  IF scope_ IS NOT NULL AND cardinality(scope_) = 0 THEN RAISE EXCEPTION 'portfolio: you cannot view the dashboard' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.dash_build_cal();
  PERFORM public.dash_build_facts(coalesce(p_ref, current_date), scope_, NULL, NULL, NULL);
  RETURN public.portfolio_rollup(p_ref);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['portfolio_json()', 'admin_save_portfolio(jsonb,text,integer)', 'portfolio_rollup(date)', 'portfolio_rollup_run(date,integer[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['portfolio_json()', 'admin_save_portfolio(jsonb,text,integer)', 'portfolio_rollup(date)', 'portfolio_rollup_run(date,integer[])'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  -- The definer owner reads the rollup inputs and writes the switch setting.
  GRANT SELECT ON public.projects, public.project_members, public.sites, public.regions TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.projects, public.project_members, public.sites, public.regions TO sham_definer;
    GRANT SELECT, INSERT, UPDATE ON public.settings TO sham_definer;
  END IF;
END $$;
