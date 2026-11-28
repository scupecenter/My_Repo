-- 0825_site_requests_register: Permits & HSE grows into the Site Requests register (طلبات الموقع) - one register for the access permit,
-- the assignment letter and the exploratory visit (owner voice decisions 2026-11-28 17:25-17:52). Mirror: db/sql/825_site_requests_register.sql
-- (kept identical to apps/api/prisma/migrations/0825_site_requests_register/migration.sql).
--
--   Additive. The register_key permits_hse stays (a key rename breaks Matrix cells, records and code for no user value); the label becomes
--   "Site Requests" / "طلبات الموقع". Every record carries request_kind (catalogue SiteRequestKind: access_permit, assignment_letter,
--   exploratory_visit; the admin edits the labels, the codes are fixed). Existing permits are backfilled access_permit. The assignment letter
--   of 0817 moves here: a letter request now opens a Site Requests draft (its assignment_letter slot is opened by the register slot sync,
--   because the register is site-scoped) instead of a slot on the trip's booking; vehicle and advance are unchanged. A letter alone no longer
--   opens a booking. The approval path is per kind: rules.levels_by_kind on the register definition (access_permit 2, letter 1, visit 1) and
--   fa_new_draft reads it. The letter has no expiry: the expiry radar notifies only access_permit records, and field-trip eligibility counts
--   only access permits (a letter or a visit alone does not unlock a field trip).
--   Nothing is widened: same Matrix rows, same holders, same two gates (procurement, access), same notification kinds of 0817.
SELECT set_config('app.region_ids', '*', true);

-- 1. The register's new name (hub only; the TE/ACQ/OM streams stay the permit streams).
UPDATE register_definitions SET name_en = 'Site Requests', name_ar = 'طلبات الموقع' WHERE register_key = 'permits_hse';

-- 2. The request-kind catalogue (the admin edits the labels; the codes are fixed).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('SiteRequestKind', 'Site request kind', 'نوع طلب الموقع', true, 'pending', false, 'The kinds of the Site Requests register (0825): access permit, assignment letter, exploratory visit.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT 'SiteRequestKind', v.code, v.en, v.ar, v.ord FROM (VALUES
  ('access_permit', 'Access permit', 'تصريح وصول', 10),
  ('assignment_letter', 'Assignment letter', 'خطاب تكليف', 20),
  ('exploratory_visit', 'Exploratory visit', 'زيارة استكشافية', 30)) AS v(code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- 3. The new fields of the hub (nullable; the streams keep the permit fields only).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('permits_hse', 'request_kind', 'Request kind', 'نوع الطلب', 'list', false, false, false, NULL, true, 'Request', 5, 'SiteRequestKind'),
  ('permits_hse', 'field_trip_ref', 'Field trip', 'الزيارة الميدانية', 'text', false, false, false, NULL, false, 'Request', 90, NULL),
  ('permits_hse', 'visit_reason', 'Visit reason', 'سبب الزيارة', 'list', false, false, false, NULL, true, 'Request', 91, 'TripReason'),
  ('permits_hse', 'origin_task_code', 'From plan step', 'من خطوة الخطة', 'text', false, false, false, NULL, false, 'Request', 92, NULL),
  ('permits_hse', 'engineer_user_id', 'Engineer', 'المهندس', 'user', false, false, false, NULL, true, 'Request', 93, NULL),
  ('permits_hse', 'from_date', 'From', 'من', 'date', false, false, false, NULL, false, 'Request', 94, NULL),
  ('permits_hse', 'to_date', 'To', 'إلى', 'date', false, false, false, NULL, false, 'Request', 95, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- 4. The per-kind approval path (17:25): the rule lives on the register definition; fa_new_draft below reads it.
UPDATE register_definitions
SET rules = coalesce(rules, '{}'::jsonb) || '{"levels_by_kind": {"access_permit": 2, "assignment_letter": 1, "exploratory_visit": 1}}'::jsonb
WHERE register_key = 'permits_hse';

-- 5. Existing permits are access permits (all versions, so old snapshots read the same).
UPDATE register_records SET data = data || '{"request_kind": "access_permit"}'::jsonb
WHERE register_key IN ('permits_hse', 'permits_hse_te', 'permits_hse_acq', 'permits_hse_om') AND NOT data ? 'request_kind';

CREATE INDEX IF NOT EXISTS register_records_site_request_trip_idx ON register_records ((data ->> 'field_trip_ref')) WHERE register_key = 'permits_hse';

-- 6. fa_new_draft of 0817 (6 arguments) with the per-kind approval path: levels_by_kind of the register's rules wins over approval_levels.
CREATE OR REPLACE FUNCTION fa_new_draft(p_key text, p_type text, p_site uuid, p_region int, p_data jsonb, p_title text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); d public.register_definitions%ROWTYPE; rid uuid; h record; cnt int; lvls int;
BEGIN
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_key;
  SELECT count(*) INTO cnt FROM public.reg_entry_holders(p_key, p_region);
  lvls := coalesce((d.rules -> 'levels_by_kind' ->> coalesce(p_data ->> 'request_kind', ''))::integer, d.approval_levels);
  INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, ball_in_court_user_id, created_by, level_opened_at)
  VALUES (gen_random_uuid(), p_key, p_type, CASE WHEN d.site_scoped THEN p_site END, CASE WHEN d.site_scoped THEN p_region END, NOT d.site_scoped, lvls,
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

-- 7. The one door of 0817, re-created: the assignment letter opens a Site Requests draft (kind assignment_letter, one approval level by the
--    rule) instead of riding on the trip's booking; the booking opens for a vehicle only. The access gate counts access permits only
--    (a letter or a visit alone is not access). Everything else - the two gates, the dedupe, the engineer notice - is unchanged.
CREATE OR REPLACE FUNCTION field_trip_request(p_site uuid, p_task uuid, p_engineers uuid[], p_from date, p_to date, p_vehicle boolean, p_advance boolean, p_letter boolean, p_reason text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); s public.sites%ROWTYPE; t public.task_instances%ROWTYPE; trip text := gen_random_uuid()::text;
  eng uuid; lead uuid; tcode text; rid uuid; bent uuid;
  bookings jsonb := '[]'::jsonb; advances jsonb := '[]'::jsonb; site_requests jsonb := '[]'::jsonb; existing jsonb := '[]'::jsonb;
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
  -- Access is the last prerequisite: the site must hold at least one registered ACCESS PERMIT (any stream; letters and visits do not count, 0825).
  IF NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key IN ('permits_hse', 'permits_hse_te', 'permits_hse_acq', 'permits_hse_om')
                 AND r.site_id = p_site AND r.state <> 'voided' AND coalesce(r.data ->> 'request_kind', 'access_permit') = 'access_permit') THEN
    PERFORM public.wf_err('permit_missing', jsonb_build_object('detail', 'The site has no registered access permit or permit request yet: access comes before a field trip.'));
  END IF;
  lead := p_engineers[1];
  IF p_vehicle IS TRUE THEN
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
        'site_id', p_site::text, 'engineer_user_id', lead, 'from_date', p_from::text, 'to_date', p_to::text, 'booking_state', 'requested'), 'A field trip request waits for you');
      bookings := bookings || jsonb_build_object('record_id', rid, 'engineer', lead);
    END IF;
  END IF;
  IF p_letter IS TRUE THEN
    -- The PMO letter is a Site Requests record (0825): one draft, one approval level by the rule; its assignment_letter slot is opened by the
    -- register slot sync (the register is site-scoped). Dedupe: one open letter per engineer and site with overlapping dates.
    IF EXISTS (SELECT 1 FROM (
      SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
      WHERE r.register_key = 'permits_hse' AND r.state <> 'voided' AND r.data ->> 'request_kind' = 'assignment_letter'
      ORDER BY r.entity_id, r.version_no DESC) l
      WHERE l.site_id = p_site AND nullif(l.data ->> 'engineer_user_id', '')::uuid = lead
        AND l.state IN ('entry', 'in_review', 'in_approval')
        AND daterange(nullif(l.data ->> 'from_date', '')::date, nullif(l.data ->> 'to_date', '')::date, '[]') && daterange(p_from, p_to, '[]')) THEN
      existing := existing || jsonb_build_object('kind', 'assignment_letter', 'engineer', lead);
    ELSE
      rid := public.fa_new_draft('permits_hse', NULL, p_site, s.region_id, jsonb_build_object('request_kind', 'assignment_letter',
        'field_trip_ref', trip, 'visit_reason', p_reason, 'origin_task_code', tcode, 'engineer_user_id', lead::text,
        'from_date', p_from::text, 'to_date', p_to::text), 'An assignment letter request waits for you');
      site_requests := site_requests || jsonb_build_object('record_id', rid, 'engineer', lead, 'request_kind', 'assignment_letter');
    END IF;
    FOREACH eng IN ARRAY p_engineers LOOP
      PERFORM public.reg_notify(eng, 'trip_assigned', 'You are assigned to a field visit: the work is in progress', coalesce(public.reg_label(rid), ''), rid);
    END LOOP;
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
    'vehicle', p_vehicle, 'advance', p_advance, 'letter', p_letter, 'bookings', bookings, 'advances', advances, 'site_requests', site_requests, 'existing', existing, 'note', p_note),
    'Field trip request (0825: the letter is a Site Requests record).', actor);
  RETURN jsonb_build_object('field_trip_ref', trip, 'bookings', bookings, 'advances', advances, 'site_requests', site_requests, 'existing', existing);
END $$;

-- 8. The assignment_letter document type moves to the Site Requests register (no record_type); the register slot sync opens the slot for each
--    letter record with the site already set. New version of the spec (the placement of 0817 is replaced).
DO $$
DECLARE did uuid; spec jsonb;
BEGIN
  SELECT id INTO did FROM document_types WHERE code = 'assignment_letter';
  IF did IS NOT NULL THEN
    spec := jsonb_build_object('kind', 'scanned_document', 'form_kind', NULL, 'name_en', 'Assignment letter', 'name_ar', 'خطاب التكليف',
      'placements', jsonb_build_array(jsonb_build_object('target', 'register', 'ref', 'permits_hse')), 'mandatory', false,
      'condition_rule', NULL, 'formats', jsonb_build_array('pdf', 'jpg', 'jpeg', 'png'), 'max_size_mb', 20, 'min_files', 1, 'max_files', NULL, 'photo_rules', NULL,
      'expiry_tracked', false, 'blank_form_file_id', NULL, 'is_active', true);
    PERFORM doc_apply_spec(did, spec);
    PERFORM doc_snapshot_version(did, 'new_only', DATE '2024-01-01', 'migration 0825 (letter moves to Site Requests)', 0);
    UPDATE document_types SET is_active = true WHERE id = did;
  END IF;
END $$;

-- 9. The letter-issued notice of 0817, re-pointed at the Site Requests record.
CREATE OR REPLACE FUNCTION field_trip_letter_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sl public.document_slots%ROWTYPE; r public.register_records%ROWTYPE; eng uuid; req uuid;
BEGIN
  IF public.app_is_seeding() THEN RETURN NULL; END IF;
  IF NEW.is_current IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO sl FROM public.document_slots WHERE id = NEW.slot_id;
  IF NOT FOUND OR sl.register_entity_id IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_types dt WHERE dt.id = sl.doc_type_id AND dt.code = 'assignment_letter') THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.register_records x WHERE x.entity_id = sl.register_entity_id AND x.register_key = 'permits_hse'
    AND x.data ->> 'request_kind' = 'assignment_letter' ORDER BY x.version_no DESC LIMIT 1;
  IF NOT FOUND OR r.data ->> 'field_trip_ref' IS NULL THEN RETURN NULL; END IF;
  eng := nullif(r.data ->> 'engineer_user_id', '')::uuid;
  req := r.created_by;
  IF eng IS NOT NULL THEN PERFORM public.reg_notify(eng, 'trip_letter_issued', 'Your assignment letter is issued: open it and see the copy', public.reg_label(r.id), r.id); END IF;
  IF req IS NOT NULL AND req IS DISTINCT FROM eng THEN PERFORM public.reg_notify(req, 'trip_letter_issued', 'The assignment letter of the field trip is issued', public.reg_label(r.id), r.id); END IF;
  RETURN NULL;
END $$;

-- 10. The plan-row request dots of 0817, re-created: the letter dot reads the Site Requests record (green when its slot holds the scan, red
--     past the trip dates, yellow while it waits). Vehicle and advance are unchanged.
CREATE OR REPLACE FUNCTION field_trip_status(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE; b public.register_records%ROWTYPE; a public.register_records%ROWTYPE;
  rdays integer := coalesce(((SELECT value FROM public.settings WHERE key = 'trip.settings') ->> 'red_after_days')::integer, 0);
  bend date; aend date; bholder text; aholder text; lholder text;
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
  lholder := (SELECT coalesce((SELECT u.display_name FROM public.users u WHERE u.id = (SELECT l0.ball_in_court_user_id FROM (
                                SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
                                WHERE r.register_key = 'permits_hse' AND r.state <> 'voided' AND r.data ->> 'request_kind' = 'assignment_letter'
                                  AND r.data ? 'field_trip_ref' AND r.site_id = p_site ORDER BY r.entity_id, r.version_no DESC) l0
                              ORDER BY l0.created_at DESC LIMIT 1)),
                              (SELECT u.display_name FROM public.reg_entry_holders('permits_hse', s.region_id) h JOIN public.users u ON u.id = h.user_id LIMIT 1)));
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
    'letter', (SELECT jsonb_build_object('record_id', l.id, 'holder', lholder, 'engineer', nullif(l.data ->> 'engineer_user_id', '')::uuid,
      'state', CASE WHEN EXISTS (SELECT 1 FROM public.document_slots sl
                                 JOIN public.document_types dt ON dt.id = sl.doc_type_id AND dt.code = 'assignment_letter'
                                 JOIN public.document_files df ON df.slot_id = sl.id AND df.is_current
                                 WHERE sl.register_entity_id = l.entity_id) THEN 'green'
                    WHEN nullif(l.data ->> 'to_date', '')::date IS NOT NULL AND nullif(l.data ->> 'to_date', '')::date + rdays < public.cal_today() THEN 'red'
                    ELSE 'yellow' END)
      FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
            WHERE r.register_key = 'permits_hse' AND r.state <> 'voided' AND r.data ->> 'request_kind' = 'assignment_letter' AND r.data ? 'field_trip_ref'
            ORDER BY r.entity_id, r.version_no DESC) l
      WHERE l.site_id = p_site ORDER BY l.created_at DESC LIMIT 1));
END $$;

-- 11. The escalation of 0817, re-created: a letter/visit record escalates the same way; the message names the request kind.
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
  scode := coalesce((SELECT s.site_code FROM public.sites s WHERE s.id::text = coalesce(r.site_id::text, r.data ->> 'site_id') LIMIT 1), '');
  holder := coalesce((SELECT u.display_name FROM public.users u WHERE u.id = r.ball_in_court_user_id),
                     (SELECT u.display_name FROM public.reg_entry_holders(r.register_key, r.region_id) e JOIN public.users u ON u.id = e.user_id LIMIT 1), '');
  days := GREATEST(0, public.cal_today() - coalesce(nullif(r.data ->> 'to_date', '')::date, nullif(r.data ->> 'period_to', '')::date, public.cal_today()));
  msg := replace(replace(replace(replace(coalesce(cfg ->> 'escalate_en',
        'Field trip {kind} at {site}: still missing, {holder} holds it, {days} day(s) late.'),
        '{kind}', CASE WHEN r.register_key = 'car_dispatcher' THEN 'vehicle request'
                       WHEN r.register_key = 'financial_advances' THEN 'advance request'
                       ELSE coalesce((SELECT v.label_en FROM public.list_values v WHERE v.catalogue_code = 'SiteRequestKind' AND v.code = r.data ->> 'request_kind'), 'site request') || ' request' END),
        '{site}', scode), '{holder}', holder), '{days}', days::text);
  IF nullif(btrim(coalesce(p_note, '')), '') IS NOT NULL THEN msg := msg || ' - ' || btrim(p_note); END IF;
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

-- 12. The expiry radar of 0359, re-created with the request-kind guard (17:25): only access permits are expiry-tracked; a letter or a visit
--     ends nothing, so it never raises a radar notice. Everything else is unchanged, and no later migration patches it (verified: 0359 holds
--     its only definition).
CREATE OR REPLACE FUNCTION expiry_radar_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; reg record; rec record; lead integer; leads integer[]; tier integer; days_left integer;
  v_title text; n integer := 0; u record; cell uuid; lvl text; rows_n integer;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.radar';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE OR jsonb_typeof(cfg -> 'registers') <> 'object' THEN RETURN 0; END IF;
  FOR reg IN SELECT e.key AS register_key, e.value AS v FROM jsonb_each(cfg -> 'registers') e LOOP
    IF jsonb_typeof(reg.v) <> 'object' OR jsonb_typeof(reg.v -> 'lead_days') <> 'array' OR coalesce(reg.v ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN CONTINUE; END IF;
    SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads
      FROM jsonb_array_elements_text(reg.v -> 'lead_days') x WHERE x ~ '^[0-9]{1,3}$';
    IF coalesce(array_length(leads, 1), 0) = 0 THEN CONTINUE; END IF;
    FOR rec IN
      SELECT r.id, r.register_key, r.region_id, (r.data ->> (reg.v ->> 'field'))::date AS dt, public.reg_label(r.id) AS label
      FROM public.register_records r
      WHERE r.register_key = reg.register_key AND r.is_current AND r.state = 'approved'
        AND (r.register_key NOT LIKE 'permits_hse%' OR coalesce(r.data ->> 'request_kind', 'access_permit') = 'access_permit')
        AND (r.data ->> (reg.v ->> 'field')) ~ '^\d{4}-\d{2}-\d{2}$'
        AND (r.data ->> (reg.v ->> 'field'))::date BETWEEN d AND d + leads[array_length(leads, 1)]
    LOOP
      days_left := rec.dt - d;
      tier := NULL;
      FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
      IF tier IS NULL THEN CONTINUE; END IF;
      v_title := 'Expiry in ' || tier::text || ' days or less: ' || rec.label || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
      FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
        cell := public.reg_cell_row(rec.register_key, rec.region_id, lvl);
        IF cell IS NULL THEN CONTINUE; END IF;
        FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, rec.region_id, public.reg_module(rec.register_key), 'entry') e LOOP
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                 days_left::text || ' day(s) left (' || (reg.v ->> 'field') || ' ' || to_char(rec.dt, 'YYYY-MM-DD') || '). Open the record to renew or update it.',
                 '/registers/' || rec.register_key || '/records/' || rec.id::text
          WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
          GET DIAGNOSTICS rows_n = ROW_COUNT;
          n := n + rows_n;
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- 13. The permit stream guards of 0124 (their latest versions), re-created with the request-kind guard: the stream rules and the scope-row
--     entry-holder checks govern ACCESS PERMITS only. A letter or a visit carries no permit stream; it is entered and submitted like any
--     register record (its holders are the Site Requests Matrix row), and the field-trip door opens it for those holders (the requester is a
--     Daily Plan entry holder, not a permits L1 holder - the same pattern as the booking and the advance of 0817).
CREATE OR REPLACE FUNCTION public.reg_scope_entry_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE actor uuid := public.app_actor(); rk text; n int; holder boolean; sc text; issue jsonb; permit boolean := NEW.register_key = 'permits_hse'; opening boolean := false;
BEGIN
  IF public.app_is_seeding() OR actor IS NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = NEW.register_key AND jsonb_typeof(d.rules -> 'scope_rows') = 'object') THEN RETURN NEW; END IF;
  IF NEW.state <> 'entry' THEN RETURN NEW; END IF;
  IF permit AND coalesce(NEW.data ->> 'request_kind', 'access_permit') <> 'access_permit' THEN RETURN NEW; END IF;   -- 0825
  rk := public.reg_row_key(NEW.register_key, NEW.data);
  IF permit THEN
    issue := public.reg_permit_stream_issue(NEW.data);
    -- a new version of a permit entered before the stream choice existed: it opens without a stream, which is chosen before it is saved
    opening := TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL AND issue IS NOT NULL AND issue -> 0 ->> 'code' = 'stream_required';
    IF issue IS NOT NULL AND NOT opening THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', issue)); END IF;
  ELSIF TG_OP = 'UPDATE' AND rk = public.reg_row_key(OLD.register_key, OLD.data) THEN
    RETURN NEW;
  END IF;
  sc := public.reg_scope_of(NEW.register_key, NEW.data);
  IF opening THEN
    SELECT count(DISTINCT h.user_id)::int, coalesce(bool_or(h.user_id = actor), false) INTO n, holder
    FROM public.permit_types t CROSS JOIN LATERAL unnest(t.stream_options) o CROSS JOIN LATERAL public.reg_row_entry_holders(public.reg_permit_row(o), NEW.region_id) h
    WHERE t.code = NEW.data ->> 'permit_type';
  ELSE
    SELECT count(*)::int, coalesce(bool_or(h.user_id = actor), false) INTO n, holder FROM public.reg_row_entry_holders(rk, NEW.region_id) h;
  END IF;
  IF NOT holder AND NOT (n = 0 AND public.app_user_is_system_admin(actor))
     AND NOT public.hrf_override_ok(NULL, NULL, NEW.register_key) THEN   -- 0125: the historical direct approval
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail',
      'You are not an entry holder (L1) of the ' || coalesce((SELECT d.name_en FROM public.register_definitions d WHERE d.register_key = rk), rk)
      || ' row of the Matrix' || CASE WHEN sc IS NOT NULL THEN ' (' || CASE WHEN permit THEN 'stream ' ELSE 'scope ' END || sc || ')' ELSE '' END || '.'
      || CASE WHEN permit AND TG_OP = 'UPDATE' THEN ' Ask for a transfer of the draft to a qualified holder.' ELSE '' END));
  END IF;
  -- the claim pin of a new version follows the holders of its own row (one holder: nobody to claim against)
  IF TG_OP = 'INSERT' AND NEW.ball_in_court_user_id = actor AND n <= 1 THEN NEW.ball_in_court_user_id := NULL; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.reg_permit_submit_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE actor uuid := public.app_actor(); rk text; n int; holder boolean; issue jsonb;
BEGIN
  IF public.app_is_seeding() OR actor IS NULL THEN RETURN NEW; END IF;
  IF coalesce(NEW.data ->> 'request_kind', 'access_permit') <> 'access_permit' THEN RETURN NEW; END IF;   -- 0825: letters and visits carry no permit stream
  issue := public.reg_permit_stream_issue(NEW.data);
  IF issue IS NOT NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', issue)); END IF;
  rk := public.reg_row_key(NEW.register_key, NEW.data);
  SELECT count(*)::int, coalesce(bool_or(h.user_id = actor), false) INTO n, holder FROM public.reg_row_entry_holders(rk, NEW.region_id) h;
  IF NOT holder AND NOT (n = 0 AND public.app_user_is_system_admin(actor))
     AND NOT public.hrf_override_ok(NULL, NEW.id, NEW.register_key) THEN   -- 0125: the historical direct approval
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail',
      'You are no longer an entry holder (L1) of the ' || coalesce((SELECT d.name_en FROM public.register_definitions d WHERE d.register_key = rk), rk)
      || ' row of the Matrix, so you cannot submit this permit. Ask for a transfer of the draft to a qualified holder.'));
  END IF;
  RETURN NEW;
END $function$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_requests_register_applied', 'workflow', NULL,
        jsonb_build_object('register', 'permits_hse renamed Site Requests', 'catalogue', 'SiteRequestKind', 'rule', 'levels_by_kind',
          'moved', 'assignment letter to the Site Requests register', 'guards', 'expiry radar and field-trip eligibility count access permits only'),
        'Site Requests register: permits, letters and visits in one register (migration 0825, contract 0.15.805).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['fa_new_draft(text, text, uuid, integer, jsonb, text)', 'field_trip_request(uuid, uuid, uuid[], date, date, boolean, boolean, boolean, text, text)',
                           'field_trip_letter_notify()', 'field_trip_status(uuid)', 'field_trip_escalate(uuid, text, uuid)', 'expiry_radar_notify(date)',
                           'reg_scope_entry_guard()', 'reg_permit_submit_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
