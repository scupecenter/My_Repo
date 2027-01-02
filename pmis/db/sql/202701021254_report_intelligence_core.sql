-- ============================================================================
-- 10121 — Report Center intelligence core (R1-6, #837, #828): portfolio +
-- computed project health + earned value & forecasting (P1-1..P1-3).
--
-- What this builds
--   P1-1 portfolio intelligence: rollups, portfolio health, strategic fit,
--     investment ranking — from J-1 (metric dictionary + portfolio rollup)
--     and #3870 (portfolio board).
--   P1-2 project intelligence: health INPUTS per project — schedule +
--     finance + scope + resources + risks + benefits subscores, contributed
--     to the one dictionary. The health score itself has ONE computation
--     (the dashboard rollup, GET /dashboard/health #3921, banded by the
--     health_score context of the one thresholds store #1944); this engine
--     reads it (report_intel_canonical_health) and never recomputes it.
--     No manual RAG anywhere.
--   P1-3 earned value & forecasting: SPI/CPI tiles + S-curve (PV/EV/AC) +
--     conical EAC range + Monte Carlo dates 50/85/95%.
--
-- How the dependencies land (hooks, not stubs)
--   J-1 (#3913), J-3 (#3914), J-4 (#3915), #3870, #3873 are open PRs, not
--   on main, so every PMO reference is guarded (to_regclass / pg_proc +
--   dynamic SQL) and the migration applies on main alone. The adapters
--   activate the moment the dependency lands — nothing here is re-built
--   then. The single source of truth for every metric is the J-1 metric
--   dictionary (final-proposal D8): when pmo_metrics_get has a value for
--   the scope, it wins over the main-table fallback.
--   * schedule: J-1 metric progress_weighted; fallback = approved
--     milestone-counting tasks over all milestone-counting tasks (main
--     task_instances / task_definitions).
--   * scope: completed sites over active sites (main sites table — the
--     same table J-1's rollup reads).
--   * finance / EVM: J-3 pmo_evm_status per site (approved baseline +
--     cost match). No approved baseline on main means no finance score
--     and no EVM — the functions say "unavailable" with reasons instead
--     of a misleading zero (J-3's own rule).
--   * resources: J-1 metric allocation_load_pct (#3868 feed); score 100
--     while load <= 100%, then 100 - (load - 100), floored at 0.
--   * risks / benefits: NULL in R1-6; their adapters land in R1-7
--     (#3869 / #3864). A missing domain is recorded unavailable, never
--     zero, and never drags the one health score anywhere.
--   * Monte Carlo: the latest J-4 run for the portfolio
--     (pmo_monte_carlo_runs + pmo_monte_carlo_results). NOTE — J-4 stores
--     p50 / p80 / p95, not the spec's P85: the result carries the stored
--     percentiles [50, 80, 95] and names them exactly. Storing P85 needs
--     a J-4 extension (recorded in the PR body); nothing is interpolated.
--   * strategic fit: no J-1 metric key exists for it yet (9645 seeds no
--     strategic-fit key), so it is null with source 'pending_j1'.
--
-- Formulas (documented, no hidden constants)
--   health_score / health_band: read from the one health computation
--     (report_intel_canonical_health); unknown when that computation has
--     no score for the scope. Subscores are inputs, not a second score.
--   finance score = least(CPI, 1) * 100 (on budget or better = 100).
--   EAC cone: eac_mid = BAC / CPI; eac_low  = AC + (BAC - EV) / CPI_hi;
--     eac_high = AC + (BAC - EV) / CPI_lo; CPI_hi = least(CPI * 1.10,
--     1.25), CPI_lo = greatest(CPI * 0.90, 0.10). The cone widens with
--     the remaining-work share (BAC - EV); the +-10% CPI band is the
--     documented assumption until J-3 records CPI history.
--   S-curve: PV(date) = sum over sites of planned_cost * (dated baseline
--     entries due by date / all dated entries); EV/AC exist only at the
--     ref_date (no history table stores them per date).
--   Scope keys: 'all' | 'portfolio:<uuid>' | 'project:<uuid>' |
--     'site:<uuid>'. Visibility: 'all' is System Admin only (its snapshot
--     is one shared row for the whole estate, so a region-limited actor
--     must neither read an admin-computed row nor overwrite it with a
--     region-filtered one); a portfolio scope needs J-1 membership (when
--     J-1 is present), a project scope pmo_can_view_project, and a site
--     scope a region-visible site (app_region_check).
--
-- Settings: reports.intelligence (seeded below, OFF by default; the
-- guarded setter is admin_set_reports_intelligence). R1-2 owns the
-- settings page (P1-15) and surfaces this key when it lands; this PR
-- seeds the key so the engine can compute before then.
-- ============================================================================

-- 1. Intelligence snapshots: one computed snapshot per scope per ref_date ----
CREATE TABLE IF NOT EXISTS public.report_intelligence_snapshots (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_key     text NOT NULL CHECK (scope_key = 'all' OR scope_key ~ '^(portfolio|project|site):[0-9a-fA-F-]{36}$'),
  scope_kind    text NOT NULL CHECK (scope_kind IN ('all', 'portfolio', 'project', 'site')),
  ref_date      date NOT NULL,
  health_score  numeric(5,2) CHECK (health_score IS NULL OR (health_score >= 0 AND health_score <= 100)),
  health_band   text NOT NULL CHECK (health_band IN ('on_track', 'at_risk', 'off_track', 'unknown')),
  subscores     jsonb NOT NULL DEFAULT '{}'::jsonb,
  evm           jsonb NOT NULL DEFAULT '{}'::jsonb,
  monte_carlo   jsonb NOT NULL DEFAULT '{}'::jsonb,
  portfolio     jsonb NOT NULL DEFAULT '{}'::jsonb,
  sources       jsonb NOT NULL DEFAULT '{}'::jsonb,
  computed_by   uuid REFERENCES public.users (id),
  computed_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_key, ref_date)
);
CREATE INDEX IF NOT EXISTS report_intelligence_snapshots_scope ON public.report_intelligence_snapshots (scope_key, ref_date DESC);
CREATE INDEX IF NOT EXISTS report_intelligence_snapshots_date ON public.report_intelligence_snapshots (ref_date DESC);
COMMENT ON TABLE public.report_intelligence_snapshots IS
  'Computed intelligence snapshots (10121, R1-6): health subscore inputs + the one canonical health score read, EVM and Monte Carlo per scope per ref_date.';

ALTER TABLE public.report_intelligence_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_intelligence_snapshots FORCE ROW LEVEL SECURITY;
-- Policies name their roles explicitly, never PUBLIC (the 9997 rule in
-- #4065): a CREATE POLICY without TO binds every present and future role.
-- The role list is built from pg_roles because at this point of lexical
-- migration order the sham_* spellings may not exist yet on a fresh
-- database (8853 renames keep the OID, so a policy naming pmis_* follows
-- the rename). Predicates and grants are unchanged: PUBLIC narrows to the
-- named application/migrator/reset/door-owner roles, nothing widens.
DO $$
DECLARE
  roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_app', 'sham_migrator', 'sham_migrator',
                      'sham_reset_owner', 'sham_reset_owner', 'sham_definer', 'sham_definer',
                      'sham_identity_owner', 'sham_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '10121: no application/owner role exists; refusing to create snapshot policies';
  END IF;
  EXECUTE 'DROP POLICY IF EXISTS rls_select ON public.report_intelligence_snapshots';
  EXECUTE format('CREATE POLICY rls_select ON public.report_intelligence_snapshots FOR SELECT TO %s TO sham_app, pmis_app
  USING (true)', roles);
  EXECUTE 'DROP POLICY IF EXISTS rls_seed_write ON public.report_intelligence_snapshots';
  EXECUTE format('CREATE POLICY rls_seed_write ON public.report_intelligence_snapshots FOR ALL TO %s TO sham_app, pmis_app
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', roles);
END $$;

-- 2. Settings key (guarded, OFF by default) ----------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('reports.intelligence',
        '{"version": 0, "enabled": false, "evm": {"spi_warn": 0.9, "spi_crit": 0.8, "cpi_warn": 0.9, "cpi_crit": 0.8}, "s_curve_points": 12, "snapshot_retention_days": 365}'::jsonb,
        'Report Center intelligence (10121, R1-6, #837/#828): EVM thresholds, S-curve sampling, snapshot retention. Health bands and weights are not here: the one health computation (#3921) is banded by the health_score context of the one thresholds store (#1944). OFF by default; the engine computes only while enabled. Changed only through admin_set_reports_intelligence; surfaced by the R1-2 settings page (P1-15).',
        now())
ON CONFLICT (key) DO NOTHING;
UPDATE public.settings SET value = value - 'health_bands' - 'health_weights' WHERE key = 'reports.intelligence';

DROP TRIGGER IF EXISTS b_settings_reports_intelligence ON public.settings;
DROP TRIGGER IF EXISTS b_settings_reports_intelligence_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_reports_intelligence_delete ON public.settings;
CREATE TRIGGER b_settings_reports_intelligence BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'reports.intelligence') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_reports_intelligence_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'reports.intelligence' OR NEW.key = 'reports.intelligence') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_reports_intelligence_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'reports.intelligence') EXECUTE FUNCTION public.settings_guarded_keys();

-- 3. Guarded settings doors (R1-1 pattern: System Admin or full settings delegate + reason + step-up + If-Match + audit)
CREATE OR REPLACE FUNCTION public.reports_intelligence_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'reports settings: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'reports.intelligence';
  RETURN (s.value - 'health_bands' - 'health_weights') || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_reports_intelligence(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; cur jsonb; nxt jsonb; errs jsonb := '[]'::jsonb; k text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.intelligence' FOR UPDATE;
  cur := (SELECT value FROM public.settings WHERE key = 'reports.intelligence');
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('', 'required', 'A settings object.'))));
  END IF;
  FOR k IN SELECT * FROM jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'evm', 's_curve_points', 'snapshot_retention_days') THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'Not an intelligence setting.');
    END IF;
  END LOOP;
  IF p_body ? 'enabled' AND jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.');
  END IF;
  IF p_body ? 'evm' THEN
    IF jsonb_typeof(p_body -> 'evm') <> 'object' THEN
      errs := errs || public.reg_err_item('/evm', 'invalid', 'An object of SPI/CPI thresholds.');
    ELSE
      FOR k IN SELECT * FROM jsonb_object_keys(p_body -> 'evm') LOOP
        IF k NOT IN ('spi_warn', 'spi_crit', 'cpi_warn', 'cpi_crit') THEN
          errs := errs || public.reg_err_item('/evm/' || k, 'invalid', 'Not an EVM threshold.');
        ELSIF jsonb_typeof(p_body -> 'evm' -> k) <> 'number' OR (p_body -> 'evm' ->> k)::numeric NOT BETWEEN 0.5 AND 1.0 THEN
          errs := errs || public.reg_err_item('/evm/' || k, 'out_of_range', 'From 0.5 to 1.0.');
        END IF;
      END LOOP;
      IF (p_body -> 'evm' ? 'spi_warn') AND (p_body -> 'evm' ? 'spi_crit')
         AND (p_body -> 'evm' ->> 'spi_crit')::numeric >= (p_body -> 'evm' ->> 'spi_warn')::numeric THEN
        errs := errs || public.reg_err_item('/evm/spi_crit', 'invalid', 'spi_crit must be below spi_warn.');
      END IF;
      IF (p_body -> 'evm' ? 'cpi_warn') AND (p_body -> 'evm' ? 'cpi_crit')
         AND (p_body -> 'evm' ->> 'cpi_crit')::numeric >= (p_body -> 'evm' ->> 'cpi_warn')::numeric THEN
        errs := errs || public.reg_err_item('/evm/cpi_crit', 'invalid', 'cpi_crit must be below cpi_warn.');
      END IF;
    END IF;
  END IF;
  IF p_body ? 's_curve_points' THEN
    IF jsonb_typeof(p_body -> 's_curve_points') <> 'number' OR (p_body ->> 's_curve_points')::numeric <> trunc((p_body ->> 's_curve_points')::numeric)
       OR (p_body ->> 's_curve_points')::numeric NOT BETWEEN 2 AND 52 THEN
      errs := errs || public.reg_err_item('/s_curve_points', 'out_of_range', 'From 2 to 52 points.');
    END IF;
  END IF;
  IF p_body ? 'snapshot_retention_days' THEN
    IF jsonb_typeof(p_body -> 'snapshot_retention_days') <> 'number' OR (p_body ->> 'snapshot_retention_days')::numeric <> trunc((p_body ->> 'snapshot_retention_days')::numeric)
       OR (p_body ->> 'snapshot_retention_days')::numeric NOT BETWEEN 30 AND 3650 THEN
      errs := errs || public.reg_err_item('/snapshot_retention_days', 'out_of_range', 'From 30 to 3650 days.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  nxt := jsonb_set((cur - 'health_bands' - 'health_weights') || p_body, '{version}', to_jsonb(v + 1));
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = now() WHERE key = 'reports.intelligence';
  PERFORM public.log_audit_write('reports_intelligence_update', 'setting', 'reports.intelligence', cur, nxt, btrim(p_reason));
  RETURN public.reports_intelligence_json();
END $$;

-- 4. Internal adapters (not public API): each one returns NULL / an
--    "unavailable" object when its PMO dependency has not landed yet, so
--    the engine computes from what exists and says what is missing. -------

-- One stored J-1 metric value for a scope, or NULL (dictionary absent,
-- key undefined, or no stored value for the date). J-1 scope keys are
-- 'all' and 'portfolio:<uuid>' only.
CREATE OR REPLACE FUNCTION public.report_intel_metric(p_scope_key text, p_metric_key text, p_ref_date date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v numeric;
BEGIN
  IF p_scope_key <> 'all' AND p_scope_key !~ '^portfolio:[0-9a-fA-F-]{36}$' THEN RETURN NULL; END IF;
  IF to_regclass('public.pmo_metric_values') IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_metrics_get' AND pg_function_is_visible(oid)) THEN RETURN NULL; END IF;
  BEGIN
    EXECUTE 'SELECT (public.pmo_metrics_get($1, $2, $3) ->> ''value'')::numeric' INTO v USING p_scope_key, p_metric_key, p_ref_date;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  RETURN v;
END $$;

-- The sites a scope covers, from the main sites table. Portfolio/project
-- membership comes from J-1's tables when they exist; without J-1 there
-- are no portfolios or projects, so those scopes cover no sites.
CREATE OR REPLACE FUNCTION public.report_intel_site_ids(p_scope_key text, p_actor uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ids uuid[] := '{}'::uuid[]; kind text; scope_id uuid;
BEGIN
  IF p_scope_key = 'all' THEN
    SELECT coalesce(array_agg(s.id), '{}'::uuid[]) INTO ids
      FROM public.sites s WHERE s.is_active AND public.app_region_check(s.region_id);
    RETURN ids;
  END IF;
  kind := split_part(p_scope_key, ':', 1);
  scope_id := (split_part(p_scope_key, ':', 2))::uuid;
  IF kind = 'site' THEN
    SELECT coalesce(array_agg(s.id), '{}'::uuid[]) INTO ids FROM public.sites s WHERE s.id = scope_id AND s.is_active;
    RETURN ids;
  END IF;
  IF to_regclass('public.pmo_portfolio_sites') IS NOT NULL AND kind = 'portfolio' THEN
    EXECUTE 'SELECT coalesce(array_agg(ps.site_id), ''{}''::uuid[]) FROM public.pmo_portfolio_sites ps WHERE ps.portfolio_id = $1'
      INTO ids USING scope_id;
    RETURN ids;
  END IF;
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND kind = 'portfolio' THEN
    EXECUTE 'SELECT coalesce(array_agg(s.id), ''{}''::uuid[]) FROM public.sites s JOIN public.pmo_portfolio_projects pp ON pp.project_id = s.project_id WHERE pp.portfolio_id = $1 AND s.is_active'
      INTO ids USING scope_id;
    RETURN ids;
  END IF;
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND kind = 'project' THEN
    EXECUTE 'SELECT coalesce(array_agg(s.id), ''{}''::uuid[]) FROM public.sites s WHERE s.project_id = $1 AND s.is_active'
      INTO ids USING scope_id;
    RETURN ids;
  END IF;
  RETURN '{}'::uuid[];
END $$;

-- May the actor see this scope? System Admin sees all, and 'all' is
-- System Admin only: the 'all' snapshot is one shared row computed over
-- the whole estate, so letting a region-limited actor compute or read it
-- would leak other regions' aggregates and let a partial compute
-- overwrite the estate row. A portfolio or project member sees theirs
-- (J-1, when present); a site is visible when its region is visible.
CREATE OR REPLACE FUNCTION public.report_intel_can_view(p_scope_key text, p_actor uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; scope_id uuid; ok boolean := false;
BEGIN
  IF p_actor IS NULL THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(p_actor) THEN RETURN true; END IF;
  IF p_scope_key = 'all' THEN RETURN false; END IF;
  kind := split_part(p_scope_key, ':', 1);
  scope_id := (split_part(p_scope_key, ':', 2))::uuid;
  IF kind = 'site' THEN
    SELECT public.app_region_check(s.region_id) INTO ok FROM public.sites s WHERE s.id = scope_id;
    RETURN coalesce(ok, false);
  END IF;
  IF kind = 'portfolio' AND to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = $1 AND m.user_id = $2)' INTO ok USING scope_id, p_actor;
    RETURN coalesce(ok, false);
  END IF;
  IF kind = 'project' AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_can_view_project' AND pg_function_is_visible(oid)) THEN
    EXECUTE 'SELECT public.pmo_can_view_project($1, $2)' INTO ok USING p_actor, scope_id;
    RETURN coalesce(ok, false);
  END IF;
  RETURN false;
END $$;

-- Aggregate EVM over a set of sites from J-3 pmo_evm_status (one call per
-- site; the per-currency rows are summed, so multi-currency sites add
-- up). Returns the tiles, the conical EAC range and the S-curve, or
-- available:false with reasons when J-3 has not landed.
CREATE OR REPLACE FUNCTION public.report_intel_evm_for_sites(p_site_ids uuid[], p_ref_date date, p_points integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb; cur jsonb; pv numeric := 0; ev numeric := 0; ac numeric := 0; bac numeric := 0;
  n_valid int := 0; n_sites int := 0; spi numeric; cpi numeric; eac_mid numeric; eac_low numeric; eac_high numeric;
  cpi_hi numeric; cpi_lo numeric; rem numeric; reasons text[] := '{}'::text[]; curve jsonb := '[]'::jsonb;
  d0 date; d1 date; i int; dd date; pv_d numeric; have_j3 boolean;
BEGIN
  have_j3 := EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_evm_status' AND pg_function_is_visible(oid));
  IF NOT have_j3 THEN
    RETURN jsonb_build_object('available', false, 'spi', NULL, 'cpi', NULL, 'pv', NULL, 'ev', NULL, 'ac', NULL,
      'bac', NULL, 'eac_low', NULL, 'eac_mid', NULL, 'eac_high', NULL, 'vac', NULL, 's_curve', '[]'::jsonb,
      'sites_valid', 0, 'sites_total', coalesce(array_length(p_site_ids, 1), 0),
      'reasons', jsonb_build_array('pmo_evm_absent'));
  END IF;
  n_sites := coalesce(array_length(p_site_ids, 1), 0);
  IF n_sites = 0 THEN
    RETURN jsonb_build_object('available', false, 'spi', NULL, 'cpi', NULL, 'pv', NULL, 'ev', NULL, 'ac', NULL,
      'bac', NULL, 'eac_low', NULL, 'eac_mid', NULL, 'eac_high', NULL, 'vac', NULL, 's_curve', '[]'::jsonb,
      'sites_valid', 0, 'sites_total', 0, 'reasons', jsonb_build_array('no_sites'));
  END IF;
  FOR i IN 1 .. n_sites LOOP
    BEGIN
      EXECUTE 'SELECT public.pmo_evm_status($1)' INTO st USING p_site_ids[i];
    EXCEPTION WHEN OTHERS THEN
      reasons := array_append(reasons, 'evm_status_failed');
      CONTINUE;
    END;
    IF st IS NULL OR (st ->> 'status') <> 'valid' THEN
      reasons := array_append(reasons, coalesce((SELECT jsonb_array_elements_text(st -> 'reasons') LIMIT 1), 'evm_unavailable'));
      CONTINUE;
    END IF;
    n_valid := n_valid + 1;
    FOR cur IN SELECT jsonb_array_elements(coalesce(st -> 'currencies', '[]'::jsonb)) LOOP
      IF (cur ->> 'status') = 'valid' THEN
        pv := pv + coalesce((cur ->> 'planned')::numeric, 0);
        ev := ev + coalesce((cur ->> 'earned')::numeric, 0);
        ac := ac + coalesce((cur ->> 'actual')::numeric, 0);
        bac := bac + coalesce((cur ->> 'planned')::numeric, 0);
      END IF;
    END LOOP;
  END LOOP;
  IF n_valid = 0 THEN
    RETURN jsonb_build_object('available', false, 'spi', NULL, 'cpi', NULL, 'pv', NULL, 'ev', NULL, 'ac', NULL,
      'bac', NULL, 'eac_low', NULL, 'eac_mid', NULL, 'eac_high', NULL, 'vac', NULL, 's_curve', '[]'::jsonb,
      'sites_valid', 0, 'sites_total', n_sites, 'reasons', to_jsonb(coalesce(reasons, '{}'::text[])));
  END IF;
  spi := CASE WHEN pv > 0 THEN round(ev / pv, 2) ELSE NULL END;
  cpi := CASE WHEN ac > 0 THEN round(ev / ac, 2) ELSE NULL END;
  IF cpi IS NOT NULL AND cpi > 0 THEN
    eac_mid := round(bac / cpi, 2);
    cpi_hi := least(cpi * 1.10, 1.25);
    cpi_lo := greatest(cpi * 0.90, 0.10);
    rem := bac - ev;
    IF rem <= 0 THEN eac_low := ac; eac_high := ac;
    ELSE
      eac_low := round(ac + rem / cpi_hi, 2);
      eac_high := round(ac + rem / cpi_lo, 2);
    END IF;
  END IF;
  -- S-curve: PV from the approved baseline's dated entries; EV/AC only at the ref_date.
  IF to_regclass('public.baseline_entries') IS NOT NULL AND to_regclass('public.pmo_baseline_costs') IS NOT NULL THEN
    BEGIN
      EXECUTE $q$
        SELECT min(be.baseline_date), max(be.baseline_date)
          FROM public.baseline_entries be
         WHERE be.site_id = ANY ($1) AND be.baseline_date IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.baseline_versions bv WHERE bv.id = be.version_id AND bv.status = 'approved')
      $q$ INTO d0, d1 USING p_site_ids;
      IF d0 IS NOT NULL AND d1 IS NOT NULL THEN
        FOR i IN 0 .. greatest(p_points - 1, 1) LOOP
          dd := d0 + round(((d1 - d0) * i)::numeric / greatest(p_points - 1, 1))::int;
          EXECUTE $q$
            SELECT round(sum(c.planned_cost * (
                SELECT CASE WHEN count(*) FILTER (WHERE be2.baseline_date IS NOT NULL) = 0 THEN 0
                            ELSE count(*) FILTER (WHERE be2.baseline_date IS NOT NULL AND be2.baseline_date <= $2)::numeric
                               / count(*) FILTER (WHERE be2.baseline_date IS NOT NULL) END
                  FROM public.baseline_entries be2 WHERE be2.version_id = c.version_id AND be2.site_id = c.site_id)), 2)
              FROM public.pmo_baseline_costs c
             WHERE c.site_id = ANY ($1)
               AND EXISTS (SELECT 1 FROM public.baseline_versions bv WHERE bv.id = c.version_id AND bv.status = 'approved')
          $q$ INTO pv_d USING p_site_ids, dd;
          curve := curve || jsonb_build_object('date', dd, 'pv', coalesce(pv_d, 0),
            'ev', CASE WHEN dd = p_ref_date THEN ev ELSE NULL END,
            'ac', CASE WHEN dd = p_ref_date THEN ac ELSE NULL END);
        END LOOP;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      curve := '[]'::jsonb;
      reasons := array_append(reasons, 's_curve_failed');
    END;
  END IF;
  RETURN jsonb_build_object('available', true, 'spi', spi, 'cpi', cpi, 'pv', round(pv, 2), 'ev', round(ev, 2),
    'ac', round(ac, 2), 'bac', round(bac, 2), 'eac_low', eac_low, 'eac_mid', eac_mid, 'eac_high', eac_high,
    'vac', CASE WHEN eac_mid IS NULL THEN NULL ELSE round(bac - eac_mid, 2) END, 's_curve', curve,
    'sites_valid', n_valid, 'sites_total', n_sites, 'reasons', to_jsonb(coalesce(reasons, '{}'::text[])));
END $$;

-- The latest J-4 Monte Carlo run for one portfolio (p50/p80/p95 as stored;
-- J-4 stores no P85 — see the header note).
CREATE OR REPLACE FUNCTION public.report_intel_monte_carlo(p_portfolio_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF p_portfolio_id IS NULL THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('no_portfolio'));
  END IF;
  IF to_regclass('public.pmo_monte_carlo_runs') IS NULL OR to_regclass('public.pmo_monte_carlo_results') IS NULL THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('pmo_monte_carlo_absent'));
  END IF;
  BEGIN
    EXECUTE $q$
      SELECT jsonb_build_object('available', true, 'run_id', run.id, 'portfolio_id', run.portfolio_id,
          'iterations', run.iterations, 'confidence_pct', run.confidence_pct, 'seed', run.seed,
          'p50_finish_days', res.p50_finish_days, 'p80_finish_days', res.p80_finish_days, 'p95_finish_days', res.p95_finish_days,
          'p50_cost', res.p50_cost, 'p80_cost', res.p80_cost, 'p95_cost', res.p95_cost,
          'finish_date_p80', res.finish_date_p80, 'basis', res.basis, 'stored_at', res.stored_at,
          'percentiles', jsonb_build_array(50, 80, 95),
          'note', 'J-4 stores p50/p80/p95; the spec P85 needs a J-4 extension — nothing is interpolated.')
        FROM public.pmo_monte_carlo_runs run JOIN public.pmo_monte_carlo_results res ON res.run_id = run.id
       WHERE run.portfolio_id = $1 ORDER BY run.created_at DESC LIMIT 1
    $q$ INTO r USING p_portfolio_id;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('monte_carlo_read_failed'));
  END;
  IF r IS NULL THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('no_run'));
  END IF;
  RETURN r;
END $$;


-- The one health computation, read — never recomputed here. 'all' is the
-- dashboard rollup's own health (dash_overview, the computation behind
-- GET /dashboard/health #3921, banded by the health_score context of the
-- one thresholds store #1944); a site's score is its region score as
-- snapshotted by the health history (#3978) when that has landed. A
-- project/portfolio has no canonical score of its own yet: the snapshot
-- says unknown with source 'canonical_unavailable' and this engine only
-- contributes the subscore inputs (schedule/finance/scope/resources/
-- risks/benefits) to the one dictionary. Band vocabulary maps
-- green/amber/red to on_track/at_risk/off_track; no band edge lives here.
CREATE OR REPLACE FUNCTION public.report_intel_canonical_health(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; ref date; ov jsonb; h jsonb; score numeric; band text; src text := 'canonical_unavailable';
BEGIN
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  ref := coalesce(p_ref_date, CURRENT_DATE);
  IF kind = 'all' THEN
    BEGIN
      ov := public.dash_overview(ref, NULL::integer, NULL::text, NULL::text, NULL::text, true, NULL::text);
    EXCEPTION WHEN OTHERS THEN
      ov := NULL;
    END;
    h := ov -> 'health';
    score := (h ->> 'score')::numeric;
    band := CASE h ->> 'band' WHEN 'green' THEN 'on_track' WHEN 'amber' THEN 'at_risk' WHEN 'red' THEN 'off_track' END;
    IF score IS NOT NULL AND band IS NOT NULL THEN src := 'dashboard_rollup'; ELSE score := NULL; band := NULL; END IF;
  ELSIF kind = 'site' AND to_regclass('public.site_health_history') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT score::numeric, band FROM public.site_health_history WHERE site_id = $1 AND computed_date <= $2 ORDER BY computed_date DESC LIMIT 1'
        INTO score, band USING (split_part(p_scope_key, ':', 2))::uuid, ref;
    EXCEPTION WHEN OTHERS THEN
      score := NULL; band := NULL;
    END;
    band := CASE band WHEN 'green' THEN 'on_track' WHEN 'amber' THEN 'at_risk' WHEN 'red' THEN 'off_track' END;
    IF score IS NOT NULL AND band IS NOT NULL THEN src := 'site_health_history'; ELSE score := NULL; band := NULL; END IF;
  END IF;
  RETURN jsonb_build_object('score', score, 'band', coalesce(band, 'unknown'), 'source', src);
END $$;

-- 5. The compute engine (internal): one snapshot row per scope per date. ---
CREATE OR REPLACE FUNCTION public.report_intel_compute_row(p_scope_key text, p_ref_date date, p_cfg jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; ref date; site_ids uuid[]; n int := 0;
  sched numeric; sched_src text := 'none'; fin numeric; scope_s numeric; res numeric; load numeric;
  health numeric; band text; canon jsonb;
  evm jsonb; mc jsonb := jsonb_build_object('available', false, 'reasons', jsonb_build_array('no_portfolio'));
  pf jsonb := '{}'::jsonb; sources jsonb; pid uuid;
BEGIN
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  ref := coalesce(p_ref_date, CURRENT_DATE);
  site_ids := public.report_intel_site_ids(p_scope_key, p_actor);
  n := coalesce(array_length(site_ids, 1), 0);
  -- Schedule: the J-1 metric wins; otherwise the main task tables.
  sched := public.report_intel_metric(p_scope_key, 'progress_weighted', ref);
  IF sched IS NOT NULL THEN sched_src := 'pmo_metric'; END IF;
  IF sched IS NULL AND n > 0 THEN
    SELECT CASE WHEN count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')) = 0 THEN NULL
      ELSE round(100.0 * count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved')
        / count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')), 2) END
      INTO sched
      FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
     WHERE t.site_id = ANY (site_ids);
    IF sched IS NOT NULL THEN sched_src := 'main_tasks'; END IF;
  END IF;
  -- Scope: completed sites over active sites.
  IF n > 0 THEN
    SELECT CASE WHEN count(*) FILTER (WHERE overall_status <> 'cancelled') = 0 THEN NULL
      ELSE round(100.0 * count(*) FILTER (WHERE overall_status = 'completed')
        / count(*) FILTER (WHERE overall_status <> 'cancelled'), 2) END
      INTO scope_s FROM public.sites s WHERE s.id = ANY (site_ids);
  END IF;
  -- Finance + EVM (J-3 only; without it there is no finance score).
  evm := public.report_intel_evm_for_sites(site_ids, ref, coalesce((p_cfg ->> 's_curve_points')::int, 12));
  IF (evm ->> 'available')::boolean AND (evm ->> 'cpi') IS NOT NULL THEN
    fin := least((evm ->> 'cpi')::numeric, 1) * 100;
  END IF;
  -- Resources: the J-1 allocation-load metric (#3868 feed); 100 while the
  -- load is at or under capacity, then down one point per point over.
  load := public.report_intel_metric(p_scope_key, 'allocation_load_pct', ref);
  IF load IS NOT NULL THEN res := greatest(0, least(100, 100 - greatest(load - 100, 0))); END IF;
  -- Health: the one computation, read. The subscores above are inputs
  -- contributed to the one dictionary; they are never averaged here.
  canon := public.report_intel_canonical_health(p_scope_key, ref);
  health := (canon ->> 'score')::numeric;
  band := canon ->> 'band';
  -- Portfolio block + Monte Carlo (portfolio scope only).
  IF kind = 'portfolio' THEN
    pid := (split_part(p_scope_key, ':', 2))::uuid;
    pf := public.report_intel_portfolio_block(pid, ref, p_cfg, p_actor);
    mc := public.report_intel_monte_carlo(pid);
  ELSIF kind = 'project' THEN
    IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      BEGIN
        EXECUTE 'SELECT pp.portfolio_id FROM public.pmo_portfolio_projects pp WHERE pp.project_id = $1 LIMIT 1' INTO pid
          USING (split_part(p_scope_key, ':', 2))::uuid;
      EXCEPTION WHEN OTHERS THEN pid := NULL; END;
      -- The portfolio Monte Carlo belongs to the portfolio scope: a
      -- project viewer who is not a portfolio member must not read it
      -- through the project snapshot.
      IF pid IS NOT NULL AND public.report_intel_can_view('portfolio:' || pid::text, p_actor) THEN
        mc := public.report_intel_monte_carlo(pid);
      END IF;
    END IF;
  END IF;
  sources := jsonb_build_object(
    'metric_dictionary', CASE WHEN to_regclass('public.pmo_metric_values') IS NULL THEN 'absent' ELSE 'present' END,
    'evm', CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_evm_status' AND pg_function_is_visible(oid)) THEN 'present' ELSE 'absent' END,
    'monte_carlo', CASE WHEN to_regclass('public.pmo_monte_carlo_runs') IS NULL THEN 'absent' ELSE 'present' END,
    'portfolio', CASE WHEN to_regclass('public.pmo_portfolios') IS NULL THEN 'absent' ELSE 'present' END,
    'schedule', sched_src, 'health', canon ->> 'source',
    'risks', 'pending_r1_7', 'benefits', 'pending_r1_7');
  RETURN jsonb_build_object(
    'scope_key', p_scope_key, 'scope_kind', kind, 'ref_date', ref, 'computed_at', now(), 'computed_by', p_actor,
    'health_score', health, 'health_band', band, 'health_source', canon ->> 'source',
    'subscores', jsonb_build_object(
      'schedule', jsonb_build_object('value', sched, 'source', sched_src),
      'finance', jsonb_build_object('value', fin, 'source', CASE WHEN fin IS NULL THEN 'none' ELSE 'pmo_evm' END),
      'scope', jsonb_build_object('value', scope_s, 'source', CASE WHEN scope_s IS NULL THEN 'none' ELSE 'main_sites' END),
      'resources', jsonb_build_object('value', res, 'source', CASE WHEN res IS NULL THEN 'none' ELSE 'pmo_metric' END),
      'risks', jsonb_build_object('value', NULL, 'source', 'pending_r1_7'),
      'benefits', jsonb_build_object('value', NULL, 'source', 'pending_r1_7')),
    'evm', evm, 'monte_carlo', mc, 'portfolio', pf, 'sources', sources);
END $$;

-- Portfolio block (P1-1): J-1 rollup + portfolio health + investment
-- ranking. Strategic fit has no J-1 metric key yet, so it stays null.
CREATE OR REPLACE FUNCTION public.report_intel_portfolio_block(p_portfolio uuid, p_ref_date date, p_cfg jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rollup jsonb; members jsonb := '[]'::jsonb; m jsonb; h jsonb; rank jsonb := '[]'::jsonb;
  r int := 0; truncated boolean := false; hs numeric; ph numeric; band text; canon jsonb;
  fit numeric; total_sites int := 0;
BEGIN
  IF to_regclass('public.pmo_portfolios') IS NULL THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('pmo_portfolios_absent'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio) THEN
    -- A missing portfolio is unavailable data, not a failed compute: the
    -- public doors already refuse non-members with not_found before this
    -- internal block runs, so returning the reason here leaks nothing.
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('portfolio_not_found'));
  END IF;
  BEGIN
    EXECUTE 'SELECT public.pmo_portfolio_rollup($1, $2, $3)' INTO rollup USING p_portfolio, p_ref_date, p_actor;
  EXCEPTION WHEN OTHERS THEN
    rollup := NULL;
  END;
  IF rollup IS NULL THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('rollup_failed'));
  END IF;
  members := coalesce(rollup -> 'projects', '[]'::jsonb);
  FOR m IN SELECT * FROM jsonb_array_elements(members) LIMIT 101 LOOP
    r := r + 1;
    IF r > 100 THEN truncated := true; CONTINUE; END IF;
    h := public.report_intel_compute_row('project:' || (m ->> 'id'), p_ref_date, p_cfg, p_actor);
    hs := (h ->> 'health_score')::numeric;
    total_sites := total_sites + coalesce((m ->> 'sites')::int, 0);
    rank := rank || jsonb_build_object('project_id', m ->> 'id', 'code', m ->> 'code', 'name_en', m ->> 'name_en',
      'status', m ->> 'status', 'sites', (m ->> 'sites')::int, 'health_score', hs, 'health_band', h ->> 'health_band');
  END LOOP;
  rank := (SELECT coalesce(jsonb_agg(elem || jsonb_build_object('rank', rn)), '[]'::jsonb)
             FROM (SELECT value AS elem, row_number() OVER (ORDER BY (value ->> 'health_score')::numeric DESC NULLS LAST) AS rn
                     FROM jsonb_array_elements(rank)) s);
  -- Portfolio health is the one computation's, read — never a mean of
  -- member scores computed here.
  canon := public.report_intel_canonical_health('portfolio:' || p_portfolio::text, p_ref_date);
  ph := (canon ->> 'score')::numeric;
  band := canon ->> 'band';
  fit := public.report_intel_metric('portfolio:' || p_portfolio::text, 'strategic_fit', p_ref_date);
  RETURN jsonb_build_object('available', true, 'portfolio_id', p_portfolio, 'ref_date', p_ref_date,
    'totals', coalesce(rollup -> 'totals', '{}'::jsonb), 'projects_count', jsonb_array_length(members),
    'sites_count', total_sites, 'health_score', ph, 'health_band', band, 'health_source', canon ->> 'source',
    'strategic_fit', jsonb_build_object('value', fit, 'source', CASE WHEN fit IS NULL THEN 'pending_j1' ELSE 'pmo_metric' END),
    'ranking', rank, 'ranking_truncated', truncated,
    'partial', coalesce(rollup -> 'partial', 'false'::jsonb), 'excluded', coalesce(rollup -> 'excluded', '{}'::jsonb));
END $$;

-- One stored snapshot as JSON (shared by compute and get). --------------------
CREATE OR REPLACE FUNCTION public.report_intel_snapshot_json(r public.report_intelligence_snapshots) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('scope_key', r.scope_key, 'scope_kind', r.scope_kind, 'ref_date', r.ref_date,
    'computed_at', r.computed_at, 'computed_by', r.computed_by, 'health_score', r.health_score,
    'health_band', r.health_band, 'health_source', r.sources ->> 'health', 'subscores', r.subscores, 'evm', r.evm, 'monte_carlo', r.monte_carlo,
    'portfolio', r.portfolio, 'sources', r.sources)
$$;

-- 6. Public doors --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_intelligence_compute(p_scope_key text, p_ref_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); ref date; cfg jsonb; row jsonb; r public.report_intelligence_snapshots;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^(portfolio|project|site):[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>'', ''project:<uuid>'', ''site:<uuid>''.'))));
  END IF;
  cfg := (SELECT value FROM public.settings WHERE key = 'reports.intelligence');
  IF cfg IS NULL OR NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF NOT public.report_intel_can_view(p_scope_key, actor) THEN PERFORM public.wf_err('not_found'); END IF;
  ref := coalesce(p_ref_date, CURRENT_DATE);
  row := public.report_intel_compute_row(p_scope_key, ref, cfg, actor);
  INSERT INTO public.report_intelligence_snapshots
    (scope_key, scope_kind, ref_date, health_score, health_band, subscores, evm, monte_carlo, portfolio, sources, computed_by)
  VALUES (p_scope_key, row ->> 'scope_kind', ref, (row ->> 'health_score')::numeric, row ->> 'health_band',
    row -> 'subscores', row -> 'evm', row -> 'monte_carlo', row -> 'portfolio', row -> 'sources', actor)
  ON CONFLICT (scope_key, ref_date) DO UPDATE SET
    health_score = EXCLUDED.health_score, health_band = EXCLUDED.health_band, subscores = EXCLUDED.subscores,
    evm = EXCLUDED.evm, monte_carlo = EXCLUDED.monte_carlo, portfolio = EXCLUDED.portfolio,
    sources = EXCLUDED.sources, computed_by = EXCLUDED.computed_by, computed_at = now();
  SELECT * INTO r FROM public.report_intelligence_snapshots WHERE scope_key = p_scope_key AND ref_date = ref;
  -- Engine unification package C / audit 3.5: this recomputer is an INPUT
  -- contributor to the one dictionary (#3913): it records the health
  -- subscore metrics bottom-up with coverage and ref_date. It does not
  -- write health_score: the health computation has one source (#3921,
  -- thresholds store #1944). Guarded so absence of #3913 never breaks the
  -- snapshot; site scope has no dictionary scope and is skipped.
  IF (p_scope_key = 'all' OR p_scope_key ~ '^(portfolio|project):[0-9a-fA-F-]{36}$')
     AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_metric_value_record' AND pg_function_is_visible(oid)) THEN
    DECLARE sub record;
    BEGIN
      FOR sub IN SELECT e.key AS name, (e.value ->> 'value')::numeric AS val
                   FROM jsonb_each(coalesce(r.subscores, '{}'::jsonb)) e
                  WHERE e.key IN ('schedule','finance','scope','resources','risks','benefits')
      LOOP
        BEGIN
          EXECUTE 'SELECT public.pmo_metric_value_record($1, $2, $3, $4, $5, $6, $7, $8, $9)'
            USING p_scope_key, 'health_' || sub.name, ref, sub.val,
              CASE WHEN sub.val IS NULL THEN 0 ELSE 1 END::numeric, 1::numeric,
              'report_intelligence_compute',
              CASE WHEN sub.val IS NULL THEN 'unavailable' ELSE 'available' END,
              CASE WHEN sub.val IS NULL THEN 'Subscore input is not present for this scope and date.' ELSE NULL END;
        EXCEPTION WHEN OTHERS THEN RAISE WARNING 'p1 swallowed-error audit: %', SQLERRM;
        END;
      END LOOP;
    END;
  END IF;
  PERFORM public.log_audit_write('report_intelligence_compute', 'report_intelligence_snapshot', p_scope_key, NULL,
    public.report_intel_snapshot_json(r), 'intelligence compute');
  RETURN public.report_intel_snapshot_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.report_intelligence_get(p_scope_key text, p_ref_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r public.report_intelligence_snapshots; out jsonb; pid uuid;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^(portfolio|project|site):[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>'', ''project:<uuid>'', ''site:<uuid>''.'))));
  END IF;
  IF NOT public.report_intel_can_view(p_scope_key, actor) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO r FROM public.report_intelligence_snapshots
   WHERE scope_key = p_scope_key AND (p_ref_date IS NULL OR ref_date <= p_ref_date)
   ORDER BY ref_date DESC LIMIT 1;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No stored snapshot for this scope. Compute it first.'));
  END IF;
  out := public.report_intel_snapshot_json(r);
  -- The stored row is shared: a project snapshot computed by a portfolio
  -- member (or an admin) carries that portfolio's Monte Carlo, so the
  -- membership gate is re-checked for THIS reader, not only at compute
  -- time. A project viewer who is not a portfolio member reads the
  -- snapshot with Monte Carlo withheld, never the stored values.
  IF r.scope_kind = 'project' AND NOT public.app_user_is_system_admin(actor)
     AND coalesce((out -> 'monte_carlo' ->> 'available')::boolean, false) THEN
    pid := NULL;
    IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      BEGIN
        EXECUTE 'SELECT pp.portfolio_id FROM public.pmo_portfolio_projects pp WHERE pp.project_id = $1 LIMIT 1' INTO pid
          USING (split_part(p_scope_key, ':', 2))::uuid;
      EXCEPTION WHEN OTHERS THEN pid := NULL;
      END;
    END IF;
    IF pid IS NULL OR NOT public.report_intel_can_view('portfolio:' || pid::text, actor) THEN
      out := jsonb_set(out, '{monte_carlo}',
        jsonb_build_object('available', false, 'reasons', jsonb_build_array('portfolio_membership_required')));
    END IF;
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.report_portfolio_intelligence_json(p_portfolio uuid, p_ref_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r public.report_intelligence_snapshots; ref date;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_portfolio IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/portfolio', 'required', 'A portfolio id.')))); END IF;
  IF NOT public.report_intel_can_view('portfolio:' || p_portfolio::text, actor) THEN PERFORM public.wf_err('not_found'); END IF;
  ref := coalesce(p_ref_date, CURRENT_DATE);
  SELECT * INTO r FROM public.report_intelligence_snapshots
   WHERE scope_key = 'portfolio:' || p_portfolio::text AND ref_date <= ref ORDER BY ref_date DESC LIMIT 1;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No stored snapshot for this portfolio. Compute it first.'));
  END IF;
  RETURN jsonb_build_object('scope_key', r.scope_key, 'scope_kind', r.scope_kind, 'ref_date', r.ref_date,
    'computed_at', r.computed_at, 'health_score', r.health_score, 'health_band', r.health_band, 'health_source', r.sources ->> 'health',
    'subscores', r.subscores, 'evm', r.evm, 'monte_carlo', r.monte_carlo, 'portfolio', r.portfolio, 'sources', r.sources);
END $$;

CREATE OR REPLACE FUNCTION public.report_intelligence_purge() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb; n int;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF NOT public.app_user_is_system_admin(actor) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  cfg := (SELECT value FROM public.settings WHERE key = 'reports.intelligence');
  DELETE FROM public.report_intelligence_snapshots
   WHERE ref_date < CURRENT_DATE - coalesce((cfg ->> 'snapshot_retention_days')::int, 365);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('report_intelligence_purge', 'report_intelligence_snapshot', 'all', NULL,
    jsonb_build_object('purged', n), 'intelligence snapshot purge');
  RETURN jsonb_build_object('purged', n);
END $$;

-- 7. The data-reset plan keeps the new table (m-2; R1-1 pattern, patched in place)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('report_intelligence_snapshots' IN def) = 0 THEN
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no contractor_rules anchor'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''report_intelligence_snapshots''');
    EXECUTE def;
  END IF;
END $$;

-- 8. Audit entities map to the reports module (1085 pattern) ------------------
UPDATE public.settings s
   SET value = n.add || s.value, updated_at = now()
  FROM (SELECT jsonb_strip_nulls(jsonb_build_object('report_intelligence_snapshot', 'reports')) AS add) n
 WHERE s.key = 'logs.audit.entity_modules' AND jsonb_typeof(s.value) = 'object';

-- 9. Grants (1097 pattern) ------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_intelligence_snapshots TO sham_definer;
  GRANT SELECT, UPDATE ON public.report_intelligence_snapshots TO sham_reset_owner;
  FOREACH f IN ARRAY ARRAY['reports_intelligence_json()', 'admin_set_reports_intelligence(jsonb,text,integer)',
    'report_intel_metric(text,text,date)', 'report_intel_site_ids(text,uuid)', 'report_intel_can_view(text,uuid)',
    'report_intel_evm_for_sites(uuid[],date,integer)', 'report_intel_monte_carlo(uuid)', 'report_intel_canonical_health(text,date)',
    'report_intel_compute_row(text,date,jsonb,uuid)', 'report_intel_portfolio_block(uuid,date,jsonb,uuid)',
    'report_intel_snapshot_json(report_intelligence_snapshots)',
    'report_intelligence_compute(text,date)', 'report_intelligence_get(text,date)',
    'report_portfolio_intelligence_json(uuid,date)', 'report_intelligence_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION reports_intelligence_json(), admin_set_reports_intelligence(jsonb,text,integer),
      report_intelligence_compute(text,date), report_intelligence_get(text,date),
      report_portfolio_intelligence_json(uuid,date), report_intelligence_purge() TO sham_app;
  END IF;
END $$;
