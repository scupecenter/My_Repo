-- 202701011412_feat18_fixed_assets (FEAT-18): fixed asset accounting: work in progress,
-- capitalisation, depreciation and accruals. Two modes from Settings
-- (owner decision 2026-12-31): finance.fixed_assets mode erp_feed (the
-- default: this system feeds the ERP journal) or system (this system is
-- the book of record and posts depreciation runs). Closed periods refuse
-- changes; a run cannot be posted twice.
-- Mirror: db/sql/202701011412_feat18_fixed_assets.sql (byte-identical).
-- Renamed from 202701010104_feat18_fixed_assets: content changed after a push under the old name
-- (ARC-05 checksum guard). Re-application after the old name converges:
-- policies are dropped and recreated, stale grants revoked, functions
-- replaced, and seed inserts keep their original source stamp.
SELECT set_config('app.region_ids','*',true);

-- V14-02 authorization: every fa_/fin_ door requires the finance permission.
-- Site/project-bound rows require it in BOTH the site region and the
-- project region when both are named, never either/or
-- (wf_actor_regions: NULL = all regions, empty = none); global books,
-- classes, runs and period close require it in all regions. An external
-- (contractor/supplier) identity never holds it, even if a profile was
-- granted by mistake. The only job path is the signed fa_depreciation job.
INSERT INTO public.permission_grants (profile_id, module_key, action)
  SELECT pp.id, 'finance', g.action::"PermissionAction"
    FROM public.permission_profiles pp
    JOIN (VALUES ('approver','view'),('approver','edit'),('approver','approve'),
                 ('team_lead','view'),('team_lead','edit'),('team_lead','approve'),('team_lead','administer'),
                 ('project_manager','view'),('project_manager','edit'),('project_manager','approve'),('project_manager','administer'),
                 ('management_readonly','view'),
                 ('system_admin','view'),('system_admin','edit'),('system_admin','approve'),('system_admin','administer'))
         AS g(code, action) ON g.code = pp.code
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.fa_actor_regions(p_action text) RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RETURN ARRAY[]::int[]; END IF;
  IF EXISTS (SELECT 1 FROM public.external_identities e
              WHERE e.user_id = public.app_actor() AND e.status = 'active') THEN
    RETURN ARRAY[]::int[];
  END IF;
  RETURN public.wf_actor_regions('finance', p_action::"PermissionAction");
END $$;

CREATE OR REPLACE FUNCTION public.fa_any_regions() RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v int[]; r int[] := ARRAY[]::int[]; a text;
BEGIN
  FOREACH a IN ARRAY ARRAY['view','edit','approve','administer'] LOOP
    v := public.fa_actor_regions(a);
    IF v IS NULL THEN RETURN NULL; END IF;
    r := r || v;
  END LOOP;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.fa_is_job() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_is_system_job()
     AND nullif(public.app_ctx_get('job_name'), '') = 'fa_depreciation'
$$;

CREATE OR REPLACE FUNCTION public.fa_site_region(p_site uuid)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT region_id FROM public.sites WHERE id = p_site
$$;

CREATE OR REPLACE FUNCTION public.fa_project_region(p_project uuid)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT region_id FROM public.projects WHERE id = p_project
$$;

-- AND scope: every named scope must lie in p_regs (NULL = all regions).
-- A row naming neither site nor project is global, so only an
-- all-regions holder passes; a named scope with a NULL region is in no
-- region, so a scoped holder never passes on it.
CREATE OR REPLACE FUNCTION public.fa_scope_in_regions(
  p_site uuid, p_project uuid, p_regs int[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(p_regs IS NULL
      OR ((p_site IS NOT NULL OR p_project IS NOT NULL)
          AND (p_site IS NULL
               OR public.fa_site_region(p_site) = ANY (p_regs))
          AND (p_project IS NULL
               OR public.fa_project_region(p_project) = ANY (p_regs))), false)
$$;

CREATE OR REPLACE FUNCTION public.fa_row_visible(p_site uuid, p_project uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.fa_is_job() THEN RETURN true; END IF;
  RETURN public.fa_scope_in_regions(p_site, p_project, public.fa_any_regions());
END $$;

CREATE OR REPLACE FUNCTION public.fa_global_visible() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.fa_is_job()
      OR public.fa_any_regions() IS NULL
      OR cardinality(public.fa_any_regions()) > 0
$$;

CREATE OR REPLACE FUNCTION public.fa_require(
  p_action text, p_site uuid, p_project uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_site IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site) THEN
    RAISE EXCEPTION 'site/project not found or not in your finance scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_project IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project) THEN
    RAISE EXCEPTION 'site/project not found or not in your finance scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_regs := public.fa_actor_regions(p_action);
  IF p_site IS NULL AND p_project IS NULL THEN
    IF v_regs IS NOT NULL THEN
      RAISE EXCEPTION 'finance % permission in all regions is required for a global row', p_action
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NOT public.fa_scope_in_regions(p_site, p_project, v_regs) THEN
    RAISE EXCEPTION 'finance % permission in both the site and project regions is required', p_action
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fa_require_global(
  p_action text, p_job boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_job AND public.fa_is_job() THEN RETURN; END IF;
  IF public.app_actor() IS NULL
     OR public.fa_actor_regions(p_action) IS NOT NULL THEN
    RAISE EXCEPTION 'finance % permission in all regions is required', p_action
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fa_require_any_global() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.fa_is_job() THEN RETURN; END IF;
  IF public.app_actor() IS NULL OR public.fa_any_regions() IS NOT NULL THEN
    RAISE EXCEPTION 'finance permission in all regions is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;


CREATE TABLE IF NOT EXISTS public.fa_books (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, name_en text NOT NULL, name_ar text,
  method text NOT NULL DEFAULT 'straight_line'
    CHECK (method IN ('straight_line','declining_balance')),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.asset_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, name_en text NOT NULL, name_ar text,
  life_months int NOT NULL CHECK (life_months > 0),
  method text NOT NULL DEFAULT 'straight_line'
    CHECK (method IN ('straight_line','declining_balance')),
  salvage_pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (salvage_pct BETWEEN 0 AND 100),
  gl_account text, accumulated_gl_account text, expense_gl_account text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.fa_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[0-9]{4}-[0-9]{2}$'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_by uuid, closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.fa_capitalisations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE RESTRICT,
  book_id uuid REFERENCES public.fa_books(id) ON DELETE SET NULL,
  asset_class_id uuid REFERENCES public.asset_classes(id) ON DELETE SET NULL,
  capitalised_on date NOT NULL DEFAULT current_date,
  cost numeric(19,2) NOT NULL CHECK (cost > 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  source_lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  project_id uuid, intervention_id uuid, site_id uuid,
  trigger_kind text NOT NULL DEFAULT 'manual'
    CHECK (trigger_kind IN ('on_air','pac','manual')),
  status text NOT NULL DEFAULT 'capitalised'
    CHECK (status IN ('wip','capitalised','disposed')),
  accumulated_depreciation numeric(19,2) NOT NULL DEFAULT 0
    CHECK (accumulated_depreciation >= 0),
  disposed_on date, disposal_proceeds numeric(19,2), gain_loss numeric(19,2),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, book_id));
CREATE INDEX IF NOT EXISTS fa_capitalisations_status ON public.fa_capitalisations (status);
CREATE TABLE IF NOT EXISTS public.fa_depreciation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid REFERENCES public.fa_books(id) ON DELETE SET NULL,
  period_id uuid NOT NULL REFERENCES public.fa_periods(id) ON DELETE RESTRICT,
  period_code text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','posted','exported','reversed')),
  mode text NOT NULL CHECK (mode IN ('erp_feed','system')),
  total_amount numeric(19,2) NOT NULL DEFAULT 0,
  created_by uuid, posted_by uuid, posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (book_id, period_code, mode));
CREATE TABLE IF NOT EXISTS public.fa_depreciation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.fa_depreciation_runs(id) ON DELETE CASCADE,
  capitalisation_id uuid NOT NULL REFERENCES public.fa_capitalisations(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL, amount numeric(19,2) NOT NULL CHECK (amount >= 0),
  accumulated_after numeric(19,2) NOT NULL, net_book_value numeric(19,2) NOT NULL,
  gl_account text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, capitalisation_id));
CREATE TABLE IF NOT EXISTS public.fin_accruals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id uuid REFERENCES public.fa_periods(id) ON DELETE SET NULL,
  period_code text NOT NULL, procurement_id uuid, project_id uuid, site_id uuid,
  basis text NOT NULL, amount numeric(19,2) NOT NULL,
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed','approved','reversed','rejected')),
  reversed_in text, created_by uuid, approved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE public.fa_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fa_books FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fa_books' AND policyname = 'fa_books_definer') THEN
    CREATE POLICY fa_books_definer ON public.fa_books TO sham_definer
      USING (public.fa_global_visible())
      WITH CHECK (public.fa_global_visible());
  END IF;
END $$;
REVOKE ALL ON public.fa_books FROM PUBLIC;

ALTER TABLE public.asset_classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_classes FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'asset_classes' AND policyname = 'asset_classes_definer') THEN
    CREATE POLICY asset_classes_definer ON public.asset_classes TO sham_definer
      USING (public.fa_global_visible())
      WITH CHECK (public.fa_global_visible());
  END IF;
END $$;
REVOKE ALL ON public.asset_classes FROM PUBLIC;

ALTER TABLE public.fa_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fa_periods FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fa_periods' AND policyname = 'fa_periods_definer') THEN
    CREATE POLICY fa_periods_definer ON public.fa_periods TO sham_definer
      USING (public.fa_global_visible())
      WITH CHECK (public.fa_global_visible());
  END IF;
END $$;
REVOKE ALL ON public.fa_periods FROM PUBLIC;

ALTER TABLE public.fa_capitalisations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fa_capitalisations FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fa_capitalisations' AND policyname = 'fa_capitalisations_definer') THEN
    CREATE POLICY fa_capitalisations_definer ON public.fa_capitalisations TO sham_definer
      USING (public.fa_row_visible(site_id, project_id))
      WITH CHECK (public.fa_row_visible(site_id, project_id));
  END IF;
END $$;
REVOKE ALL ON public.fa_capitalisations FROM PUBLIC;

ALTER TABLE public.fa_depreciation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fa_depreciation_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fa_depreciation_runs' AND policyname = 'fa_depreciation_runs_definer') THEN
    CREATE POLICY fa_depreciation_runs_definer ON public.fa_depreciation_runs TO sham_definer
      USING (public.fa_global_visible())
      WITH CHECK (public.fa_global_visible());
  END IF;
END $$;
REVOKE ALL ON public.fa_depreciation_runs FROM PUBLIC;

ALTER TABLE public.fa_depreciation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fa_depreciation_lines FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fa_depreciation_lines' AND policyname = 'fa_depreciation_lines_definer') THEN
    CREATE POLICY fa_depreciation_lines_definer ON public.fa_depreciation_lines TO sham_definer
      USING (public.fa_global_visible())
      WITH CHECK (public.fa_global_visible());
  END IF;
END $$;
REVOKE ALL ON public.fa_depreciation_lines FROM PUBLIC;

ALTER TABLE public.fin_accruals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_accruals FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fin_accruals' AND policyname = 'fin_accruals_definer') THEN
    CREATE POLICY fin_accruals_definer ON public.fin_accruals TO sham_definer
      USING (public.fa_row_visible(site_id, project_id))
      WITH CHECK (public.fa_row_visible(site_id, project_id));
  END IF;
END $$;
REVOKE ALL ON public.fin_accruals FROM PUBLIC;


INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('finance.fixed_assets', '{"enabled": true, "mode": "erp_feed", "modes": ["erp_feed", "system"], "default_book": "main", "default_currency": "LYD", "depreciation_methods": ["straight_line", "declining_balance"], "capitalise_on": ["on_air", "pac"], "accrual_auto_reverse": true, "run_requires_second_person": true, "closed_periods_refuse_changes": true, "erp_feed": {"format": "journal_json", "include_accruals": true, "include_disposals": true}, "wip_ageing_alert_days": 180}'::jsonb, 'Fixed asset accounting: two modes, ERP feed by default or this system as book of record; books, classes, capitalisation triggers, accrual auto-reverse and closed-period rule.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('finance.fixed_assets','finance','object','{"enabled": true, "mode": "erp_feed", "modes": ["erp_feed", "system"], "default_book": "main", "default_currency": "LYD", "depreciation_methods": ["straight_line", "declining_balance"], "capitalise_on": ["on_air", "pac"], "accrual_auto_reverse": true, "run_requires_second_person": true, "closed_periods_refuse_changes": true, "erp_feed": {"format": "journal_json", "include_accruals": true, "include_disposals": true}, "wip_ageing_alert_days": 180}'::jsonb,'admin_save_setting','/settings/finance/fixed-assets',
   'Fixed asset accounting: two modes, ERP feed by default or this system as book of record; books, classes, capitalisation triggers, accrual auto-reverse and closed-period rule.','202701010104 FEAT-18',now(),ARRAY['global'],
   '{"required_keys":["enabled", "mode", "modes", "default_book", "depreciation_methods", "erp_feed"]}'::jsonb,
   '{"control":"json","section":"/settings/finance/fixed-assets","label_en":"Fixed assets","label_ar":"الأصول الثابتة","order":40}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/finance-hub","en":"Finance hub","ar":"مركز المالية"},{"surface":"api","route":"/finance-hub","en":"Finance hub","ar":"مركز المالية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.setting_finance_fixed_assets() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'finance.fixed_assets'), '{"enabled": true, "mode": "erp_feed", "modes": ["erp_feed", "system"], "default_book": "main", "default_currency": "LYD", "depreciation_methods": ["straight_line", "declining_balance"], "capitalise_on": ["on_air", "pac"], "accrual_auto_reverse": true, "run_requires_second_person": true, "closed_periods_refuse_changes": true, "erp_feed": {"format": "journal_json", "include_accruals": true, "include_disposals": true}, "wip_ageing_alert_days": 180}'::jsonb)
$$;


INSERT INTO public.fa_books (code, name_en, name_ar, method, currency)
VALUES ('main','Main book','الدفتر الرئيسي','straight_line','LYD')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.fa_monthly_depreciation(
  p_cost numeric, p_life_months int, p_salvage_pct numeric, p_method text,
  p_accumulated numeric) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_life_months <= 0 THEN 0
    WHEN p_method = 'declining_balance'
      THEN round(greatest(p_cost - p_accumulated, 0) * 2.0 / p_life_months, 2)
    ELSE round(p_cost * (1 - coalesce(p_salvage_pct,0) / 100.0) / p_life_months, 2)
  END $$;

-- Internal: called only by the gated doors below; EXECUTE is revoked from
-- the app role at the end of this migration.
CREATE OR REPLACE FUNCTION public.fa_require_open_period(p_code text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_status text;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.fa_periods (code) VALUES (p_code)
  ON CONFLICT (code) DO NOTHING RETURNING id INTO v_id;
  SELECT id, status INTO v_id, v_status FROM public.fa_periods WHERE code = p_code;
  IF v_status = 'closed' THEN
    RAISE EXCEPTION 'period % is closed and refuses changes', p_code
      USING ERRCODE = 'P0001';
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.fa_book_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_cfg jsonb := public.setting_finance_fixed_assets(); v_id uuid;
BEGIN
  PERFORM public.fa_require_global('edit');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (v_cfg -> 'depreciation_methods' @> to_jsonb(coalesce(nullif(p ->> 'method',''),'straight_line'))) THEN
    RAISE EXCEPTION 'depreciation method is not enabled in Settings' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.fa_books (code, name_en, name_ar, method, currency)
  VALUES (p ->> 'code', p ->> 'name_en', nullif(p ->> 'name_ar',''),
    coalesce(nullif(p ->> 'method',''),'straight_line'),
    coalesce(nullif(p ->> 'currency',''), v_cfg ->> 'default_currency', 'LYD'))
  ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en,
    method = EXCLUDED.method, currency = EXCLUDED.currency
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(b) FROM public.fa_books b WHERE b.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.asset_class_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fa_require_global('edit');
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.asset_classes (code, name_en, name_ar, life_months, method,
      salvage_pct, gl_account, accumulated_gl_account, expense_gl_account)
  VALUES (p ->> 'code', p ->> 'name_en', nullif(p ->> 'name_ar',''),
    (p ->> 'life_months')::int, coalesce(nullif(p ->> 'method',''),'straight_line'),
    coalesce((p ->> 'salvage_pct')::numeric,0), nullif(p ->> 'gl_account',''),
    nullif(p ->> 'accumulated_gl_account',''), nullif(p ->> 'expense_gl_account',''))
  ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en,
    life_months = EXCLUDED.life_months, method = EXCLUDED.method,
    salvage_pct = EXCLUDED.salvage_pct, gl_account = EXCLUDED.gl_account,
    accumulated_gl_account = EXCLUDED.accumulated_gl_account,
    expense_gl_account = EXCLUDED.expense_gl_account, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(c) FROM public.asset_classes c WHERE c.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.fa_capitalise(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: actor + reason; On-Air/PAC/manual trigger from Settings.
DECLARE v_cfg jsonb := public.setting_finance_fixed_assets();
  v_book uuid; v_id uuid; v_cost numeric := (p ->> 'cost')::numeric;
  v_ex_site uuid; v_ex_project uuid; v_ex_found boolean;
BEGIN
  PERFORM public.fa_require('edit', nullif(p ->> 'site_id','')::uuid,
    nullif(p ->> 'project_id','')::uuid);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((v_cfg ->> 'enabled')::boolean, true) THEN
    RAISE EXCEPTION 'fixed assets are disabled in Settings (finance.fixed_assets)'
      USING ERRCODE = 'P0001';
  END IF;
  IF coalesce(nullif(p ->> 'trigger_kind',''),'manual') <> 'manual'
     AND NOT (v_cfg -> 'capitalise_on' @> to_jsonb(p ->> 'trigger_kind')) THEN
    RAISE EXCEPTION 'capitalisation trigger is not enabled in Settings'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_cost IS NULL AND jsonb_typeof(p -> 'source_lines') = 'array' THEN
    SELECT coalesce(sum((x ->> 'amount')::numeric),0) INTO v_cost
      FROM jsonb_array_elements(p -> 'source_lines') x;
  END IF;
  IF coalesce(v_cost,0) <= 0 THEN
    RAISE EXCEPTION 'capitalisation cost must be positive (typed or from ledger source lines)'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO v_book FROM public.fa_books
   WHERE code = coalesce(nullif(p ->> 'book_code',''), v_cfg ->> 'default_book', 'main');
  SELECT site_id, project_id, true INTO v_ex_site, v_ex_project, v_ex_found
    FROM public.fa_capitalisations
   WHERE asset_id = (p ->> 'asset_id')::uuid AND book_id IS NOT DISTINCT FROM v_book;
  IF coalesce(v_ex_found, false) THEN
    PERFORM public.fa_require('edit', v_ex_site, v_ex_project);
  END IF;
  INSERT INTO public.fa_capitalisations (asset_id, book_id, asset_class_id, capitalised_on,
      cost, currency, source_lines, project_id, intervention_id, site_id, trigger_kind,
      status, created_by)
  VALUES ((p ->> 'asset_id')::uuid, v_book, nullif(p ->> 'asset_class_id','')::uuid,
    coalesce(nullif(p ->> 'capitalised_on','')::date, current_date), v_cost,
    coalesce(nullif(p ->> 'currency',''), v_cfg ->> 'default_currency', 'LYD'),
    coalesce(p -> 'source_lines', '[]'::jsonb), nullif(p ->> 'project_id','')::uuid,
    nullif(p ->> 'intervention_id','')::uuid, nullif(p ->> 'site_id','')::uuid,
    coalesce(nullif(p ->> 'trigger_kind',''),'manual'),
    coalesce(nullif(p ->> 'status',''),'capitalised'), public.app_actor())
  ON CONFLICT (asset_id, book_id) DO UPDATE SET cost = EXCLUDED.cost,
    source_lines = EXCLUDED.source_lines, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(c) FROM public.fa_capitalisations c WHERE c.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.fa_depreciation_run(p_period text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: actor + reason; mode from Settings. erp_feed exports the
  -- journal, system posts it. One run per book+period+mode, never twice.
DECLARE v_cfg jsonb := public.setting_finance_fixed_assets();
  v_mode text := coalesce(v_cfg ->> 'mode', 'erp_feed');
  v_book uuid; v_period uuid; v_run uuid; v_total numeric;
BEGIN
  PERFORM public.fa_require_global('edit', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (v_cfg -> 'modes' @> to_jsonb(v_mode)) THEN
    RAISE EXCEPTION 'fixed asset mode % is not enabled in Settings', v_mode
      USING ERRCODE = 'P0001';
  END IF;
  v_period := public.fa_require_open_period(p_period);
  SELECT id INTO v_book FROM public.fa_books
   WHERE code = coalesce(v_cfg ->> 'default_book', 'main');
  INSERT INTO public.fa_depreciation_runs (book_id, period_id, period_code, mode, created_by)
  VALUES (v_book, v_period, p_period, v_mode, public.app_actor())
  ON CONFLICT (book_id, period_code, mode) DO NOTHING RETURNING id INTO v_run;
  IF v_run IS NULL THEN
    RAISE EXCEPTION 'a depreciation run for period % already exists and cannot be posted twice',
      p_period USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.fa_depreciation_lines
    (run_id, capitalisation_id, asset_id, amount, accumulated_after, net_book_value, gl_account)
  SELECT v_run, c.id, c.asset_id,
    least(public.fa_monthly_depreciation(c.cost, coalesce(ac.life_months, 120),
            coalesce(ac.salvage_pct,0), coalesce(ac.method, b.method, 'straight_line'),
            c.accumulated_depreciation),
          greatest(c.cost * (1 - coalesce(ac.salvage_pct,0) / 100.0)
            - c.accumulated_depreciation, 0)),
    c.accumulated_depreciation + least(
      public.fa_monthly_depreciation(c.cost, coalesce(ac.life_months, 120),
        coalesce(ac.salvage_pct,0), coalesce(ac.method, b.method, 'straight_line'),
        c.accumulated_depreciation),
      greatest(c.cost * (1 - coalesce(ac.salvage_pct,0) / 100.0)
        - c.accumulated_depreciation, 0)),
    c.cost - c.accumulated_depreciation - least(
      public.fa_monthly_depreciation(c.cost, coalesce(ac.life_months, 120),
        coalesce(ac.salvage_pct,0), coalesce(ac.method, b.method, 'straight_line'),
        c.accumulated_depreciation),
      greatest(c.cost * (1 - coalesce(ac.salvage_pct,0) / 100.0)
        - c.accumulated_depreciation, 0)),
    ac.expense_gl_account
  FROM public.fa_capitalisations c
  LEFT JOIN public.asset_classes ac ON ac.id = c.asset_class_id
  LEFT JOIN public.fa_books b ON b.id = c.book_id
  WHERE c.status = 'capitalised'
    AND (v_book IS NULL OR c.book_id IS NULL OR c.book_id = v_book);
  SELECT coalesce(sum(amount),0) INTO v_total
    FROM public.fa_depreciation_lines WHERE run_id = v_run;
  UPDATE public.fa_depreciation_runs SET total_amount = v_total WHERE id = v_run;
  RETURN public.fa_run_json(v_run);
END $$;

CREATE OR REPLACE FUNCTION public.fa_run_json(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.fa_require_any_global();
  RETURN (SELECT to_jsonb(r) || jsonb_build_object('lines', coalesce((
      SELECT jsonb_agg(to_jsonb(l) ORDER BY l.asset_id)
      FROM public.fa_depreciation_lines l WHERE l.run_id = r.id), '[]'::jsonb),
    'journal', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'account', coalesce(l.gl_account,'depreciation_expense'),
        'debit', l.amount, 'credit', 0, 'asset_id', l.asset_id,
        'period', r.period_code) ORDER BY l.asset_id)
      FROM public.fa_depreciation_lines l WHERE l.run_id = r.id), '[]'::jsonb))
    FROM public.fa_depreciation_runs r WHERE r.id = p_run);
END $$;

CREATE OR REPLACE FUNCTION public.fa_run_post(p_run uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- system mode posts (accumulated depreciation moves); erp_feed exports.
  -- A posted/exported run can never be posted again.
DECLARE v_cfg jsonb := public.setting_finance_fixed_assets();
  v_status text; v_mode text; v_period text; v_creator uuid;
BEGIN
  PERFORM public.fa_require_global('approve', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT status, mode, period_code, created_by INTO v_status, v_mode, v_period, v_creator
    FROM public.fa_depreciation_runs WHERE id = p_run FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'depreciation run not found' USING ERRCODE = 'P0001'; END IF;
  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'this depreciation run was already % and cannot be posted twice', v_status
      USING ERRCODE = 'P0001';
  END IF;
  PERFORM public.fa_require_open_period(v_period);
  IF coalesce((v_cfg ->> 'run_requires_second_person')::boolean, true)
     AND v_creator IS NOT NULL AND v_creator = public.app_actor() THEN
    RAISE EXCEPTION 'the depreciation run must be posted by a second person'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_mode = 'system' THEN
    UPDATE public.fa_capitalisations c
       SET accumulated_depreciation = l.accumulated_after, updated_at = now()
      FROM public.fa_depreciation_lines l
     WHERE l.run_id = p_run AND l.capitalisation_id = c.id;
  END IF;
  UPDATE public.fa_depreciation_runs
     SET status = CASE WHEN v_mode = 'system' THEN 'posted' ELSE 'exported' END,
         posted_by = public.app_actor(), posted_at = now()
   WHERE id = p_run;
  RETURN public.fa_run_json(p_run);
END $$;

CREATE OR REPLACE FUNCTION public.fa_dispose(p_cap uuid, p_proceeds numeric, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_site uuid; v_project uuid; v_found boolean;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT site_id, project_id, true INTO v_site, v_project, v_found
    FROM public.fa_capitalisations WHERE id = p_cap;
  IF NOT coalesce(v_found, false) THEN
    RAISE EXCEPTION 'capitalisation not found or not in your finance scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.fa_require('edit', v_site, v_project);
  UPDATE public.fa_capitalisations SET status = 'disposed', disposed_on = current_date,
    disposal_proceeds = p_proceeds,
    gain_loss = p_proceeds - (cost - accumulated_depreciation), updated_at = now()
   WHERE id = p_cap AND status = 'capitalised';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only a capitalised asset can be disposed' USING ERRCODE = 'P0001';
  END IF;
  RETURN (SELECT to_jsonb(c) FROM public.fa_capitalisations c WHERE c.id = p_cap);
END $$;

CREATE OR REPLACE FUNCTION public.fin_accrual_propose(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- Accepted work minus invoices, proposed for the period; closed refuse.
DECLARE v_cfg jsonb := public.setting_finance_fixed_assets();
  v_period uuid; v_id uuid; v_amount numeric := (p ->> 'amount')::numeric;
BEGIN
  PERFORM public.fa_require('edit', nullif(p ->> 'site_id','')::uuid,
    nullif(p ->> 'project_id','')::uuid);
  PERFORM public.calc_require_reason(p_reason);
  v_period := public.fa_require_open_period(p ->> 'period_code');
  IF v_amount IS NULL THEN
    v_amount := coalesce((p ->> 'accepted_work')::numeric,0)
              - coalesce((p ->> 'invoiced')::numeric,0);
  END IF;
  INSERT INTO public.fin_accruals (period_id, period_code, procurement_id, project_id,
      site_id, basis, amount, currency, created_by)
  VALUES (v_period, p ->> 'period_code', nullif(p ->> 'procurement_id','')::uuid,
    nullif(p ->> 'project_id','')::uuid, nullif(p ->> 'site_id','')::uuid,
    p ->> 'basis', v_amount,
    coalesce(nullif(p ->> 'currency',''), v_cfg ->> 'default_currency', 'LYD'),
    public.app_actor())
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(a) FROM public.fin_accruals a WHERE a.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.fin_accrual_transition(
  p_id uuid, p_action text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_cfg jsonb := public.setting_finance_fixed_assets();
  v_status text; v_period text; v_next text; v_site uuid; v_project uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT status, period_code, site_id, project_id
    INTO v_status, v_period, v_site, v_project
    FROM public.fin_accruals WHERE id = p_id FOR UPDATE;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'accrual not found or not in your finance scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.fa_require('approve', v_site, v_project);
  IF p_action = 'approve' THEN
    IF v_status <> 'proposed' THEN
      RAISE EXCEPTION 'only a proposed accrual can be approved' USING ERRCODE = 'P0001';
    END IF;
    PERFORM public.fa_require_open_period(v_period);
    UPDATE public.fin_accruals SET status = 'approved',
      approved_by = public.app_actor(), updated_at = now() WHERE id = p_id;
  ELSIF p_action = 'reverse' THEN
    IF v_status <> 'approved' THEN
      RAISE EXCEPTION 'only an approved accrual can be reversed' USING ERRCODE = 'P0001';
    END IF;
    v_next := to_char((v_period || '-01')::date + interval '1 month', 'YYYY-MM');
    PERFORM public.fa_require_open_period(v_next);
    UPDATE public.fin_accruals SET status = 'reversed', reversed_in = v_next,
      updated_at = now() WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'unknown accrual action %', p_action USING ERRCODE = 'P0001';
  END IF;
  RETURN (SELECT to_jsonb(a) FROM public.fin_accruals a WHERE a.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.fa_period_close(p_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.fa_require_global('administer');
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.fa_periods (code, status, closed_by, closed_at)
  VALUES (p_code, 'closed', public.app_actor(), now())
  ON CONFLICT (code) DO UPDATE SET status = 'closed',
    closed_by = public.app_actor(), closed_at = now();
  RETURN (SELECT to_jsonb(p) FROM public.fa_periods p WHERE p.code = p_code);
END $$;

CREATE OR REPLACE FUNCTION public.fixed_assets_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance view; site/project rows and KPIs cover only the
  -- caller's regions, global runs only an all-regions finance holder (or
  -- the signed fa_depreciation job).
DECLARE v_regs int[]; v_cfg jsonb := public.setting_finance_fixed_assets();
BEGIN
  IF public.fa_is_job() THEN
    v_regs := NULL;
  ELSE
    IF public.app_actor() IS NULL THEN
      RAISE EXCEPTION 'an authenticated actor or a registered job is required'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_regs := public.fa_actor_regions('view');
    IF v_regs IS NOT NULL AND cardinality(v_regs) = 0 THEN
      RAISE EXCEPTION 'finance view permission is required'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN jsonb_build_object('settings', v_cfg,
    'mode', coalesce(v_cfg ->> 'mode', 'erp_feed'),
    'books', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.code)
      FROM public.fa_books b), '[]'::jsonb),
    'classes', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.code)
      FROM public.asset_classes c), '[]'::jsonb),
    'capitalisations', coalesce((SELECT jsonb_agg(to_jsonb(c)
        || jsonb_build_object('net_book_value', c.cost - c.accumulated_depreciation)
        ORDER BY c.capitalised_on) FROM public.fa_capitalisations c
      WHERE public.fa_scope_in_regions(c.site_id, c.project_id, v_regs)),
      '[]'::jsonb),
    'runs', CASE WHEN v_regs IS NULL THEN coalesce((
        SELECT jsonb_agg(to_jsonb(r) ORDER BY r.period_code DESC)
          FROM public.fa_depreciation_runs r), '[]'::jsonb)
      ELSE '[]'::jsonb END,
    'accruals', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.period_code DESC)
      FROM public.fin_accruals a
      WHERE public.fa_scope_in_regions(a.site_id, a.project_id, v_regs)),
      '[]'::jsonb),
    'periods', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.code DESC)
      FROM public.fa_periods p), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'wip_total', (SELECT coalesce(sum(cost),0) FROM public.fa_capitalisations c
        WHERE c.status = 'wip'
          AND public.fa_scope_in_regions(c.site_id, c.project_id, v_regs)),
      'wip_ageing_over_alert', (SELECT count(*) FROM public.fa_capitalisations c
        WHERE c.status = 'wip' AND c.capitalised_on < current_date
          - coalesce((v_cfg ->> 'wip_ageing_alert_days')::int, 180)
          AND public.fa_scope_in_regions(c.site_id, c.project_id, v_regs)),
      'net_book_value', (SELECT coalesce(sum(cost - accumulated_depreciation),0)
        FROM public.fa_capitalisations c WHERE c.status = 'capitalised'
          AND public.fa_scope_in_regions(c.site_id, c.project_id, v_regs))));
END $$;

DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('fa_depreciation','Fixed asset depreciation run and ERP feed','تشغيل إهلاك الأصول الثابتة وتغذية نظام ERP','daily',false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- The pre-rename helper is gone in this version; drop it so an upgrade
-- that applied the old name converges with a fresh install.
DROP FUNCTION IF EXISTS public.fa_scope_region(uuid, uuid);

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['fa_monthly_depreciation(numeric,int,numeric,text,numeric)','fa_book_save(jsonb,text)','asset_class_save(jsonb,text)','fa_capitalise(jsonb,text)','fa_depreciation_run(text,text)','fa_run_json(uuid)','fa_run_post(uuid,text)','fa_dispose(uuid,numeric,text)','fin_accrual_propose(jsonb,text)','fin_accrual_transition(uuid,text,text)','fa_period_close(text,text)','fixed_assets_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
  -- Internal only: the Settings reader, the period opener and the
  -- authorization helpers are called by the definer doors above, never
  -- directly by the app role.
  FOREACH f IN ARRAY ARRAY['setting_finance_fixed_assets()','fa_require_open_period(text)',
      'fa_actor_regions(text)','fa_any_regions()','fa_is_job()',
      'fa_site_region(uuid)','fa_project_region(uuid)',
      'fa_scope_in_regions(uuid,uuid,int[])','fa_row_visible(uuid,uuid)',
      'fa_global_visible()',
      'fa_require(text,uuid,uuid)','fa_require_global(text,boolean)',
      'fa_require_any_global()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
  END LOOP;
END $$;


-- Project isolation (9432 pattern): restrictive policy on every new
-- RLS table with a uuid site_id, so multi-project isolation narrows
-- these rows exactly like the tables 9432 covered.
DO $$ BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fa_capitalisations' AND policyname = 'project_isolation') THEN
    CREATE POLICY project_isolation ON public.fa_capitalisations AS RESTRICTIVE FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner
      USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))
      WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id));
  END IF;
END $$;
DO $$ BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'fin_accruals' AND policyname = 'project_isolation') THEN
    CREATE POLICY project_isolation ON public.fin_accruals AS RESTRICTIVE FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner
      USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))
      WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id));
  END IF;
END $$;

-- Data-reset classification (cat_reset_table rows + reset-role rights;
-- mirrored in docs/ops/data-reset.md). Keep/log only: data_reset_core
-- still reads its delete order from stored text, so a delete row here
-- would need a catalogue-patch exception; these records are kept by a
-- reset until the core reads delete order from cat_reset_table.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('fa_books', 'keep', NULL, NULL, 0, NULL,
      'FEAT-18 fixed-asset book: financial configuration, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('asset_classes', 'keep', NULL, NULL, 0, NULL,
      'FEAT-18 asset class: financial configuration, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('fa_periods', 'keep', NULL, NULL, 0, NULL,
      'FEAT-18 accounting period: financial record, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('fa_capitalisations', 'keep', NULL, NULL, 0, NULL,
      'FEAT-18 capitalisation ledger: financial record, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('fa_depreciation_runs', 'keep', NULL, NULL, 0, NULL,
      'FEAT-18 depreciation run: financial record, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('fa_depreciation_lines', 'keep', NULL, NULL, 0, NULL,
      'FEAT-18 depreciation line: financial record, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('fin_accruals', 'keep', NULL, NULL, 0, NULL,
      'FEAT-18 accrual record: financial record, kept by a reset.');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.fa_books TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.asset_classes TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.fa_periods TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.fa_capitalisations TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.fa_depreciation_runs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.fa_depreciation_lines TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.fin_accruals TO sham_reset_owner'; END IF; END $$;
