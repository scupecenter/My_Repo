-- 9343_portfolios_unify (contract 0.15.9343): P-03, the portfolio layer that unifies projects and portfolios.
-- One portfolio model (P0 point 1): pmo_portfolios (#3913, migration 9643) is the survivor.
-- project_portfolios / project_portfolio_projects are a consumer/adapter only: before 9643
-- they are the storage this migration creates, and 9643 adopts their rows into the survivor
-- and replaces them with views over it; if 9643 already ran, this migration creates no
-- parallel table and its doors write the survivor directly. The FT-02 portfolios table of
-- #3096 is an operational site grouping, never a project portfolio.
-- Mirror: db/sql/9343_portfolios_unify.sql (kept byte-identical).
--
-- Stacks on #2488 (migration 2640, the projects table and the per-project portfolio_rollup; migration 7226, membership):
--   1. The table `project_portfolios`: a portfolio groups projects. One project belongs to one portfolio, so the rollup of a portfolio
--      is unambiguous; a project with no row in `project_portfolio_projects` is unassigned and rolls up under `unassigned`.
--   2. The table `project_portfolio_projects`: portfolio_id x project_id, UNIQUE on project_id.
--   3. One seeded portfolio `ALL` that takes every existing project, so the rollup shows real figures from day one.
--   4. portfolios_rollup(ref) / portfolios_rollup_run(ref, scope): the same weighted figures portfolio_rollup (2640) computes
--      per project, rolled one layer up per portfolio. The project figures are reused verbatim, never recomputed, so the
--      dashboard, the project rollup and the portfolio rollup can never disagree: a portfolio's progress is the site-weighted
--      mean of its projects' progress, its planned figure the site-weighted mean of their planned figures, its SPI the ratio
--      of the two. The aggregation is repeated nowhere else; the grid (#3096) reads this one rollup.
--   5. admin_create_portfolio / admin_assign_project_portfolio: the management doors (admin.settings edit, reason, audited
--      `portfolio_create` / `portfolio_assign`).
-- Row-level security mirrors 2640: on and forced on both tables; every row stays readable by every role, writes are the
-- migration role only (`rls_seed_write`). The admin doors run as pmis_definer (BYPASSRLS), so they are unaffected.
-- The screen and the hub tile stay hidden until an admin turns the setting `dashboard.portfolio` on; nothing changes on deploy.

CREATE TABLE IF NOT EXISTS project_portfolios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_ar text,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS project_portfolio_projects (
  portfolio_id uuid NOT NULL REFERENCES project_portfolios (id) ON DELETE CASCADE ON UPDATE CASCADE,
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY (portfolio_id, project_id),
  UNIQUE (project_id)
);

DO $$
BEGIN
  -- only seed the parallel storage while it is still a table (pre-9643); once the
  -- survivor adapter view exists, the survivor seed and membership are authoritative
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.project_portfolios'::regclass AND c.relkind = 'r') THEN
    INSERT INTO project_portfolios (code, name_en, name_ar) VALUES ('ALL', 'All projects', 'كل المشاريع') ON CONFLICT (code) DO NOTHING;
    INSERT INTO project_portfolio_projects (portfolio_id, project_id)
    SELECT (SELECT id FROM project_portfolios WHERE code = 'ALL'), id FROM projects
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- Row-level security (mirrors 2640): on and forced; read stays open to every role, writes only by the migration role.
-- Skipped once the names are adapter views over pmo_portfolios (9643): views carry no RLS,
-- the survivor tables are closed and reached through the definer doors.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.project_portfolios'::regclass AND c.relkind = 'r') THEN
    EXECUTE 'ALTER TABLE project_portfolios ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE project_portfolios FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS portfolios_read ON project_portfolios';
    EXECUTE 'CREATE POLICY portfolios_read ON project_portfolios FOR SELECT USING (true)';
    EXECUTE 'DROP POLICY IF EXISTS rls_seed_write ON project_portfolios';
    EXECUTE 'CREATE POLICY rls_seed_write ON project_portfolios FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())';
    EXECUTE 'ALTER TABLE project_portfolio_projects ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE project_portfolio_projects FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS portfolio_projects_read ON project_portfolio_projects';
    EXECUTE 'CREATE POLICY portfolio_projects_read ON project_portfolio_projects FOR SELECT USING (true)';
    EXECUTE 'DROP POLICY IF EXISTS rls_seed_write ON project_portfolio_projects';
    EXECUTE 'CREATE POLICY rls_seed_write ON project_portfolio_projects FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())';
  END IF;
END $$;

-- data reset (0152): the project portfolios are configuration (KEEP). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text; n integer; a text := '''projects''';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.project_portfolios'::regclass AND c.relkind = 'r') THEN
    RETURN; -- adapter view: the survivor tables carry the reset rules
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''project_portfolios''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, a, ''))) / length(a);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: the projects keep anchor matched % times, expected exactly 1', n; END IF;
    def := replace(def, '''projects''', '''projects'', ''project_portfolios'', ''project_portfolio_projects''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner')
     AND EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.project_portfolios'::regclass AND c.relkind = 'r') THEN
    GRANT SELECT, UPDATE ON public.project_portfolios TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.project_portfolio_projects TO pmis_reset_owner;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON project_portfolios TO pmis_app;
    GRANT SELECT ON project_portfolio_projects TO pmis_app;
  END IF;
END $$;

-- The rollup one layer up. p_ref: the reference date (default today). The project rows come from portfolio_rollup (2640)
-- verbatim, so the math is done once; the portfolio figures are the site-weighted means of the project figures. Unassigned
-- projects (no project_portfolio_projects row, plus the null project of sites not yet assigned) roll up under `unassigned`.
CREATE OR REPLACE FUNCTION portfolios_rollup(p_ref date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref, current_date); pr jsonb; out_ jsonb;
BEGIN
  pr := public.portfolio_rollup(p_ref);
  WITH pj AS (
    SELECT (x -> 'project' ->> 'id')::uuid AS pid, (x ->> 'sites')::int AS sites,
           (x ->> 'progress_pct')::numeric AS progress, (x ->> 'planned_pct')::numeric AS planned,
           x AS row
    FROM jsonb_array_elements(pr -> 'projects') x
  ),
  pf AS (
    SELECT pf.id, pf.code, pf.name_en, pf.name_ar,
           sum(pj.sites) AS sites,
           CASE WHEN sum(pj.sites) FILTER (WHERE pj.progress IS NOT NULL) > 0
             THEN sum(pj.progress * pj.sites) FILTER (WHERE pj.progress IS NOT NULL)
                  / sum(pj.sites) FILTER (WHERE pj.progress IS NOT NULL) END AS progress,
           CASE WHEN sum(pj.sites) FILTER (WHERE pj.planned IS NOT NULL) > 0
             THEN sum(pj.planned * pj.sites) FILTER (WHERE pj.planned IS NOT NULL)
                  / sum(pj.sites) FILTER (WHERE pj.planned IS NOT NULL) END AS planned
    FROM public.project_portfolios pf
    JOIN public.project_portfolio_projects pp ON pp.portfolio_id = pf.id
    JOIN pj ON pj.pid = pp.project_id
    WHERE pf.is_active
    GROUP BY pf.id, pf.code, pf.name_en, pf.name_ar
  ),
  un AS (
    SELECT sum(pj.sites) AS sites,
           CASE WHEN sum(pj.sites) FILTER (WHERE pj.progress IS NOT NULL) > 0
             THEN sum(pj.progress * pj.sites) FILTER (WHERE pj.progress IS NOT NULL)
                  / sum(pj.sites) FILTER (WHERE pj.progress IS NOT NULL) END AS progress,
           CASE WHEN sum(pj.sites) FILTER (WHERE pj.planned IS NOT NULL) > 0
             THEN sum(pj.planned * pj.sites) FILTER (WHERE pj.planned IS NOT NULL)
                  / sum(pj.sites) FILTER (WHERE pj.planned IS NOT NULL) END AS planned
    FROM pj
    WHERE pj.pid IS NULL OR NOT EXISTS (SELECT 1 FROM public.project_portfolio_projects pp WHERE pp.project_id = pj.pid)
  )
  SELECT jsonb_build_object(
    'ref_date', pr -> 'ref_date',
    'weight_set_id', pr -> 'weight_set_id',
    'portfolios', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'portfolio', jsonb_build_object('id', pf.id, 'code', pf.code, 'name_en', pf.name_en, 'name_ar', pf.name_ar),
        'sites', pf.sites,
        'progress_pct', round(pf.progress, 3),
        'planned_pct', round(pf.planned, 3),
        'spi', CASE WHEN pf.planned > 0 THEN round(pf.progress / pf.planned, 3) END,
        'projects', coalesce((SELECT jsonb_agg(pj.row ORDER BY pj.row -> 'project' ->> 'code' NULLS LAST)
                              FROM pj JOIN public.project_portfolio_projects pp ON pp.project_id = pj.pid
                              WHERE pp.portfolio_id = pf.id), '[]'::jsonb),
        'best_project', (SELECT jsonb_build_object('code', pj.row -> 'project' ->> 'code', 'progress_pct', round(pj.progress, 3))
                        FROM pj JOIN public.project_portfolio_projects pp ON pp.project_id = pj.pid
                        WHERE pp.portfolio_id = pf.id AND pj.progress IS NOT NULL
                        ORDER BY pj.progress DESC, pj.row -> 'project' ->> 'code' LIMIT 1),
        'worst_project', (SELECT jsonb_build_object('code', pj.row -> 'project' ->> 'code', 'progress_pct', round(pj.progress, 3))
                         FROM pj JOIN public.project_portfolio_projects pp ON pp.project_id = pj.pid
                         WHERE pp.portfolio_id = pf.id AND pj.progress IS NOT NULL
                         ORDER BY pj.progress ASC, pj.row -> 'project' ->> 'code' LIMIT 1)
      ) ORDER BY pf.code) FROM pf), '[]'::jsonb),
    'unassigned', CASE WHEN (SELECT count(*) FROM pj WHERE pj.pid IS NULL OR NOT EXISTS (SELECT 1 FROM public.project_portfolio_projects pp WHERE pp.project_id = pj.pid)) = 0
      THEN NULL
      ELSE (SELECT jsonb_build_object(
        'sites', un.sites,
        'progress_pct', round(un.progress, 3),
        'planned_pct', round(un.planned, 3),
        'spi', CASE WHEN un.planned > 0 THEN round(un.progress / un.planned, 3) END,
        'projects', coalesce((SELECT jsonb_agg(pj.row ORDER BY pj.row -> 'project' ->> 'code' NULLS LAST)
                              FROM pj WHERE pj.pid IS NULL OR NOT EXISTS (SELECT 1 FROM public.project_portfolio_projects pp WHERE pp.project_id = pj.pid)), '[]'::jsonb)
      ) FROM un) END
  ) INTO out_;
  RETURN out_;
END
$$;

-- The rollup's runnable door for the API (pmis_app): builds the dashboard temp tables for the caller's regions, then rolls up.
-- portfolios_rollup stays STABLE for definer-side callers that already built the facts; this wrapper is VOLATILE because the builders are.
CREATE OR REPLACE FUNCTION portfolios_rollup_run(p_ref date DEFAULT NULL, p_scope integer[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE scope_ integer[];
BEGIN
  -- P-L22: the region scope comes from the caller's own rights (module portfolio, view), never from the argument; p_scope is kept for the signature only and ignored.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'portfolio: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  scope_ := public.wf_actor_regions('portfolio', 'view');
  IF scope_ IS NOT NULL AND cardinality(scope_) = 0 THEN RAISE EXCEPTION 'portfolio: you cannot view the portfolios' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.dash_build_cal();
  PERFORM public.dash_build_facts(coalesce(p_ref, current_date), scope_, NULL, NULL, NULL);
  RETURN public.portfolios_rollup(p_ref);
END
$$;

-- Guarded write: make a portfolio (admin.settings edit for all regions, reason, audited `portfolio_create`).
CREATE OR REPLACE FUNCTION admin_create_portfolio(p_code text, p_name_en text, p_name_ar text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE code_ text := btrim(coalesce(p_code, '')); name_en_ text := btrim(coalesce(p_name_en, ''));
        after jsonb; id_ uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF length(code_) < 2 OR length(code_) > 32 OR code_ !~ '^[A-Za-z0-9][A-Za-z0-9 _-]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'invalid', 'code is 2 to 32 characters, letters, digits, spaces, - and _.')));
  END IF;
  IF name_en_ = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name_en', 'required', 'name_en is required.')));
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    INSERT INTO public.pmo_portfolios (code, name_en, name_ar, created_by) VALUES (code_, name_en_, nullif(btrim(coalesce(p_name_ar, '')), ''), public.app_actor()) ON CONFLICT (code) DO NOTHING RETURNING id INTO id_;
  ELSE
    INSERT INTO public.project_portfolios (code, name_en, name_ar) VALUES (code_, name_en_, nullif(btrim(coalesce(p_name_ar, '')), '')) ON CONFLICT (code) DO NOTHING RETURNING id INTO id_;
  END IF;
  IF id_ IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'conflict', 'a portfolio with this code already exists.')));
  END IF;
  after := jsonb_build_object('id', id_, 'code', code_, 'name_en', name_en_, 'name_ar', nullif(btrim(coalesce(p_name_ar, '')), ''));
  PERFORM public.log_audit_write('portfolio_create', 'portfolio', code_, NULL, after, btrim(p_reason));
  RETURN after;
END
$$;

-- Guarded write: put a project in a portfolio, or take it out (p_portfolio_code NULL). Admin.settings edit, reason, audited `portfolio_assign`.
CREATE OR REPLACE FUNCTION admin_assign_project_portfolio(p_project_id uuid, p_portfolio_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE code_ text := nullif(btrim(coalesce(p_portfolio_code, '')), ''); before jsonb; after jsonb; pf_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project_id', 'not_found', 'no project with this id.')));
  END IF;
  IF code_ IS NOT NULL THEN
    -- reads the adapter view or the pre-9643 table: the same name, the survivor behind it
    SELECT id INTO pf_id FROM public.project_portfolios WHERE code = code_;
    IF pf_id IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/portfolio_code', 'not_found', 'no portfolio with this code.')));
    END IF;
  END IF;
  SELECT jsonb_build_object('portfolio_code', pf2.code) INTO before FROM public.project_portfolio_projects pp JOIN public.project_portfolios pf2 ON pf2.id = pp.portfolio_id WHERE pp.project_id = p_project_id;
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
    DELETE FROM public.pmo_portfolio_projects WHERE project_id = p_project_id;
    IF pf_id IS NOT NULL THEN
      INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by) VALUES (pf_id, p_project_id, public.app_actor());
    END IF;
  ELSE
    DELETE FROM public.project_portfolio_projects WHERE project_id = p_project_id;
    IF pf_id IS NOT NULL THEN
      INSERT INTO public.project_portfolio_projects (portfolio_id, project_id) VALUES (pf_id, p_project_id);
    END IF;
  END IF;
  after := jsonb_build_object('portfolio_code', code_);
  PERFORM public.log_audit_write('portfolio_assign', 'project', p_project_id::text, coalesce(before, jsonb_build_object('portfolio_code', NULL)), after, btrim(p_reason));
  RETURN jsonb_build_object('project_id', p_project_id, 'portfolio_code', code_);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['portfolios_rollup(date)', 'portfolios_rollup_run(date,integer[])', 'admin_create_portfolio(text,text,text,text)', 'admin_assign_project_portfolio(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['portfolios_rollup(date)', 'portfolios_rollup_run(date,integer[])', 'admin_create_portfolio(text,text,text,text)', 'admin_assign_project_portfolio(uuid,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
