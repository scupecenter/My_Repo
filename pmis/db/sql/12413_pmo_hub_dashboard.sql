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

CREATE OR REPLACE FUNCTION pmo_hub_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  today date := public.cal_today();
  adv record;
  finance jsonb; cars jsonb; requests jsonb;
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
      'advances_by_state', coalesce((SELECT jsonb_object_agg(coalesce(data ->> 'advance_state', 'unknown'), n)
        FROM (SELECT data, count(*) AS n FROM advances GROUP BY data ->> 'advance_state') s), '{}'::jsonb),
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
      'bookings_by_state', coalesce((SELECT jsonb_object_agg(coalesce(data ->> 'booking_state', 'unknown'), n)
        FROM (SELECT data, count(*) AS n FROM bookings GROUP BY data ->> 'booking_state') s), '{}'::jsonb),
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
          'by_state', coalesce((SELECT jsonb_object_agg(coalesce(data ->> 'booking_state', 'unknown'), n)
            FROM (SELECT data, count(*) AS n FROM bookings GROUP BY data ->> 'booking_state') s), '{}'::jsonb),
          'open', (SELECT count(*) FROM bookings WHERE coalesce(data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')),
          'closed', (SELECT count(*) FROM bookings WHERE data ->> 'booking_state' IN ('returned', 'cancelled'))),
        'money', jsonb_build_object(
          'by_state', coalesce((SELECT jsonb_object_agg(coalesce(data ->> 'advance_state', 'unknown'), n)
            FROM (SELECT data, count(*) AS n FROM advances GROUP BY data ->> 'advance_state') s), '{}'::jsonb),
          'open', (SELECT count(*) FROM advances WHERE coalesce(data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')),
          'closed', (SELECT count(*) FROM advances WHERE data ->> 'advance_state' IN ('settled', 'closed', 'cancelled'))),
        'letter', jsonb_build_object(
          'by_state', coalesce((SELECT jsonb_object_agg(coalesce(data ->> 'booking_state', 'unknown'), n)
            FROM (SELECT data, count(*) AS n FROM bookings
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

  RETURN jsonb_build_object('generated_at', now(), 'finance', finance, 'cars', cars, 'requests', requests);
END $$;

DO $$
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
END $$;
