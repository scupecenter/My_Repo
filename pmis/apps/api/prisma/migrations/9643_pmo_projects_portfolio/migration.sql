-- 9643_pmo_projects_portfolio: the project object and the one portfolio model (PMO bundle J-1, items 1a, 1b, 1d; decisions Q-1, N-project rule).
-- Mirror: db/sql/9643_pmo_projects_portfolio.sql (kept byte-identical to prisma/migrations/9643_pmo_projects_portfolio/migration.sql).
--
-- WHAT THIS ADDS. The project object already exists on main (migration 2640, #2488: projects +
-- sites.project_id + portfolio_rollup(), with project_members and the member-scoped read policy
-- from 7226/9183 and project isolation from 9432/9445). This migration adopts that one projects
-- table (adding the PMO columns) instead of creating a second project model:
--   1. projects: the unified project container. sites.project_id links a site to its project.
--   2. pmo_portfolios + pmo_portfolio_projects: ONE portfolio model (decision Q-1). A portfolio holds any number of projects
--      (N-project rule: no fixed limit anywhere); a project belongs to exactly one portfolio (UNIQUE project_id), so a project
--      cannot sit in two portfolios.
--   3. pmo_portfolio_members: membership per portfolio with an ENFORCED level (executive / pmo / delivery / operator). The operator level manages its own portfolio only (see pmo_require_portfolio_write), gated by the portfolio settings below, off by default. Membership restricts
--      what the dashboard shows: pmo_member_project_ids() returns only the projects of the portfolios the caller belongs to
--      (the F-03 fix: the function in #3488 selected every project despite its comment). A System Admin sees every project.
--   4. pmo_portfolio_sites: a view (portfolio <- project <- site), the single source of membership for sites.
--   5. pmo_portfolio_rollup(portfolio, ref_date, user): the N-agnostic rollup over projects (never over sites directly), with
--      the partial/excluded semantics of #3620 (migration 9395): a site is excluded when its region is not viewable by the
--      caller or its project is not in the caller's membership; partial is true when any active, non-cancelled site is excluded.
--      It calls portfolio_rollup() (migration 2640, #2488) through a to_regprocedure guard and
--      carries its result under 'portfolio_rollup' (source '2488'); the guard keeps the key null
--      with source 'pending_2488' only on a database where 2640 has not run.
--   6. The PMO settings document ('pmo.settings'): one versioned JSON holding export, allocation, reports, rounding,
--      reconciliation, strategy and contracts settings, read through pmo_setting() with documented defaults. No secret is ever
--      stored here (keys are entered by the customer admin at install through Settings; the isolated-env trial uses a test double).
-- DEPENDENCIES. #2488 merged (2640 portfolio_rollup + projects); #3488/#3870 read this layer.
-- #3620 (partial flag) is recorded, not merged here. No behaviour change to old migrations.
-- PROGRAMME LAYER (architecture P5, 2026-12-12). Portfolio > programmes + direct projects: the rollup
-- also reports programmes (count + list) and direct_projects (in the portfolio, in no programme) when
-- the J-4 programme tables (#3915) exist, else programme_basis='unavailable_until_j4' with nulls --
-- no invented numbers. A project in a programme may not be moved to another portfolio (or unassigned)
-- from here; remove it from the programme first (consistency enforced, never silently repaired).
-- Project/portfolio saves emit pmo/project_changed / pmo/portfolio_changed to the #3471 orchestration
-- intake when present (canonical occurrence_key, intake OFF = no-op).
-- RESET. pmo_portfolios and pmo_portfolio_members are configuration (KEEP, like projects since
-- 2640); pmo_portfolio_projects are project data (DELETE, part 'sites').

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.projects (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 3 AND 30),
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar      text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'on_hold', 'terminated', 'complete')),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
-- Adopt the 2640 projects table: add the PMO columns it does not carry yet.
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft'
  CHECK (status IN ('draft', 'active', 'on_hold', 'terminated', 'complete'));
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.users (id);
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1);
CREATE INDEX IF NOT EXISTS projects_status ON public.projects (status);

CREATE TABLE IF NOT EXISTS public.pmo_portfolios (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 40),
  name_en     text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar     text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  is_default  boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);

CREATE TABLE IF NOT EXISTS public.pmo_portfolio_projects (
  portfolio_id uuid NOT NULL REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (portfolio_id, project_id),
  UNIQUE (project_id)
);
CREATE INDEX IF NOT EXISTS pmo_portfolio_projects_portfolio ON public.pmo_portfolio_projects (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_portfolio_members (
  portfolio_id uuid NOT NULL REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  level        text NOT NULL CHECK (level IN ('executive', 'pmo', 'delivery', 'operator')),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (portfolio_id, user_id)
);
CREATE INDEX IF NOT EXISTS pmo_portfolio_members_user ON public.pmo_portfolio_members (user_id);

ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS sites_project ON public.sites (project_id);

CREATE OR REPLACE VIEW public.pmo_portfolio_sites AS
SELECT pp.portfolio_id, s.id AS site_id, s.project_id, s.region_id, s.site_code, s.overall_status
FROM public.pmo_portfolio_projects pp
JOIN public.sites s ON s.project_id = pp.project_id;

-- The seeded portfolio. Membership of it is explicit (a row in pmo_portfolio_members): it does NOT take every project
-- by itself, so membership still restricts what the dashboard shows.
INSERT INTO public.pmo_portfolios (code, name_en, name_ar, is_default)
VALUES ('ALL', 'All projects', 'كل المشاريع', true)
ON CONFLICT (code) DO NOTHING;

-- One versioned settings document for the PMO (export, allocation, reports, rounding, reconciliation, strategy,
-- contracts). Defaults are the former behaviour; every switch that gates behaviour is off.
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.settings',
  '{"version":0,"export":{"default_format":"xlsx","notify_on_done":false,"include_audit":false},"allocation":{"default_weekly_hours":40,"allow_overload":false},"reports":{"default_scope":"all","include_unverified":false},"rounding":{"deviation_bound":0.01},"reconciliation":{"enabled":true},"strategy":{"fit_weight":30},"contracts":{"contractor_freshness_days":365},"metrics":{"scope_default":"all"},"portfolio":{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}}'::jsonb,
  'PMO settings document (migration 9643): export, allocation, reports, rounding, reconciliation, strategy, contracts, metrics.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- A single setting out of the document, with its documented default when the document has no value yet.
CREATE OR REPLACE FUNCTION public.pmo_setting(p_path text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_path
    WHEN 'export.default_format' THEN coalesce((SELECT value -> 'export' -> 'default_format' FROM public.settings WHERE key = 'pmo.settings'), '"xlsx"'::jsonb)
    WHEN 'export.notify_on_done' THEN coalesce((SELECT value -> 'export' -> 'notify_on_done' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    WHEN 'export.include_audit' THEN coalesce((SELECT value -> 'export' -> 'include_audit' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    WHEN 'allocation.default_weekly_hours' THEN coalesce((SELECT value -> 'allocation' -> 'default_weekly_hours' FROM public.settings WHERE key = 'pmo.settings'), '40'::jsonb)
    WHEN 'allocation.allow_overload' THEN coalesce((SELECT value -> 'allocation' -> 'allow_overload' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    WHEN 'reports.default_scope' THEN coalesce((SELECT value -> 'reports' -> 'default_scope' FROM public.settings WHERE key = 'pmo.settings'), '"all"'::jsonb)
    WHEN 'reports.include_unverified' THEN coalesce((SELECT value -> 'reports' -> 'include_unverified' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    WHEN 'rounding.deviation_bound' THEN coalesce((SELECT value -> 'rounding' -> 'deviation_bound' FROM public.settings WHERE key = 'pmo.settings'), '0.01'::jsonb)
    WHEN 'reconciliation.enabled' THEN coalesce((SELECT value -> 'reconciliation' -> 'enabled' FROM public.settings WHERE key = 'pmo.settings'), 'true'::jsonb)
    WHEN 'strategy.fit_weight' THEN coalesce((SELECT value -> 'strategy' -> 'fit_weight' FROM public.settings WHERE key = 'pmo.settings'), '30'::jsonb)
    WHEN 'contracts.contractor_freshness_days' THEN coalesce((SELECT value -> 'contracts' -> 'contractor_freshness_days' FROM public.settings WHERE key = 'pmo.settings'), '365'::jsonb)
    WHEN 'metrics.scope_default' THEN coalesce((SELECT value -> 'metrics' -> 'scope_default' FROM public.settings WHERE key = 'pmo.settings'), '"all"'::jsonb)
    WHEN 'portfolio.operator_enabled' THEN coalesce((SELECT value -> 'portfolio' -> 'operator_enabled' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    WHEN 'portfolio.operator_can_manage_members' THEN coalesce((SELECT value -> 'portfolio' -> 'operator_can_manage_members' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    WHEN 'portfolio.operator_can_assign_projects' THEN coalesce((SELECT value -> 'portfolio' -> 'operator_can_assign_projects' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    WHEN 'portfolio.operator_can_assign_sites' THEN coalesce((SELECT value -> 'portfolio' -> 'operator_can_assign_sites' FROM public.settings WHERE key = 'pmo.settings'), 'false'::jsonb)
    ELSE NULL::jsonb END $$;

-- Canonical PMO settings doors (architecture priority 1, 2026-12-12).
-- ONE definition of pmo_settings_json() / admin_save_pmo_settings(jsonb,text,integer):
-- the canonical text lives in #3916 (migration 9677); the identical text is carried in
-- #3863 (9612), #3871 (9795) and #3913 (9643) only so each of those branches applies
-- standalone before #3916 merges. Whichever copy applies last, the live functions are
-- byte-identical, so no section is ever silently overwritten by a divergent definition.
-- The document is the union of the three former documents, one home per section:
--   pmo.settings  -> version + export/allocation/reports/rounding/reconciliation/
--                    strategy/contracts/metrics (#3913)
--   pmo.demand    -> pmo_type (live from pmo.type), scoring_criteria, funding_ceiling,
--                    min_total_score, demand_version (#3863, threshold #3916/9675);
--                    served only to admin.settings viewers, as before
--   pmo.maturity  -> type, maturity_target_level, definitions, levels, can_edit,
--                    maturity_version (#3871)
-- admin_save_pmo_settings dispatches on payload shape: a demand payload
-- (pmo_type/scoring_criteria/funding_ceiling/min_total_score) writes pmo.demand under
-- the System Admin rule; a sections payload writes pmo.settings under the
-- admin.settings-edit rule. A payload mixing both is refused, so the single
-- If-Match version always names exactly one document. Extra keys already stored in
-- pmo.demand (for example min_total_score from 9675) are preserved on save.
CREATE OR REPLACE FUNCTION public.pmo_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  doc jsonb; demand jsonb; mat jsonb; mat_at timestamptz; mat_by uuid; live_type text;
  defs jsonb := '[]'::jsonb; lvls jsonb := '[]'::jsonb; target int;
  can_demand boolean;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- #3913 document (pmo.settings), documented defaults when the row is missing.
  SELECT jsonb_build_object(
    'version', coalesce((value ->> 'version')::int, 0),
    'export', coalesce(value -> 'export', '{"default_format":"xlsx","notify_on_done":false,"include_audit":false}'::jsonb),
    'allocation', coalesce(value -> 'allocation', '{"default_weekly_hours":40,"allow_overload":false}'::jsonb),
    'reports', coalesce(value -> 'reports', '{"default_scope":"all","include_unverified":false}'::jsonb),
    'rounding', coalesce(value -> 'rounding', '{"deviation_bound":0.01}'::jsonb),
    'reconciliation', coalesce(value -> 'reconciliation', '{"enabled":true}'::jsonb),
    'strategy', coalesce(value -> 'strategy', '{"fit_weight":30}'::jsonb),
    'contracts', coalesce(value -> 'contracts', '{"contractor_freshness_days":365}'::jsonb),
    'metrics', coalesce(value -> 'metrics', '{"scope_default":"all"}'::jsonb),
    'portfolio', coalesce(value -> 'portfolio', '{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}'::jsonb),
    'updated_at', updated_at,
    'updated_by', updated_by)
  INTO doc FROM public.settings WHERE key = 'pmo.settings';
  doc := coalesce(doc, jsonb_build_object('version', 0,
    'export', '{"default_format":"xlsx","notify_on_done":false,"include_audit":false}'::jsonb,
    'allocation', '{"default_weekly_hours":40,"allow_overload":false}'::jsonb,
    'reports', '{"default_scope":"all","include_unverified":false}'::jsonb,
    'rounding', '{"deviation_bound":0.01}'::jsonb,
    'reconciliation', '{"enabled":true}'::jsonb,
    'strategy', '{"fit_weight":30}'::jsonb,
    'contracts', '{"contractor_freshness_days":365}'::jsonb,
    'metrics', '{"scope_default":"all"}'::jsonb,
    'portfolio', '{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}'::jsonb,
    'updated_at', NULL::timestamptz,
    'updated_by', NULL::uuid));
  -- #3871 document (pmo.maturity + stage-gate definitions/levels when present).
  SELECT value, updated_at, updated_by INTO mat, mat_at, mat_by FROM public.settings WHERE key = 'pmo.maturity';
  target := coalesce(nullif((mat ->> 'target_level'), '')::int, 3);
  IF target < 1 OR target > 5 THEN target := 3; END IF;
  IF to_regprocedure('public.pmo_stage_gate_definitions_json()') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_stage_gate_definitions_json()' INTO defs;
  END IF;
  IF to_regprocedure('public.pmo_maturity_levels_json()') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_maturity_levels_json()' INTO lvls;
  END IF;
  SELECT s.value #>> '{}' INTO live_type FROM public.settings s WHERE s.key = 'pmo.type';
  doc := doc || jsonb_build_object(
    'type', CASE WHEN live_type IN ('supportive', 'controlling', 'directive', 'strategic') THEN live_type ELSE NULL END,
    'maturity_target_level', target,
    'maturity_version', public.settings_etag('pmo.maturity'),
    'maturity_updated_at', mat_at,
    'maturity_updated_by', mat_by,
    'can_edit', (public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'definitions', coalesce(defs, '[]'::jsonb),
    'levels', coalesce(lvls, '[]'::jsonb));
  -- #3863 document (pmo.demand), admin.settings viewers only, as before.
  can_demand := public.app_actor_is_admin('admin.settings', 'view')
             OR public.app_actor_is_admin('admin.settings', 'edit');
  IF can_demand THEN
    SELECT value INTO demand FROM public.settings WHERE key = 'pmo.demand';
    demand := coalesce(demand, '{}'::jsonb);
    doc := doc || jsonb_build_object(
      'pmo_type', CASE WHEN live_type IN ('supportive', 'controlling', 'directive', 'strategic')
                       THEN live_type ELSE 'controlling' END,
      'scoring_criteria', coalesce(demand -> 'scoring_criteria', '[]'::jsonb),
      'funding_ceiling', demand -> 'funding_ceiling',
      'min_total_score', coalesce((demand ->> 'min_total_score')::numeric, 3.00),
      'demand_version', coalesce((demand ->> 'version')::int, 1));
  END IF;
  RETURN doc;
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_pmo_settings(p_json jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor(); cur jsonb; before jsonb; after jsonb; v int;
  errs jsonb := '[]'::jsonb; crit jsonb; codes text[] := '{}'; w int := 0; c jsonb;
  ceiling numeric; live_type text; nv jsonb; is_demand boolean; is_sections boolean;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF p_json IS NULL OR jsonb_typeof(p_json) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'A settings document is required.'))));
  END IF;
  is_demand := p_json ?| ARRAY['pmo_type', 'scoring_criteria', 'funding_ceiling', 'min_total_score'];
  is_sections := p_json ?| ARRAY['export', 'allocation', 'reports', 'rounding', 'reconciliation', 'strategy', 'contracts', 'metrics', 'portfolio'];
  IF is_demand AND is_sections THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Save the demand settings and the PMO sections separately; one version names one document.'))));
  END IF;
  IF is_demand THEN
    -- #3863 write: System Admin only, criteria weights add to 100, type has one home.
    IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
      RAISE EXCEPTION 'pmo demand settings: System Admin only' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT (p_json ? 'pmo_type') OR NOT (p_json ? 'scoring_criteria') OR NOT (p_json ? 'funding_ceiling') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'pmo_type, scoring_criteria and funding_ceiling are required.'))));
    END IF;
    IF NOT ((p_json ->> 'pmo_type') IN ('supportive', 'controlling', 'directive', 'strategic')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/pmo_type', 'code', 'invalid', 'message', 'supportive, controlling, directive or strategic.'))));
    END IF;
    SELECT s.value #>> '{}' INTO live_type FROM public.settings s WHERE s.key = 'pmo.type';
    IF live_type IN ('supportive', 'controlling', 'directive', 'strategic')
       AND (p_json ->> 'pmo_type') <> live_type THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/pmo_type', 'code', 'invalid', 'message', 'The PMO type lives in the PMO type settings (PMO-13); change it there.'))));
    END IF;
    crit := p_json -> 'scoring_criteria';
    IF jsonb_typeof(crit) <> 'array' OR jsonb_array_length(crit) < 1 OR jsonb_array_length(crit) > 12 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria', 'code', 'invalid', 'message', '1 to 12 criteria.'))));
    END IF;
    FOR c IN SELECT jsonb_array_elements(crit) LOOP
      IF (c ->> 'code') IS NULL OR (c ->> 'code') !~ '^[a-z][a-z0-9_]{1,40}$' OR (c ->> 'code') = ANY (codes) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/code', 'code', 'invalid', 'message', 'Each criterion needs a unique code such as strategic_fit.'))));
      END IF;
      codes := codes || (c ->> 'code');
      IF (c ->> 'label_en') IS NULL OR char_length(btrim(c ->> 'label_en')) < 1 OR char_length(c ->> 'label_en') > 80 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/label_en', 'code', 'invalid', 'message', 'Each criterion needs a label of 1 to 80 characters.'))));
      END IF;
      IF (c ->> 'weight') IS NULL OR (c ->> 'weight')::int < 1 OR (c ->> 'weight')::int > 100 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/weight', 'code', 'out_of_range', 'message', 'Each weight is 1 to 100.'))));
      END IF;
      w := w + (c ->> 'weight')::int;
    END LOOP;
    IF w <> 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria', 'code', 'invalid', 'message', 'The weights must add to 100.'))));
    END IF;
    ceiling := (p_json ->> 'funding_ceiling')::numeric;
    IF ceiling IS NOT NULL AND ceiling < 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_ceiling', 'code', 'out_of_range', 'message', 'The ceiling is 0 or more, or empty for no ceiling.'))));
    END IF;
    IF (p_json ->> 'min_total_score') IS NOT NULL
       AND ((p_json ->> 'min_total_score')::numeric < 0 OR (p_json ->> 'min_total_score')::numeric > 5) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/min_total_score', 'code', 'out_of_range', 'message', 'The minimum score is 0 to 5 (0 disables the minimum).'))));
    END IF;
    INSERT INTO public.settings (key, value, description, updated_at)
      VALUES ('pmo.demand', '{"version":1}'::jsonb, 'PMO demand settings (canonical door, migration 9677).', now())
      ON CONFLICT (key) DO NOTHING;
    SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'pmo.demand' FOR UPDATE;
    v := coalesce((cur ->> 'version')::int, 1);
    IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := cur;
    -- Preserve every other stored key (min_total_score from 9675 above all):
    -- a save never silently drops a setting another migration added.
    nv := coalesce(cur, '{}'::jsonb) || jsonb_build_object(
      'scoring_criteria', crit, 'funding_ceiling', ceiling, 'version', v + 1)
      || CASE WHEN p_json ? 'min_total_score'
              THEN jsonb_build_object('min_total_score', (p_json ->> 'min_total_score')::numeric)
              ELSE '{}'::jsonb END;
    UPDATE public.settings SET value = nv, updated_by = a, updated_at = clock_timestamp() WHERE key = 'pmo.demand';
    PERFORM public.log_audit_write('pmo_settings_update', 'setting', 'pmo.demand', before, nv, btrim(p_reason));
    RETURN public.pmo_settings_json();
  END IF;
  -- #3913 write: the pmo.settings sections, admin.settings edit, partial merge.
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('pmo.settings', '{"version":0}'::jsonb, 'PMO settings document (migration 9643).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.settings' FOR UPDATE;
  cur := public.pmo_settings_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (p_json -> 'export' ->> 'default_format') IS NOT NULL AND (p_json -> 'export' ->> 'default_format') NOT IN ('xlsx', 'csv') THEN
    errs := errs || public.reg_err_item('/export/default_format', 'invalid', 'xlsx or csv.');
  END IF;
  IF (p_json -> 'allocation' ->> 'default_weekly_hours') IS NOT NULL AND ((p_json -> 'allocation' ->> 'default_weekly_hours')::numeric < 1 OR (p_json -> 'allocation' ->> 'default_weekly_hours')::numeric > 168) THEN
    errs := errs || public.reg_err_item('/allocation/default_weekly_hours', 'invalid', '1 to 168 hours.');
  END IF;
  IF (p_json -> 'rounding' ->> 'deviation_bound') IS NOT NULL AND ((p_json -> 'rounding' ->> 'deviation_bound')::numeric < 0 OR (p_json -> 'rounding' ->> 'deviation_bound')::numeric > 1) THEN
    errs := errs || public.reg_err_item('/rounding/deviation_bound', 'invalid', '0 to 1.');
  END IF;
  IF (p_json -> 'strategy' ->> 'fit_weight') IS NOT NULL AND ((p_json -> 'strategy' ->> 'fit_weight')::numeric < 0 OR (p_json -> 'strategy' ->> 'fit_weight')::numeric > 100) THEN
    errs := errs || public.reg_err_item('/strategy/fit_weight', 'invalid', '0 to 100.');
  END IF;
  IF (p_json -> 'contracts' ->> 'contractor_freshness_days') IS NOT NULL AND ((p_json -> 'contracts' ->> 'contractor_freshness_days')::numeric < 1 OR (p_json -> 'contracts' ->> 'contractor_freshness_days')::numeric > 3650) THEN
    errs := errs || public.reg_err_item('/contracts/contractor_freshness_days', 'invalid', '1 to 3650 days.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
      'version', v + 1,
      'export', (cur -> 'export') || coalesce(p_json -> 'export', '{}'::jsonb),
      'allocation', (cur -> 'allocation') || coalesce(p_json -> 'allocation', '{}'::jsonb),
      'reports', (cur -> 'reports') || coalesce(p_json -> 'reports', '{}'::jsonb),
      'rounding', (cur -> 'rounding') || coalesce(p_json -> 'rounding', '{}'::jsonb),
      'reconciliation', (cur -> 'reconciliation') || coalesce(p_json -> 'reconciliation', '{}'::jsonb),
      'strategy', (cur -> 'strategy') || coalesce(p_json -> 'strategy', '{}'::jsonb),
      'contracts', (cur -> 'contracts') || coalesce(p_json -> 'contracts', '{}'::jsonb),
      'metrics', (cur -> 'metrics') || coalesce(p_json -> 'metrics', '{}'::jsonb),
      'portfolio', (cur -> 'portfolio') || coalesce(p_json -> 'portfolio', '{}'::jsonb)),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'pmo.settings';
  after := public.pmo_settings_json();
  PERFORM public.log_audit_write('pmo_settings_update', 'setting', 'pmo.settings', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- F-03, fixed: the projects the caller may see through portfolio membership. A System Admin sees every project;
-- anyone else sees only the projects of the portfolios they belong to. No fixed limit: the whole list is returned.
CREATE OR REPLACE FUNCTION public.pmo_member_project_ids(p_user uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN public.app_user_is_system_admin(p_user)
    THEN (SELECT coalesce(array_agg(id), '{}'::uuid[]) FROM public.projects)
    ELSE (SELECT coalesce(array_agg(DISTINCT pp.project_id), '{}'::uuid[])
          FROM public.pmo_portfolio_projects pp
          JOIN public.pmo_portfolio_members m ON m.portfolio_id = pp.portfolio_id AND m.user_id = p_user)
  END $$;

CREATE OR REPLACE FUNCTION public.pmo_can_view_project(p_user uuid, p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_user_is_system_admin(p_user) OR p_project = ANY (public.pmo_member_project_ids(p_user)) $$;


-- Portfolio operator permission (P0 point 3): an 'operator' member manages ONLY their own
-- portfolio, without admin.settings. Every capability is a portfolio setting, off by default:
-- operator_enabled (rename/relabel own portfolio), operator_can_manage_members,
-- operator_can_assign_projects, operator_can_assign_sites. An admin.settings editor for all
-- regions always passes. Any other member (executive/pmo/delivery) is read-only here:
-- portfolio membership alone never grants editing a site record; site writes stay with the
-- site/register permission doors.
CREATE OR REPLACE FUNCTION public.pmo_actor_is_portfolio_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor_is_admin('admin.settings', 'edit')
     AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL $$;

CREATE OR REPLACE FUNCTION public.pmo_is_portfolio_operator(p_portfolio uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m
                 WHERE m.portfolio_id = p_portfolio AND m.user_id = p_user AND m.level = 'operator') $$;

CREATE OR REPLACE FUNCTION public.pmo_require_portfolio_write(p_portfolio uuid, p_capability text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE setting_key text;
BEGIN
  IF public.pmo_actor_is_portfolio_admin() THEN RETURN; END IF;
  IF p_portfolio IS NULL OR NOT public.pmo_is_portfolio_operator(p_portfolio, public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an admin.settings editor or the operator of this portfolio may write it.'));
  END IF;
  setting_key := CASE p_capability
    WHEN 'manage' THEN 'portfolio.operator_enabled'
    WHEN 'members' THEN 'portfolio.operator_can_manage_members'
    WHEN 'assign_projects' THEN 'portfolio.operator_can_assign_projects'
    WHEN 'assign_sites' THEN 'portfolio.operator_can_assign_sites'
    ELSE NULL END;
  IF setting_key IS NULL OR coalesce((public.pmo_setting('portfolio.operator_enabled'))::text, 'false') <> 'true'
     OR coalesce((public.pmo_setting(setting_key))::text, 'false') <> 'true' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The portfolio operator capability is off in the PMO settings.'));
  END IF;
END $$;

-- One project as the API serves it, with its sites and its portfolio. A caller who may not view the project gets not_found.
CREATE OR REPLACE FUNCTION public.pmo_project_json(p_project uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; DECLARE base_rollup jsonb;
BEGIN
  IF NOT public.pmo_can_view_project(p_user, p_project) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
      'is_active', p.is_active,
      'activation_state', CASE WHEN coalesce(p.status, '') = 'active' AND coalesce(p.is_active, false)
                               THEN 'activated' ELSE 'not_activated' END,
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'portfolio_id', pp.portfolio_id,
      'portfolio_code', pf.code,
      'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'site_id', s.id, 'site_code', s.site_code, 'name', s.name, 'region_id', s.region_id,
          'overall_status', s.overall_status, 'current_milestone', s.current_milestone) ORDER BY s.site_code), '[]'::jsonb)
        FROM public.sites s WHERE s.project_id = p.id),
      'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id))
    INTO r
    FROM public.projects p
    LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
    LEFT JOIN public.pmo_portfolios pf ON pf.id = pp.portfolio_id
    WHERE p.id = p_project;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

-- The portfolios the caller may see (a System Admin sees every portfolio; anyone else sees the portfolios they belong
-- to), with the level they hold in each. No fixed limit.
CREATE OR REPLACE FUNCTION public.pmo_portfolios_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('portfolios', coalesce(jsonb_agg(jsonb_build_object(
      'id', pf.id, 'code', pf.code, 'name_en', pf.name_en, 'name_ar', pf.name_ar, 'is_default', pf.is_default,
      'row_version', pf.row_version,
      'member_level', CASE WHEN public.app_user_is_system_admin(p_user) THEN 'admin' ELSE m.level END,
      'project_count', (SELECT count(*)::int FROM public.pmo_portfolio_projects pp WHERE pp.portfolio_id = pf.id),
      'site_count', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = pf.id)
    ) ORDER BY pf.is_default DESC, pf.code), '[]'::jsonb))
  FROM public.pmo_portfolios pf
  LEFT JOIN public.pmo_portfolio_members m ON m.portfolio_id = pf.id AND m.user_id = p_user
  WHERE public.app_user_is_system_admin(p_user) OR m.user_id IS NOT NULL $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_json(p_portfolio uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; DECLARE base_rollup jsonb; admin boolean; member boolean;
BEGIN
  admin := public.app_user_is_system_admin(p_user);
  member := EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = p_portfolio AND m.user_id = p_user);
  IF NOT admin AND NOT member THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'id', pf.id, 'code', pf.code, 'name_en', pf.name_en, 'name_ar', pf.name_ar, 'is_default', pf.is_default,
      'row_version', pf.row_version, 'created_at', pf.created_at, 'updated_at', pf.updated_at,
      'member_level', CASE WHEN admin THEN 'admin' ELSE (SELECT level FROM public.pmo_portfolio_members m WHERE m.portfolio_id = pf.id AND m.user_id = p_user) END,
      'projects', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
          'row_version', p.row_version,
          'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id),
          'sites_completed', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'completed')
        ) ORDER BY p.code), '[]'::jsonb)
        FROM public.pmo_portfolio_projects pp JOIN public.projects p ON p.id = pp.project_id WHERE pp.portfolio_id = pf.id),
      'project_count', (SELECT count(*)::int FROM public.pmo_portfolio_projects pp WHERE pp.portfolio_id = pf.id),
      'site_count', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = pf.id))
    INTO r FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

-- The projects the caller may see, optionally inside one portfolio. No fixed limit: every visible project is listed.
CREATE OR REPLACE FUNCTION public.pmo_projects_json(p_user uuid, p_portfolio uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('projects', coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
      'is_active', p.is_active,
      'activation_state', CASE WHEN coalesce(p.status, '') = 'active' AND coalesce(p.is_active, false)
                               THEN 'activated' ELSE 'not_activated' END,
      'row_version', p.row_version,
      'portfolio_id', pp.portfolio_id, 'portfolio_code', pf.code,
      'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id),
      'sites_completed', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'completed')
    ) ORDER BY p.code), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.projects p
      LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
      WHERE p.id = ANY (public.pmo_member_project_ids(p_user)) AND (p_portfolio IS NULL OR pp.portfolio_id = p_portfolio)))
  FROM public.projects p
  LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
  LEFT JOIN public.pmo_portfolios pf ON pf.id = pp.portfolio_id
  WHERE p.id = ANY (public.pmo_member_project_ids(p_user)) AND (p_portfolio IS NULL OR pp.portfolio_id = p_portfolio) $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_members_json(p_portfolio uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; DECLARE base_rollup jsonb; admin boolean; member boolean;
BEGIN
  admin := public.app_user_is_system_admin(p_user);
  member := EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = p_portfolio AND m.user_id = p_user);
  IF NOT admin AND NOT member THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object('portfolio_id', p_portfolio, 'members', coalesce(jsonb_agg(jsonb_build_object(
      'user_id', m.user_id, 'display_name', u.display_name, 'level', m.level, 'created_at', m.created_at
    ) ORDER BY u.display_name), '[]'::jsonb))
    INTO r
    FROM public.pmo_portfolio_members m JOIN public.users u ON u.id = m.user_id WHERE m.portfolio_id = p_portfolio;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_sites_json(p_portfolio uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; DECLARE base_rollup jsonb; admin boolean; member boolean;
BEGIN
  admin := public.app_user_is_system_admin(p_user);
  member := EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = p_portfolio AND m.user_id = p_user);
  IF NOT admin AND NOT member THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object('portfolio_id', p_portfolio, 'sites', coalesce(jsonb_agg(jsonb_build_object(
      'site_id', ps.site_id, 'site_code', ps.site_code, 'project_id', ps.project_id, 'region_id', ps.region_id,
      'overall_status', ps.overall_status) ORDER BY ps.site_code), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio))
    INTO r FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio;
  RETURN coalesce(r, jsonb_build_object('portfolio_id', p_portfolio, 'sites', '[]'::jsonb, 'total', 0));
END $$;

-- The N-agnostic rollup over projects (never over sites directly). ref_date defaults to today. partial is true when any
-- active, non-cancelled site of this portfolio is hidden from the caller because its region is not viewable; excluded
-- carries that count and the regions, never the names of what the caller may not see. A site of another portfolio is
-- simply not part of this portfolio, never an exclusion.
-- Seam to #2488: guarded call to portfolio_rollup(date) when present (see tail of the function).
CREATE OR REPLACE FUNCTION public.pmo_portfolio_rollup(p_portfolio uuid, p_ref_date date, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE regs int[] := public.wf_actor_regions('sites', 'view');
DECLARE admin boolean := public.app_user_is_system_admin(p_user);
DECLARE r jsonb; DECLARE base_rollup jsonb;
BEGIN
  IF NOT admin AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = p_portfolio AND m.user_id = p_user) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
    'portfolio_id', p_portfolio, 'ref_date', ref, 'computed_at', now(),
    'projects', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'name_en', p.name_en, 'status', p.status,
        'sites', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id),
        'sites_completed', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'completed'),
        'sites_in_progress', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'in_progress'),
        'sites_not_started', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'not_started'),
        'sites_on_hold', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'on_hold'),
        'sites_cancelled', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'cancelled')
      ) ORDER BY p.code), '[]'::jsonb)
      FROM public.pmo_portfolio_projects pp JOIN public.projects p ON p.id = pp.project_id WHERE pp.portfolio_id = p_portfolio),
    'totals', jsonb_build_object(
      'projects', (SELECT count(*)::int FROM public.pmo_portfolio_projects pp WHERE pp.portfolio_id = p_portfolio),
      'sites', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio),
      'sites_completed', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio AND ps.overall_status = 'completed'),
      'sites_in_progress', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio AND ps.overall_status = 'in_progress'),
      'sites_not_started', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio AND ps.overall_status = 'not_started'),
      'sites_on_hold', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio AND ps.overall_status = 'on_hold'),
      'sites_cancelled', (SELECT count(*)::int FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = p_portfolio AND ps.overall_status = 'cancelled')),
    'partial', (SELECT count(*)::int FROM public.sites s
      JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id AND pp.portfolio_id = p_portfolio
      WHERE s.is_active AND s.overall_status <> 'cancelled' AND regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) > 0,
    'excluded', jsonb_build_object(
      'sites', (SELECT count(*)::int FROM public.sites s
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id AND pp.portfolio_id = p_portfolio
        WHERE s.is_active AND s.overall_status <> 'cancelled' AND regs IS NOT NULL AND NOT (s.region_id = ANY (regs))),
      'regions', (SELECT coalesce(jsonb_agg(DISTINCT s.region_id), '[]'::jsonb) FROM public.sites s
        JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id AND pp.portfolio_id = p_portfolio
        WHERE s.is_active AND s.overall_status <> 'cancelled' AND regs IS NOT NULL AND NOT (s.region_id = ANY (regs)))))
    INTO r;
  -- One rollup engine: when #2488 portfolio_rollup(date) is present, call it and carry its
  -- result; membership/partial/excluded above stay this function's (per-portfolio, per-caller).
  IF to_regprocedure('public.portfolio_rollup_run(date,integer[])') IS NOT NULL THEN
    BEGIN
      -- the runnable door builds the dashboard facts for the caller's scope, then rolls up
      EXECUTE 'SELECT public.portfolio_rollup_run($1, NULL::integer[])' USING ref INTO base_rollup;
    EXCEPTION WHEN OTHERS THEN base_rollup := NULL;
    END;
    r := r || jsonb_build_object('portfolio_rollup', base_rollup, 'portfolio_rollup_source', '2488');
  ELSE
    r := r || jsonb_build_object('portfolio_rollup', NULL, 'portfolio_rollup_source', 'pending_2488');
  END IF;
  -- Programme layer (P5, guarded): programmes of this portfolio + direct projects.
  IF to_regclass('public.pmo_programmes') IS NOT NULL AND to_regclass('public.pmo_programme_projects') IS NOT NULL THEN
    DECLARE progs jsonb; prog_n int; direct_n int;
    BEGIN
      EXECUTE 'SELECT coalesce(jsonb_agg(jsonb_build_object(''id'', pr.id, ''code'', pr.code, ''name_en'', pr.name_en, '
        || '''status'', pr.status, ''project_count'', (SELECT count(*)::int FROM public.pmo_programme_projects pp WHERE pp.programme_id = pr.id)) ORDER BY pr.code), ''[]''::jsonb), '
        || 'count(*)::int FROM public.pmo_programmes pr WHERE pr.portfolio_id = $1'
        INTO progs, prog_n USING p_portfolio;
      EXECUTE 'SELECT count(*)::int FROM public.pmo_portfolio_projects pf WHERE pf.portfolio_id = $1 '
        || 'AND NOT EXISTS (SELECT 1 FROM public.pmo_programme_projects pp WHERE pp.project_id = pf.project_id)'
        INTO direct_n USING p_portfolio;
      r := r || jsonb_build_object('programmes', progs, 'programme_basis', 'resolved');
      r := jsonb_set(r, '{totals}', (r -> 'totals') || jsonb_build_object('programmes', prog_n, 'direct_projects', direct_n));
    END;
  ELSE
    r := r || jsonb_build_object('programmes', '[]'::jsonb, 'programme_basis', 'unavailable_until_j4');
    r := jsonb_set(r, '{totals}', (r -> 'totals') || jsonb_build_object('programmes', NULL, 'direct_projects', NULL));
  END IF;
  RETURN r;
END $$;

-- Writers: admin.settings edit, or the portfolio operator of the own portfolio within the portfolio settings (off by default); a reason, If-Match on row_version. The portfolio assignment of a project is exactly one
-- row in pmo_portfolio_projects (a project with no row is unassigned and visible to a System Admin only).
CREATE OR REPLACE FUNCTION public.pmo_project_save(p_id uuid, p_code text, p_name_en text, p_name_ar text, p_status text, p_portfolio_id uuid, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.projects%ROWTYPE; before jsonb; after jsonb; nid uuid; cur_pf uuid;
BEGIN
  IF public.pmo_actor_is_portfolio_admin() THEN
    NULL;
  ELSIF p_portfolio_id IS NOT NULL THEN
    -- an operator may create/edit a project only inside their own portfolio, and may not move
    -- a project out of another portfolio into theirs (or out of theirs elsewhere)
    PERFORM public.pmo_require_portfolio_write(p_portfolio_id, 'assign_projects');
    IF p_id IS NOT NULL THEN
      SELECT pp.portfolio_id INTO cur_pf FROM public.pmo_portfolio_projects pp WHERE pp.project_id = p_id;
      IF cur_pf IS DISTINCT FROM p_portfolio_id THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A portfolio operator may not move a project between portfolios.'));
      END IF;
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 3 AND 30 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', '3 to 30 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'active', 'on_hold', 'terminated', 'complete') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft, active, on_hold, terminated or complete.'))));
  END IF;
  IF p_portfolio_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/portfolio_id', 'unknown', 'No such portfolio.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.projects p WHERE p.code = btrim(p_code) AND p.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A project with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.projects (code, name_en, name_ar, status, created_by)
    VALUES (btrim(p_code), btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_status, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.projects WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.pmo_project_json(p_id, public.app_actor());
    UPDATE public.projects SET code = btrim(p_code), name_en = btrim(p_name_en), name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''),
      status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  -- Programme consistency (P5): a project in a programme stays in that programme's portfolio.
  IF p_id IS NOT NULL AND to_regclass('public.pmo_programme_projects') IS NOT NULL
     AND to_regclass('public.pmo_programmes') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.pmo_programme_projects pp
       JOIN public.pmo_programmes pr ON pr.id = pp.programme_id
       WHERE pp.project_id = nid AND pr.portfolio_id IS DISTINCT FROM p_portfolio_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project is in a programme of another portfolio; remove it from the programme first.'));
  END IF;
  DELETE FROM public.pmo_portfolio_projects WHERE project_id = nid;
  IF p_portfolio_id IS NOT NULL THEN
    INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by) VALUES (p_portfolio_id, nid, public.app_actor());
  END IF;
  after := public.pmo_project_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_project_create' ELSE 'pmo_project_update' END, 'project', nid::text, before, after, btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'project_changed',
        jsonb_build_object('occurrence_key', 'project:' || nid::text || ':v' || (after ->> 'row_version'),
          'project_id', nid::text, 'portfolio_id', p_portfolio_id::text, 'status', p_status, 'label', btrim(p_code)),
        'project:' || nid::text || ':v' || (after ->> 'row_version');
  END IF;
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_save(p_id uuid, p_code text, p_name_en text, p_name_ar text, p_is_default boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_portfolios%ROWTYPE; before jsonb; after jsonb; nid uuid;
BEGIN
  -- creating a portfolio stays admin.settings; updating one is the operator's own-portfolio door
  IF p_id IS NULL THEN PERFORM public.calc_require_admin('admin.settings', true);
  ELSE PERFORM public.pmo_require_portfolio_write(p_id, 'manage'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 1 AND 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', '1 to 40 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.code = btrim(p_code) AND pf.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A portfolio with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_portfolios (code, name_en, name_ar, is_default, created_by)
    VALUES (btrim(p_code), btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), coalesce(p_is_default, false), public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_portfolios WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF NOT public.pmo_actor_is_portfolio_admin()
       AND (btrim(p_code) <> t.code OR coalesce(p_is_default, t.is_default) <> t.is_default) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A portfolio operator may change the names of their own portfolio, not its code or default flag.'));
    END IF;
    before := public.pmo_portfolio_json(p_id, public.app_actor());
    UPDATE public.pmo_portfolios SET code = btrim(p_code), name_en = btrim(p_name_en), name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''),
      is_default = coalesce(p_is_default, is_default), updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  IF coalesce(p_is_default, false) THEN UPDATE public.pmo_portfolios SET is_default = false WHERE id <> nid; END IF;
  after := public.pmo_portfolio_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_portfolio_create' ELSE 'pmo_portfolio_update' END, 'portfolio', nid::text, before, after, btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'portfolio_changed',
        jsonb_build_object('occurrence_key', 'portfolio:' || nid::text || ':v' || (after ->> 'row_version'),
          'portfolio_id', nid::text, 'label', btrim(p_code)),
        'portfolio:' || nid::text || ':v' || (after ->> 'row_version');
  END IF;
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_member_save(p_portfolio uuid, p_member uuid, p_level text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.pmo_require_portfolio_write(p_portfolio, 'members');
  -- only an admin.settings editor appoints (or changes) an operator: no self-escalation
  IF NOT public.pmo_actor_is_portfolio_admin()
     AND (p_level = 'operator' OR public.pmo_is_portfolio_operator(p_portfolio, p_member)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an admin.settings editor may appoint or change a portfolio operator.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_member) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/user_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_level NOT IN ('executive', 'pmo', 'delivery', 'operator') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/level', 'invalid', 'executive, pmo, delivery or operator.'))));
  END IF;
  before := public.pmo_portfolio_members_json(p_portfolio, public.app_actor());
  INSERT INTO public.pmo_portfolio_members (portfolio_id, user_id, level, created_by) VALUES (p_portfolio, p_member, p_level, public.app_actor())
  ON CONFLICT (portfolio_id, user_id) DO UPDATE SET level = EXCLUDED.level;
  PERFORM public.log_audit_write('pmo_portfolio_member_save', 'portfolio', p_portfolio::text, before, public.pmo_portfolio_members_json(p_portfolio, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_portfolio_members_json(p_portfolio, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_member_remove(p_portfolio uuid, p_member uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.pmo_require_portfolio_write(p_portfolio, 'members');
  IF NOT public.pmo_actor_is_portfolio_admin() AND public.pmo_is_portfolio_operator(p_portfolio, p_member) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an admin.settings editor may remove a portfolio operator.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = p_portfolio AND m.user_id = p_member) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  before := public.pmo_portfolio_members_json(p_portfolio, public.app_actor());
  DELETE FROM public.pmo_portfolio_members WHERE portfolio_id = p_portfolio AND user_id = p_member;
  PERFORM public.log_audit_write('pmo_portfolio_member_remove', 'portfolio', p_portfolio::text, before, public.pmo_portfolio_members_json(p_portfolio, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_portfolio_members_json(p_portfolio, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_project_assign_site(p_project uuid, p_site uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; pf uuid;
BEGIN
  SELECT pp.portfolio_id INTO pf FROM public.pmo_portfolio_projects pp WHERE pp.project_id = p_project;
  PERFORM public.pmo_require_portfolio_write(pf, 'assign_sites');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site) THEN PERFORM public.wf_err('not_found'); END IF;
  before := public.pmo_project_json(p_project, public.app_actor());
  UPDATE public.sites SET project_id = p_project WHERE id = p_site;
  PERFORM public.log_audit_write('pmo_project_assign_site', 'project', p_project::text, before, public.pmo_project_json(p_project, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_project_json(p_project, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_project_unassign_site(p_site uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pid uuid; before jsonb; pf uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT project_id INTO pid FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF pid IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/site_id', 'invalid', 'The site has no project.')))); END IF;
  SELECT pp.portfolio_id INTO pf FROM public.pmo_portfolio_projects pp WHERE pp.project_id = pid;
  PERFORM public.pmo_require_portfolio_write(pf, 'assign_sites');
  before := public.pmo_project_json(pid, public.app_actor());
  UPDATE public.sites SET project_id = NULL WHERE id = p_site;
  PERFORM public.log_audit_write('pmo_project_unassign_site', 'project', pid::text, before, public.pmo_project_json(pid, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_project_json(pid, public.app_actor());
END $$;

-- Row-level security: the tables are closed to the application role (REVOKE ALL, repeated in app_grants.sql, which
-- re-runs the blanket grant on every deploy) and reached only through SECURITY DEFINER functions owned by pmis_definer,
-- so row security is ENABLED and FORCED with no policy except the seed-write policy: a table with RLS and no usable policy
-- is closed to every other role.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_portfolios', 'pmo_portfolio_projects', 'pmo_portfolio_members'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    FOREACH t IN ARRAY ARRAY['pmo_portfolios', 'pmo_portfolio_projects', 'pmo_portfolio_members'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END LOOP;
  END IF;
  EXECUTE 'REVOKE ALL ON public.pmo_portfolio_sites FROM PUBLIC';
  EXECUTE 'GRANT SELECT ON public.pmo_portfolio_sites TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.pmo_portfolio_sites FROM %s',
      (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
  EXECUTE 'GRANT SELECT ON public.sites TO pmis_definer';
  -- projects stays the 2640 table: member-scoped SELECT for the app role (9183), writes only
  -- through the definer doors; the definer gets the write rights pmo_project_save needs.
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO pmis_definer';
  -- project_members (7226) stays member-scoped for the app roles (no app write
  -- right, repeated in app_grants.sql); the initiation definer door (12083,
  -- plc22_initiation_decide) seats the approved package's assignments and
  -- steering members, so pmis_definer -- BYPASSRLS owner of that door -- gets
  -- SELECT and INSERT only: no UPDATE, no DELETE, no app-role change.
  IF to_regclass('public.project_members') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT, INSERT ON public.project_members TO pmis_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.projects FROM %s',
      (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_portfolios, public.pmo_portfolio_members TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, UPDATE ON public.projects TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_portfolio_projects TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, UPDATE ON public.sites TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_setting(text)', 'pmo_settings_json()', 'admin_save_pmo_settings(jsonb,text,integer)',
                           'pmo_member_project_ids(uuid)', 'pmo_can_view_project(uuid,uuid)', 'pmo_actor_is_portfolio_admin()', 'pmo_is_portfolio_operator(uuid,uuid)', 'pmo_require_portfolio_write(uuid,text)', 'pmo_project_json(uuid,uuid)',
                           'pmo_portfolios_json(uuid)', 'pmo_portfolio_json(uuid,uuid)', 'pmo_projects_json(uuid,uuid)',
                           'pmo_portfolio_members_json(uuid,uuid)', 'pmo_portfolio_sites_json(uuid,uuid)',
                           'pmo_portfolio_rollup(uuid,date,uuid)', 'pmo_project_save(uuid,text,text,text,text,uuid,text,integer)',
                           'pmo_portfolio_save(uuid,text,text,text,boolean,text,integer)',
                           'pmo_portfolio_member_save(uuid,uuid,text,text)', 'pmo_portfolio_member_remove(uuid,uuid,text)',
                           'pmo_project_assign_site(uuid,uuid,text)', 'pmo_project_unassign_site(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_setting(text)', 'pmo_settings_json()', 'admin_save_pmo_settings(jsonb,text,integer)',
                             'pmo_member_project_ids(uuid)', 'pmo_can_view_project(uuid,uuid)', 'pmo_actor_is_portfolio_admin()', 'pmo_is_portfolio_operator(uuid,uuid)', 'pmo_require_portfolio_write(uuid,text)', 'pmo_project_json(uuid,uuid)',
                             'pmo_portfolios_json(uuid)', 'pmo_portfolio_json(uuid,uuid)', 'pmo_projects_json(uuid,uuid)',
                             'pmo_portfolio_members_json(uuid,uuid)', 'pmo_portfolio_sites_json(uuid,uuid)',
                             'pmo_portfolio_rollup(uuid,date,uuid)', 'pmo_project_save(uuid,text,text,text,text,uuid,text,integer)',
                             'pmo_portfolio_save(uuid,text,text,text,boolean,text,integer)',
                             'pmo_portfolio_member_save(uuid,uuid,text,text)', 'pmo_portfolio_member_remove(uuid,uuid,text)',
                             'pmo_project_assign_site(uuid,uuid,text)', 'pmo_project_unassign_site(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0361 pattern): the portfolios and their membership are configuration (KEEP, like
-- projects since 2640); the portfolio-project rows are project data (DELETE, part 'sites').
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_portfolios''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_portfolios'', ''pmo_portfolio_members''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_portfolio_projects''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_portfolio_projects'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_foundation_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pmo.settings', 'tables', jsonb_build_array('projects', 'pmo_portfolios', 'pmo_portfolio_projects', 'pmo_portfolio_members'), 'view', 'pmo_portfolio_sites', 'doors', jsonb_build_array('pmo_member_project_ids', 'pmo_portfolio_rollup', 'pmo_project_save', 'pmo_portfolio_save', 'admin_save_pmo_settings')),
        'PMO foundation: project object, one portfolio model, membership filter, rollup (migration 9643).');

-- Engine unification (package C): one project/portfolio/membership model.
-- projects carry a type; exactly one portfolio may be the default; every
-- consumer (Report Center, dashboard, PMO, mobile, BI) reads membership
-- through pmo_portfolio_members + pmo_portfolio_projects, never a copy.
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS project_type text NOT NULL DEFAULT 'delivery'
  CHECK (project_type IN ('delivery','program','operations','strategic'));
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS region_id integer REFERENCES public.regions (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS projects_type_status ON public.projects (project_type, status);
CREATE INDEX IF NOT EXISTS projects_region ON public.projects (region_id);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_portfolios_one_default ON public.pmo_portfolios (is_default) WHERE is_default;
CREATE INDEX IF NOT EXISTS pmo_portfolio_members_level ON public.pmo_portfolio_members (level, user_id);
CREATE OR REPLACE FUNCTION public.pmo_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := now(); NEW.row_version := OLD.row_version + 1; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_projects_touch ON public.projects;
CREATE TRIGGER trg_projects_touch BEFORE UPDATE ON public.projects FOR EACH ROW
  WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION public.pmo_touch_updated_at();
DROP TRIGGER IF EXISTS trg_pmo_portfolios_touch ON public.pmo_portfolios;
CREATE TRIGGER trg_pmo_portfolios_touch BEFORE UPDATE ON public.pmo_portfolios FOR EACH ROW
  WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION public.pmo_touch_updated_at();
-- The one membership relation, top-down: portfolio -> project -> member.
-- Package D note: #3916 membership must read/write this view's base tables
-- (pmo_portfolio_members level executive/pmo/delivery); no second table.
CREATE OR REPLACE VIEW public.pmo_project_membership AS
SELECT pf.id AS portfolio_id, pf.code AS portfolio_code, p.id AS project_id, p.code AS project_code,
       p.project_type, p.status AS project_status, m.user_id, m.level AS member_level
FROM public.pmo_portfolio_projects pp
JOIN public.pmo_portfolios pf ON pf.id = pp.portfolio_id
JOIN public.projects p ON p.id = pp.project_id
LEFT JOIN public.pmo_portfolio_members m ON m.portfolio_id = pf.id;
DO $$ BEGIN
  EXECUTE 'REVOKE ALL ON public.pmo_project_membership FROM PUBLIC';
  EXECUTE 'GRANT SELECT ON public.pmo_project_membership TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.pmo_project_membership FROM %s',
      (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_portfolio_unification_applied', 'workflow', NULL,
  jsonb_build_object('model', 'projects+pmo_portfolios+pmo_portfolio_projects+pmo_portfolio_members',
    'view', 'pmo_project_membership', 'consumers', jsonb_build_array('report_center','dashboard','pmo','mobile','bi')),
  'Engine unification package C: one project/portfolio/membership model (migration 9643).');

-- One portfolio model (P0 point 1): pmo_portfolios is the survivor. The P-03 tables of
-- #3488 (project_portfolios / project_portfolio_projects, migration 9343) are converted
-- to a consumer/adapter: their rows are adopted into pmo_portfolios /
-- pmo_portfolio_projects (survivor membership wins on conflict, ids preserved when the
-- code is new), the parallel tables are dropped, and the P-03 names live on as views
-- over the survivor. The P-03 write doors are re-pointed at the survivor, so the
-- dashboard list/rollup of #3488 read and write the one model and no parallel source
-- remains. On a database without #3488 the views and doors are still installed over
-- the survivor, so a later 9343 finds the adapter already in place (9343 guards its
-- table creation on this). The FT-02 site grouping of #3096 (portfolios /
-- portfolio_sites) is operational only and is NOT adopted here: it groups sites, it
-- never defines a project portfolio.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'project_portfolios' AND c.relkind = 'r') THEN
    INSERT INTO public.pmo_portfolios (id, code, name_en, name_ar, is_default)
    SELECT old.id, old.code, old.name_en, old.name_ar, (old.code = 'ALL')
    FROM public.project_portfolios old
    ON CONFLICT (code) DO NOTHING;
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND c.relname = 'project_portfolio_projects' AND c.relkind = 'r') THEN
      INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id)
      SELECT pf.id, pp.project_id
      FROM public.project_portfolio_projects pp
      JOIN public.project_portfolios old ON old.id = pp.portfolio_id
      JOIN public.pmo_portfolios pf ON pf.code = old.code
      ON CONFLICT (project_id) DO NOTHING;
      DROP TABLE public.project_portfolio_projects;
    END IF;
    DROP TABLE public.project_portfolios;
  END IF;
END $$;
CREATE OR REPLACE VIEW public.project_portfolios AS
SELECT id, code, name_en, name_ar, true AS is_active FROM public.pmo_portfolios;
CREATE OR REPLACE VIEW public.project_portfolio_projects AS
SELECT portfolio_id, project_id FROM public.pmo_portfolio_projects;
COMMENT ON VIEW public.project_portfolios IS 'Adapter over pmo_portfolios (the one portfolio model, migration 9643). Read-only consumer view for the P-03 dashboard; writes go through admin_create_portfolio / pmo_portfolio_save.';
COMMENT ON VIEW public.project_portfolio_projects IS 'Adapter over pmo_portfolio_projects (the one portfolio model, migration 9643). Read-only consumer view; writes go through admin_assign_project_portfolio / pmo_project_save.';
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON public.project_portfolios, public.project_portfolio_projects FROM PUBLIC';
  EXECUTE 'GRANT SELECT ON public.project_portfolios, public.project_portfolio_projects TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT SELECT ON public.project_portfolios, public.project_portfolio_projects TO pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_portfolios, public.project_portfolio_projects FROM %s',
      (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

-- The P-03 doors of #3488, re-pointed at the survivor (same signatures, validation and
-- audit actions as migration 9343; the storage is pmo_portfolios now).
CREATE OR REPLACE FUNCTION public.admin_create_portfolio(p_code text, p_name_en text, p_name_ar text, p_reason text) RETURNS jsonb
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
  INSERT INTO public.pmo_portfolios (code, name_en, name_ar, created_by)
  VALUES (code_, name_en_, nullif(btrim(coalesce(p_name_ar, '')), ''), public.app_actor())
  ON CONFLICT (code) DO NOTHING RETURNING id INTO id_;
  IF id_ IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'conflict', 'a portfolio with this code already exists.')));
  END IF;
  after := jsonb_build_object('id', id_, 'code', code_, 'name_en', name_en_, 'name_ar', nullif(btrim(coalesce(p_name_ar, '')), ''));
  PERFORM public.log_audit_write('portfolio_create', 'portfolio', code_, NULL, after, btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION public.admin_assign_project_portfolio(p_project_id uuid, p_portfolio_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE code_ text := nullif(btrim(coalesce(p_portfolio_code, '')), ''); before jsonb; after jsonb; pf_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project_id', 'not_found', 'no project with this id.')));
  END IF;
  IF code_ IS NOT NULL THEN
    SELECT id INTO pf_id FROM public.pmo_portfolios WHERE code = code_;
    IF pf_id IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/portfolio_code', 'not_found', 'no portfolio with this code.')));
    END IF;
  END IF;
  SELECT jsonb_build_object('portfolio_code', pf2.code) INTO before
  FROM public.pmo_portfolio_projects pp JOIN public.pmo_portfolios pf2 ON pf2.id = pp.portfolio_id
  WHERE pp.project_id = p_project_id;
  DELETE FROM public.pmo_portfolio_projects WHERE project_id = p_project_id;
  IF pf_id IS NOT NULL THEN
    INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
    VALUES (pf_id, p_project_id, public.app_actor());
  END IF;
  after := jsonb_build_object('portfolio_code', code_);
  PERFORM public.log_audit_write('portfolio_assign', 'project', p_project_id::text, coalesce(before, jsonb_build_object('portfolio_code', NULL)), after, btrim(p_reason));
  RETURN jsonb_build_object('project_id', p_project_id, 'portfolio_code', code_);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_create_portfolio(text,text,text,text)', 'admin_assign_project_portfolio(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['admin_create_portfolio(text,text,text,text)', 'admin_assign_project_portfolio(uuid,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_portfolio_model_unified', 'workflow', NULL,
  jsonb_build_object('survivor', 'pmo_portfolios', 'adapter_views', jsonb_build_array('project_portfolios', 'project_portfolio_projects'),
    'operational_site_grouping', 'portfolios (FT-02, not a project portfolio)'),
  'One portfolio model: project_portfolios converted to a consumer/adapter over pmo_portfolios (migration 9643).');

-- The adapter views are not reset targets: the survivor tables carry the reset rules.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''project_portfolios''' IN def) > 0 THEN
    EXECUTE replace(def, ', ''project_portfolios'', ''project_portfolio_projects''', '');
  END IF;
END $$;

-- Data reset delete order: the DELETE tables above take their place in
-- data_reset_core's order, before the baseline rows (children first).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''pmo_portfolio_projects''' IN def) = 0 THEN
    IF position('''baseline_entries'', ''baseline_versions'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found'; END IF;
    def := replace(def, '''baseline_entries'', ''baseline_versions'',', '''pmo_portfolio_projects'', ''baseline_entries'', ''baseline_versions'',');
    EXECUTE def;
  END IF;
END $$;
