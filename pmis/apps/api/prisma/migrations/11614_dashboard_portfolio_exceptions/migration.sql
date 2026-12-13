-- 11614_dashboard_portfolio_exceptions: server persistence for the exception-first portfolio
-- dashboard settings (dashboard.portfolio_exceptions) and the team / owner / go-live fields
-- of the portfolio rollup (P1 point 13; consumer #3870, foundation #3913).
-- Mirror: prisma/migrations/11614_dashboard_portfolio_exceptions/migration.sql (byte-identical).
--
-- WHAT THIS ADDS.
--   1. The setting dashboard.portfolio_exceptions: one versioned JSON document holding the full
--      exception settings (enabled, SPI/lag thresholds, decision window, max items, ordering,
--      region/unassigned inclusion, freshness warning, performance budget). Off by default:
--      nothing changes on deploy; an admin turns it on in Settings. Bilingual labels live in
--      the web i18n (pmo.exceptions_*); the stored document is language-neutral.
--   2. portfolio_exceptions_json() / admin_save_portfolio_exceptions(value, reason, version):
--      the read and the guarded write in the shape of portfolio_json / admin_save_portfolio
--      (2640): admin.settings edit for all regions, reason, If-Match, one audit row
--      portfolio_exceptions_update with before and after. The API validates every field again
--      (zod) before calling; the database re-checks the shape and the ranges.
--   3. projects.owner_user_id / projects.team_code / projects.go_live_date (nullable,
--      admin-set): the accountable owner person, the delivery team and the go-live date the
--      rollup carries per project, so exceptions name a person and a date instead of only a
--      project code. No value is invented: unset stays null and the page says unassigned.
-- RESET. The setting and the three columns are configuration (KEEP).

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('dashboard.portfolio_exceptions',
  '{"enabled":false,"spi_threshold":0.9,"lag_pp_threshold":10,"site_lag_pp_threshold":25,"decision_window_days":7,"max_items":10,"ordering":"severity","include_regions":true,"include_unassigned":true,"freshness_warn_days":7,"perf_p95_budget_ms":300}'::jsonb,
  'Exception-first portfolio dashboard (migration 11614): thresholds, decision window, ordering and budgets. Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Guarded: the projects table lands with the portfolio layer (2640); when it is already
-- present the columns are added here, otherwise #3913 (11613) adds the same columns.
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL;
    ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS team_code text CHECK (team_code IS NULL OR char_length(btrim(team_code)) BETWEEN 1 AND 60);
    ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS go_live_date date;
    CREATE INDEX IF NOT EXISTS projects_owner_user_idx ON public.projects (owner_user_id);
  END IF;
END $$;

-- The settings document with its version (seconds of the last change, 0 when never saved).
CREATE OR REPLACE FUNCTION public.portfolio_exceptions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"enabled":false,"spi_threshold":0.9,"lag_pp_threshold":10,"site_lag_pp_threshold":25,"decision_window_days":7,"max_items":10,"ordering":"severity","include_regions":true,"include_unassigned":true,"freshness_warn_days":7,"perf_p95_budget_ms":300}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.portfolio_exceptions';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

-- Guarded write: admin.settings edit for all regions, reason, If-Match, audited.
CREATE OR REPLACE FUNCTION public.admin_save_portfolio_exceptions(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.portfolio_exceptions', '{}'::jsonb, 'Exception-first portfolio dashboard (migration 11614). Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.portfolio_exceptions' FOR UPDATE;
  cur := public.portfolio_exceptions_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'required', 'The settings document is required.')));
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','include_regions','include_unassigned'] LOOP
    IF jsonb_typeof(p_value -> k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'required', k || ' (true or false) is required.')));
    END IF;
  END LOOP;
  IF (p_value ->> 'spi_threshold')::numeric NOT BETWEEN 0.5 AND 1
     OR (p_value ->> 'lag_pp_threshold')::numeric NOT BETWEEN 0 AND 100
     OR (p_value ->> 'site_lag_pp_threshold')::numeric NOT BETWEEN 0 AND 100
     OR (p_value ->> 'decision_window_days')::numeric NOT BETWEEN 1 AND 90
     OR (p_value ->> 'max_items')::numeric NOT BETWEEN 1 AND 50
     OR (p_value ->> 'freshness_warn_days')::numeric NOT BETWEEN 0 AND 90
     OR (p_value ->> 'perf_p95_budget_ms')::numeric NOT BETWEEN 50 AND 5000
     OR coalesce(p_value ->> 'ordering', '') NOT IN ('severity', 'next_date', 'lag') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'out_of_range', 'A threshold, window, budget or the ordering is out of range.')));
  END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings
     SET value = p_value - 'version' - 'updated_at' - 'updated_by',
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.portfolio_exceptions';
  after := public.portfolio_exceptions_json();
  PERFORM public.log_audit_write('portfolio_exceptions_update', 'setting', 'dashboard.portfolio_exceptions', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['portfolio_exceptions_json()', 'admin_save_portfolio_exceptions(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
  END LOOP;
END $$;

-- Settings registry (9639): declare dashboard.portfolio_exceptions once with its seed
-- default so the completeness check stays empty and an admin sees it in one place.
-- Off by default. Guarded: on a fresh install this migration runs before the registry
-- (9639) in lexical order, so 9657 declares the key there; on an existing install the
-- insert below runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('dashboard.portfolio_exceptions', 'dashboard', 'object', '{"enabled":false,"spi_threshold":0.9,"lag_pp_threshold":10,"site_lag_pp_threshold":25,"decision_window_days":7,"max_items":10,"ordering":"severity","include_regions":true,"include_unassigned":true,"freshness_warn_days":7,"perf_p95_budget_ms":300}'::jsonb, 'admin_save_portfolio_exceptions', '/settings/dashboard', 'Exception-first portfolio dashboard (migration 11614): thresholds, decision window, ordering and budgets. Off by default.',
   'dashboard portfolio exceptions (11614): key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"screens/dashboard","label_en":"Portfolio exceptions","label_ar":"استثناءات المحفظة","order":151}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/dashboard","en":"Dashboard settings screen","ar":"شاشة إعدادات لوحة المعلومات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
