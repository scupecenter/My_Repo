-- 10101_report_drill_layouts: drill-down resolution and per-user report layouts (R1-4; items #828, #842; Path B).
-- Mirror: db/sql/10101_report_drill_layouts.sql (kept identical to prisma/migrations/10101_report_drill_layouts/migration.sql).
--
-- WHAT. Two things, both on the existing export engine (no parallel reports module):
--   * Drill-down (m-27, P1-8): `report_drill_resolve(kind, id)` resolves a report row target to {kind, id, path, title,
--     summary, trail} and re-checks the caller's grants on open — the module view grant (`app_has_permission`) and the
--     region (`wf_actor_regions`, NULL means every region). A target the caller may no longer read is refused
--     (`action_forbidden`), never leaked. Kinds: a register key (a current register record), `site` (a site), `portfolio`,
--     `programme`, `project` (the PMO hierarchy, only when their tables have landed), `risk` (a risk record: the `risks`
--     register when it exists, else `pmo_risks`), `cost` (a cost item: the `cost_items` register when it exists, else
--     `pmo_cost_items`). A kind whose backing content has not landed answers not_found with the dependency named, never a
--     made-up row. The trail is the live ancestry: register -> record, site -> project -> portfolio, project -> portfolio.
--   * Layouts (m-33..m-36): `report_layouts` (one row per user and report key) with `report_layout_get` /
--     `report_layout_save` / `report_layout_delete`. A layout is {columns: [{code, width}], print_columns: [...] | null}:
--     the column order is the array order (no drag-and-drop; the panel orders with buttons), widths are 40..600, and
--     `print_columns` is the separate print/A4 layout (null means print like the screen). The report key is the R1-2 key
--     (`view:<screen>:<id>`, `src_<register>`, `pack:<name>`, `pmo_<family>`). Layouts are per-user view state, like
--     saved views: KEEP in the data reset.
-- The layout is read by the report builder when a saved view opens and by the export/print renderers; the panel that
-- edits it is the web ReportLayoutPanel.

CREATE TABLE public.report_layouts (
  user_id uuid NOT NULL REFERENCES public.users(id),
  report_key text NOT NULL,
  layout jsonb NOT NULL DEFAULT '{}'::jsonb,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, report_key)
);

ALTER TABLE public.report_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_layouts FORCE ROW LEVEL SECURITY;
CREATE POLICY report_layouts_definer ON public.report_layouts TO pmis_definer USING (true) WITH CHECK (true);

-- Internal helpers (definer only, no grant to the application role): existence and label of a PMO row.
CREATE OR REPLACE FUNCTION report_drill_exists(p_table text, p_id text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v boolean;
BEGIN
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id::text = $1)', p_table) INTO v USING p_id;
  RETURN coalesce(v, false);
END $$;

-- The label of a PMO row: the first of (name, name_en, title, code) that the table has.
CREATE OR REPLACE FUNCTION report_drill_label(p_table text, p_id text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE col text; v text;
BEGIN
  SELECT c.column_name INTO col FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = p_table
      AND c.column_name IN ('name', 'name_en', 'title', 'code')
    ORDER BY array_position(ARRAY['name', 'name_en', 'title', 'code'], c.column_name) LIMIT 1;
  IF col IS NULL THEN RETURN p_id; END IF;
  EXECUTE format('SELECT %I::text FROM public.%I WHERE id::text = $1', col, p_table) INTO v USING p_id;
  RETURN coalesce(v, p_id);
END $$;

-- One trail step: {label, path} when the row exists, else nothing.
CREATE OR REPLACE FUNCTION report_drill_step(p_label text, p_path text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('label', p_label, 'path', p_path);
$$;


-- PLAN14-07 project authority for drill-down: a project title/link is sent only to a System
-- Admin, a member of that project (project_members), or a member of its portfolio
-- (pmo_can_view_project / pmo_portfolio_members, 9643). Optional tables are probed with
-- to_regclass because this migration replays before 9643 in lexical order; a missing
-- membership table never widens access (fail closed, admin excepted).
CREATE OR REPLACE FUNCTION report_drill_can_view_project(p_user uuid, p_project text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v boolean := false;
BEGIN
  IF p_project IS NULL OR btrim(p_project) = '' THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  IF to_regclass('public.project_members') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id::text = $1 AND pm.user_id = $2)'
      INTO v USING p_project, p_user;
    IF v THEN RETURN true; END IF;
  END IF;
  IF to_regprocedure('public.pmo_can_view_project(uuid,uuid)') IS NOT NULL
     AND p_project ~ '^[0-9a-fA-F-]{36}$' THEN
    EXECUTE 'SELECT public.pmo_can_view_project($1, $2::uuid)' INTO v USING p_user, p_project;
    IF coalesce(v, false) THEN RETURN true; END IF;
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION report_drill_can_view_portfolio(p_user uuid, p_portfolio text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v boolean := false;
BEGIN
  IF p_portfolio IS NULL OR btrim(p_portfolio) = '' THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  IF to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id::text = $1 AND m.user_id = $2)'
      INTO v USING p_portfolio, p_user;
    IF v THEN RETURN true; END IF;
  END IF;
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND to_regclass('public.project_members') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_portfolio_projects pp JOIN public.project_members pm ON pm.project_id = pp.project_id WHERE pp.portfolio_id::text = $1 AND pm.user_id = $2)'
      INTO v USING p_portfolio, p_user;
    IF v THEN RETURN true; END IF;
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION report_drill_can_view_programme(p_user uuid, p_programme text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v boolean := false; port text;
BEGIN
  IF p_programme IS NULL OR btrim(p_programme) = '' THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  IF to_regclass('public.pmo_programmes') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pmo_programmes' AND column_name = 'portfolio_id') THEN
    EXECUTE 'SELECT portfolio_id::text FROM public.pmo_programmes WHERE id::text = $1' INTO port USING p_programme;
    IF port IS NOT NULL AND public.report_drill_can_view_portfolio(p_user, port) THEN RETURN true; END IF;
  END IF;
  IF to_regclass('public.pmo_programme_projects') IS NOT NULL AND to_regclass('public.project_members') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_programme_projects pp JOIN public.project_members pm ON pm.project_id = pp.project_id WHERE pp.programme_id::text = $1 AND pm.user_id = $2)'
      INTO v USING p_programme, p_user;
    IF v THEN RETURN true; END IF;
  END IF;
  RETURN false;
END $$;

-- Scope of a fallback row (pmo_risks / pmo_cost_items): its project, else its portfolio,
-- else its region against the reports view regions; a row with no scope column value is
-- admin-only. Reports view alone never opens another project's risk or cost title.
CREATE OR REPLACE FUNCTION report_drill_row_scope_ok(p_user uuid, p_table text, p_id text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE col text; v text; regs int[];
BEGIN
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  FOREACH col IN ARRAY ARRAY['project_id', 'portfolio_id', 'region_id'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = p_table AND c.column_name = col) THEN
      EXECUTE format('SELECT %I::text FROM public.%I WHERE id::text = $1', col, p_table) INTO v USING p_id;
      IF v IS NOT NULL AND btrim(v) <> '' THEN
        IF col = 'project_id' THEN RETURN public.report_drill_can_view_project(p_user, v); END IF;
        IF col = 'portfolio_id' THEN RETURN public.report_drill_can_view_portfolio(p_user, v); END IF;
        regs := public.wf_actor_regions('reports', 'view'::"PermissionAction");
        RETURN regs IS NULL OR v::int = ANY(regs);
      END IF;
    END IF;
  END LOOP;
  RETURN false;
END $$;

-- Resolve a drill-down target, re-checking the caller's grants on open. Raises not_found / action_forbidden.
CREATE OR REPLACE FUNCTION report_drill_resolve(p_kind text, p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := public.app_actor(); mod text; regs int[]; rec record; nm text; nm_en text;
  proj text; port text; site_region int; trail jsonb := '[]'::jsonb; title text; summary text; path text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind IS NULL OR btrim(p_kind) = '' OR p_id IS NULL OR btrim(p_id) = '' THEN
    PERFORM public.wf_err('not_found');
  END IF;

  -- A register record: the register key is the kind.
  SELECT d.module_key, d.name_en INTO mod, nm_en FROM public.register_definitions d
    WHERE d.register_key = p_kind AND d.is_active;
  IF mod IS NOT NULL THEN
    IF NOT public.app_has_permission(me, mod, 'view'::"PermissionAction") THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    regs := public.wf_actor_regions(mod, 'view'::"PermissionAction");
    SELECT r.* INTO rec FROM public.register_records r
      WHERE r.register_key = p_kind AND r.is_current AND r.entity_id::text = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    -- PLAN14-07: a NULL region is not a pass. Only a global record, a region the caller
    -- holds, the record site's region, or membership of the record's project opens it.
    IF regs IS NOT NULL AND NOT coalesce(rec.is_global, false) THEN
      site_region := NULL; proj := nullif(rec.data ->> 'project_id', '');
      IF rec.site_id IS NOT NULL AND to_regclass('public.sites') IS NOT NULL THEN
        EXECUTE 'SELECT region_id, project_id::text FROM public.sites WHERE id = $1' INTO site_region, proj USING rec.site_id;
        proj := coalesce(proj, nullif(rec.data ->> 'project_id', ''));
      END IF;
      IF NOT ((rec.region_id IS NOT NULL AND rec.region_id = ANY(regs))
              OR (rec.region_id IS NULL AND site_region IS NOT NULL AND site_region = ANY(regs))
              OR (rec.region_id IS NULL AND proj IS NOT NULL AND public.report_drill_can_view_project(me, proj))) THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
      END IF;
    END IF;
    title := coalesce(rec.data ->> 'code', rec.data ->> 'name', p_id);
    summary := coalesce(rec.data ->> 'name', rec.data ->> 'code', '');
    path := '/registers/' || p_kind || '/records/' || rec.entity_id::text;
    trail := trail || public.report_drill_step(coalesce(nm_en, p_kind), '/registers/' || p_kind)
                 || public.report_drill_step(title, path);
    RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'path', path, 'title', title, 'summary', summary, 'trail', trail);
  END IF;

  -- A site.
  IF p_kind = 'site' THEN
    IF NOT public.app_has_permission(me, 'sites', 'view'::"PermissionAction") THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    regs := public.wf_actor_regions('sites', 'view'::"PermissionAction");
    SELECT s.* INTO rec FROM public.sites s WHERE s.id::text = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    site_region := NULL; proj := NULL;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'region_id') THEN
      EXECUTE 'SELECT region_id FROM public.sites WHERE id::text = $1' INTO site_region USING p_id;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN
      EXECUTE 'SELECT project_id::text FROM public.sites WHERE id::text = $1' INTO proj USING p_id;
    END IF;
    -- PLAN14-07: a NULL site region is not a pass either; project membership is the
    -- only other door, and the trail below never names a project/portfolio the
    -- caller may not view.
    IF regs IS NOT NULL AND NOT ((site_region IS NOT NULL AND site_region = ANY(regs))
        OR (site_region IS NULL AND proj IS NOT NULL AND public.report_drill_can_view_project(me, proj))) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    title := public.report_drill_label('sites', p_id);
    path := '/sites/' || p_id;
    -- site -> project -> portfolio, when those links have landed and the caller may
    -- view that project/portfolio; the trail reads top-down
    IF proj IS NOT NULL AND to_regclass('public.projects') IS NOT NULL
       AND public.report_drill_can_view_project(me, proj) THEN
      IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
        EXECUTE 'SELECT portfolio_id::text FROM public.pmo_portfolio_projects WHERE project_id::text = $1 LIMIT 1' INTO port USING proj;
        IF port IS NOT NULL AND to_regclass('public.pmo_portfolios') IS NOT NULL AND public.report_drill_exists('pmo_portfolios', port)
           AND public.report_drill_can_view_portfolio(me, port) THEN
          trail := trail || public.report_drill_step(public.report_drill_label('pmo_portfolios', port), '/reports/drill/portfolio/' || port);
        END IF;
      END IF;
      IF public.report_drill_exists('projects', proj) THEN
        trail := trail || public.report_drill_step(public.report_drill_label('projects', proj), '/reports/drill/project/' || proj);
      END IF;
    END IF;
    trail := trail || public.report_drill_step(title, path);
    RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'path', path, 'title', title, 'summary', '', 'trail', trail);
  END IF;

  -- A risk record: the risks register when it exists, else the pmo_risks table.
  IF p_kind = 'risk' THEN
    IF EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'risks' AND d.is_active) THEN
      RETURN public.report_drill_resolve('risks', p_id);
    END IF;
    IF to_regclass('public.pmo_risks') IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Not available yet — needs the risks register or the PMO risks table.'));
    END IF;
    IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    IF NOT public.report_drill_exists('pmo_risks', p_id) THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.report_drill_row_scope_ok(me, 'pmo_risks', p_id) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    title := public.report_drill_label('pmo_risks', p_id);
    path := '/reports/drill/risk/' || p_id;
    trail := trail || public.report_drill_step(title, path);
    RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'path', path, 'title', title, 'summary', '', 'trail', trail);
  END IF;

  -- A cost item: the cost_items register when it exists, else the pmo_cost_items table.
  IF p_kind = 'cost' THEN
    IF EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'cost_items' AND d.is_active) THEN
      RETURN public.report_drill_resolve('cost_items', p_id);
    END IF;
    IF to_regclass('public.pmo_cost_items') IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Not available yet — needs the cost items register or the PMO cost items table.'));
    END IF;
    IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    IF NOT public.report_drill_exists('pmo_cost_items', p_id) THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.report_drill_row_scope_ok(me, 'pmo_cost_items', p_id) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    title := public.report_drill_label('pmo_cost_items', p_id);
    path := '/reports/drill/cost/' || p_id;
    trail := trail || public.report_drill_step(title, path);
    RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'path', path, 'title', title, 'summary', '', 'trail', trail);
  END IF;

  -- The PMO levels: resolve only when their tables have landed.
  IF p_kind IN ('portfolio', 'programme', 'project') THEN
    IF p_kind = 'portfolio' AND to_regclass('public.pmo_portfolios') IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Not available yet — needs the PMO portfolios (J-1).'));
    ELSIF p_kind = 'programme' AND to_regclass('public.pmo_programmes') IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Not available yet — needs the PMO programmes.'));
    ELSIF p_kind = 'project' AND to_regclass('public.projects') IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Not available yet — needs the PMO projects (J-1).'));
    END IF;
    IF NOT public.app_has_permission(me, 'reports', 'view'::"PermissionAction") THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    IF (p_kind = 'portfolio' AND NOT public.report_drill_exists('pmo_portfolios', p_id))
       OR (p_kind = 'programme' AND NOT public.report_drill_exists('pmo_programmes', p_id))
       OR (p_kind = 'project' AND NOT public.report_drill_exists('projects', p_id)) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    -- PLAN14-07: reports view alone never opens a project/portfolio/programme title:
    -- membership of that project, portfolio or programme is required (admin excepted).
    IF (p_kind = 'project' AND NOT public.report_drill_can_view_project(me, p_id))
       OR (p_kind = 'portfolio' AND NOT public.report_drill_can_view_portfolio(me, p_id))
       OR (p_kind = 'programme' AND NOT public.report_drill_can_view_programme(me, p_id)) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold read grants on this report.'));
    END IF;
    IF p_kind = 'portfolio' THEN
      title := public.report_drill_label('pmo_portfolios', p_id);
      path := '/reports/drill/portfolio/' || p_id;
      trail := trail || public.report_drill_step(title, path);
    ELSIF p_kind = 'programme' THEN
      title := public.report_drill_label('pmo_programmes', p_id);
      path := '/reports/drill/programme/' || p_id;
      trail := trail || public.report_drill_step(title, path);
    ELSE
      title := public.report_drill_label('projects', p_id);
      path := '/reports/drill/project/' || p_id;
      IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
        EXECUTE 'SELECT portfolio_id::text FROM public.pmo_portfolio_projects WHERE project_id::text = $1 LIMIT 1' INTO port USING p_id;
        IF port IS NOT NULL AND to_regclass('public.pmo_portfolios') IS NOT NULL AND public.report_drill_exists('pmo_portfolios', port)
           AND public.report_drill_can_view_portfolio(me, port) THEN
          trail := trail || public.report_drill_step(public.report_drill_label('pmo_portfolios', port), '/reports/drill/portfolio/' || port);
        END IF;
      END IF;
      trail := trail || public.report_drill_step(title, path);
    END IF;
    RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'path', path, 'title', title, 'summary', '', 'trail', trail);
  END IF;

  PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown drill-down target.'));
  RETURN NULL;
END $$;

-- The caller's layout for a report key, or NULL when none is saved.
CREATE OR REPLACE FUNCTION report_layout_get(p_report_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- PLAN14-07: a saved report layout proves its version and date, from the one stored row.
  RETURN (SELECT jsonb_build_object('layout', layout, 'version', version, 'saved_at', updated_at,
            'source', 'report_layouts', 'definition_version', 10101)
          FROM public.report_layouts WHERE user_id = me AND report_key = p_report_key);
END $$;

-- Save the caller's layout for a report key. Columns are [{code, width 40..600}] in order; print_columns is the
-- separate print layout, or null for print-like-screen.
CREATE OR REPLACE FUNCTION report_layout_save(p_report_key text, p_layout jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := public.app_actor(); errs jsonb := '[]'::jsonb; cols jsonb; pc jsonb; c jsonb; i int; k text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_report_key IS NULL OR p_report_key !~ '^[a-z0-9_]{1,40}[:_][a-zA-Z0-9_:./-]{1,200}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key, such as view:<screen>:<id> or src_<register>.')));
  END IF;
  IF p_layout IS NULL OR jsonb_typeof(p_layout) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/layout', 'invalid', 'The layout is an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_layout) LOOP
    IF k NOT IN ('columns', 'print_columns') THEN
      errs := errs || public.reg_err_item('/layout/' || left(k, 40), 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  cols := p_layout -> 'columns';
  IF cols IS NULL OR jsonb_typeof(cols) <> 'array' OR jsonb_array_length(cols) > 400 THEN
    errs := errs || public.reg_err_item('/layout/columns', 'invalid', 'columns is an array of at most 400.');
  ELSE
    FOR i IN 0..jsonb_array_length(cols) - 1 LOOP
      c := cols -> i;
      IF jsonb_typeof(c) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(c) AS kk(key) WHERE kk.key NOT IN ('code', 'width')) > 0 THEN
        errs := errs || public.reg_err_item('/layout/columns/' || i, 'invalid', 'A column is {code, width}.');
      ELSE
        IF coalesce(c ->> 'code', '') !~ '^[a-zA-Z0-9_.-]{1,80}$' THEN
          errs := errs || public.reg_err_item('/layout/columns/' || i || '/code', 'invalid', 'A column code.');
        END IF;
        IF jsonb_typeof(c -> 'width') <> 'number' OR (c ->> 'width') !~ '^[0-9]+$' OR (c ->> 'width')::int NOT BETWEEN 40 AND 600 THEN
          errs := errs || public.reg_err_item('/layout/columns/' || i || '/width', 'invalid', 'width is 40 to 600.');
        END IF;
      END IF;
    END LOOP;
  END IF;
  pc := p_layout -> 'print_columns';
  IF pc IS NOT NULL AND pc <> 'null'::jsonb THEN
    IF jsonb_typeof(pc) <> 'array' OR jsonb_array_length(pc) > 400 THEN
      errs := errs || public.reg_err_item('/layout/print_columns', 'invalid', 'print_columns is an array of at most 400, or null.');
    ELSE
      FOR i IN 0..jsonb_array_length(pc) - 1 LOOP
        c := pc -> i;
        IF jsonb_typeof(c) <> 'object' OR coalesce(c ->> 'code', '') !~ '^[a-zA-Z0-9_.-]{1,80}$'
           OR jsonb_typeof(c -> 'width') <> 'number' OR (c ->> 'width') !~ '^[0-9]+$' OR (c ->> 'width')::int NOT BETWEEN 40 AND 600 THEN
          errs := errs || public.reg_err_item('/layout/print_columns/' || i, 'invalid', 'A column is {code, width 40..600}.');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  INSERT INTO public.report_layouts (user_id, report_key, layout, version, updated_at)
  VALUES (me, p_report_key, jsonb_build_object('columns', coalesce(cols, '[]'::jsonb), 'print_columns', pc), 1, clock_timestamp())
  ON CONFLICT (user_id, report_key) DO UPDATE
    SET layout = EXCLUDED.layout, version = public.report_layouts.version + 1, updated_at = clock_timestamp();
  RETURN (SELECT jsonb_build_object('layout', layout, 'version', version, 'saved_at', updated_at,
            'source', 'report_layouts', 'definition_version', 10101)
          FROM public.report_layouts WHERE user_id = me AND report_key = p_report_key);
END $$;

CREATE OR REPLACE FUNCTION report_layout_delete(p_report_key text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.report_layouts WHERE user_id = me AND report_key = p_report_key;
END $$;

-- Data reset: layouts are per-user view state, like saved views — KEEP (0152 pattern).
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_layouts''' IN def) = 0 THEN
    a := '''saved_views'',';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'data_reset_plan: the saved_views keep anchor was not found exactly once';
    END IF;
    def := replace(def, a, '''saved_views'', ''report_layouts'',');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.report_layouts OWNER TO pmis_definer;
REVOKE ALL ON public.report_layouts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_layouts TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_drill_exists(text,text)', 'report_drill_label(text,text)', 'report_drill_step(text,text)',
    'report_drill_can_view_project(uuid,text)', 'report_drill_can_view_portfolio(uuid,text)',
    'report_drill_can_view_programme(uuid,text)', 'report_drill_row_scope_ok(uuid,text,text)',
    'report_drill_resolve(text,text)', 'report_layout_get(text)',
    'report_layout_save(text,jsonb)', 'report_layout_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- Internal helpers (report_drill_exists/label/step) stay definer-only: no application grant.
    GRANT EXECUTE ON FUNCTION report_drill_resolve(text, text), report_layout_get(text),
      report_layout_save(text, jsonb), report_layout_delete(text) TO pmis_app;
  END IF;
END $$;

-- Data reset role: KEEP tables still need SELECT/UPDATE for the reset lock/count checks.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'pmis_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.report_layouts TO %I', r);
    END IF;
  END LOOP;
END $$;
