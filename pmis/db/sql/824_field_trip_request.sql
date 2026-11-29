-- 0824_field_trip_request: a vehicle, an advance and/or an assignment letter from any plan step or visit (owner voice decisions 2026-11-28
-- 16:37-16:58). Mirror: db/sql/824_field_trip_request.sql (kept identical to apps/api/prisma/migrations/0824_field_trip_request/migration.sql).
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
--   and the advances of one trip are one trip), assignment_letter (the booking carries the PMO letter). procurement_record_id and the Procurement
--   auto-open (case 1) are unchanged.
--   The assignment letter: the PMO prints the letter outside the system, signs it and scans it back; the system holds the scan in a slot of the
--   new assignment_letter document type on the trip's booking (the Site Documents tab lists every slot of the site; a car-dispatcher record is
--   global, so the slot is opened here directly - the register slot sync skips records without a site). The picked engineers are notified
--   (assignment_issued). The letter can be requested alone: it still opens the booking draft, the trip's carrier record.
--   Procurement comes first: a site that has procurement records but none approved is not ready for a field trip (422 procurement_pending).
--   Nothing is widened: the drafts stay drafts; amounts follow fin_amounts_visible; an ad-hoc request always carries a reason.
SELECT set_config('app.region_ids', '*', true);

-- 1. The visit-reason catalogue (the admin edits the labels; the codes are fixed).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('TripReason', 'Field trip reason', 'سبب الزيارة الميدانية', true, 'pending', false, 'Why a vehicle and/or an advance is requested (0824).')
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
  ('car_dispatcher', 'assignment_letter', 'Assignment letter', 'خطاب التكليف', 'yes_no', false, false, false, NULL, true, 'Booking', 283, NULL),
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
    IF p_title IS NULL THEN
      PERFORM public.reg_notify(h.user_id, 'register_assigned', 'A register record waits for you', public.reg_label(rid), rid);
    ELSE
      PERFORM public.reg_notify(h.user_id, 'trip_request', p_title, public.reg_label(rid), rid);
    END IF;
  END LOOP;
  RETURN rid;
END $$;
ALTER FUNCTION fa_new_draft(text, text, uuid, integer, jsonb, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION fa_new_draft(text, text, uuid, integer, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fa_new_draft(text, text, uuid, integer, jsonb, text) TO pmis_definer;

-- 4. What is already open for one engineer at one site (the "already open, extend instead" prompt): open bookings and open advances, drafts
--    included (fa_latest returns approved versions only, so the latest version of each record is read directly).
CREATE OR REPLACE FUNCTION field_trip_open(p_site uuid, p_engineer uuid)
RETURNS TABLE (kind text, entity_id uuid, label text, state text, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'field trip: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('financial_advances', 'view');
  RETURN QUERY
  SELECT 'advance', a.entity_id, coalesce(a.data ->> 'advance_kind', 'advance'), coalesce(a.data ->> 'advance_state', a.state),
         CASE WHEN public.fin_amounts_visible(a.id, 'advance', a.data) THEN public.fin_balance(a.entity_id) END
  FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
        WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND r.state <> 'voided' AND r.site_id = p_site
        ORDER BY r.entity_id, r.version_no DESC) a
  WHERE nullif(a.data ->> 'custodian_user_id', '')::uuid = p_engineer
    AND coalesce(a.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
    AND nullif(a.data ->> 'parent_advance_id', '') IS NULL
    AND (regs IS NULL OR a.is_global OR a.region_id = ANY(regs));
  RETURN QUERY
  SELECT 'booking', b.entity_id, coalesce(b.data ->> 'booking_type', 'booking'), coalesce(b.data ->> 'booking_state', b.state), NULL::numeric
  FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
        WHERE r.register_key = 'car_dispatcher' AND r.record_type = 'booking' AND r.state <> 'voided'
        ORDER BY r.entity_id, r.version_no DESC) b
  WHERE b.data ->> 'site_id' = p_site::text AND nullif(b.data ->> 'engineer_user_id', '')::uuid = p_engineer
    AND coalesce(b.data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')
    AND nullif(b.data ->> 'parent_booking_id', '') IS NULL;
END $$;

-- 5. The one door. Returns the trip ref and what was opened or found already open.
DROP FUNCTION IF EXISTS field_trip_request(uuid, uuid, uuid[], date, date, boolean, boolean, text, text);
CREATE FUNCTION field_trip_request(p_site uuid, p_task uuid, p_engineers uuid[], p_from date, p_to date, p_vehicle boolean, p_advance boolean, p_letter boolean, p_reason text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); s public.sites%ROWTYPE; t public.task_instances%ROWTYPE; trip text := gen_random_uuid()::text;
  eng uuid; lead uuid; tcode text; rid uuid; bent uuid; ldt uuid; ldtv uuid;
  bookings jsonb := '[]'::jsonb; advances jsonb := '[]'::jsonb; existing jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'field trip: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  IF p_reason IS NULL OR NOT EXISTS (SELECT 1 FROM public.list_values v WHERE v.catalogue_code = 'TripReason' AND v.code = p_reason) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'invalid', 'A visit reason from the list (installation, handover, inspection, warranty, surprise, theft, other).')));
  END IF;
  IF p_vehicle IS NOT TRUE AND p_advance IS NOT TRUE AND p_letter IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/vehicle', 'invalid', 'Ask for a vehicle, an advance, an assignment letter, or any of them.')));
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
  -- Procurement comes first: a site whose procurement records exist but none approved is not ready for a field trip.
  IF EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN ('procurement', 'procurement_hlc') AND r.site_id = p_site AND r.state <> 'voided')
     AND NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN ('procurement', 'procurement_hlc') AND r.site_id = p_site AND r.state = 'approved') THEN
    PERFORM public.wf_err('procurement_pending', jsonb_build_object('detail', 'Procurement at this site is not approved yet: the purchase orders come before a field trip.'));
  END IF;
  -- Access is the last prerequisite: the site must hold at least one registered permit request or permit (Permits & HSE, any stream).
  IF NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN ('permits_hse', 'permits_hse_te', 'permits_hse_acq', 'permits_hse_om') AND r.site_id = p_site AND r.state <> 'voided') THEN
    PERFORM public.wf_err('permit_missing', jsonb_build_object('detail', 'The site has no registered access permit or permit request yet: access comes before a field trip.'));
  END IF;
  lead := p_engineers[1];
  IF p_vehicle IS TRUE OR p_letter IS TRUE THEN
    SELECT b.id, b.entity_id INTO rid, bent FROM (
      SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
      WHERE r.register_key = 'car_dispatcher' AND r.record_type = 'booking' AND r.state <> 'voided'
      ORDER BY r.entity_id, r.version_no DESC) b
    WHERE b.data ->> 'site_id' = p_site::text AND nullif(b.data ->> 'engineer_user_id', '')::uuid = lead
      AND coalesce(b.data ->> 'booking_state', '') NOT IN ('returned', 'cancelled')
      AND nullif(b.data ->> 'parent_booking_id', '') IS NULL
      AND daterange(nullif(b.data ->> 'from_date', '')::date, nullif(b.data ->> 'to_date', '')::date, '[]') && daterange(p_from, p_to, '[]')
    LIMIT 1;
    IF FOUND THEN
      existing := existing || jsonb_build_object('kind', 'booking', 'engineer', lead);
    ELSE
      rid := public.fa_new_draft('car_dispatcher', 'booking', p_site, s.region_id, jsonb_build_object('field_trip_ref', trip, 'visit_reason', p_reason, 'origin_task_code', tcode,
        'site_id', p_site::text, 'engineer_user_id', lead, 'from_date', p_from::text, 'to_date', p_to::text, 'booking_state', 'requested',
        'assignment_letter', CASE WHEN p_letter IS TRUE THEN true END), 'A field trip request waits for you');
      SELECT r.entity_id INTO bent FROM public.register_records r WHERE r.id = rid;
      bookings := bookings || jsonb_build_object('record_id', rid, 'engineer', lead);
    END IF;
    IF p_letter IS TRUE THEN
      -- The PMO letter: a scanned-document slot on the trip's booking (car-dispatcher records are global: the register slot sync skips them,
      -- so the slot is opened here directly; the Site Documents tab lists every slot of the site).
      SELECT dt.id, v.id INTO ldt, ldtv FROM public.document_types dt
        JOIN public.document_type_versions v ON v.doc_type_id = dt.id AND v.version_no = dt.published_version
      WHERE dt.code = 'assignment_letter' AND dt.is_active AND dt.published_version > 0;
      IF ldt IS NOT NULL THEN
        -- doc_record_opened has already opened the slot from the placement (site-less: car-dispatcher records are global): claim it for the
        -- site so the Site Documents tab lists it; insert it only when the booking predates the document type.
        UPDATE public.document_slots SET site_id = p_site, region_id = s.region_id, doc_type_version_id = ldtv, is_global = false
        WHERE register_entity_id = bent AND doc_type_id = ldt;
        IF NOT FOUND THEN
          INSERT INTO public.document_slots (register_entity_id, register_key, site_id, region_id, doc_type_id, status, doc_type_version_id)
          VALUES (bent, 'car_dispatcher', p_site, s.region_id, ldt, 'missing', ldtv);
        END IF;
      END IF;
      FOREACH eng IN ARRAY p_engineers LOOP
        PERFORM public.reg_notify(eng, 'trip_assigned', 'You are assigned to a field visit: the work is in progress', public.reg_label(rid), rid);
      END LOOP;
    END IF;
  END IF;
  IF p_advance IS TRUE THEN
    FOREACH eng IN ARRAY p_engineers LOOP
      IF EXISTS (SELECT 1 FROM (
        SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
        WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND r.state <> 'voided' AND r.site_id = p_site
        ORDER BY r.entity_id, r.version_no DESC) a
        WHERE nullif(a.data ->> 'custodian_user_id', '')::uuid = eng
          AND coalesce(a.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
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
    'vehicle', p_vehicle, 'advance', p_advance, 'letter', p_letter, 'bookings', bookings, 'advances', advances, 'existing', existing, 'note', p_note),
    'Field trip request (0824).', actor);
  RETURN jsonb_build_object('field_trip_ref', trip, 'bookings', bookings, 'advances', advances, 'existing', existing);
END $$;

-- 6. The assignment_letter document type: the signed scan of the PMO letter, on the trip's booking (the seed pattern of ADV_PROOF/ADV_RECEIPT, 0076).
DO $$
DECLARE did uuid; spec jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM document_types WHERE code = 'assignment_letter') THEN
    spec := jsonb_build_object('kind', 'scanned_document', 'form_kind', NULL, 'name_en', 'Assignment letter', 'name_ar', 'خطاب التكليف',
      'placements', jsonb_build_array(jsonb_build_object('target', 'register', 'ref', 'car_dispatcher', 'record_type', 'booking')), 'mandatory', false,
      'condition_rule', NULL, 'formats', jsonb_build_array('pdf', 'jpg', 'jpeg', 'png'), 'max_size_mb', 20, 'min_files', 1, 'max_files', NULL, 'photo_rules', NULL,
      'expiry_tracked', false, 'blank_form_file_id', NULL, 'is_active', true);
    INSERT INTO document_types (code, name_en, kind, is_active, lib_managed, published_version, needs_review, updated_at)
    VALUES ('assignment_letter', 'Assignment letter', 'scanned_document', false, true, 0, false, now()) RETURNING id INTO did;
    PERFORM doc_apply_spec(did, spec);
    PERFORM doc_snapshot_version(did, 'new_only', DATE '2024-01-01', 'seed: migration 0824 (field trip assignment letter)', 0);
    UPDATE document_types SET is_active = true WHERE id = did;   -- doc_apply_spec does not read is_active
  END IF;
END $$;

-- 8. Field-trip records have no Procurement assignment (the request itself is the origin): fa_rules of 0075, re-created in full with the two
--    assignment checks relaxed only when the record carries a field_trip_ref (booking and advance). Every other rule is unchanged, and no later
--    migration patches fa_rules (verified: 0075 holds its only definition).
CREATE OR REPLACE FUNCTION fa_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; d jsonb := NEW.data; actor uuid := public.app_actor(); typ text := NEW.record_type; x jsonb; n int; lead int; ids text[] := ARRAY[]::text[];
  prev jsonb; ps text; st text; veh public.register_records%ROWTYPE; adv public.register_records%ROWTYPE; cust uuid; bal numeric; f date; t date; pr public.register_records%ROWTYPE;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF OLD.state = 'entry' THEN
    -- ------------------------------------------------------------------ Procurement: the Assignment section
    IF NEW.register_key = 'procurement' AND public.fa_field_work(d) THEN
      n := coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(d -> 'members') = 'array' THEN d -> 'members' END), 0);
      IF n = 0 THEN errs := errs || public.reg_err_item('/data/members', 'required', 'A field assignment needs at least one member (Q496).'); END IF;
      lead := 0;
      FOR x IN SELECT e FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d -> 'members') = 'array' THEN d -> 'members' ELSE '[]'::jsonb END) e LOOP
        IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (x ->> 'user_id')::uuid AND u.deleted_at IS NULL AND u.status = 'active') THEN
          errs := errs || public.reg_err_item('/data/members', 'member_not_active', 'Every member must be an active user.');
        END IF;
        IF x ->> 'user_id' = ANY (ids) THEN errs := errs || public.reg_err_item('/data/members', 'duplicate_member', 'A member is listed twice.'); END IF;
        ids := ids || (x ->> 'user_id');
        IF public.fa_bool(x, 'is_lead') IS TRUE THEN lead := lead + 1; END IF;
      END LOOP;
      IF lead > 1 THEN errs := errs || public.reg_err_item('/data/members', 'one_lead', 'Only one member can be the lead.'); END IF;
      IF public.fa_bool(d, 'vehicle_required') IS NULL THEN errs := errs || public.reg_err_item('/data/vehicle_required', 'required', 'Answer whether a vehicle is required.');
      ELSIF public.fa_bool(d, 'vehicle_required') IS FALSE AND public.fa_blank(d, 'vehicle_not_required_reason') THEN
        errs := errs || public.reg_err_item('/data/vehicle_not_required_reason', 'reason_required', 'A reason is required when no vehicle is needed (Q499).');
      END IF;
      IF public.fa_bool(d, 'advance_required') IS NULL THEN errs := errs || public.reg_err_item('/data/advance_required', 'required', 'Answer whether an advance is required.');
      ELSIF public.fa_bool(d, 'advance_required') IS FALSE AND public.fa_blank(d, 'advance_not_required_reason') THEN
        errs := errs || public.reg_err_item('/data/advance_not_required_reason', 'reason_required', 'A reason is required when no advance is needed (Q500).');
      END IF;
      IF nullif(d ->> 'planned_start', '') IS NOT NULL AND nullif(d ->> 'planned_end', '') IS NOT NULL AND (d ->> 'planned_end')::date < (d ->> 'planned_start')::date THEN
        errs := errs || public.reg_err_item('/data/planned_end', 'end_before_start', 'The planned end is before the planned start.');
      END IF;
      IF EXISTS (SELECT 1 FROM public.register_definitions df, jsonb_array_elements_text(coalesce(df.rules -> 'field_work_scopes', '[]'::jsonb)) s
                 WHERE df.register_key = 'procurement' AND s = d ->> 'scope') AND coalesce(d ->> 'delivery', 'In-House') <> 'In-House' THEN
        errs := errs || public.reg_err_item('/data/delivery', 'in_house_required', 'Field work without a PO / WO is In-House (Q505).');
      END IF;
    -- ------------------------------------------------------------------ vehicle
    ELSIF NEW.register_key = 'car_dispatcher' AND typ = 'vehicle' THEN
      FOREACH ps IN ARRAY ARRAY['plate_no', 'vehicle_status', 'permit_expiry', 'insurance_expiry'] LOOP
        IF public.fa_blank(d, ps) THEN errs := errs || public.reg_err_item('/data/' || ps, 'required', 'Required.'); END IF;
      END LOOP;
      IF NOT public.fa_blank(d, 'plate_no') AND EXISTS (SELECT 1 FROM public.register_records v WHERE v.register_key = 'car_dispatcher' AND v.record_type = 'vehicle' AND v.state <> 'voided'
           AND v.entity_id <> NEW.entity_id AND upper(btrim(v.data ->> 'plate_no')) = upper(btrim(d ->> 'plate_no'))) THEN
        errs := errs || public.reg_err_item('/data/plate_no', 'duplicate', 'This plate number belongs to another vehicle.');
      END IF;
    -- ------------------------------------------------------------------ booking
    ELSIF NEW.register_key = 'car_dispatcher' AND typ = 'booking' THEN
      pr := public.fa_proc_current(d ->> 'procurement_record_id');
      IF d ->> 'field_trip_ref' IS NULL AND (pr.id IS NULL OR NOT public.app_region_check(pr.region_id)) THEN errs := errs || public.reg_err_item('/data/procurement_record_id', 'unknown_assignment', 'Choose an approved Procurement record (the assignment).');
      ELSIF NOT public.fa_blank(d, 'site_id') AND d ->> 'site_id' <> pr.site_id::text THEN errs := errs || public.reg_err_item('/data/site_id', 'site_mismatch', 'The site is not the site of the assignment.');
      END IF;
      IF NOT public.fa_blank(d, 'parent_booking_id') AND NOT EXISTS (SELECT 1 FROM public.fa_latest('car_dispatcher') pb WHERE pb.record_type = 'booking' AND pb.entity_id::text = d ->> 'parent_booking_id'
           AND pb.data ->> 'procurement_record_id' = d ->> 'procurement_record_id') THEN
        errs := errs || public.reg_err_item('/data/parent_booking_id', 'unknown_booking', 'The booking to extend is not an approved booking of the same assignment.');
      END IF;
      IF public.fa_blank(d, 'from_date') THEN errs := errs || public.reg_err_item('/data/from_date', 'required', 'Required.'); END IF;
      IF public.fa_blank(d, 'to_date') THEN errs := errs || public.reg_err_item('/data/to_date', 'required', 'Required.'); END IF;
      IF NOT public.fa_blank(d, 'from_date') AND NOT public.fa_blank(d, 'to_date') THEN
        f := (d ->> 'from_date')::date; t := (d ->> 'to_date')::date;
        IF t < f THEN errs := errs || public.reg_err_item('/data/to_date', 'end_before_start', 'The end is before the start.');
        ELSIF NOT public.fa_blank(d, 'vehicle_id') THEN
          SELECT * INTO veh FROM public.fa_latest('car_dispatcher') v WHERE v.record_type = 'vehicle' AND v.entity_id::text = d ->> 'vehicle_id';
          IF NOT FOUND THEN errs := errs || public.reg_err_item('/data/vehicle_id', 'unknown_vehicle', 'Unknown vehicle.');
          ELSIF NOT public.fleet_vehicle_bookable(veh.data, t) THEN errs := errs || public.reg_err_item('/data/vehicle_id', 'vehicle_not_bookable', 'The vehicle is not available, or its permit or insurance expires before the end of the booking.');
          ELSIF EXISTS (SELECT 1 FROM public.vehicle_reservations vr WHERE vr.vehicle_entity_id = veh.entity_id AND vr.state = 'reserved' AND vr.booking_entity_id <> NEW.entity_id
                        AND vr.period && daterange(f, t + 1)) AND coalesce(d ->> 'booking_state', 'requested') NOT IN ('cancelled', 'returned') THEN
            PERFORM public.wf_err('vehicle_already_reserved', jsonb_build_object('detail', 'The vehicle is already reserved for overlapping dates.'));
          END IF;
        END IF;
      END IF;
      IF public.fa_blank(d, 'vehicle_id') AND coalesce(d ->> 'booking_state', 'requested') NOT IN ('cancelled') AND public.fa_blank(d, 'waiting_reason') THEN
        errs := errs || public.reg_err_item('/data/waiting_reason', 'reason_required', 'Without a vehicle the booking waits: give the reason.');
      END IF;
    -- ------------------------------------------------------------------ advance
    ELSIF NEW.register_key = 'financial_advances' AND typ = 'advance' THEN
      pr := public.fa_proc_current(d ->> 'procurement_record_id');
      IF d ->> 'field_trip_ref' IS NULL AND (pr.id IS NULL OR NOT public.app_region_check(pr.region_id)) THEN errs := errs || public.reg_err_item('/data/procurement_record_id', 'unknown_assignment', 'Choose an approved Procurement record (the assignment).');
      ELSIF d ->> 'field_trip_ref' IS NULL AND pr.site_id IS DISTINCT FROM NEW.site_id THEN errs := errs || public.reg_err_item('/data/procurement_record_id', 'site_mismatch', 'The assignment belongs to another site.');
      END IF;
      IF public.fa_blank(d, 'advance_scope') THEN errs := errs || public.reg_err_item('/data/advance_scope', 'required', 'Required.'); END IF;
      IF public.fa_blank(d, 'custodian_user_id') THEN errs := errs || public.reg_err_item('/data/custodian_user_id', 'required', 'A named custodian is required (Q497).'); END IF;
      IF d ->> 'advance_scope' = 'group' AND coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(d -> 'beneficiaries') = 'array' THEN d -> 'beneficiaries' END), 0) = 0 THEN
        errs := errs || public.reg_err_item('/data/beneficiaries', 'required', 'A group advance names its beneficiaries.');
      END IF;
      IF public.fa_blank(d, 'advance_kind') THEN errs := errs || public.reg_err_item('/data/advance_kind', 'required', 'Required.'); END IF;
      IF public.fa_blank(d, 'requested_amount') OR (d ->> 'requested_amount')::numeric < 0 OR ((d ->> 'requested_amount')::numeric = 0 AND public.fa_blank(d, 'parent_advance_id')) THEN
        errs := errs || public.reg_err_item('/data/requested_amount', 'invalid_amount', 'The requested amount (LYD) must be greater than zero.');
      END IF;
      IF nullif(d ->> 'period_from', '') IS NOT NULL AND nullif(d ->> 'period_to', '') IS NOT NULL AND (d ->> 'period_to')::date < (d ->> 'period_from')::date THEN
        errs := errs || public.reg_err_item('/data/period_to', 'end_before_start', 'The period ends before it starts.');
      END IF;
      IF NOT public.fa_blank(d, 'parent_advance_id') AND NOT EXISTS (SELECT 1 FROM public.fa_latest('financial_advances') a WHERE a.record_type = 'advance' AND a.entity_id::text = d ->> 'parent_advance_id' AND a.site_id = NEW.site_id
                     AND a.data ->> 'procurement_record_id' = d ->> 'procurement_record_id') THEN
        errs := errs || public.reg_err_item('/data/parent_advance_id', 'unknown_advance', 'The advance to top up is not an approved advance.');
      END IF;
      SELECT p.data ->> 'advance_state' INTO ps FROM public.register_records p WHERE p.entity_id = NEW.entity_id AND p.id <> NEW.id AND p.state = 'approved' ORDER BY p.version_no DESC LIMIT 1;
      st := coalesce(d ->> 'advance_state', 'requested');
      IF NOT (CASE coalesce(ps, '-') WHEN '-' THEN st = 'requested'
                 WHEN 'approved_for_disbursement' THEN st IN ('approved_for_disbursement', 'disbursed', 'cancelled')
                 WHEN 'disbursed' THEN st IN ('disbursed', 'settlement_in_progress', 'settled', 'closed')
                 WHEN 'settlement_in_progress' THEN st IN ('settlement_in_progress', 'settled', 'closed')
                 WHEN 'settled' THEN st IN ('settled', 'closed') ELSE st = ps END) THEN
        errs := errs || public.reg_err_item('/data/advance_state', 'invalid_state', 'The advance cannot move from ' || coalesce(ps, 'new') || ' to ' || st || '.');
      END IF;
      IF st = 'disbursed' THEN
        IF public.fa_blank(d, 'disbursed_amount') OR (d ->> 'disbursed_amount')::numeric <= 0 THEN errs := errs || public.reg_err_item('/data/disbursed_amount', 'invalid_amount', 'The disbursed amount (LYD) must be greater than zero.'); END IF;
        FOREACH ps IN ARRAY ARRAY['disbursed_date', 'payment_method', 'payment_ref'] LOOP
          IF public.fa_blank(d, ps) THEN errs := errs || public.reg_err_item('/data/' || ps, 'required', 'A disbursement needs the date, method and payment reference (Q508).'); END IF;
        END LOOP;
        IF public.fa_blank(d, 'payment_proof') AND NOT public.fa_has_doc(NEW.entity_id, 'ADV_PROOF') THEN
          errs := errs || public.reg_err_item('/data/payment_proof', 'required', 'Attach the payment proof to the record (Q508).');
        END IF;
      END IF;
      IF st = 'closed' AND public.fin_balance(NEW.entity_id) <> 0 AND public.fa_blank(d, 'exceptional_note') THEN
        errs := errs || public.reg_err_item('/data/exceptional_note', 'balance_not_zero', 'Closing needs a balance of zero, or the L2 note "exceptional handling".');
      END IF;
    -- ------------------------------------------------------------------ expense, settlement
    ELSIF NEW.register_key = 'financial_advances' AND typ IN ('expense', 'settlement') THEN
      SELECT * INTO adv FROM public.fa_latest('financial_advances') a WHERE a.record_type = 'advance' AND a.entity_id::text = d ->> 'advance_id';
      IF NOT FOUND OR adv.data ->> 'advance_state' NOT IN ('disbursed', 'settlement_in_progress') OR adv.site_id IS DISTINCT FROM NEW.site_id OR adv.region_id IS DISTINCT FROM NEW.region_id THEN
        errs := errs || public.reg_err_item('/data/advance_id', 'advance_not_disbursed', 'Choose a disbursed advance.');
      END IF;
      IF typ = 'expense' THEN
        IF public.fa_blank(d, 'expense_date') OR public.fa_blank(d, 'expense_kind') THEN errs := errs || public.reg_err_item('/data/expense_date', 'required', 'The date and the kind of the expense are required.'); END IF;
        IF public.fa_blank(d, 'amount') OR (d ->> 'amount')::numeric <= 0 THEN errs := errs || public.reg_err_item('/data/amount', 'invalid_amount', 'The amount (LYD) must be greater than zero.'); END IF;
        IF public.fa_blank(d, 'receipt') AND NOT public.fa_has_doc(NEW.entity_id, 'ADV_RECEIPT') THEN errs := errs || public.reg_err_item('/data/receipt', 'required', 'Attach the receipt to the record.'); END IF;
      ELSIF public.fa_blank(d, 'returned_amount') OR (d ->> 'returned_amount')::numeric < 0 THEN
        errs := errs || public.reg_err_item('/data/returned_amount', 'invalid_amount', 'The returned amount (LYD) is required and not negative.');
      END IF;
    END IF;
    IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  END IF;

  IF NEW.state = 'approved' THEN
    IF NEW.register_key = 'car_dispatcher' AND typ = 'booking' THEN
      st := coalesce(d ->> 'booking_state', 'requested');
      UPDATE public.vehicle_reservations SET state = 'released', released_at = now() WHERE booking_entity_id = NEW.entity_id AND state = 'reserved';
      IF st IN ('cancelled', 'returned') THEN NULL;
      ELSIF public.fa_blank(d, 'vehicle_id') THEN NEW.data := d || '{"booking_state": "waiting_vehicle"}'::jsonb;
      ELSE
        IF st IN ('requested', 'waiting_vehicle') THEN NEW.data := d || '{"booking_state": "reserved"}'::jsonb; END IF;
        BEGIN
          INSERT INTO public.vehicle_reservations (vehicle_entity_id, booking_entity_id, booking_record_id, period, created_by)
          VALUES ((d ->> 'vehicle_id')::uuid, NEW.entity_id, NEW.id, daterange((d ->> 'from_date')::date, (d ->> 'to_date')::date + 1), actor);
        EXCEPTION WHEN exclusion_violation THEN
          PERFORM public.wf_err('vehicle_already_reserved', jsonb_build_object('detail', 'The vehicle is already reserved for overlapping dates.'));
        END;
      END IF;
    ELSIF NEW.register_key = 'financial_advances' AND typ = 'advance' THEN
      IF coalesce(d ->> 'advance_state', 'requested') = 'requested' THEN
        NEW.data := d || jsonb_build_object('advance_state', 'approved_for_disbursement', 'approved_amount', coalesce(d -> 'approved_amount', d -> 'requested_amount'));
      END IF;
    ELSIF NEW.register_key = 'financial_advances' AND typ IN ('expense', 'settlement') THEN
      -- Q512: the custodian never approves their own expenses (nor their own settlement)
      SELECT (a.data ->> 'custodian_user_id')::uuid INTO cust FROM public.fa_latest('financial_advances') a WHERE a.record_type = 'advance' AND a.entity_id::text = d ->> 'advance_id';
      IF cust IS NOT NULL AND cust = actor THEN
        PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail', 'The custodian of the advance cannot approve its expenses: the Finance L2 holder does.'));
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 7. Completion notifications (owner voice 2026-11-28 17:02). The hook is the registers' own status change: the AFTER UPDATE OF state trigger of
--    0174 (proc_hlc_ready_notify), here on the trip's booking and advance (they carry field_trip_ref). When the draft is approved the assigned
--    engineer and the requester (the record's created_by, which fa_new_draft sets to the caller) are told: the vehicle is issued, the advance is
--    issued (go collect it). The letter is issued when the signed scan lands in the assignment_letter slot (document_files insert).
CREATE OR REPLACE FUNCTION field_trip_issued_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE req uuid; eng uuid;
BEGIN
  IF public.app_is_seeding() OR NEW.historical_direct_approved THEN RETURN NULL; END IF;
  IF NEW.data ->> 'field_trip_ref' IS NULL THEN RETURN NULL; END IF;
  req := NEW.created_by;
  IF NEW.register_key = 'car_dispatcher' AND NEW.record_type = 'booking' THEN
    eng := nullif(NEW.data ->> 'engineer_user_id', '')::uuid;
    IF eng IS NOT NULL THEN PERFORM public.reg_notify(eng, 'trip_vehicle_issued', 'The vehicle for the field trip is issued', public.reg_label(NEW.id), NEW.id); END IF;
    IF req IS NOT NULL AND req IS DISTINCT FROM eng THEN PERFORM public.reg_notify(req, 'trip_vehicle_issued', 'The vehicle for the field trip is issued', public.reg_label(NEW.id), NEW.id); END IF;
  ELSIF NEW.register_key = 'financial_advances' AND NEW.record_type = 'advance' THEN
    eng := nullif(NEW.data ->> 'custodian_user_id', '')::uuid;
    IF eng IS NOT NULL THEN PERFORM public.reg_notify(eng, 'trip_advance_issued', 'The field advance is issued: go collect it', public.reg_label(NEW.id), NEW.id); END IF;
    IF req IS NOT NULL AND req IS DISTINCT FROM eng THEN PERFORM public.reg_notify(req, 'trip_advance_issued', 'The field advance is issued: go collect it', public.reg_label(NEW.id), NEW.id); END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_field_trip_issued_notify ON register_records;
CREATE TRIGGER z_field_trip_issued_notify AFTER UPDATE OF state ON register_records FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state = 'approved' AND NEW.register_key IN ('car_dispatcher', 'financial_advances'))
  EXECUTE FUNCTION field_trip_issued_notify();

CREATE OR REPLACE FUNCTION field_trip_letter_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sl public.document_slots%ROWTYPE; r public.register_records%ROWTYPE; eng uuid; req uuid;
BEGIN
  IF public.app_is_seeding() THEN RETURN NULL; END IF;
  IF NEW.is_current IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO sl FROM public.document_slots WHERE id = NEW.slot_id;
  IF NOT FOUND OR sl.register_entity_id IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_types dt WHERE dt.id = sl.doc_type_id AND dt.code = 'assignment_letter') THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.register_records x WHERE x.entity_id = sl.register_entity_id AND x.register_key = 'car_dispatcher' ORDER BY x.version_no DESC LIMIT 1;
  IF NOT FOUND OR r.data ->> 'field_trip_ref' IS NULL THEN RETURN NULL; END IF;
  eng := nullif(r.data ->> 'engineer_user_id', '')::uuid;
  req := r.created_by;
  IF eng IS NOT NULL THEN PERFORM public.reg_notify(eng, 'trip_letter_issued', 'Your assignment letter is issued: open it and see the copy', public.reg_label(r.id), r.id); END IF;
  IF req IS NOT NULL AND req IS DISTINCT FROM eng THEN PERFORM public.reg_notify(req, 'trip_letter_issued', 'The assignment letter of the field trip is issued', public.reg_label(r.id), r.id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_field_trip_letter_notify ON document_files;
CREATE TRIGGER z_field_trip_letter_notify AFTER INSERT ON document_files FOR EACH ROW EXECUTE FUNCTION field_trip_letter_notify();

-- 8. Q441: the mail notification kinds are edited in Settings; the catalogue must hold every kind a migration writes (0339's list + those of 0824).
--    This re-create also keeps the kinds earlier migrations patched in place (0561, 0658, 0713, 0744), or it would silently drop them.
DO $$
BEGIN
  EXECUTE $sql$
    CREATE OR REPLACE FUNCTION mail_kind_catalogue() RETURNS jsonb
    LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
      SELECT jsonb_agg(jsonb_build_object('kind', k, 'recommended', ord <= 6) ORDER BY ord)
      FROM unnest(ARRAY[
        'task_assigned', 'register_assigned', 'snag_review', 'task_rejected', 'register_rejected', 'snag_rejected',
        'email_change_decided', 'email_change_requested', 'followed_change', 'gate_closed_again', 'holiday_tentative', 'import_batch', 'levels_converted', 'mention',
        'no_eligible_holder', 'order_team_mismatch', 'party_type_review', 'permit_transferred', 'phone_change_decided', 'phone_change_requested', 'site_draft_approved',
        'site_draft_assigned', 'site_draft_returned', 'site_region_moved', 'sla_negative_duration', 'snag_closed', 'snag_raised', 'team_safety_cert',
        'absence_alert', 'reassigned',
        'mfa_exemption', 'assignment_request',
        'daily_plan_reminder',
        'triage_decision',
        'trip_request', 'trip_assigned', 'trip_vehicle_issued', 'trip_advance_issued', 'trip_letter_issued', 'trip_escalation',
        'expiry_radar', 'approval_digest', 'weekly_digest',
        'structure_proposal', 'structure_decision', 'export_ready', 'daily_digest', 'company_document'
      ]) WITH ORDINALITY AS t(k, ord)
    $f$
  $sql$;
  EXECUTE 'ALTER FUNCTION mail_kind_catalogue() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION mail_kind_catalogue() FROM PUBLIC';
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_trip_request_applied', 'workflow', NULL,
        jsonb_build_object('function', 'field_trip_request()', 'catalogue', 'TripReason', 'fields', 'field_trip_ref, visit_reason, origin_task_code, assignment_letter on booking; field_trip_ref, visit_reason, origin_task_code on advance',
          'document_type', 'assignment_letter', 'notifications', 'trip_request, trip_assigned, trip_vehicle_issued, trip_advance_issued, trip_letter_issued', 'preconditions', 'procurement_pending, permit_missing'),
        'Field trip request: vehicle, advance and/or assignment letter from any plan step or visit (migration 0824, contract 0.15.803).');

-- 9. The plan-row request dots and the engineer's escalation (owner voice 2026-11-28 17:22). One status per request kind of a site: green is
--    done (the booking or advance approved, the letter scan in its slot), yellow is in progress (a draft waits), red is late (past the trip
--    dates, still not approved) or rejected. The hint's holder is the record's ball in court, else one of the register's entry holders -
--    the same people the request notifies. Escalation reuses reg_notify and the register entry holders; it changes no state.
CREATE OR REPLACE FUNCTION field_trip_status(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE; b public.register_records%ROWTYPE; a public.register_records%ROWTYPE; sl public.document_slots%ROWTYPE;
  rdays integer := coalesce(((SELECT value FROM public.settings WHERE key = 'trip.settings') ->> 'red_after_days')::integer, 0);
  bend date; aend date; has_file boolean; bholder text; aholder text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'field trip: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  SELECT r.* INTO b FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
      WHERE r.register_key = 'car_dispatcher' AND r.record_type = 'booking' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
      ORDER BY r.entity_id, r.version_no DESC) r
    WHERE r.data ->> 'site_id' = p_site::text ORDER BY r.created_at DESC LIMIT 1;
  SELECT r.* INTO a FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
      WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
      ORDER BY r.entity_id, r.version_no DESC) r
    WHERE r.site_id = p_site ORDER BY r.created_at DESC LIMIT 1;
  bholder := (SELECT coalesce((SELECT u.display_name FROM public.users u WHERE u.id = b.ball_in_court_user_id),
                              (SELECT u.display_name FROM public.reg_entry_holders('car_dispatcher', NULL) h JOIN public.users u ON u.id = h.user_id LIMIT 1)));
  aholder := (SELECT coalesce((SELECT u.display_name FROM public.users u WHERE u.id = a.ball_in_court_user_id),
                              (SELECT u.display_name FROM public.reg_entry_holders('financial_advances', s.region_id) h JOIN public.users u ON u.id = h.user_id LIMIT 1)));
  bend := nullif(b.data ->> 'to_date', '')::date;
  aend := nullif(a.data ->> 'period_to', '')::date;
  RETURN jsonb_build_object(
    'vehicle', CASE WHEN b.id IS NULL THEN NULL ELSE jsonb_build_object('record_id', b.id,
      'state', CASE WHEN b.state = 'approved' THEN 'green'
                    WHEN b.state = 'rejected' OR (bend IS NOT NULL AND bend + rdays < public.cal_today()) THEN 'red'
                    ELSE 'yellow' END,
      'holder', bholder, 'engineer', nullif(b.data ->> 'engineer_user_id', '')::uuid) END,
    'advance', CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('record_id', a.id,
      'state', CASE WHEN a.state = 'approved' THEN 'green'
                    WHEN a.state = 'rejected' OR (aend IS NOT NULL AND aend + rdays < public.cal_today()) THEN 'red'
                    ELSE 'yellow' END,
      'holder', aholder, 'engineer', nullif(a.data ->> 'custodian_user_id', '')::uuid) END,
    'letter', (SELECT jsonb_build_object('record_id', b2.id, 'holder', bholder, 'engineer', nullif(b2.data ->> 'engineer_user_id', '')::uuid,
      'state', CASE WHEN EXISTS (SELECT 1 FROM public.document_files df WHERE df.slot_id = sl2.id AND df.is_current) THEN 'green'
                    WHEN nullif(b2.data ->> 'to_date', '')::date IS NOT NULL AND nullif(b2.data ->> 'to_date', '')::date + rdays < public.cal_today() THEN 'red'
                    ELSE 'yellow' END)
      FROM public.document_slots sl2
      JOIN public.document_types dt ON dt.id = sl2.doc_type_id AND dt.code = 'assignment_letter'
      JOIN (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
            WHERE r.register_key = 'car_dispatcher' AND r.record_type = 'booking' AND r.state <> 'voided'
            ORDER BY r.entity_id, r.version_no DESC) b2 ON b2.entity_id = sl2.register_entity_id
      WHERE sl2.site_id = p_site ORDER BY sl2.created_at DESC LIMIT 1));
END $$;

CREATE OR REPLACE FUNCTION field_trip_escalate(p_record uuid, p_note text DEFAULT NULL, p_recipient uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; eng uuid; h record; n integer := 0;
  nxt text; cfg jsonb; msg text; holder text; days integer; scode text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'field trip: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR r.data ->> 'field_trip_ref' IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The field trip record does not exist.'));
  END IF;
  eng := coalesce(nullif(r.data ->> 'engineer_user_id', '')::uuid, nullif(r.data ->> 'custodian_user_id', '')::uuid);
  IF actor IS DISTINCT FROM eng AND actor IS DISTINCT FROM r.created_by AND NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the assigned engineer or the requester can escalate a field trip.'));
  END IF;
  IF r.state NOT IN ('entry', 'in_review', 'in_approval') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Only a request still waiting can be escalated.'));
  END IF;
  IF p_recipient IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_recipient AND u.deleted_at IS NULL AND u.status = 'active') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipient', 'not_found', 'Pick an active user.')));
  END IF;
  cfg := (SELECT value FROM public.settings WHERE key = 'trip.settings');
  -- the automatic message: the request type, the site, what is missing, who holds it and how late it is (17:27); the engineer may add a note
  scode := coalesce((SELECT s.site_code FROM public.sites s WHERE s.id::text = coalesce(r.site_id::text, r.data ->> 'site_id') LIMIT 1), '');
  holder := coalesce((SELECT u.display_name FROM public.users u WHERE u.id = r.ball_in_court_user_id),
                     (SELECT u.display_name FROM public.reg_entry_holders(r.register_key, r.region_id) e JOIN public.users u ON u.id = e.user_id LIMIT 1), '');
  days := GREATEST(0, public.cal_today() - coalesce(nullif(r.data ->> 'to_date', '')::date, nullif(r.data ->> 'period_to', '')::date, public.cal_today()));
  msg := replace(replace(replace(replace(coalesce(cfg ->> 'escalate_en',
        'Field trip {kind} at {site}: still missing, {holder} holds it, {days} day(s) late.'),
        '{kind}', CASE WHEN r.register_key = 'car_dispatcher' THEN 'vehicle request' ELSE 'advance request' END),
        '{site}', scode), '{holder}', holder), '{days}', days::text);
  IF nullif(btrim(coalesce(p_note, '')), '') IS NOT NULL THEN msg := msg || ' - ' || btrim(p_note); END IF;
  -- the recipients: the holders of the NEXT level up of the record (the matrix), plus the requester, plus one manually picked user (17:27)
  nxt := CASE WHEN r.current_level <= 1 THEN 'review' ELSE 'approve' END;
  FOR h IN SELECT DISTINCT u.user_id FROM (
      SELECT e.user_id FROM public.reg_eligible_cell(public.reg_cell_row(r.register_key, r.region_id, nxt), r.region_id, public.reg_module(r.register_key), nxt::public."PermissionLevel") e
      UNION SELECT r.created_by UNION SELECT eng UNION SELECT p_recipient) u
    WHERE u.user_id IS NOT NULL AND u.user_id <> actor LOOP
    PERFORM public.reg_notify(h.user_id, 'trip_escalation', 'A field trip request needs attention: ' || scode, msg, r.id);
    n := n + 1;
  END LOOP;
  PERFORM public.reg_audit('field_trip_escalate', r.id, NULL, public.reg_snap(r.id), 'escalated from the plan row request status');
  RETURN jsonb_build_object('notified', n, 'message', msg);
END $$;

-- The trip settings (17:27): after how many days past the trip dates a waiting request turns red, and the escalation message text (EN/AR).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('trip.settings', '{"version": 0, "red_after_days": 0, "escalate_en": "Field trip {kind} at {site}: still missing, {holder} holds it, {days} day(s) late.", "escalate_ar": "طلب {kind} في {site}: ما زال ناقصاً، بيد {holder}، متأخر {days} يوم."}'::jsonb,
        'Field trip requests (migration 0824): the red-after-days threshold of the plan-row dots and the escalation message text.', now())
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['field_trip_open(uuid, uuid)', 'field_trip_request(uuid, uuid, uuid[], date, date, boolean, boolean, boolean, text, text)',
                           'field_trip_issued_notify()', 'field_trip_letter_notify()', 'field_trip_status(uuid)', 'field_trip_escalate(uuid, text, uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
