-- 12429: Car Dispatcher is a PMO-central fleet (Ahmed, 2026-12-19).
-- One PMO-owned vehicle inventory, allocated by the PMO Car Dispatcher to projects.
-- Home region stays operational information only; it never fragments management.
-- Additive and safe to repeat. Mirror: apps/api/prisma/migrations/12429_fleet_pmo_central/migration.sql

-- 1. The position: explicitly a PMO position in the unified catalogue (roles).
UPDATE public.roles
SET name_en = 'PMO Car Dispatcher',
    name_ar = 'مسؤول سيارات مكتب إدارة المشاريع',
    description_en = 'PMO position: owns the central PMO vehicle inventory and allocates vehicles to projects, receives returns and reports fleet use by project.',
    description_ar = 'منصب في مكتب إدارة المشاريع: يملك مخزون سيارات المكتب المركزي ويخصص السيارات للمشاريع ويستلم الإرجاع ويبلغ عن استخدام الأسطول بحسب المشروع.',
    default_all_regions = true,
    default_all_modules = false,
    can_hold_matrix_levels = true
WHERE code = 'FLEET_DISPATCHER';
-- dashboard_tabs arrives with the positions catalogue (12311); set it where present.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'roles' AND column_name = 'dashboard_tabs') THEN
    UPDATE public.roles SET dashboard_tabs = ARRAY['pmo','cw','te']::text[] WHERE code = 'FLEET_DISPATCHER';
  END IF;
END $$;
INSERT INTO public.role_default_modules (role_id, module_key)
SELECT id, 'car_dispatcher' FROM public.roles WHERE code = 'FLEET_DISPATCHER'
ON CONFLICT DO NOTHING;

-- 2. Register ownership/settings: the fleet belongs to PMO, managed centrally.
UPDATE public.register_definitions
SET rules = coalesce(rules, '{}'::jsonb) || jsonb_build_object(
      'pmo_central', true,
      'fleet_owner', 'PMO',
      'dispatcher_role', 'FLEET_DISPATCHER',
      'allocation_scope', 'project',
      'home_region_operational_only', true,
      'return_handover_required', true)
WHERE register_key = 'car_dispatcher';

-- 3. Fields shown by the existing register screens (settings/data entry only after this).
INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('car_dispatcher', 'fleet_owner', 'Fleet owner', 'مالك الأسطول', 'text', false, false, true, NULL, true, 'Vehicle', 5, NULL),
  ('car_dispatcher', 'project_id', 'Project', 'المشروع', 'text', false, false, true, NULL, true, 'Booking', 207, NULL),
  ('car_dispatcher', 'project_code', 'Project code', 'رمز المشروع', 'text', false, false, true, NULL, true, 'Booking', 208, NULL),
  ('car_dispatcher', 'pmo_request_id', 'PMO request', 'طلب مكتب إدارة المشاريع', 'text', false, false, true, NULL, true, 'Booking', 209, NULL),
  ('car_dispatcher', 'return_odometer_km', 'Return odometer (km)', 'عداد الإرجاع (كم)', 'number', false, true, false, NULL, true, 'Return', 300, NULL),
  ('car_dispatcher', 'return_fuel_percent', 'Return fuel (%)', 'وقود الإرجاع (%)', 'number', false, true, false, NULL, true, 'Return', 310, NULL),
  ('car_dispatcher', 'return_damage', 'Return damage', 'ضرر الإرجاع', 'text', false, true, false, NULL, false, 'Return', 320, NULL),
  ('car_dispatcher', 'returned_by_user_id', 'Returned by', 'أرجعها', 'user', false, true, false, NULL, true, 'Return', 330, NULL),
  ('car_dispatcher', 'return_received_by_user_id', 'Return received by (PMO Car Dispatcher)', 'استلم الإرجاع (مسؤول سيارات PMO)', 'user', false, true, false, NULL, true, 'Return', 340, NULL),
  ('car_dispatcher', 'return_at', 'Return date', 'تاريخ الإرجاع', 'date', false, true, false, NULL, true, 'Return', 350, NULL)
ON CONFLICT (register_key, code) DO UPDATE
SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, field_type = EXCLUDED.field_type,
    is_actual = EXCLUDED.is_actual, derived = EXCLUDED.derived, in_list = EXCLUDED.in_list,
    section = EXCLUDED.section, sort_order = EXCLUDED.sort_order;
CREATE INDEX IF NOT EXISTS register_records_car_project_idx
  ON public.register_records ((data ->> 'project_id'))
  WHERE register_key = 'car_dispatcher' AND record_type = 'booking';

-- 4. Rules: PMO ownership, direct project allocation, documented return.
CREATE OR REPLACE FUNCTION public.fleet_pmo_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  site_project uuid;
  site_code text;
  errs jsonb := '[]'::jsonb;
  f text;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NEW.record_type = 'vehicle' THEN
    NEW.data := coalesce(NEW.data, '{}'::jsonb) || jsonb_build_object('fleet_owner', 'PMO');
  ELSIF NEW.record_type = 'booking' THEN
    -- Direct project allocation: derived from the site, never typed inconsistently.
    IF nullif(NEW.data ->> 'site_id', '') IS NOT NULL
       AND EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN
      SELECT s.project_id, p.code INTO site_project, site_code
      FROM public.sites s LEFT JOIN public.projects p ON p.id = s.project_id
      WHERE s.id::text = NEW.data ->> 'site_id';
      IF site_project IS NOT NULL THEN
        IF nullif(NEW.data ->> 'project_id', '') IS NOT NULL
           AND NEW.data ->> 'project_id' <> site_project::text THEN
          errs := errs || public.reg_err_item('/data/project_id', 'project_mismatch',
            'The project is the project of the site: PMO allocates the vehicle to that project.');
        END IF;
        NEW.data := NEW.data || jsonb_strip_nulls(jsonb_build_object(
          'project_id', site_project::text, 'project_code', site_code, 'fleet_owner', 'PMO'));
      END IF;
    END IF;
    -- A return is a documented handover to the PMO Car Dispatcher, not a state flip.
    IF coalesce(NEW.data ->> 'booking_state', '') = 'returned'
       AND NEW.state IN ('in_review', 'in_approval', 'approved') THEN
      FOREACH f IN ARRAY ARRAY['return_odometer_km','return_fuel_percent','return_damage',
                               'returned_by_user_id','return_received_by_user_id','return_at'] LOOP
        IF public.fa_blank(NEW.data, f) THEN
          errs := errs || public.reg_err_item('/data/' || f, 'required',
            'A documented return handover is required: odometer, fuel, damage, returned by, received by and date.');
        END IF;
      END LOOP;
      IF NOT public.fa_blank(NEW.data, 'return_odometer_km')
         AND (NEW.data ->> 'return_odometer_km')::numeric < 0 THEN
        errs := errs || public.reg_err_item('/data/return_odometer_km', 'invalid_amount', 'The return odometer cannot be negative.');
      END IF;
      IF NOT public.fa_blank(NEW.data, 'return_fuel_percent')
         AND ((NEW.data ->> 'return_fuel_percent')::numeric < 0
              OR (NEW.data ->> 'return_fuel_percent')::numeric > 100) THEN
        errs := errs || public.reg_err_item('/data/return_fuel_percent', 'invalid_amount', 'Return fuel is a percentage from 0 to 100.');
      END IF;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  -- A booking linked to a unified vehicle request belongs to that request's
  -- site and project: a cross-site or cross-project link is refused, never
  -- completed against another project's plan. Guarded for carriers without
  -- the request register.
  IF NEW.record_type = 'booking'
     AND nullif(NEW.data ->> 'pmo_request_id', '') IS NOT NULL
     AND to_regclass('public.pmo_requests') IS NOT NULL THEN
    DECLARE req jsonb;
    BEGIN
      EXECUTE 'SELECT to_jsonb(r) FROM public.pmo_requests r WHERE id = $1 AND kind = ''vehicle'''
        INTO req USING (NEW.data ->> 'pmo_request_id')::uuid;
      IF req IS NOT NULL AND (
           (nullif(req ->> 'site_id', '') IS NOT NULL
            AND nullif(NEW.data ->> 'site_id', '') IS NOT NULL
            AND NEW.data ->> 'site_id' <> req ->> 'site_id')
        OR (nullif(req ->> 'project_id', '') IS NOT NULL
            AND nullif(NEW.data ->> 'project_id', '') IS NOT NULL
            AND NEW.data ->> 'project_id' <> req ->> 'project_id')) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
          public.reg_err_item('/data/pmo_request_id', 'project_mismatch',
            'The vehicle booking belongs to the site and project of its PMO request: no cross-project completion.')));
      END IF;
    END;
  END IF;
  -- The dispatcher's act closes the unified vehicle request by itself: allocating
  -- the vehicle (reserved / on trip) completes the PMO request that opened this
  -- booking (12527), so the plan reflects at once. Guarded for carriers without
  -- the request register, only for a FLEET_DISPATCHER actor, and only with a
  -- vehicle actually allocated.
  IF NEW.record_type = 'booking'
     AND coalesce(NEW.data ->> 'booking_state', '') IN ('reserved', 'on_trip')
     AND nullif(NEW.data ->> 'vehicle_id', '') IS NOT NULL
     AND nullif(NEW.data ->> 'pmo_request_id', '') IS NOT NULL
     AND to_regclass('public.pmo_requests') IS NOT NULL
     AND to_regprocedure('public.pmo_request_transition(uuid,text,text,text)') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.user_role_assignments ua JOIN public.roles r ON r.id = ua.role_id
                 WHERE ua.user_id = public.app_actor() AND r.code = 'FLEET_DISPATCHER' AND r.is_active
                   AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())) THEN
    DECLARE req jsonb;
    BEGIN
      EXECUTE 'SELECT to_jsonb(r) FROM public.pmo_requests r WHERE id = $1 AND kind = ''vehicle'''
        INTO req USING (NEW.data ->> 'pmo_request_id')::uuid;
      -- Completion is verified, never assumed: the booking carries its site
      -- and project, they are the request's own where the request names them,
      -- and the allocated vehicle is a real, non-voided fleet vehicle.
      IF req ->> 'state' = 'in_preparation'
         AND nullif(NEW.data ->> 'site_id', '') IS NOT NULL
         AND nullif(NEW.data ->> 'project_id', '') IS NOT NULL
         AND (nullif(req ->> 'site_id', '') IS NULL
              OR NEW.data ->> 'site_id' = req ->> 'site_id')
         AND (nullif(req ->> 'project_id', '') IS NULL
              OR NEW.data ->> 'project_id' = req ->> 'project_id')
         AND EXISTS (SELECT 1 FROM public.register_records v
                     WHERE v.register_key = 'car_dispatcher' AND v.record_type = 'vehicle'
                       AND v.state <> 'voided'
                       AND (v.entity_id::text = NEW.data ->> 'vehicle_id'
                            OR v.id::text = NEW.data ->> 'vehicle_id')) THEN
        EXECUTE 'SELECT public.pmo_request_transition($1, ''complete'', $2, NULL)'
          USING (NEW.data ->> 'pmo_request_id')::uuid, 'Vehicle allocated by the PMO Car Dispatcher';
      END IF;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_fleet_pmo_rules ON public.register_records;
CREATE TRIGGER a_fleet_pmo_rules BEFORE INSERT OR UPDATE ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'car_dispatcher')
  EXECUTE FUNCTION public.fleet_pmo_rules();

-- 5. Availability is central: home region is a filter the dispatcher may choose,
--    never a permission fragment. Module access itself stays enforced by the API grant.
CREATE OR REPLACE FUNCTION public.fleet_availability(p_from date, p_to date, p_region text DEFAULT NULL, p_type text DEFAULT NULL, p_exclude_booking uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to', 'invalid', 'from and to are dates, and to is not before from.')));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('vehicle_id', v.entity_id, 'plate_no', v.data ->> 'plate_no', 'vehicle_type', v.data ->> 'vehicle_type', 'model', v.data ->> 'model',
           'home_region', v.data ->> 'home_region', 'driver_user_id', v.data ->> 'driver_user_id', 'driver_name', v.data ->> 'driver_name',
           'fleet_owner', 'PMO') ORDER BY v.data ->> 'plate_no')
    FROM public.fa_latest('car_dispatcher') v
    WHERE v.record_type = 'vehicle' AND public.fleet_vehicle_bookable(v.data, p_to)
      AND (p_region IS NULL OR v.data ->> 'home_region' = p_region) AND (p_type IS NULL OR v.data ->> 'vehicle_type' = p_type)
      AND NOT EXISTS (SELECT 1 FROM public.vehicle_reservations vr WHERE vr.vehicle_entity_id = v.entity_id AND vr.state = 'reserved'
                      AND (p_exclude_booking IS NULL OR vr.booking_entity_id <> p_exclude_booking) AND vr.period && daterange(p_from, p_to + 1))), '[]'::jsonb);
END $$;

-- 6. PMO report: allocation and use by project, fleet utilisation, overdue returns.
CREATE OR REPLACE FUNCTION public.fleet_pmo_report(p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  f date := coalesce(p_from, public.cal_today() - 30);
  t date := coalesce(p_to, public.cal_today());
  vehicles int;
  booked_days numeric;
  -- Project visibility is filtered on the server: NULL = every project (PMO /
  -- admin), otherwise only projects of the actor's regions. No leakage of
  -- another project's bookings, overdue returns or expenses in the totals.
  regions int[] := public.app_actor_region_filter('car_dispatcher', 'view');
BEGIN
  IF t < f THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to', 'invalid', 'from and to are dates, and to is not before from.')));
  END IF;
  SELECT count(*) INTO vehicles FROM public.fa_latest('car_dispatcher') v WHERE v.record_type = 'vehicle';
  -- Booked days are project-derived, so the same region filter as
  -- by_project/overdue/expenses applies: no other project's days in totals.
  SELECT coalesce(sum(least((b.data ->> 'to_date')::date, t) - greatest((b.data ->> 'from_date')::date, f) + 1), 0)
    INTO booked_days
  FROM public.fa_latest('car_dispatcher') b
  LEFT JOIN public.sites s ON s.id::text = b.data ->> 'site_id'
  LEFT JOIN public.projects p ON p.id = coalesce(nullif(b.data ->> 'project_id', '')::uuid, s.project_id)
  WHERE b.record_type = 'booking'
    AND (regions IS NULL OR coalesce(p.region_id, s.region_id, b.region_id) = ANY (regions))
    AND coalesce(b.data ->> 'booking_state', '') IN ('reserved', 'on_trip', 'returned')
    AND (b.data ->> 'from_date')::date <= t AND (b.data ->> 'to_date')::date >= f;
  RETURN jsonb_build_object(
    'owner', 'PMO',
    'dispatcher_role', 'FLEET_DISPATCHER',
    'from', f, 'to', t,
    'vehicles', vehicles,
    'available_vehicles', (SELECT count(*) FROM public.fa_latest('car_dispatcher') v
      WHERE v.record_type = 'vehicle' AND public.fleet_vehicle_bookable(v.data, public.cal_today())
        AND NOT EXISTS (SELECT 1 FROM public.vehicle_reservations vr
                        WHERE vr.vehicle_entity_id = v.entity_id AND vr.state = 'reserved'
                          AND vr.period && daterange(public.cal_today(), public.cal_today() + 1))),
    'reserved_vehicles', (SELECT count(DISTINCT vid) FROM (
        SELECT vr.vehicle_entity_id::text AS vid FROM public.vehicle_reservations vr
        WHERE vr.state = 'reserved'
          AND vr.period && daterange(public.cal_today(), public.cal_today() + 1)
        UNION
        SELECT b.data ->> 'vehicle_id' FROM public.fa_latest('car_dispatcher') b
        WHERE b.record_type = 'booking'
          AND coalesce(b.data ->> 'booking_state', '') IN ('reserved', 'on_trip')
          AND (b.data ->> 'from_date')::date <= public.cal_today()
          AND (b.data ->> 'to_date')::date >= public.cal_today()
          AND nullif(b.data ->> 'vehicle_id', '') IS NOT NULL) x),
    'expenses', jsonb_build_object(
      'count', (SELECT count(*) FROM public.fa_latest('financial_advances') e
                WHERE e.record_type = 'expense' AND (regions IS NULL OR e.region_id = ANY (regions))
                  AND coalesce(e.data ->> 'expense_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND (e.data ->> 'expense_date')::date BETWEEN f AND t),
      'total', (SELECT coalesce(sum((e.data ->> 'amount')::numeric), 0)
                FROM public.fa_latest('financial_advances') e
                WHERE e.record_type = 'expense' AND (regions IS NULL OR e.region_id = ANY (regions))
                  AND coalesce(e.data ->> 'expense_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND (e.data ->> 'expense_date')::date BETWEEN f AND t
                  AND coalesce(e.data ->> 'amount', '') ~ '^[0-9]+(\.[0-9]+)?$')),
    'booked_vehicle_days', booked_days,
    'utilisation_percent', CASE WHEN vehicles = 0 THEN 0
      ELSE round(100 * booked_days / (vehicles * (t - f + 1)), 2) END,
    'by_project', coalesce((
      SELECT jsonb_agg(x ORDER BY x ->> 'project_code')
      FROM (
        SELECT jsonb_build_object(
          'project_id', coalesce(b.data ->> 'project_id', s.project_id::text),
          'project_code', coalesce(b.data ->> 'project_code', p.code),
          'bookings', count(*),
          'vehicle_days', coalesce(sum(least((b.data ->> 'to_date')::date, t) - greatest((b.data ->> 'from_date')::date, f) + 1), 0),
          'waiting_vehicle', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') = 'waiting_vehicle'),
          'on_trip', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') = 'on_trip'),
          'returned', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') = 'returned'),
          'overdue', count(*) FILTER (WHERE coalesce(b.data ->> 'booking_state', '') IN ('reserved', 'on_trip')
                                        AND (b.data ->> 'to_date')::date < public.cal_today())) AS x
        FROM public.fa_latest('car_dispatcher') b
        LEFT JOIN public.sites s ON s.id::text = b.data ->> 'site_id'
        LEFT JOIN public.projects p ON p.id = coalesce(nullif(b.data ->> 'project_id', '')::uuid, s.project_id)
        WHERE b.record_type = 'booking'
          AND (regions IS NULL OR coalesce(p.region_id, s.region_id, b.region_id) = ANY (regions))
          AND (b.data ->> 'from_date')::date <= t AND (b.data ->> 'to_date')::date >= f
        GROUP BY coalesce(b.data ->> 'project_id', s.project_id::text),
                 coalesce(b.data ->> 'project_code', p.code)
      ) x), '[]'::jsonb),
    'overdue_returns', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'booking_id', b.entity_id, 'vehicle_id', b.data ->> 'vehicle_id',
        'project_id', coalesce(b.data ->> 'project_id', s.project_id::text),
        'project_code', coalesce(b.data ->> 'project_code', p.code),
        'site_id', b.data ->> 'site_id', 'engineer_user_id', b.data ->> 'engineer_user_id',
        'to_date', b.data ->> 'to_date', 'booking_state', b.data ->> 'booking_state')
        ORDER BY b.data ->> 'to_date')
      FROM public.fa_latest('car_dispatcher') b
      LEFT JOIN public.sites s ON s.id::text = b.data ->> 'site_id'
      LEFT JOIN public.projects p ON p.id = coalesce(nullif(b.data ->> 'project_id', '')::uuid, s.project_id)
      WHERE b.record_type = 'booking'
        AND (regions IS NULL OR coalesce(p.region_id, s.region_id, b.region_id) = ANY (regions))
        AND coalesce(b.data ->> 'booking_state', '') IN ('reserved', 'on_trip')
        AND (b.data ->> 'to_date')::date < public.cal_today()), '[]'::jsonb));
END $$;

-- The report door is for the application role only; the rules trigger is never called
-- directly. Neither stays EXECUTE-able by PUBLIC (public-execute gate).
DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.fleet_pmo_report(date, date) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.fleet_pmo_rules() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.fleet_pmo_report(date, date) TO pmis_app;
  END IF;
END $$;
