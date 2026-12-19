-- 12413_pmo_hub_dashboard (contract 0.15.12413): one PMO dashboard, one tab per hub, live readings only.
-- Mirror: db/sql/12413_pmo_hub_dashboard.sql (kept byte-identical).
--
-- pmo_hub_dashboard_json() is the single reading behind the three hub tabs of the PMO dashboard
-- (PMO cycle items 19, 20, 21 and the dashboard part of 10 and 22):
--   finance  - the Financial Hub tab: committed funding, received disbursements, remaining to receive,
--              advances by state, open/overdue advances with the register's own amount-visibility rule
--              (finance_hub_advances / finance_hub_outstanding), outstanding by site, expenses by kind.
--   cars     - the Car Dispatcher Hub tab: fleet total/available/maintenance/out of service, bookings by
--              state, reserved, on trip, overdue return, waiting for a vehicle, booked days in the current
--              month, fleet expenses, vehicles by home region and bookings by site.
--   requests - the requests tab: advances waiting at the Financial Advisor, bookings waiting at the Car
--              Dispatcher, assignment letters awaiting PMO, open field trips, and what closed today.
-- Every number is derived at read time from pmo_funding_sources / pmo_funding_disbursements and the latest
-- versions of the car_dispatcher and financial_advances registers; no number is stored or hand-written, so
-- the tabs move by themselves as the hubs work. A signed-in actor is required; advance amounts follow the
-- same visibility rule as the Finance hub cards. No table, column, permission key or role change.


-- Settings and visibility by position and permission (PMO cycle item 18 part, 19-21):
-- the guarded key pmo.hub_dashboard holds, per tab, an enabled switch and the position
-- codes (roles catalogue, 12311) that may open it, plus the settlement warning days.
-- A tab is visible when enabled AND (System Admin, or one of its positions, or view
-- permission on the hub register); a hidden tab returns null and leaks no numbers.
-- Changed only through admin_set_pmo_hub_dashboard_settings (System Admin, reason,
-- step-up, If-Match, audited). The finance tab also carries balance / allocated /
-- spent / remaining and the same readings by project; the cars tab carries
-- utilisation and bookings by project. When the sister carriers merge their doors
-- (finance ledger #987: public.pmo_finance_hub_dashboard(uuid); fleet #3039:
-- public.fleet_pmo_report(date, date); unified requests #1399:
-- public.pmo_requests_dashboard(uuid)) those readings are merged in and win, so
-- the dashboard keeps one source of truth after those merges.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.hub_dashboard', '{"version": 1, "settle_warn_days": 30, "tabs": {
  "finance":  {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FIN_OFFICER"]},
  "cars":     {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FLEET_DISPATCHER"]},
  "requests": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FLEET_DISPATCHER", "PROJ_SUPPORT"]}
}}'::jsonb,
        'PMO hub dashboard (12413): one tab per hub (finance, cars, requests), each tab enabled and the positions that may open it, and the settlement warning days; changed only through admin_set_pmo_hub_dashboard_settings.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_pmo_hub_dashboard ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_hub_dashboard_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_hub_dashboard_delete ON settings;
CREATE TRIGGER b_settings_pmo_hub_dashboard BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.hub_dashboard') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_hub_dashboard_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.hub_dashboard' OR NEW.key = 'pmo.hub_dashboard') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_hub_dashboard_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.hub_dashboard') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION pmo_hub_actor_positions() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT r.code), ARRAY[]::text[])
  FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id AND r.is_active
  WHERE a.user_id = public.app_actor()
    AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
$$;

CREATE OR REPLACE FUNCTION pmo_hub_dashboard_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.hub_dashboard';
  RETURN jsonb_build_object(
    'version', coalesce((s.value ->> 'version')::int, 1),
    'settle_warn_days', coalesce((s.value ->> 'settle_warn_days')::int, 30),
    'tabs', coalesce(s.value -> 'tabs', '{}'::jsonb),
    'positions', to_jsonb(public.pmo_hub_actor_positions()),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'can_edit', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION admin_set_pmo_hub_dashboard_settings(p_settings jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; tab text; t jsonb; pos text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'PMO hub dashboard settings: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object'
     OR jsonb_typeof(p_settings -> 'tabs') <> 'object'
     OR (p_settings ->> 'settle_warn_days') !~ '^[0-9]+$'
     OR (p_settings ->> 'settle_warn_days')::int NOT BETWEEN 1 AND 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'Tabs and settlement warning days from 1 to 365.')));
  END IF;
  FOREACH tab IN ARRAY ARRAY['finance', 'cars', 'requests'] LOOP
    t := p_settings -> 'tabs' -> tab;
    IF t IS NULL OR jsonb_typeof(t -> 'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(t -> 'positions') <> 'array' OR jsonb_array_length(t -> 'positions') > 40 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/tabs/' || tab, 'invalid', 'Each tab needs an enabled switch and at most 40 position codes.')));
    END IF;
    FOR pos IN SELECT jsonb_array_elements_text(t -> 'positions') LOOP
      IF pos !~ '^[A-Z][A-Z0-9_]{1,59}$' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/tabs/' || tab || '/positions', 'invalid', 'Position codes are upper-case catalogue codes.')));
      END IF;
    END LOOP;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.hub_dashboard' FOR UPDATE;
  cur := public.pmo_hub_dashboard_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object(
      'version', (cur ->> 'version')::int + 1,
      'settle_warn_days', (p_settings ->> 'settle_warn_days')::int,
      'tabs', p_settings -> 'tabs'),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.hub_dashboard';
  PERFORM public.log_audit_write('pmo_hub_dashboard_settings_update', 'setting', 'pmo.hub_dashboard',
    jsonb_build_object('version', cur -> 'version', 'tabs', cur -> 'tabs', 'settle_warn_days', cur -> 'settle_warn_days'),
    jsonb_build_object('version', (cur ->> 'version')::int + 1, 'tabs', p_settings -> 'tabs', 'settle_warn_days', (p_settings ->> 'settle_warn_days')::int),
    btrim(p_reason));
  RETURN public.pmo_hub_dashboard_settings_json();
END $$;

CREATE OR REPLACE FUNCTION pmo_hub_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  today date := public.cal_today();
  adv record;
  finance jsonb; cars jsonb; requests jsonb;
  cfg jsonb;
  my_positions text[] := public.pmo_hub_actor_positions();
  is_admin boolean := public.app_actor_is_system_admin();
  fin_regs int[] := public.wf_actor_regions('financial_advances', 'view');
  car_regs int[] := public.wf_actor_regions('car_dispatcher', 'view');
  can_finance boolean; can_cars boolean; can_requests boolean;
  door jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'PMO hub dashboard: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;

  SELECT * INTO adv FROM public.finance_hub_advances(30);

  WITH latest AS (
    SELECT r.* FROM public.register_records r
    WHERE r.register_key IN ('car_dispatcher', 'financial_advances') AND r.state <> 'voided'
      AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
  ),
  vehicles AS (SELECT * FROM latest WHERE register_key = 'car_dispatcher' AND record_type = 'vehicle'),
  bookings AS (SELECT * FROM latest WHERE register_key = 'car_dispatcher' AND record_type = 'booking'),
  advances AS (SELECT * FROM latest WHERE register_key = 'financial_advances' AND record_type = 'advance'),
  expenses AS (SELECT * FROM latest WHERE register_key = 'financial_advances' AND record_type = 'expense')
  SELECT
    jsonb_build_object(
      'committed', coalesce((SELECT sum(committed_amount) FROM public.pmo_funding_sources WHERE status = 'active'), 0),
      'received', coalesce((SELECT sum(amount) FROM public.pmo_funding_disbursements), 0),
      'sources_active', (SELECT count(*) FROM public.pmo_funding_sources WHERE status = 'active'),
      'by_currency', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'committed', committed) ORDER BY currency)
        FROM (SELECT currency, sum(committed_amount) AS committed FROM public.pmo_funding_sources WHERE status = 'active' GROUP BY currency) c), '[]'::jsonb),
      'advances_open', adv.open_count,
      'advances_overdue', adv.overdue_count,
      'advances_open_amount', adv.open_amount,
      'advances_by_state', coalesce((SELECT jsonb_object_agg(coalesce(st, 'unknown'), n)
        FROM (SELECT data ->> 'advance_state' AS st, count(*) AS n FROM advances GROUP BY data ->> 'advance_state') s), '{}'::jsonb),
      'disbursed_total', coalesce((SELECT sum(nullif(data ->> 'disbursed_amount', '')::numeric) FROM advances
        WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')), 0),
      'allocated_total', coalesce((SELECT sum(coalesce(nullif(data ->> 'approved_amount', '')::numeric, nullif(data ->> 'requested_amount', '')::numeric, 0)) FROM advances
        WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')), 0),
      'expenses_total', coalesce((SELECT sum(nullif(data ->> 'amount', '')::numeric) FROM expenses), 0),
      'advances_due_7d', (SELECT count(*) FROM advances
        WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
          AND nullif(data ->> 'period_to', '')::date BETWEEN today AND today + 7),
      'advances_overdue_period', (SELECT count(*) FROM advances
        WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
          AND nullif(data ->> 'period_to', '')::date < today),
      'released_today', (SELECT count(*) FROM advances
        WHERE data ->> 'advance_state' IN ('settled', 'closed') AND updated_at::date = today),
      'by_work_reason', coalesce((SELECT jsonb_agg(jsonb_build_object('reason', reason, 'count', n) ORDER BY n DESC)
        FROM (SELECT reason, count(*) AS n FROM (
                SELECT jsonb_array_elements_text(coalesce(data -> 'work_reasons', '[]'::jsonb)) AS reason FROM advances
                UNION ALL SELECT data ->> 'purpose' FROM advances WHERE nullif(data ->> 'purpose', '') IS NOT NULL
              ) r WHERE nullif(reason, '') IS NOT NULL GROUP BY reason) g), '[]'::jsonb),
      'expenses_by_kind', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', kind, 'amount', amount, 'count', n) ORDER BY amount DESC)
        FROM (SELECT coalesce(data ->> 'expense_kind', 'Other') AS kind, sum(nullif(data ->> 'amount', '')::numeric) AS amount, count(*) AS n
              FROM expenses GROUP BY 1) e), '[]'::jsonb),
      'outstanding_by_site', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'site_id', site_id, 'site_code', site_code, 'site_name', site_name, 'site_name_ar', site_name_ar,
          'open_count', open_count, 'open_amount', open_amount) ORDER BY open_count DESC)
        FROM (SELECT * FROM public.finance_hub_outstanding() ORDER BY open_count DESC LIMIT 20) o), '[]'::jsonb)
    ),
    jsonb_build_object(
      'vehicles_total', (SELECT count(*) FROM vehicles),
      'vehicles_available', (SELECT count(*) FROM vehicles WHERE data ->> 'vehicle_status' = 'available'),
      'vehicles_maintenance', (SELECT count(*) FROM vehicles WHERE data ->> 'vehicle_status' = 'under_maintenance'),
      'vehicles_out_of_service', (SELECT count(*) FROM vehicles WHERE data ->> 'vehicle_status' = 'out_of_service'),
      'bookings_by_state', coalesce((SELECT jsonb_object_agg(coalesce(st, 'unknown'), n)
        FROM (SELECT data ->> 'booking_state' AS st, count(*) AS n FROM bookings GROUP BY data ->> 'booking_state') s), '{}'::jsonb),
      'bookings_reserved', (SELECT count(*) FROM bookings WHERE data ->> 'booking_state' = 'reserved'),
      'bookings_on_trip', (SELECT count(*) FROM bookings WHERE data ->> 'booking_state' = 'on_trip'),
      'bookings_waiting', (SELECT count(*) FROM bookings WHERE data ->> 'booking_state' IN ('requested', 'waiting_vehicle')),
      'bookings_overdue_return', (SELECT count(*) FROM bookings
        WHERE data ->> 'booking_state' IN ('reserved', 'on_trip') AND nullif(data ->> 'to_date', '')::date < today),
      'booked_days_month', coalesce((SELECT sum(greatest(0,
          least(nullif(data ->> 'to_date', '')::date, (date_trunc('month', today) + interval '1 month - 1 day')::date)
          - greatest(nullif(data ->> 'from_date', '')::date, date_trunc('month', today)::date) + 1))
        FROM bookings WHERE data ->> 'booking_state' IN ('reserved', 'on_trip', 'returned')
          AND nullif(data ->> 'from_date', '')::date <= (date_trunc('month', today) + interval '1 month - 1 day')::date
          AND nullif(data ->> 'to_date', '')::date >= date_trunc('month', today)::date), 0),
      'fleet_expenses', coalesce((SELECT sum(nullif(data ->> 'amount', '')::numeric) FROM expenses
        WHERE data ->> 'expense_kind' IN ('Fuel', 'Transport')), 0),
      'due_return_3d', (SELECT count(*) FROM bookings
        WHERE data ->> 'booking_state' IN ('reserved', 'on_trip')
          AND nullif(data ->> 'to_date', '')::date BETWEEN today AND today + 3),
      'freed_today', (SELECT count(*) FROM bookings WHERE data ->> 'booking_state' = 'returned' AND updated_at::date = today),
      'freeing_today', (SELECT count(*) FROM bookings
        WHERE data ->> 'booking_state' IN ('reserved', 'on_trip') AND nullif(data ->> 'to_date', '')::date = today),
      'by_work_reason', coalesce((SELECT jsonb_agg(jsonb_build_object('reason', reason, 'count', n) ORDER BY n DESC)
        FROM (SELECT reason, count(*) AS n FROM (
                SELECT jsonb_array_elements_text(coalesce(data -> 'work_reasons', '[]'::jsonb)) AS reason FROM bookings
                UNION ALL SELECT data ->> 'purpose' FROM bookings WHERE nullif(data ->> 'purpose', '') IS NOT NULL
              ) r WHERE nullif(reason, '') IS NOT NULL GROUP BY reason) g), '[]'::jsonb),
      'by_region', coalesce((SELECT jsonb_agg(jsonb_build_object('region', region, 'vehicles', n) ORDER BY n DESC)
        FROM (SELECT coalesce(data ->> 'home_region', 'unknown') AS region, count(*) AS n FROM vehicles GROUP BY 1) r), '[]'::jsonb),
      'by_site', coalesce((SELECT jsonb_agg(jsonb_build_object('site_id', site_id, 'bookings', n) ORDER BY n DESC)
        FROM (SELECT site_id, count(*) AS n FROM bookings
              WHERE site_id IS NOT NULL AND coalesce(data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')
              GROUP BY site_id ORDER BY n DESC LIMIT 20) s), '[]'::jsonb)
    ),
    jsonb_build_object(
      'at_financial_advisor', (SELECT count(*) FROM advances
        WHERE data ->> 'advance_state' IN ('requested', 'approved_for_disbursement')),
      'at_car_dispatcher', (SELECT count(*) FROM bookings
        WHERE data ->> 'booking_state' IN ('requested', 'waiting_vehicle')),
      'letters_awaiting_pmo', (SELECT count(*) FROM bookings
        WHERE coalesce((data ->> 'assignment_letter')::boolean, false)
          AND coalesce(data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')),
      'open_field_trips', (SELECT count(DISTINCT data ->> 'field_trip_ref') FROM latest
        WHERE nullif(data ->> 'field_trip_ref', '') IS NOT NULL
          AND coalesce(data ->> 'booking_state', data ->> 'advance_state', '') NOT IN ('returned', 'cancelled', 'settled', 'closed')),
      'closed_today', (SELECT count(*) FROM latest
        WHERE (data ->> 'booking_state' = 'returned' OR data ->> 'advance_state' IN ('settled', 'closed'))
          AND updated_at::date = today),
      'work_in_progress', (SELECT count(*) FROM bookings WHERE data ->> 'booking_state' IN ('reserved', 'on_trip'))
        + (SELECT count(*) FROM advances WHERE data ->> 'advance_state' IN ('disbursed', 'settlement_in_progress')),
      'deadlines_7d', (SELECT count(*) FROM bookings
          WHERE data ->> 'booking_state' IN ('reserved', 'on_trip')
            AND nullif(data ->> 'to_date', '')::date BETWEEN today AND today + 7)
        + (SELECT count(*) FROM advances
          WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
            AND nullif(data ->> 'period_to', '')::date BETWEEN today AND today + 7),
      'escalations', (SELECT count(*) FROM bookings
          WHERE data ->> 'booking_state' IN ('reserved', 'on_trip') AND nullif(data ->> 'to_date', '')::date < today)
        + (SELECT count(*) FROM advances
          WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
            AND nullif(data ->> 'period_to', '')::date < today)
        + (SELECT count(*) FROM bookings
          WHERE coalesce((data ->> 'assignment_letter')::boolean, false)
            AND coalesce(data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')),
      'plan_released_today', (SELECT count(*) FROM latest
        WHERE (data ->> 'booking_state' = 'returned' OR data ->> 'advance_state' IN ('settled', 'closed'))
          AND updated_at::date = today),
      'by_work_reason', coalesce((SELECT jsonb_agg(jsonb_build_object('reason', reason, 'count', n) ORDER BY n DESC)
        FROM (SELECT reason, count(*) AS n FROM (
                SELECT jsonb_array_elements_text(coalesce(data -> 'work_reasons', '[]'::jsonb)) AS reason FROM latest
                UNION ALL SELECT data ->> 'purpose' FROM latest WHERE nullif(data ->> 'purpose', '') IS NOT NULL
              ) r WHERE nullif(reason, '') IS NOT NULL GROUP BY reason) g), '[]'::jsonb),
      'three_requests', jsonb_build_object(
        'car', jsonb_build_object(
          'by_state', coalesce((SELECT jsonb_object_agg(coalesce(st, 'unknown'), n)
            FROM (SELECT data ->> 'booking_state' AS st, count(*) AS n FROM bookings GROUP BY data ->> 'booking_state') s), '{}'::jsonb),
          'open', (SELECT count(*) FROM bookings WHERE coalesce(data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')),
          'closed', (SELECT count(*) FROM bookings WHERE data ->> 'booking_state' IN ('returned', 'cancelled'))),
        'money', jsonb_build_object(
          'by_state', coalesce((SELECT jsonb_object_agg(coalesce(st, 'unknown'), n)
            FROM (SELECT data ->> 'advance_state' AS st, count(*) AS n FROM advances GROUP BY data ->> 'advance_state') s), '{}'::jsonb),
          'open', (SELECT count(*) FROM advances WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')),
          'closed', (SELECT count(*) FROM advances WHERE data ->> 'advance_state' IN ('settled', 'closed', 'cancelled'))),
        'letter', jsonb_build_object(
          'by_state', coalesce((SELECT jsonb_object_agg(coalesce(st, 'unknown'), n)
            FROM (SELECT data ->> 'booking_state' AS st, count(*) AS n FROM bookings
                  WHERE coalesce((data ->> 'assignment_letter')::boolean, false)
                  GROUP BY data ->> 'booking_state') s), '{}'::jsonb),
          'open', (SELECT count(*) FROM bookings WHERE coalesce((data ->> 'assignment_letter')::boolean, false)
            AND coalesce(data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')),
          'closed', (SELECT count(*) FROM bookings WHERE coalesce((data ->> 'assignment_letter')::boolean, false)
            AND data ->> 'booking_state' IN ('returned', 'cancelled'))))
    )
  INTO finance, cars, requests;

  finance := finance || jsonb_build_object(
    'remaining_to_receive', (finance ->> 'committed')::numeric - (finance ->> 'received')::numeric,
    'available_balance', (finance ->> 'received')::numeric - (finance ->> 'allocated_total')::numeric);


  -- By-project readings, utilisation, sister-carrier doors, visibility (see header).
  SELECT value INTO cfg FROM public.settings WHERE key = 'pmo.hub_dashboard';
  cfg := coalesce(cfg, '{"settle_warn_days": 30, "tabs": {}}'::jsonb);
  can_finance := coalesce((cfg -> 'tabs' -> 'finance' ->> 'enabled')::boolean, true)
    AND (is_admin
      OR my_positions && coalesce(ARRAY(SELECT jsonb_array_elements_text(cfg -> 'tabs' -> 'finance' -> 'positions')), ARRAY[]::text[])
      OR fin_regs IS NULL OR cardinality(fin_regs) > 0);
  can_cars := coalesce((cfg -> 'tabs' -> 'cars' ->> 'enabled')::boolean, true)
    AND (is_admin
      OR my_positions && coalesce(ARRAY(SELECT jsonb_array_elements_text(cfg -> 'tabs' -> 'cars' -> 'positions')), ARRAY[]::text[])
      OR car_regs IS NULL OR cardinality(car_regs) > 0);
  can_requests := coalesce((cfg -> 'tabs' -> 'requests' ->> 'enabled')::boolean, true)
    AND (is_admin
      OR my_positions && coalesce(ARRAY(SELECT jsonb_array_elements_text(cfg -> 'tabs' -> 'requests' -> 'positions')), ARRAY[]::text[])
      OR fin_regs IS NULL OR cardinality(fin_regs) > 0
      OR car_regs IS NULL OR cardinality(car_regs) > 0);

  finance := finance || jsonb_build_object(
    'source', 'pmo_finance_ledger',
    'balance', (finance ->> 'received')::numeric - (finance ->> 'expenses_total')::numeric,
    'allocated', (finance ->> 'committed')::numeric,
    'spent', (finance ->> 'expenses_total')::numeric,
    'remaining', (finance ->> 'committed')::numeric - (finance ->> 'expenses_total')::numeric,
    'open_advances', adv.open_count,
    'overdue_advances', adv.overdue_count,
    'open_advances_amount', adv.open_amount,
    'by_project', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'project_code' NULLS LAST)
      FROM (
        SELECT jsonb_build_object(
          'project_id', p.id, 'project_code', p.code,
          'allocated', coalesce(al.amount, 0), 'spent', coalesce(sp.amount, 0),
          'remaining', coalesce(al.amount, 0) - coalesce(sp.amount, 0),
          'open_advances', coalesce(ad.open_count, 0),
          'overdue_advances', coalesce(ad.overdue_count, 0)) AS x
        FROM public.projects p
        LEFT JOIN (
          SELECT st.project_id AS pid, sum(s.committed_amount) AS amount
          FROM public.pmo_funding_sources s JOIN public.sites st ON st.id = s.site_id
          WHERE s.status = 'active' GROUP BY st.project_id) al ON al.pid = p.id
        LEFT JOIN (
          SELECT st.project_id AS pid, sum(nullif(e.data ->> 'amount', '')::numeric) AS amount
          FROM public.fa_latest('financial_advances') e JOIN public.sites st ON st.id = e.site_id
          WHERE e.record_type = 'expense' AND e.state <> 'voided' GROUP BY st.project_id) sp ON sp.pid = p.id
        LEFT JOIN (
          SELECT st.project_id AS pid,
                 count(*) FILTER (WHERE coalesce(a.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')) AS open_count,
                 count(*) FILTER (WHERE a.data ->> 'advance_state' IN ('disbursed', 'settlement_in_progress')
                                    AND nullif(a.data ->> 'disbursed_date', '')::date < today - coalesce((cfg ->> 'settle_warn_days')::int, 30)) AS overdue_count
          FROM public.fa_latest('financial_advances') a JOIN public.sites st ON st.id = a.site_id
          WHERE a.record_type = 'advance' AND a.state <> 'voided'
            AND (fin_regs IS NULL OR a.is_global OR a.region_id = ANY(fin_regs))
          GROUP BY st.project_id) ad ON ad.pid = p.id
        WHERE al.amount IS NOT NULL OR sp.amount IS NOT NULL OR ad.open_count IS NOT NULL
      ) y), '[]'::jsonb));
  IF to_regprocedure('public.pmo_finance_hub_dashboard(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_finance_hub_dashboard(NULL::uuid)' INTO door;
    IF door IS NOT NULL THEN finance := finance || door || jsonb_build_object('source', 'pmo_finance_hub_dashboard'); END IF;
  END IF;

  cars := cars || jsonb_build_object(
    'source', 'car_dispatcher_register',
    'total', (cars ->> 'vehicles_total')::int,
    'available', (cars ->> 'vehicles_available')::int,
    'reserved', (cars ->> 'bookings_reserved')::int,
    'on_trip', (cars ->> 'bookings_on_trip')::int,
    'overdue', (cars ->> 'bookings_overdue_return')::int,
    'waiting', (cars ->> 'bookings_waiting')::int,
    'expenses', (cars ->> 'fleet_expenses')::numeric,
    'utilisation_percent', CASE WHEN (cars ->> 'vehicles_total')::int = 0 THEN 0
      ELSE round(100 * (cars ->> 'booked_days_month')::numeric
        / ((cars ->> 'vehicles_total')::int * extract(day FROM (date_trunc('month', today) + interval '1 month - 1 day'))), 2) END,
    'by_project', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'project_code' NULLS LAST)
      FROM (
        SELECT jsonb_build_object(
          'project_id', b.project_id, 'project_code', p.code, 'bookings', count(*),
          'reserved', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') = 'reserved'),
          'on_trip', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') = 'on_trip'),
          'waiting_vehicle', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') = 'waiting_vehicle'),
          'returned', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') = 'returned'),
          'overdue', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') IN ('reserved', 'on_trip')
                                    AND nullif(b.data ->> 'to_date', '')::date < today)) AS x
        FROM (
          SELECT r.data, coalesce(nullif(r.data ->> 'project_id', '')::uuid, st.project_id) AS project_id
          FROM public.fa_latest('car_dispatcher') r
          LEFT JOIN public.sites st ON st.id::text = r.data ->> 'site_id'
          WHERE r.record_type = 'booking' AND r.state <> 'voided') b
        LEFT JOIN public.projects p ON p.id = b.project_id
        GROUP BY b.project_id, p.code
      ) y), '[]'::jsonb));
  IF to_regprocedure('public.fleet_pmo_report(date,date)') IS NOT NULL THEN
    EXECUTE 'SELECT public.fleet_pmo_report($1, $2)' INTO door USING today - 30, today;
    IF door IS NOT NULL THEN
      cars := cars || jsonb_build_object(
        'source', 'fleet_pmo_report',
        'utilisation_percent', coalesce((door ->> 'utilisation_percent')::numeric, (cars ->> 'utilisation_percent')::numeric),
        'by_project', coalesce(door -> 'by_project', cars -> 'by_project'),
        'overdue_returns', coalesce(door -> 'overdue_returns', '[]'::jsonb));
    END IF;
  END IF;

  requests := requests || jsonb_build_object(
    'source', 'registers',
    'at_advisor', (requests ->> 'at_financial_advisor')::int,
    'at_dispatcher', (requests ->> 'at_car_dispatcher')::int,
    'assignment_drafts_waiting_pmo', (requests ->> 'letters_awaiting_pmo')::int);
  IF to_regprocedure('public.pmo_requests_dashboard(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_requests_dashboard(NULL::uuid)' INTO door;
    IF door IS NOT NULL THEN requests := requests || door || jsonb_build_object('source', 'pmo_requests_dashboard'); END IF;
  END IF;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'positions', to_jsonb(my_positions),
    'visibility', jsonb_build_object('finance', can_finance, 'cars', can_cars, 'requests', can_requests),
    'finance', CASE WHEN can_finance THEN finance ELSE NULL END,
    'cars', CASE WHEN can_cars THEN cars ELSE NULL END,
    'requests', CASE WHEN can_requests THEN requests ELSE NULL END);

END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER FUNCTION pmo_hub_dashboard_json() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION pmo_hub_dashboard_json() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION pmo_hub_dashboard_json() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_hub_dashboard_json() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_hub_dashboard_json() TO sham_app;
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'pmo_hub_actor_positions()',
    'pmo_hub_dashboard_settings_json()',
    'admin_set_pmo_hub_dashboard_settings(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Acceptance repair (within the 100): the four settings keys seeded by 10285/10286/12413 are declared
-- once in the central settings registry (completeness), with their seed defaults, owner doors and the
-- PMO dashboards screen; and the two tables of 10285/10286 are classified KEEP in data_reset_plan()
-- (dashboards created from a template and per-user prefs survive a project data reset, as
-- docs/ops/data-reset.md already states), patching the stored function text idempotently (0361 pattern).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.dashboard_templates', 'pmo', 'object', '{"version": 1, "templates": [{"key": "program", "title_en": "Program", "title_ar": "البرنامج", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "program-projects", "board": "portfolio", "kind": "list", "widget_code": "program-projects", "metric_key": null}, {"key": "project-health", "board": "portfolio", "kind": "health", "widget_code": "project-health", "metric_key": "portfolio_health"}, {"key": "upcoming-milestones", "board": "intelligence", "kind": "milestones", "widget_code": "upcoming-milestones", "metric_key": null}, {"key": "program-risks", "board": "intelligence", "kind": "risks", "widget_code": "program-risks", "metric_key": "risk_exposure"}]}, {"key": "contracts", "title_en": "Contracts", "title_ar": "العقود", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "contracts-table", "board": "portfolio", "kind": "table", "widget_code": "contracts-table", "metric_key": null}, {"key": "contracts-value", "board": "portfolio", "kind": "value", "widget_code": "contracts-value", "metric_key": "contracts_value"}, {"key": "contracts-due", "board": "intelligence", "kind": "due-dates", "widget_code": "contracts-due", "metric_key": null}, {"key": "contracts-at-risk", "board": "intelligence", "kind": "risks", "widget_code": "contracts-at-risk", "metric_key": "contracts_at_risk"}]}, {"key": "finance", "title_en": "Finance", "title_ar": "المالية", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "portfolio-budget", "board": "portfolio", "kind": "budget", "widget_code": "portfolio-budget", "metric_key": "portfolio_budget"}, {"key": "cpi-deviation", "board": "intelligence", "kind": "evm", "widget_code": "cpi-deviation", "metric_key": "cpi"}, {"key": "financial-s-curve", "board": "intelligence", "kind": "chart", "widget_code": "financial-s-curve", "metric_key": "earned_value"}, {"key": "eac-forecast", "board": "project", "kind": "forecast", "widget_code": "eac-forecast", "metric_key": "eac"}]}]}'::jsonb, 'admin_set_pmo_dashboard_templates', '/pmo/dashboards', 'PMO dashboard templates (10285): program, contracts and finance templates with their tiles, enablement and scopes.', 'pmo dashboards (10285/12413): key seeded by its migration, declared with its owner door', now(), ARRAY['global'], '{"required_keys":["version","templates"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO dashboard templates","label_ar":"قوالب لوحات PMO","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات PMO"}]'::jsonb),
  ('pmo.dashboard_defaults', 'pmo', 'object', '{"executive": "portfolio", "pmo": "intelligence", "delivery": "project"}'::jsonb, 'admin_set_pmo_dashboard_defaults', '/pmo/dashboards', 'Default PMO dashboards per role (10286): executive, PMO and delivery map to a board.', 'pmo dashboards (10286/12413): key seeded by its migration, declared with its owner door', now(), ARRAY['global'], '{"required_keys":["executive","pmo","delivery"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"Default PMO dashboards per role","label_ar":"لوحات PMO الافتراضية حسب الدور","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات PMO"}]'::jsonb),
  ('pmo.cross_filter_boards', 'pmo', 'object', '{"enabled": true, "boards": ["portfolio", "intelligence", "project"]}'::jsonb, 'admin_set_pmo_cross_filter_boards', '/pmo/dashboards', 'Boards that take part in the shared cross-filter (10286): all PMO boards by default.', 'pmo dashboards (10286/12413): key seeded by its migration, declared with its owner door', now(), ARRAY['global'], '{"required_keys":["enabled","boards"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO cross-filter boards","label_ar":"لوحات التصفية المشتركة في PMO","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات PMO"}]'::jsonb),
  ('pmo.hub_dashboard', 'pmo', 'object', '{"version": 1, "settle_warn_days": 30, "tabs": {"finance": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FIN_OFFICER"]}, "cars": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FLEET_DISPATCHER"]}, "requests": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FLEET_DISPATCHER", "PROJ_SUPPORT"]}}}'::jsonb, 'admin_set_pmo_hub_dashboard_settings', '/pmo/dashboards', 'PMO hub dashboard (12413): one tab per hub (finance, cars, requests), each tab enabled and the positions that may open it, and the settlement warning days.', 'pmo hub dashboard (12413): key seeded by its migration, declared with its owner door', now(), ARRAY['global'], '{"required_keys":["version","settle_warn_days","tabs"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO hub dashboard tabs","label_ar":"تبويبات لوحة مراكز PMO","order":103}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات PMO"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_dashboards''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''pmo_dashboards'', ''pmo_user_prefs''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.pmo_dashboards TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.pmo_user_prefs TO pmis_reset_owner;
