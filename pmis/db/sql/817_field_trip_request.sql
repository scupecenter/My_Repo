-- 0817_field_trip_request: a vehicle and/or advance request from any plan step or visit (owner voice decisions 2026-11-28 16:37-16:48).
-- Mirror: db/sql/817_field_trip_request.sql (kept identical to prisma/migrations/0817_field_trip_request/migration.sql).
--
--   Additive. Wherever a site and an engineer are known - the Daily Plan row (primary), a task data-entry form, the site page (ad-hoc) - one action
--   opens the same drafts the Procurement assignment opens (0076): one draft booking in the Car Dispatcher and/or one draft individual advance per
--   engineer in Financial Advances, in one transaction, through fa_new_draft (whose register_assigned notification already reaches the entry
--   holders of the two Matrix rows: the Car Dispatcher and the Finance Officer). The drafts are the request; the registers' normal two-level
--   approvals still gate everything.
--   Who may request: the matrix decides, no new rule. From a task: wf_require_actor(task, 'entry', caller) - whoever holds data entry on that task
--   (the team leads of the stage, and the admin fallback). From a plan row or the site page: dp_holds(caller, region, 'entry') - whoever holds the
--   Daily Plan / sites entry of the region (the one who schedules the plan, the PM, the admin).
--   Links on the booking and the advance (nullable, additive): visit_reason (new list catalogue TripReason: installation, handover, inspection,
--   warranty, surprise, theft, other), origin_task_code (the plan step, null for ad-hoc), field_trip_ref (one shared id per action, so the booking
--   and the advances of one trip are one trip). procurement_record_id and the Procurement auto-open (case 1) are unchanged.
--   Nothing is widened: the drafts stay drafts; amounts follow fin_amounts_visible; an ad-hoc request always carries a reason.
SELECT set_config('app.region_ids', '*', true);

-- 1. The visit-reason catalogue (the admin edits the labels; the codes are fixed).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('TripReason', 'Field trip reason', 'سبب الزيارة الميدانية', true, 'pending', false, 'Why a vehicle and/or an advance is requested (0817).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT 'TripReason', v.code, v.en, v.ar, v.ord FROM (VALUES
  ('installation', 'Installation', 'تركيب', 10), ('handover', 'Handover / receipt', 'تسليم واستلام', 20), ('inspection', 'Inspection visit', 'زيارة تفتيش', 30),
  ('warranty', 'Warranty visit', 'زيارة ضمان', 40), ('surprise', 'Surprise visit', 'زيارة مفاجئة', 50), ('theft', 'Theft at a site', 'سرقة في موقع', 60),
  ('other', 'Other', 'أخرى', 90)) AS v(code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- 2. The link fields on the booking and the advance (nullable; the Procurement flow leaves them null).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('car_dispatcher', 'field_trip_ref', 'Field trip', 'الزيارة الميدانية', 'text', false, false, false, NULL, false, 'Booking', 280, NULL),
  ('car_dispatcher', 'visit_reason', 'Visit reason', 'سبب الزيارة', 'list', false, false, false, NULL, true, 'Booking', 281, 'TripReason'),
  ('car_dispatcher', 'origin_task_code', 'From plan step', 'من خطوة الخطة', 'text', false, false, false, NULL, false, 'Booking', 282, NULL),
  ('financial_advances', 'field_trip_ref', 'Field trip', 'الزيارة الميدانية', 'text', false, false, false, NULL, false, 'Advance', 160, NULL),
  ('financial_advances', 'visit_reason', 'Visit reason', 'سبب الزيارة', 'list', false, false, false, NULL, true, 'Advance', 161, 'TripReason'),
  ('financial_advances', 'origin_task_code', 'From plan step', 'من خطوة الخطة', 'text', false, false, false, NULL, false, 'Advance', 162, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
CREATE INDEX IF NOT EXISTS register_records_trip_idx ON register_records ((data ->> 'field_trip_ref')) WHERE register_key IN ('car_dispatcher', 'financial_advances');

-- 3. fa_new_draft gains an optional title for its holder notification (the 5-argument callers are unchanged: the title falls back to today's text).
DROP FUNCTION fa_new_draft(text, text, uuid, integer, jsonb);
CREATE FUNCTION fa_new_draft(p_key text, p_type text, p_site uuid, p_region int, p_data jsonb, p_title text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); d public.register_definitions%ROWTYPE; rid uuid; h record; cnt int;
BEGIN
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_key;
  SELECT count(*) INTO cnt FROM public.reg_entry_holders(p_key, p_region);
  INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, ball_in_court_user_id, created_by, level_opened_at)
  VALUES (gen_random_uuid(), p_key, p_type, CASE WHEN d.site_scoped THEN p_site END, CASE WHEN d.site_scoped THEN p_region END, NOT d.site_scoped, d.approval_levels,
          jsonb_strip_nulls(p_data), NULL, actor, now())
  RETURNING id INTO rid;
  PERFORM public.reg_step(rid, 1, 'create', actor, 'opened by the approval of the assignment', NULL, 'entry', false, false);
  PERFORM public.reg_audit('register_record_create', rid, NULL, public.reg_snap(rid), 'opened by the approval of the assignment (link rule, Q507)');
  FOR h IN SELECT e.user_id FROM public.reg_entry_holders(p_key, CASE WHEN d.site_scoped THEN p_region END) e LIMIT 20 LOOP
    PERFORM public.reg_notify(h.user_id, CASE WHEN p_title IS NULL THEN 'register_assigned' ELSE 'trip_request' END,
      coalesce(p_title, 'A register record waits for you'), public.reg_label(rid), rid);
  END LOOP;
  RETURN rid;
END $$;
ALTER FUNCTION fa_new_draft(text, text, uuid, integer, jsonb, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION fa_new_draft(text, text, uuid, integer, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fa_new_draft(text, text, uuid, integer, jsonb, text) TO pmis_definer;

-- 4. What is already open for one engineer at one site (the "already open, extend instead" prompt): open bookings and open advances.
CREATE OR REPLACE FUNCTION field_trip_open(p_site uuid, p_engineer uuid)
RETURNS TABLE (kind text, entity_id uuid, label text, state text, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'field trip: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('financial_advances', 'view');
  RETURN QUERY
  SELECT 'advance', a.entity_id, coalesce(a.data ->> 'advance_kind', 'advance'), a.data ->> 'advance_state',
         CASE WHEN public.fin_amounts_visible(a.id, 'advance', a.data) THEN public.fin_balance(a.entity_id) END
  FROM public.fa_latest('financial_advances') a
  WHERE a.record_type = 'advance' AND a.site_id = p_site AND nullif(a.data ->> 'custodian_user_id', '')::uuid = p_engineer
    AND coalesce(a.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
    AND nullif(a.data ->> 'parent_advance_id', '') IS NULL
    AND (regs IS NULL OR a.is_global OR a.region_id = ANY(regs));
  RETURN QUERY
  SELECT 'booking', b.entity_id, coalesce(b.data ->> 'booking_type', 'booking'), b.data ->> 'booking_state', NULL::numeric
  FROM public.fa_latest('car_dispatcher') b
  WHERE b.record_type = 'booking' AND b.data ->> 'site_id' = p_site::text AND nullif(b.data ->> 'engineer_user_id', '')::uuid = p_engineer
    AND coalesce(b.data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')
    AND nullif(b.data ->> 'parent_booking_id', '') IS NULL;
END $$;

-- 5. The one door. Returns the trip ref and what was opened or found already open.
CREATE OR REPLACE FUNCTION field_trip_request(p_site uuid, p_task uuid, p_engineers uuid[], p_from date, p_to date, p_vehicle boolean, p_advance boolean, p_reason text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); s public.sites%ROWTYPE; t public.task_instances%ROWTYPE; trip text := gen_random_uuid()::text;
  eng uuid; lead uuid; tcode text; rid uuid;
  bookings jsonb := '[]'::jsonb; advances jsonb := '[]'::jsonb; existing jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'field trip: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  IF p_reason IS NULL OR NOT EXISTS (SELECT 1 FROM public.list_values v WHERE v.catalogue_code = 'TripReason' AND v.code = p_reason) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'invalid', 'A visit reason from the list (installation, handover, inspection, warranty, surprise, theft, other).')));
  END IF;
  IF p_vehicle IS NOT TRUE AND p_advance IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/vehicle', 'invalid', 'Ask for a vehicle, an advance, or both.')));
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to', 'invalid', 'from and to are dates, and to is not before from.')));
  END IF;
  IF p_engineers IS NULL OR cardinality(p_engineers) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/engineers', 'invalid', 'Name at least one engineer.')));
  END IF;
  -- Who may request: the matrix decides. A task origin needs its data-entry holder; a plan or site origin needs the region's Daily Plan / sites entry.
  IF p_task IS NOT NULL THEN
    SELECT * INTO t FROM public.task_instances WHERE id = p_task;
    IF NOT FOUND OR t.site_id IS DISTINCT FROM p_site THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The plan step is not of this site.')); END IF;
    PERFORM public.wf_require_actor(p_task, 'entry', actor);
    SELECT td.code INTO tcode FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id WHERE ti.id = p_task;
  ELSIF NOT (public.app_user_is_system_admin(actor) OR public.dp_holds(actor, s.region_id, 'entry')) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need data entry on the plan of this region.'));
  END IF;
  lead := p_engineers[1];
  IF p_vehicle IS TRUE THEN
    IF EXISTS (SELECT 1 FROM public.fa_latest('car_dispatcher') b WHERE b.record_type = 'booking' AND b.data ->> 'site_id' = p_site::text
               AND nullif(b.data ->> 'engineer_user_id', '')::uuid = lead AND coalesce(b.data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')
               AND nullif(b.data ->> 'parent_booking_id', '') IS NULL
               AND daterange(nullif(b.data ->> 'from_date', '')::date, nullif(b.data ->> 'to_date', '')::date, '[]') && daterange(p_from, p_to, '[]')) THEN
      existing := existing || jsonb_build_object('kind', 'booking', 'engineer', lead);
    ELSE
      rid := public.fa_new_draft('car_dispatcher', 'booking', p_site, s.region_id, jsonb_build_object('field_trip_ref', trip, 'visit_reason', p_reason, 'origin_task_code', tcode,
        'site_id', p_site::text, 'engineer_user_id', lead, 'from_date', p_from::text, 'to_date', p_to::text, 'booking_state', 'requested'),
        'A field trip vehicle request waits for you');
      bookings := bookings || jsonb_build_object('record_id', rid, 'engineer', lead);
    END IF;
  END IF;
  IF p_advance IS TRUE THEN
    FOREACH eng IN ARRAY p_engineers LOOP
      IF EXISTS (SELECT 1 FROM public.fa_latest('financial_advances') a WHERE a.record_type = 'advance' AND a.site_id = p_site
                 AND nullif(a.data ->> 'custodian_user_id', '')::uuid = eng AND coalesce(a.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
                 AND nullif(a.data ->> 'parent_advance_id', '') IS NULL
                 AND daterange(nullif(a.data ->> 'period_from', '')::date, nullif(a.data ->> 'period_to', '')::date, '[]') && daterange(p_from, p_to, '[]')) THEN
        existing := existing || jsonb_build_object('kind', 'advance', 'engineer', eng);
      ELSE
        rid := public.fa_new_draft('financial_advances', 'advance', p_site, s.region_id, jsonb_build_object('field_trip_ref', trip, 'visit_reason', p_reason, 'origin_task_code', tcode,
          'advance_scope', 'individual', 'custodian_user_id', eng, 'period_from', p_from::text, 'period_to', p_to::text, 'advance_state', 'requested'),
          'A field trip advance request waits for you');
        advances := advances || jsonb_build_object('record_id', rid, 'engineer', eng);
      END IF;
    END LOOP;
  END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, site_id, region_id, after, reason, actor_id)
  VALUES ('field_trip_request', 'site', p_site::text, p_site, s.region_id, jsonb_build_object('field_trip_ref', trip, 'task', tcode, 'reason', p_reason,
    'vehicle', p_vehicle, 'advance', p_advance, 'bookings', bookings, 'advances', advances, 'existing', existing, 'note', p_note), 'Field trip request (0817).', actor);
  RETURN jsonb_build_object('field_trip_ref', trip, 'bookings', bookings, 'advances', advances, 'existing', existing);
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_trip_request_applied', 'workflow', NULL,
        jsonb_build_object('function', 'field_trip_request()', 'catalogue', 'TripReason', 'fields', 'field_trip_ref, visit_reason, origin_task_code on booking and advance'),
        'Field trip request: vehicle and/or advance from any plan step or visit (migration 0817, contract 0.15.803).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['field_trip_open(uuid, uuid)', 'field_trip_request(uuid, uuid, uuid[], date, date, boolean, boolean, text, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
