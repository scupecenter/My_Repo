-- ---------------------------------------------------------------------------------------------------------------------
-- 10140_report_visibility: role visibility + PMO-type depth + single-engine reconciliation (R1-8, wave 5).
-- Mirror: db/sql/10140_report_visibility.sql (kept identical to prisma/migrations/10140_report_visibility/migration.sql).
-- Stacked on #3874 (PMO-09 reports, migration 9649): the metrics dictionary and pmo_metric_value are the single
-- engine this reconciliation reads. Stacked on nothing else: the PMO type is read live from the `pmo.type` setting
-- key (#3865) with a defensive fallback to `controlling`, so this migration applies with or without #3865.
--
-- WHY. The Report Center is the PMO intelligence center, and three things must be true of it at once:
--   (P1-13) every PMO role level sees only its depth — executive sees portfolio rollups, never record drill;
--   PMO sees the whole portfolio; delivery sees only its own projects, filtered by portfolio membership.
--   (P1-17) the depth follows the live PMO type (#3865): Controlling shows the deeper controls (variances,
--   audit), Supportive lighter — read live from the setting, never copied.
--   (P1-14) one engine: #3874 defines the PMO reports and metrics; the Center is the consumption and delivery
--   layer on the same export engine and the same metrics dictionary — no second reporting engine, no second
--   metric definition. The reconciliation registry below is the proof: every Center report maps to exactly one
--   dictionary metric, and the reconcile door flags any drift.
--
-- WHAT THIS ADDS.
--   1. report_role_depth: the depth of each PMO role level (executive / pmo / delivery) — which intelligence
--      domains it sees, how deep it may drill, whether variances and audit columns show, whether record drill
--      is allowed. Seeded from the spec; changed only through admin_set_report_role_depth (reason + audit).
--   2. membership: the ONE portfolio model of #3913 (pmo_portfolio_members). No report-local
--      membership table is created; the admin door below writes the canonical tables and the Center
--      reads them live — membership filters the projects a caller sees.
--   3. report_engine_reconciliation: the registry mapping each Center report (saved view) to exactly one
--      PMO-09 dictionary metric key, with its source and last check. report_engine_reconcile() compares the
--      registry with pmo_metrics_json(): a registry row whose metric is gone is `missing_metric`; a live
--      dictionary metric no report uses is `unregistered_metric`; a row whose check is older than the
--      dictionary version is `stale`. When #3874 is not present the door answers `deferred`, it never errors.
--   4. report_depth_for_type(): the depth profile of the live PMO type, read from the `pmo.type` setting key
--      (string or {"type": ...} shape, four types, default `controlling`). No type ever hides a feature or a
--      setting: the profile changes depth only (drill depth, variances, audit columns).
--   5. report_visibility_for(): the caller's visibility — memberships with per-portfolio depth, the caller's
--      regions, and the live type profile — the one read every Report Center page and embed resolve uses.
--   6. Data-reset: all three tables are KEEP (access and reconciliation evidence).
-- Not touched: the metrics dictionary itself (#3874 owns it); the PMO type setting (#3865 owns it); the
-- reports permission actions (R1-1, m-42); the intelligence domains (R1-6/R1-7 own their computation).
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE report_role_depth (
  role_level      text PRIMARY KEY CHECK (role_level IN ('executive', 'pmo', 'delivery')),
  domains         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(domains) = 'array'),
  max_drill_depth integer NOT NULL CHECK (max_drill_depth BETWEEN 1 AND 5),
  show_variances  boolean NOT NULL DEFAULT false,
  show_audit      boolean NOT NULL DEFAULT false,
  allow_record_drill boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid REFERENCES users(id) ON DELETE SET NULL
);
INSERT INTO report_role_depth (role_level, domains, max_drill_depth, show_variances, show_audit, allow_record_drill) VALUES
  ('executive', '["portfolio", "project_health", "earned_value", "risk", "benefits", "gates", "resources"]'::jsonb, 2, false, false, false),
  ('pmo', '["portfolio", "project_health", "earned_value", "risk", "benefits", "gates", "resources"]'::jsonb, 5, true, true, true),
  ('delivery', '["project_health", "earned_value", "risk", "gates", "resources"]'::jsonb, 5, true, false, true)
ON CONFLICT (role_level) DO NOTHING;

-- report_portfolio_members is NOT created: membership lives only in the one portfolio model of #3913
-- (pmo_portfolio_members). See report_visibility_for / report_portfolio_member_set below.

CREATE TABLE report_engine_reconciliation (
  report_view_id uuid PRIMARY KEY REFERENCES saved_views(id) ON DELETE CASCADE,
  metric_key     text NOT NULL CHECK (length(btrim(metric_key)) BETWEEN 1 AND 120),
  source         text NOT NULL DEFAULT 'dictionary' CHECK (source IN ('dictionary', 'export')),
  status         text NOT NULL DEFAULT 'unchecked' CHECK (status IN ('unchecked', 'ok', 'missing_metric', 'unregistered_metric', 'stale')),
  last_checked_at timestamptz,
  last_detail    jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(last_detail) = 'object'),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX report_engine_reconciliation_metric ON report_engine_reconciliation (metric_key);

ALTER TABLE report_role_depth ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_role_depth FORCE ROW LEVEL SECURITY;
ALTER TABLE report_engine_reconciliation ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_engine_reconciliation FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON report_role_depth;
    EXECUTE format('CREATE POLICY rls_definer ON report_role_depth FOR ALL TO %s USING (true) WITH CHECK (true)',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('pmis_definer', 'pmis_identity_owner', 'pmis_reset_owner')));
    DROP POLICY IF EXISTS rls_definer_recon ON report_engine_reconciliation;
    EXECUTE format('CREATE POLICY rls_definer_recon ON report_engine_reconciliation FOR ALL TO %s USING (true) WITH CHECK (true)',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('pmis_definer', 'pmis_identity_owner', 'pmis_reset_owner')));
    GRANT SELECT, INSERT, UPDATE, DELETE ON report_role_depth, report_engine_reconciliation TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON report_role_depth, report_engine_reconciliation FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

-- The live PMO type, read from the `pmo.type` setting key (#3865). A missing key, a malformed value or an
-- unknown type all fall back to `controlling`, the type a fresh system starts in.
CREATE OR REPLACE FUNCTION report_pmo_type() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT CASE WHEN t IN ('supportive', 'controlling', 'directive', 'strategic') THEN t ELSE 'controlling' END
    FROM (SELECT CASE WHEN jsonb_typeof(v) = 'string' THEN v #>> '{}'
                     WHEN jsonb_typeof(v) = 'object' THEN coalesce(v ->> 'type', 'controlling')
                     ELSE 'controlling' END AS t
            FROM (SELECT value AS v FROM public.settings WHERE key = 'pmo.type') s) q), 'controlling')
$$;
REVOKE ALL ON FUNCTION report_pmo_type() FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION report_pmo_type() TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

-- The depth profile of the live PMO type (P1-17). Depth only: no type hides a feature or a setting.
-- Controlling shows the deeper controls (variances, audit); Supportive is lighter; Directive manages directly;
-- Strategic stays at portfolio depth (no record drill).
CREATE OR REPLACE FUNCTION report_depth_for_type() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE public.report_pmo_type()
    WHEN 'supportive' THEN '{"type": "supportive", "max_drill_depth": 3, "show_variances": false, "show_audit": false, "allow_record_drill": true, "compliance_mandatory": false, "direct_management": false}'::jsonb
    WHEN 'directive' THEN '{"type": "directive", "max_drill_depth": 5, "show_variances": true, "show_audit": true, "allow_record_drill": true, "compliance_mandatory": true, "direct_management": true}'::jsonb
    WHEN 'strategic' THEN '{"type": "strategic", "max_drill_depth": 4, "show_variances": true, "show_audit": false, "allow_record_drill": false, "compliance_mandatory": true, "direct_management": false}'::jsonb
    ELSE '{"type": "controlling", "max_drill_depth": 5, "show_variances": true, "show_audit": true, "allow_record_drill": true, "compliance_mandatory": true, "direct_management": false}'::jsonb
  END
$$;
REVOKE ALL ON FUNCTION report_depth_for_type() FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION report_depth_for_type() TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

-- The caller's visibility (P1-13): memberships from the ONE portfolio model
-- of #3913 (pmo_portfolios + pmo_portfolio_projects + pmo_portfolio_members);
-- there is no report-local membership table. Without #3913 the caller sees
-- no memberships (deferred), never an error.
CREATE OR REPLACE FUNCTION report_visibility_for() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE memberships jsonb := '[]'::jsonb;
BEGIN
  IF to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(jsonb_build_object(
          'portfolio_key', pf.code, 'project_key', p.code, 'role_level', m.level,
          'portfolio_id', pf.id, 'project_id', p.id,
          'depth', jsonb_build_object('domains', d.domains, 'max_drill_depth', d.max_drill_depth,
            'show_variances', d.show_variances, 'show_audit', d.show_audit,
            'allow_record_drill', d.allow_record_drill))
          ORDER BY pf.code, p.code), '[]'::jsonb)
        FROM public.pmo_portfolio_members m
        JOIN public.pmo_portfolios pf ON pf.id = m.portfolio_id
        JOIN public.pmo_portfolio_projects pp ON pp.portfolio_id = pf.id
        JOIN public.projects p ON p.id = pp.project_id
        JOIN public.report_role_depth d ON d.role_level = m.level
       WHERE m.user_id = public.app_actor() $q$ INTO memberships;
  END IF;
  RETURN jsonb_build_object(
    'pmo_type', public.report_depth_for_type(),
    'membership_source', CASE WHEN to_regclass('public.pmo_portfolio_members') IS NULL
                              THEN 'deferred' ELSE 'pmo_portfolio_members' END,
    'memberships', memberships,
    'role_depth', (SELECT coalesce(jsonb_object_agg(role_level, jsonb_build_object(
        'domains', domains, 'max_drill_depth', max_drill_depth, 'show_variances', show_variances,
        'show_audit', show_audit, 'allow_record_drill', allow_record_drill)), '{}'::jsonb)
      FROM public.report_role_depth));
END $$;
REVOKE ALL ON FUNCTION report_visibility_for() FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION report_visibility_for() TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

-- The single-engine reconciliation (P1-14). Compares the registry with the PMO-09 dictionary (pmo_metrics_json):
-- a registry row whose metric is gone is missing_metric; a live dictionary metric no report uses is
-- unregistered_metric; a row checked before the dictionary version moved is stale. When the dictionary is not
-- present (PMO-09 not landed) the door answers deferred, it never errors. The caller needs reports.view.
CREATE OR REPLACE FUNCTION report_engine_reconcile() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); dict jsonb; items jsonb; keys text[]; missing text[] := ARRAY[]::text[];
        unreg text[] := ARRAY[]::text[]; stale_n int := 0; r record; has_dict boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(a, 'reports', 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No right to read reports.'));
  END IF;
  SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                   WHERE p.proname = 'pmo_metrics_json' AND n.nspname = 'public') INTO has_dict;
  IF NOT has_dict THEN
    RETURN jsonb_build_object('status', 'deferred', 'checked_at', now(),
      'detail', 'The PMO-09 metrics dictionary is not present yet; reconciliation runs when it lands.');
  END IF;
  SELECT public.pmo_metrics_json() INTO dict;
  items := coalesce(dict -> 'items', '[]'::jsonb);
  SELECT array_agg(x ->> 'key') INTO keys FROM jsonb_array_elements(items) x WHERE (x ->> 'active')::boolean IS DISTINCT FROM false;
  keys := coalesce(keys, ARRAY[]::text[]);
  -- rows checked before the dictionary last changed are stale as the run begins (the loop below re-checks them)
  IF dict ->> 'updated_at' IS NOT NULL THEN
    SELECT count(*) INTO stale_n FROM public.report_engine_reconciliation
     WHERE status = 'ok' AND last_checked_at < (dict ->> 'updated_at')::timestamptz;
  END IF;
  FOR r IN SELECT * FROM public.report_engine_reconciliation LOOP
    IF NOT (r.metric_key = ANY (keys)) THEN
      missing := array_append(missing, r.metric_key);
      UPDATE public.report_engine_reconciliation SET status = 'missing_metric', last_checked_at = now(),
        last_detail = jsonb_build_object('reason', 'The metric left the dictionary.'), updated_at = now(), updated_by = a
      WHERE report_view_id = r.report_view_id;
    ELSE
      UPDATE public.report_engine_reconciliation SET status = 'ok', last_checked_at = now(),
        last_detail = jsonb_build_object('reason', 'The metric is in the dictionary.'), updated_at = now(), updated_by = a
      WHERE report_view_id = r.report_view_id;
    END IF;
  END LOOP;
  SELECT array_agg(k) INTO unreg FROM unnest(keys) k
   WHERE NOT EXISTS (SELECT 1 FROM public.report_engine_reconciliation WHERE metric_key = k);
  PERFORM public.log_audit_write('report_engine_reconciled', 'workflow', NULL, NULL,
    jsonb_build_object('missing_metric', missing, 'unregistered_metric', coalesce(unreg, ARRAY[]::text[]), 'stale', stale_n),
    'Single-engine reconciliation (P1-14): the Center registry against the PMO-09 dictionary.');
  RETURN jsonb_build_object('status', CASE WHEN cardinality(missing) > 0 THEN 'drift' ELSE 'ok' END,
    'checked_at', now(), 'missing_metric', missing, 'unregistered_metric', coalesce(unreg, ARRAY[]::text[]), 'stale', stale_n);
END $$;
REVOKE ALL ON FUNCTION report_engine_reconcile() FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION report_engine_reconcile() TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

-- Registers one Center report against exactly one dictionary metric (System Admin or full settings delegate).
CREATE OR REPLACE FUNCTION report_engine_register(p_report_view_id uuid, p_metric_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.saved_views WHERE id = p_report_view_id;
  IF v.id IS NULL THEN PERFORM public.wfe_err1('/report_view_id', 'invalid', 'No such saved view.'); END IF;
  IF p_metric_key IS NULL OR length(btrim(p_metric_key)) NOT BETWEEN 1 AND 120 THEN
    PERFORM public.wfe_err1('/metric_key', 'invalid', 'A metric key is 1..120 characters.');
  END IF;
  INSERT INTO public.report_engine_reconciliation (report_view_id, metric_key, source, status, updated_by)
  VALUES (p_report_view_id, btrim(p_metric_key), 'dictionary', 'unchecked', a)
  ON CONFLICT (report_view_id) DO UPDATE SET metric_key = EXCLUDED.metric_key, status = 'unchecked',
    last_checked_at = NULL, last_detail = '{}'::jsonb, updated_at = now(), updated_by = a;
  PERFORM public.log_audit_write('report_engine_registered', 'report_engine_reconciliation', p_report_view_id::text, NULL,
    jsonb_build_object('metric_key', btrim(p_metric_key)), btrim(p_reason));
  RETURN jsonb_build_object('report_view_id', p_report_view_id, 'metric_key', btrim(p_metric_key), 'status', 'unchecked');
END $$;
REVOKE ALL ON FUNCTION report_engine_register(uuid, text, text) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION report_engine_register(uuid, text, text) TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

-- The registry as a list, with the report name, for the reconciliation page.
CREATE OR REPLACE FUNCTION report_engine_registry_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.metric_key), '[]'::jsonb)
    FROM (SELECT r.report_view_id, sv.name AS report_name, r.metric_key, r.source, r.status, r.last_checked_at, r.last_detail
            FROM public.report_engine_reconciliation r JOIN public.saved_views sv ON sv.id = r.report_view_id
           ORDER BY r.metric_key) q
$$;
REVOKE ALL ON FUNCTION report_engine_registry_json() FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION report_engine_registry_json() TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

-- Sets the depth of one role level (System Admin or full settings delegate + reason + audit).
CREATE OR REPLACE FUNCTION admin_set_report_role_depth(p_role_level text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_role_level NOT IN ('executive', 'pmo', 'delivery') THEN
    PERFORM public.wfe_err1('/role_level', 'invalid', 'A role level is executive, pmo or delivery.');
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR jsonb_typeof(p_body -> 'domains') <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'domains') e WHERE e NOT IN ('portfolio','project_health','earned_value','risk','benefits','gates','resources'))
     OR (p_body ->> 'max_drill_depth')::int NOT BETWEEN 1 AND 5
     OR jsonb_typeof(p_body -> 'show_variances') <> 'boolean'
     OR jsonb_typeof(p_body -> 'show_audit') <> 'boolean'
     OR jsonb_typeof(p_body -> 'allow_record_drill') <> 'boolean' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'Role depth is {domains (of portfolio, project_health, earned_value, risk, benefits, gates, resources), max_drill_depth 1..5, show_variances, show_audit, allow_record_drill}.');
  END IF;
  SELECT to_jsonb(r) INTO cur FROM public.report_role_depth r WHERE role_level = p_role_level;
  UPDATE public.report_role_depth SET domains = p_body -> 'domains', max_drill_depth = (p_body ->> 'max_drill_depth')::int,
    show_variances = (p_body ->> 'show_variances')::boolean, show_audit = (p_body ->> 'show_audit')::boolean,
    allow_record_drill = (p_body ->> 'allow_record_drill')::boolean, updated_at = now(), updated_by = a
  WHERE role_level = p_role_level;
  PERFORM public.log_audit_write('report_role_depth_update', 'report_role_depth', NULL, cur,
    (SELECT to_jsonb(r) FROM public.report_role_depth r WHERE role_level = p_role_level), btrim(p_reason));
  RETURN (SELECT to_jsonb(r) FROM public.report_role_depth r WHERE role_level = p_role_level);
END $$;
REVOKE ALL ON FUNCTION admin_set_report_role_depth(text, jsonb, text) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION admin_set_report_role_depth(text, jsonb, text) TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

-- Seeds or replaces one portfolio membership in the ONE model of #3913:
-- the portfolio and project are resolved (created by code when absent) and
-- linked in pmo_portfolio_projects; the member row lives only in
-- pmo_portfolio_members. No report-local membership table exists.
CREATE OR REPLACE FUNCTION report_portfolio_member_set(p_portfolio_key text, p_project_key text, p_user_id uuid, p_role_level text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); pf uuid; pr uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_role_level NOT IN ('executive', 'pmo', 'delivery') THEN
    PERFORM public.wfe_err1('/role_level', 'invalid', 'A role level is executive, pmo or delivery.');
  END IF;
  IF p_portfolio_key IS NULL OR length(btrim(p_portfolio_key)) NOT BETWEEN 1 AND 40
     OR p_project_key IS NULL OR length(btrim(p_project_key)) NOT BETWEEN 3 AND 30 THEN
    PERFORM public.wfe_err1('/', 'invalid', 'A portfolio code is 1..40 and a project code is 3..30 characters.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id) THEN
    PERFORM public.wfe_err1('/user_id', 'invalid', 'No such user.');
  END IF;
  IF to_regclass('public.pmo_portfolio_members') IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'The portfolio model (#3913) has not landed yet; membership is recorded there, not here.'));
  END IF;
  EXECUTE 'INSERT INTO public.pmo_portfolios (code, name_en, created_by) VALUES ($1, $1, $2)
           ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id'
    INTO pf USING btrim(p_portfolio_key), a;
  EXECUTE 'INSERT INTO public.projects (code, name_en, created_by) VALUES ($1, $1, $2)
           ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id'
    INTO pr USING btrim(p_project_key), a;
  -- A new project is auto-linked to the default (ALL) portfolio by the 9890
  -- trigger; this admin door explicitly assigns it, so the default link is
  -- replaced. A link to any other (non-default) portfolio still refuses below.
  EXECUTE 'DELETE FROM public.pmo_portfolio_projects pp
             USING public.pmo_portfolios dpf
            WHERE pp.portfolio_id = dpf.id AND dpf.is_default
              AND pp.project_id = $1 AND pp.portfolio_id <> $2' USING pr, pf;
  EXECUTE 'INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
           VALUES ($1, $2, $3) ON CONFLICT (project_id) DO NOTHING' USING pf, pr, a;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_projects pp
                  WHERE pp.portfolio_id = pf AND pp.project_id = pr) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'The project already belongs to another portfolio.'));
  END IF;
  EXECUTE 'INSERT INTO public.pmo_portfolio_members (portfolio_id, user_id, level, created_by)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (portfolio_id, user_id) DO UPDATE SET level = EXCLUDED.level'
    USING pf, p_user_id, p_role_level, a;
  PERFORM public.log_audit_write('report_portfolio_member_set', 'pmo_portfolio_members', pf::text, NULL,
    jsonb_build_object('portfolio_key', btrim(p_portfolio_key), 'project_key', btrim(p_project_key),
      'portfolio_id', pf, 'project_id', pr, 'user_id', p_user_id, 'role_level', p_role_level), btrim(p_reason));
  RETURN jsonb_build_object('portfolio_key', btrim(p_portfolio_key), 'project_key', btrim(p_project_key),
    'portfolio_id', pf, 'project_id', pr, 'user_id', p_user_id, 'role_level', p_role_level);
END $$;
REVOKE ALL ON FUNCTION report_portfolio_member_set(text, text, uuid, text, text) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION report_portfolio_member_set(text, text, uuid, text, text) TO %s', (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app'))); END IF; END $$;

DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    FOREACH f IN ARRAY ARRAY['report_pmo_type()','report_depth_for_type()','report_visibility_for()','report_engine_reconcile()','report_engine_register(uuid, text, text)','report_engine_registry_json()','admin_set_report_role_depth(text, jsonb, text)','report_portfolio_member_set(text, text, uuid, text, text)'] LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_visibility_applied', 'workflow', NULL,
        jsonb_build_object('migration', 10140, 'stack', 'pmo-09-reports #3874',
          'note', 'Role visibility (P1-13) + PMO-type depth (P1-17) + single-engine reconciliation (P1-14): the Center shows each PMO role level only its depth, reads the live PMO type, and proves every report maps to one dictionary metric.'),
        'Role visibility + PMO-type depth + single-engine reconciliation (migration 10140, R1-8).');

-- Data reset (0152): both tables are KEEP (access configuration and reconciliation
-- evidence), patched into the keep list next to access_requests (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_role_depth''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''',
      '''access_requests'', ''report_role_depth'', ''report_engine_reconciliation''');
    EXECUTE def;
  END IF;
END $$;

-- Data reset (0152): the reset role reads and stamps the KEEP tables above
-- (SELECT + UPDATE for keep/log); without it data_reset_core refuses the reset.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.report_role_depth TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.report_engine_reconciliation TO pmis_reset_owner;
  END IF;
END $$;
