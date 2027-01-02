-- 9684_timesheet_actuals (PMO bundle J-3, 3e, 2026-12-11): the timesheet actuals feed (H-08).
-- Mirror: db/sql/9684_timesheet_actuals.sql (kept byte-identical).
--
-- WHAT. The weekly timesheets of migration 1452 feed earned value and task completion: approved
-- weeks only while pmo_baseline.require_approved_weeks is on (a submitted week that is not approved
-- yet is not an actual), unbillable entries count while pmo_baseline.include_unbillable is on, and
-- the week of an entry follows the time-tracking week start. pmo_task_actuals lists every task of a
-- site with its hours and labour cost; pmo_actuals_summary adds the site completion percentage (the
-- approved share of the milestone-counting tasks, the rule of 0.15.594) and the labour cost grouped
-- by currency. There is no hourly rate anywhere on main, so this migration adds it: one rate per
-- person, in the currency it is paid in (pmo_person_rates), falling back to the default hourly rate
-- (pmo_baseline.default_hourly_rate, 0 = unset). When hours exist but no rate exists anywhere the
-- cost is unknown, not zero — the summary says so (cost_available false) and the cost matching of
-- migration 9681 records the match incomplete, which keeps earned value 'unavailable' instead of
-- publishing a cost built on a missing rate. This feed is what unblocks the M06 verification
-- constraint (a manual realised value becomes a fed actual). Benefit measurement keeps both feeds
-- (decision q-3): automatic actuals where a source exists, declared manual entry where not — the
-- manual path is the existing benefit review of PMO-11 (#3864), untouched here.
--
-- WHO. Writes: a System Admin only (pmo_baseline_scope, migration 9680). Reads: the caller's
-- regions of sites view. Every write carries a reason and is audited. Rates are configuration
-- (KEEP in the data reset plan): a reset clears project data, not the rates people are paid at.
-- Spec: docs/specs/pmo-bundle-j3-baseline-measurement.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_person_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL REFERENCES public.users (id),
  hourly_rate numeric(12,2) NOT NULL CHECK (hourly_rate >= 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  effective_from date NOT NULL DEFAULT CURRENT_DATE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_id)
);

ALTER TABLE public.pmo_person_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_person_rates FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_person_rates FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_person_rates FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- Save one person's hourly rate (upsert; 0 is allowed and means "no rate", so a
-- cost built on it is unknown, not free). One rate per person: the currency recorded is the
-- currency the rate is paid in, and matching in another currency falls back to the default rate.
CREATE OR REPLACE FUNCTION public.pmo_person_rate_save(p_person_id uuid, p_hourly_rate numeric, p_currency text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur text := upper(btrim(coalesce(p_currency, ''))); u record;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT id INTO u FROM public.users WHERE id = p_person_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/currency', 'code', 'invalid', 'message', 'A three-letter currency code.'))));
  END IF;
  IF p_hourly_rate IS NULL OR p_hourly_rate < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/hourly_rate', 'code', 'invalid', 'message', 'An hourly rate of 0 or more.'))));
  END IF;
  INSERT INTO public.pmo_person_rates (person_id, hourly_rate, currency, created_by)
  VALUES (p_person_id, p_hourly_rate, cur, public.app_actor())
  ON CONFLICT (person_id) DO UPDATE SET hourly_rate = EXCLUDED.hourly_rate, currency = EXCLUDED.currency, effective_from = CURRENT_DATE, updated_at = now();
  PERFORM public.log_audit_write('person_rate_save', 'person_rate', p_person_id::text, NULL,
    jsonb_build_object('currency', cur, 'hourly_rate', p_hourly_rate), btrim(p_reason), NULL, NULL);
  RETURN jsonb_build_object('person_id', p_person_id, 'currency', cur, 'hourly_rate', p_hourly_rate);
END $$;

-- Every task of a site with its timesheet hours and labour cost. Only entries of submitted weeks
-- count, and only approved ones while pmo_baseline.require_approved_weeks is on. The labour cost
-- is summed per entry at that person's rate (else the default hourly rate); it is null when any
-- entry of the task has no rate anywhere.
CREATE OR REPLACE FUNCTION public.pmo_task_actuals(p_site_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; s public.sites%ROWTYPE; cfg jsonb := public.pmo_baseline_cfg(); ws text := public.time_cfg() ->> 'week_start'; rows jsonb;
BEGIN
  regs := public.pmo_baseline_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site_id;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('task_id', x.task_id, 'task_code', x.task_code, 'state', x.state,
           'minutes', x.minutes, 'hours', round(x.minutes / 60.0, 2), 'billable_minutes', x.billable_minutes,
           'labour_cost', x.labour_cost, 'cost_available', x.cost_available)
         ORDER BY x.task_code, x.task_id), '[]'::jsonb) INTO rows
    FROM (SELECT t.id AS task_id, td.code AS task_code, t.state::text AS state,
                 coalesce(sum(e.minutes), 0)::int AS minutes,
                 coalesce(sum(e.minutes) FILTER (WHERE e.billable), 0)::int AS billable_minutes,
                 CASE WHEN coalesce(bool_or(e.minutes IS NOT NULL AND r.hourly_rate IS NULL AND (cfg ->> 'default_hourly_rate')::numeric <= 0), false)
                      THEN NULL ELSE round(coalesce(sum(e.minutes / 60.0 * coalesce(r.hourly_rate, (cfg ->> 'default_hourly_rate')::numeric)), 0), 2) END AS labour_cost,
                 NOT coalesce(bool_or(e.minutes IS NOT NULL AND r.hourly_rate IS NULL AND (cfg ->> 'default_hourly_rate')::numeric <= 0), false) AS cost_available
            FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
            LEFT JOIN public.time_entries e ON e.task_id = t.id
              AND ((cfg ->> 'include_unbillable')::boolean OR e.billable)
              AND EXISTS (SELECT 1 FROM public.timesheet_weeks w
                           WHERE w.person_id = e.person_id AND w.week_start = public.time_week_of(e.day, ws)
                             AND (w.state = 'approved' OR (NOT (cfg ->> 'require_approved_weeks')::boolean AND w.state = 'submitted')))
            LEFT JOIN public.pmo_person_rates r ON r.person_id = e.person_id
           WHERE t.site_id = p_site_id GROUP BY t.id, td.code, t.state) x;
  RETURN jsonb_build_object('site_id', p_site_id, 'tasks', rows);
END $$;

-- The actuals summary of a site: task completion, hours, and labour cost grouped by currency
-- (the currency of each person's rate; entries covered only by the default hourly rate sit in the
-- currency-agnostic default bucket). cost_available is false when hours exist but no rate exists
-- anywhere (unknown, not zero).
CREATE OR REPLACE FUNCTION public.pmo_actuals_summary(p_site_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE act jsonb := public.pmo_task_actuals(p_site_id); prog jsonb := public.pmo_task_progress(p_site_id);
  cfg jsonb := public.pmo_baseline_cfg(); ws text := public.time_cfg() ->> 'week_start';
  today date := public.cal_today(); hrs numeric; by_cur jsonb; def_hours numeric; def_cost numeric;
  no_rate_hours numeric; weeks_appr int; weeks_subm int;
BEGIN
  SELECT coalesce(sum((t ->> 'hours')::numeric), 0) INTO hrs FROM jsonb_array_elements(act -> 'tasks') t;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'hours', round(g.hours, 2),
           'cost', round(g.cost, 2)) ORDER BY g.currency), '[]'::jsonb) INTO by_cur
    FROM (SELECT r.currency, sum(e.minutes / 60.0) AS hours, sum(e.minutes / 60.0 * r.hourly_rate) AS cost
            FROM public.time_entries e JOIN public.task_instances t ON t.id = e.task_id
            JOIN public.pmo_person_rates r ON r.person_id = e.person_id
           WHERE t.site_id = p_site_id AND ((cfg ->> 'include_unbillable')::boolean OR e.billable)
             AND EXISTS (SELECT 1 FROM public.timesheet_weeks w
                          WHERE w.person_id = e.person_id AND w.week_start = public.time_week_of(e.day, ws)
                            AND (w.state = 'approved' OR (NOT (cfg ->> 'require_approved_weeks')::boolean AND w.state = 'submitted')))
           GROUP BY r.currency) g;
  SELECT coalesce(sum(e.minutes), 0) / 60.0 INTO def_hours
    FROM public.time_entries e JOIN public.task_instances t ON t.id = e.task_id
   WHERE t.site_id = p_site_id AND ((cfg ->> 'include_unbillable')::boolean OR e.billable)
     AND NOT EXISTS (SELECT 1 FROM public.pmo_person_rates r WHERE r.person_id = e.person_id)
     AND EXISTS (SELECT 1 FROM public.timesheet_weeks w
                  WHERE w.person_id = e.person_id AND w.week_start = public.time_week_of(e.day, ws)
                    AND (w.state = 'approved' OR (NOT (cfg ->> 'require_approved_weeks')::boolean AND w.state = 'submitted')));
  IF (cfg ->> 'default_hourly_rate')::numeric > 0 THEN def_cost := round(def_hours * (cfg ->> 'default_hourly_rate')::numeric, 2); no_rate_hours := 0;
  ELSE def_cost := NULL; no_rate_hours := round(def_hours, 2); END IF;
  SELECT count(*) FILTER (WHERE state = 'approved'), count(*) FILTER (WHERE state = 'submitted')
    INTO weeks_appr, weeks_subm FROM public.timesheet_weeks w
   WHERE EXISTS (SELECT 1 FROM public.time_entries e JOIN public.task_instances t ON t.id = e.task_id
                  WHERE e.person_id = w.person_id AND t.site_id = p_site_id
                    AND w.week_start = public.time_week_of(e.day, (public.time_cfg() ->> 'week_start')));
  RETURN jsonb_build_object('site_id', p_site_id, 'completion_pct', prog -> 'progress_pct',
    'tasks_total', prog -> 'total', 'tasks_done', prog -> 'done',
    'hours_total', round(hrs, 2), 'hours_without_rate', no_rate_hours,
    'labour_by_currency', by_cur, 'default_rate_hours', round(def_hours, 2), 'default_rate_cost', def_cost,
    'cost_available', no_rate_hours = 0,
    'weeks_approved', weeks_appr, 'weeks_submitted_not_approved', weeks_subm,
    'tasks', act -> 'tasks', 'as_of', today);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_person_rates TO pmis_definer;
GRANT SELECT, UPDATE ON public.pmo_person_rates TO pmis_reset_owner;
GRANT SELECT ON public.users, public.time_entries, public.timesheet_weeks, public.task_instances, public.task_definitions, public.sites, public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_person_rate_save(uuid,numeric,text,text)', 'pmo_task_actuals(uuid)', 'pmo_actuals_summary(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_person_rate_save(uuid, numeric, text, text), public.pmo_task_actuals(uuid), public.pmo_actuals_summary(uuid) TO pmis_app;
    GRANT SELECT ON public.pmo_person_rates TO pmis_app;
    -- Revoke from both app roles in one statement (sham_app is granted directly).
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pmo_person_rates FROM %s',
        (SELECT string_agg(rolname, ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END IF;
END $$;

-- Data reset coverage (0152): rates are configuration (KEEP), like the other configuration
-- tables: a reset clears project data, not the rates people are paid at.
DO $$
DECLARE def text; anchor text := '''settings'', ''nav_item_catalogue'', ''master_columns'', ''master_header_aliases'', ''regions'', ''region_aliases'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_person_rates''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN
      anchor := '''settings'',';
      IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep list anchor was not found'; END IF;
    END IF;
    def := replace(def, anchor, anchor || ' ''pmo_person_rates'',');
    EXECUTE def;
  END IF;
END $$;
