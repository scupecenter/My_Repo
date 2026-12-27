-- 9691_pmo_project_dependencies: cross-project dependencies (PMO bundle J-4, H-03, 2026-12-11; decision N-project rule).
-- Mirror: db/sql/9691_pmo_project_dependencies.sql (kept byte-identical to prisma/migrations/9691_pmo_project_dependencies/migration.sql).
--
-- WHAT THIS ADDS. On main, dependencies exist only inside one site (task_predecessors, typed by #3722,
-- migration 9528: finish-start, start-start, finish-finish, start-finish, with a working-day lag). There
-- is no dependency between two projects. This migration adds it, reusing the #3722 link vocabulary:
--   1. pmo_project_dependencies: a dependency from a source project to a target project (link_type FS, SS,
--      FF or SF — the same four types #3722 writes; lag_days in working days, -365 to 365; status active
--      or resolved). project ids are LOGICAL references until J-1 merges: the conditional foreign keys
--      below are added when public.projects exists (merge order J-1 first, then J-4). A project may hold
--      any number of dependencies (N-project rule: no fixed limit anywhere); the same source, target and
--      link type cannot be active twice.
--   2. pmo_dependency_impacts: the propagation log. pmo_dependency_propagate() walks the dependency chain
--      from the source (recursive, one hop per link, cycles cut) and records one impact row per reached
--      project (kind delay, cost or scope). Propagation is a compute action: it needs the dependencies
--      board on (pmo.features settings, dependencies.board_enabled, default OFF).
--   3. pmo_project_dependencies_json() / pmo_dependency_board_json() / pmo_dependency_closure_json():
--      readers. The board lists every viewable project with its outgoing and incoming counts plus the
--      dependency rows; a caller sees only dependencies whose two ends they may view (decision Q-1).
-- DEPENDENCIES. J-1 (projects); #3722 (typed-link vocabulary, task_predecessors on main). No behaviour
-- change to old migrations.
-- RESET. Both new tables are project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_project_dependencies (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_project_id uuid NOT NULL,
  target_project_id uuid NOT NULL,
  link_type         text NOT NULL CHECK (link_type IN ('FS', 'SS', 'FF', 'SF')),
  lag_days          integer NOT NULL DEFAULT 0 CHECK (lag_days BETWEEN -365 AND 365),
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
  created_by        uuid REFERENCES public.users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  row_version       integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  CHECK (source_project_id <> target_project_id)
);
CREATE INDEX IF NOT EXISTS pmo_project_dependencies_source ON public.pmo_project_dependencies (source_project_id);
CREATE INDEX IF NOT EXISTS pmo_project_dependencies_target ON public.pmo_project_dependencies (target_project_id);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_project_dependencies_active_unique ON public.pmo_project_dependencies (source_project_id, target_project_id, link_type) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.pmo_dependency_impacts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dependency_id       uuid NOT NULL REFERENCES public.pmo_project_dependencies (id) ON DELETE CASCADE,
  impacted_project_id uuid NOT NULL,
  impact_kind         text NOT NULL CHECK (impact_kind IN ('delay', 'cost', 'scope')),
  depth               integer NOT NULL DEFAULT 1 CHECK (depth >= 1),
  note                text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 500),
  computed_by         uuid REFERENCES public.users (id),
  computed_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_dependency_impacts_dependency ON public.pmo_dependency_impacts (dependency_id);
CREATE INDEX IF NOT EXISTS pmo_dependency_impacts_project ON public.pmo_dependency_impacts (impacted_project_id);

-- One dependency as the API serves it.
CREATE OR REPLACE FUNCTION public.pmo_project_dependency_json(p_dependency uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', d.id, 'source_project_id', d.source_project_id, 'target_project_id', d.target_project_id,
      'link_type', d.link_type, 'lag_days', d.lag_days, 'status', d.status,
      'row_version', d.row_version, 'created_at', d.created_at, 'updated_at', d.updated_at,
      'impacts', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'impacted_project_id', i.impacted_project_id, 'impact_kind', i.impact_kind, 'depth', i.depth,
          'note', i.note, 'computed_at', i.computed_at) ORDER BY i.depth, i.computed_at), '[]'::jsonb)
        FROM public.pmo_dependency_impacts i WHERE i.dependency_id = d.id))
    INTO r FROM public.pmo_project_dependencies d WHERE d.id = p_dependency;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.pmo_features_can_view_project(p_user, (r ->> 'source_project_id')::uuid)
     OR NOT public.pmo_features_can_view_project(p_user, (r ->> 'target_project_id')::uuid) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_project_dependencies_json(p_user uuid, p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb; vis uuid[];
BEGIN
  vis := public.pmo_features_visible_project_ids(p_user);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'source_project_id', d.source_project_id, 'target_project_id', d.target_project_id,
      'link_type', d.link_type, 'lag_days', d.lag_days, 'status', d.status,
      'row_version', d.row_version, 'created_at', d.created_at, 'updated_at', d.updated_at)
    ORDER BY d.created_at), '[]'::jsonb)
    INTO rows FROM public.pmo_project_dependencies d
    WHERE d.source_project_id = ANY (vis) AND d.target_project_id = ANY (vis)
      AND (p_project IS NULL OR d.source_project_id = p_project OR d.target_project_id = p_project);
  RETURN jsonb_build_object('dependencies', rows, 'total', jsonb_array_length(rows));
END $$;

-- The dependencies board: every viewable project with its outgoing and incoming counts, plus the rows.
-- A portfolio filter narrows to the projects of that portfolio once J-1 lands; before that it narrows
-- to nothing the caller may not view, never to every project.
CREATE OR REPLACE FUNCTION public.pmo_dependency_board_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE vis uuid[]; projs jsonb; rows jsonb;
BEGIN
  vis := public.pmo_features_visible_project_ids(p_user);
  IF p_portfolio IS NOT NULL AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
    SELECT array_agg(DISTINCT pp.project_id) INTO vis FROM public.pmo_portfolio_projects pp
      WHERE pp.portfolio_id = p_portfolio AND pp.project_id = ANY (vis);
    vis := coalesce(vis, '{}'::uuid[]);
  END IF;
  IF to_regclass('public.projects') IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'project_id', x.pid, 'code', NULL, 'name_en', NULL, 'status', NULL,
        'outgoing', x.outgoing, 'incoming', x.incoming) ORDER BY x.pid), '[]'::jsonb) INTO projs
      FROM (SELECT u.pid, 0 AS outgoing, 0 AS incoming FROM (SELECT DISTINCT source_project_id AS pid FROM public.pmo_project_dependencies UNION SELECT DISTINCT target_project_id FROM public.pmo_project_dependencies) u) x;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'project_id', pr.id, 'code', pr.code, 'name_en', pr.name_en, 'status', pr.status,
        'outgoing', (SELECT count(*)::int FROM public.pmo_project_dependencies d WHERE d.source_project_id = pr.id AND d.status = 'active'),
        'incoming', (SELECT count(*)::int FROM public.pmo_project_dependencies d WHERE d.target_project_id = pr.id AND d.status = 'active'))
      ORDER BY pr.code), '[]'::jsonb) INTO projs
      FROM public.projects pr WHERE pr.id = ANY (vis);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'source_project_id', d.source_project_id, 'target_project_id', d.target_project_id,
      'link_type', d.link_type, 'lag_days', d.lag_days, 'status', d.status,
      'row_version', d.row_version, 'created_at', d.created_at, 'updated_at', d.updated_at)
    ORDER BY d.created_at), '[]'::jsonb)
    INTO rows FROM public.pmo_project_dependencies d
    WHERE d.source_project_id = ANY (vis) AND d.target_project_id = ANY (vis);
  RETURN jsonb_build_object('projects', projs, 'dependencies', rows, 'total', jsonb_array_length(rows),
    'board_basis', CASE WHEN to_regclass('public.projects') IS NULL THEN 'unresolved_until_j1' ELSE 'resolved' END);
END $$;

-- The active dependency edges the caller may see (both ends viewable, decision Q-1). This is the
-- permission-filtered input to the ONE graph engine (src/engines/graph.ts, #4028): cycle, order,
-- critical chain and cross-project impact are computed there, not in SQL.
CREATE OR REPLACE FUNCTION public.pmo_dependency_edges_json(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE vis uuid[]; rows jsonb;
BEGIN
  vis := public.pmo_features_visible_project_ids(p_user);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'source_project_id', d.source_project_id, 'target_project_id', d.target_project_id,
      'link_type', d.link_type, 'lag_days', d.lag_days, 'status', d.status) ORDER BY d.created_at), '[]'::jsonb)
    INTO rows FROM public.pmo_project_dependencies d
    WHERE d.status = 'active' AND d.source_project_id = ANY (vis) AND d.target_project_id = ANY (vis);
  RETURN jsonb_build_object('edges', rows, 'total', jsonb_array_length(rows));
END $$;

-- The writer (admin.settings edit, a reason, If-Match). A link from a project to itself is refused; the same
-- source, target and link type cannot be active twice; a project that does not exist is refused once J-1 lands.
CREATE OR REPLACE FUNCTION public.pmo_project_dependency_save(p_id uuid, p_source uuid, p_target uuid, p_link_type text, p_lag_days integer, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_project_dependencies%ROWTYPE; before jsonb; after jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_source = p_target THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/target_project_id', 'invalid', 'A project cannot depend on itself.'))));
  END IF;
  IF p_link_type IS NULL OR p_link_type NOT IN ('FS', 'SS', 'FF', 'SF') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/link_type', 'invalid', 'FS, SS, FF or SF (the typed links of #3722).'))));
  END IF;
  IF p_lag_days IS NULL OR p_lag_days NOT BETWEEN -365 AND 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lag_days', 'invalid', '-365 to 365 working days.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'resolved') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'active or resolved.'))));
  END IF;
  IF to_regclass('public.projects') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = p_source) OR NOT EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = p_target) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/source_project_id', 'unknown', 'No such project.'))));
    END IF;
  END IF;
  IF p_status = 'active' AND EXISTS (SELECT 1 FROM public.pmo_project_dependencies d
      WHERE d.source_project_id = p_source AND d.target_project_id = p_target AND d.link_type = p_link_type
        AND d.status = 'active' AND d.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'An active dependency of this type already links these projects.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_project_dependencies (source_project_id, target_project_id, link_type, lag_days, status, created_by)
    VALUES (p_source, p_target, p_link_type, p_lag_days, p_status, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_project_dependencies WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.pmo_project_dependency_json(p_id, public.app_actor());
    UPDATE public.pmo_project_dependencies SET source_project_id = p_source, target_project_id = p_target,
      link_type = p_link_type, lag_days = p_lag_days, status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := public.pmo_project_dependency_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_dependency_create' ELSE 'pmo_dependency_update' END, 'project_dependency', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

-- Impact recording: the impact set itself is computed by the ONE graph engine in the API layer
-- (graphImpact over pmo_dependency_edges_json); this door only persists it (admin, reason, board
-- switch, audit) so the propagation log stays a definer write. No graph walk lives in SQL.
CREATE OR REPLACE FUNCTION public.pmo_dependency_impacts_record(p_dependency uuid, p_impacts jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_project_dependencies%ROWTYPE; rows jsonb; n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('dependencies.board_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/dependencies/board_enabled', 'invalid', 'The dependencies board is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  SELECT * INTO d FROM public.pmo_project_dependencies WHERE id = p_dependency;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_impacts IS NULL OR jsonb_typeof(p_impacts) <> 'array' OR jsonb_array_length(p_impacts) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/impacts', 'invalid', 'An impact array of at most 500 projects.'))));
  END IF;
  DELETE FROM public.pmo_dependency_impacts WHERE dependency_id = p_dependency;
  INSERT INTO public.pmo_dependency_impacts (dependency_id, impacted_project_id, impact_kind, depth, note, computed_by)
  SELECT p_dependency, (x ->> 'project_id')::uuid,
    CASE WHEN d.link_type IN ('FS', 'SS', 'FF') THEN 'delay' ELSE 'scope' END,
    greatest(coalesce((x ->> 'depth')::int, 1), 1),
    CASE WHEN coalesce((x ->> 'depth')::int, 1) <= 1 THEN 'Direct impact of the ' || d.link_type || ' link (lag ' || d.lag_days || ' working days).'
      ELSE 'Transitive impact through the dependency chain (depth ' || (x ->> 'depth') || ').' END,
    public.app_actor()
  FROM jsonb_array_elements(p_impacts) x
  WHERE (x ->> 'project_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'impacted_project_id', i.impacted_project_id, 'impact_kind', i.impact_kind, 'depth', i.depth,
      'note', i.note, 'computed_at', i.computed_at) ORDER BY i.depth, i.computed_at), '[]'::jsonb)
    INTO rows FROM public.pmo_dependency_impacts i WHERE i.dependency_id = p_dependency;
  PERFORM public.log_audit_write('pmo_dependency_propagate', 'project_dependency', p_dependency::text, NULL,
    jsonb_build_object('dependency_id', p_dependency, 'impacted', n, 'engine', 'graph'), btrim(p_reason));
  RETURN jsonb_build_object('dependency_id', p_dependency, 'impacted', n, 'impacts', rows);
END $$;

-- Conditional foreign keys: added when the J-1 project table exists (merge order J-1 first).
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_project_dependencies_source_fk') THEN
      ALTER TABLE public.pmo_project_dependencies ADD CONSTRAINT pmo_project_dependencies_source_fk FOREIGN KEY (source_project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_project_dependencies_target_fk') THEN
      ALTER TABLE public.pmo_project_dependencies ADD CONSTRAINT pmo_project_dependencies_target_fk FOREIGN KEY (target_project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_dependency_impacts_project_fk') THEN
      ALTER TABLE public.pmo_dependency_impacts ADD CONSTRAINT pmo_dependency_impacts_project_fk FOREIGN KEY (impacted_project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_project_dependencies', 'pmo_dependency_impacts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH t IN ARRAY ARRAY['pmo_project_dependencies', 'pmo_dependency_impacts'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_project_dependencies TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_dependency_impacts TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_project_dependency_json(uuid,uuid)', 'pmo_project_dependencies_json(uuid,uuid)',
                           'pmo_dependency_board_json(uuid,uuid)', 'pmo_dependency_edges_json(uuid)',
                           'pmo_project_dependency_save(uuid,uuid,uuid,text,integer,text,text,integer)',
                           'pmo_dependency_impacts_record(uuid,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_project_dependency_json(uuid,uuid)', 'pmo_project_dependencies_json(uuid,uuid)',
                             'pmo_dependency_board_json(uuid,uuid)', 'pmo_dependency_edges_json(uuid)',
                             'pmo_project_dependency_save(uuid,uuid,uuid,text,integer,text,text,integer)',
                             'pmo_dependency_impacts_record(uuid,jsonb,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_dependency_impacts''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_dependency_impacts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_project_dependencies'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_dependency_impacts''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_dependency_impacts'', ''pmo_project_dependencies'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;
