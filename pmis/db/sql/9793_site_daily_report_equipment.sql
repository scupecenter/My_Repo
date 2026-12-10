-- 9793_site_daily_report_equipment: the equipment on site in a Site Daily Report (GR-1, the "equipment" part of Ahmed's approval of 2026-11-29, decision 1 of 11).
-- Mirror: db/sql/9793_site_daily_report_equipment.sql (kept identical to prisma/migrations/9793_site_daily_report_equipment/migration.sql).
--
--   A Site Daily Report is a register record (register_key site_daily_reports, migration 1770); its equipment lines live here, one row per
--   piece of equipment used or standing on the site that day: site_daily_report_equipment(record_id, line_no, equipment_record_id,
--   equipment_name, qty, hours_used, status, note). A line names the equipment either by a Tools & Equipment record (equipment_record_id, the
--   logical entity_id of that register) or by a free name (equipment_name), or both; the status is a code of the Settings list
--   DailyEquipmentStatus (Working, Standby, Broken), editable in Settings > Dropdown lists.
--   site_daily_report_equipment_list(uuid) reads the lines of a report the caller may see (the register's view right and regions).
--   site_daily_report_equipment_save(uuid, int, jsonb) replaces the line set of a report that is still in entry: it follows the rules of
--   reg_save_record to the letter (If-Match on register_records.version through reg_lock, state entry, the register's edit right in the
--   record's region, an eligible entry holder, register locks apply, the version counter advances, a step and an audit entry are written). An approved record is
--   changed only by a new version (RE-03): a row trigger copies the lines of the superseded version to the new version, so the version
--   in force keeps its own lines untouched until the new one is approved.
--   Additive: one new table, one Settings list, two doors and one row trigger on register_records; no existing function is redefined, no
--   approval gate, permission or grant changes, nothing is deleted. NOT in this migration: any contractor signature. Data reset coverage
--   (0152): the lines follow their report's reset scope, patched into data_reset_plan and data_reset_core once.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('DailyEquipmentStatus', 'Equipment status on site', 'حالة المعدة في الموقع', false, 'pending', false, 'The state of a piece of equipment in a Site Daily Report (GR-1).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('DailyEquipmentStatus', 'Working', 'Working', 'تعمل', 10),
  ('DailyEquipmentStatus', 'Standby', 'Standby', 'جاهزة (احتياط)', 20),
  ('DailyEquipmentStatus', 'Broken', 'Broken down', 'معطلة', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

CREATE TABLE public.site_daily_report_equipment (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    record_id uuid NOT NULL REFERENCES public.register_records (id) ON DELETE CASCADE ON UPDATE CASCADE,
    line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 100),
    equipment_record_id uuid,
    equipment_name text CHECK (equipment_name IS NULL OR char_length(btrim(equipment_name)) BETWEEN 1 AND 200),
    qty integer NOT NULL DEFAULT 1 CHECK (qty BETWEEN 1 AND 999),
    hours_used numeric(4,1) CHECK (hours_used IS NULL OR (hours_used >= 0 AND hours_used <= 24)),
    status text NOT NULL CHECK (char_length(status) BETWEEN 1 AND 80),
    note text CHECK (note IS NULL OR char_length(note) <= 500),
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid,
    CONSTRAINT site_daily_report_equipment_pkey PRIMARY KEY (id),
    CONSTRAINT site_daily_report_equipment_line_key UNIQUE (record_id, line_no),
    CONSTRAINT site_daily_report_equipment_named CHECK (equipment_record_id IS NOT NULL OR equipment_name IS NOT NULL)
);

ALTER TABLE public.site_daily_report_equipment ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON public.site_daily_report_equipment FOR ALL TO sham_definer USING (true) WITH CHECK (true);
ALTER TABLE public.site_daily_report_equipment OWNER TO sham_definer;
REVOKE ALL ON public.site_daily_report_equipment FROM PUBLIC, sham_app, pmis_app;

-- The lines as JSON, in line order. The equipment label comes from the Tools & Equipment record only when the caller may read that register in its region.
CREATE OR REPLACE FUNCTION public.sdr_equipment_json(p_record uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'line_no', l.line_no, 'equipment_record_id', l.equipment_record_id, 'equipment_name', l.equipment_name,
      'equipment_label', (SELECT nullif(btrim(coalesce(e.data ->> 'equipment_no', '') || ' ' || coalesce(e.data ->> 'name', '')), '')
                            FROM public.register_records e
                           WHERE e.register_key = 'tools_equipment' AND e.entity_id = l.equipment_record_id AND e.state = 'approved' AND e.is_current
                             AND public.app_region_read(e.is_global, e.region_id)
                             AND (public.wf_actor_regions(public.reg_module('tools_equipment'), 'view') IS NULL OR e.region_id = ANY (public.wf_actor_regions(public.reg_module('tools_equipment'), 'view')))
                           ORDER BY e.version_no DESC LIMIT 1),
      'qty', l.qty, 'hours_used', l.hours_used, 'status', l.status, 'note', l.note) ORDER BY l.line_no), '[]'::jsonb)
  FROM public.site_daily_report_equipment l WHERE l.record_id = p_record
$$;

CREATE OR REPLACE FUNCTION public.site_daily_report_equipment_list(p_record uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.register_records x WHERE x.id = p_record AND x.register_key = 'site_daily_reports' AND public.app_region_read(x.is_global, x.region_id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.')); END IF;
  regs := public.wf_actor_regions(public.reg_module(r.register_key), 'view');
  IF regs IS NOT NULL AND (cardinality(regs) = 0 OR (NOT r.is_global AND NOT (r.region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  RETURN jsonb_build_object('version', r.version, 'state', r.state, 'items', public.sdr_equipment_json(p_record));
END $$;

CREATE OR REPLACE FUNCTION public.site_daily_report_equipment_save(p_record uuid, p_version integer, p_lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.register_records%ROWTYPE; actor uuid := public.app_actor(); l jsonb; i int := 0; errs jsonb := '[]'::jsonb; cnt int; pin uuid;
  before jsonb; eregs int[]; id_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; newv int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_version IS NULL THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Send the exact ETag you last read.')); END IF;
  r := public.reg_lock(p_record, p_version);
  IF r.register_key <> 'site_daily_reports' OR NOT public.app_region_read(r.is_global, r.region_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.')); END IF;
  IF r.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A record can be edited only while it is in entry (it is ' || r.state || '): create a new version to change an approved record.'));
  END IF;
  PERFORM public.reg_require_grant(r.register_key, r.region_id, 'edit');
  PERFORM public.reg_require_actor(p_record, 'entry', actor);
  PERFORM public.reg_lock_check(r.register_key, p_record, NULL, NULL);
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines', 'invalid', 'An array of lines.')));
  END IF;
  IF jsonb_array_length(p_lines) > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines', 'too_many', 'At most 100 lines.')));
  END IF;
  eregs := public.wf_actor_regions(public.reg_module('tools_equipment'), 'view');
  FOR l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(l) IS DISTINCT FROM 'object' THEN
      errs := errs || public.reg_err_item('/lines/' || i, 'invalid', 'A line is an object.');
    ELSE
      IF nullif(btrim(coalesce(l ->> 'equipment_record_id', '')), '') IS NULL AND nullif(btrim(coalesce(l ->> 'equipment_name', '')), '') IS NULL THEN
        errs := errs || public.reg_err_item('/lines/' || i || '/equipment_name', 'required', 'Name the equipment, or pick it from Tools & Equipment.');
      END IF;
      IF nullif(l ->> 'equipment_record_id', '') IS NOT NULL AND (
           CASE WHEN (l ->> 'equipment_record_id') !~* id_re THEN true
           ELSE NOT EXISTS (SELECT 1 FROM public.register_records e
                           WHERE e.register_key = 'tools_equipment' AND e.entity_id = (l ->> 'equipment_record_id')::uuid AND e.state = 'approved' AND e.is_current
                             AND public.app_region_read(e.is_global, e.region_id) AND (eregs IS NULL OR e.region_id = ANY (eregs))) END) THEN
        errs := errs || public.reg_err_item('/lines/' || i || '/equipment_record_id', 'unknown_equipment', 'A Tools & Equipment record that you can see.');
      END IF;
      IF nullif(btrim(coalesce(l ->> 'equipment_name', '')), '') IS NOT NULL AND char_length(btrim(l ->> 'equipment_name')) > 200 THEN
        errs := errs || public.reg_err_item('/lines/' || i || '/equipment_name', 'too_long', 'At most 200 characters.');
      END IF;
      IF nullif(l ->> 'qty', '') IS NOT NULL AND (CASE WHEN (l ->> 'qty') ~ '^[0-9]{1,3}$' THEN (l ->> 'qty')::int < 1 ELSE true END) THEN
        errs := errs || public.reg_err_item('/lines/' || i || '/qty', 'invalid', 'A whole number from 1 to 999.');
      END IF;
      IF nullif(l ->> 'hours_used', '') IS NOT NULL AND (CASE WHEN (l ->> 'hours_used') ~ '^[0-9]{1,2}(\.[0-9])?$' THEN (l ->> 'hours_used')::numeric > 24 ELSE true END) THEN
        errs := errs || public.reg_err_item('/lines/' || i || '/hours_used', 'invalid', 'Hours from 0 to 24, one decimal at most.');
      END IF;
      IF nullif(l ->> 'status', '') IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.list_values v WHERE v.catalogue_code = 'DailyEquipmentStatus' AND v.code = (l ->> 'status') AND v.is_active
            AND EXISTS (SELECT 1 FROM public.list_catalogues c WHERE c.code = v.catalogue_code AND c.is_active)) THEN
        errs := errs || public.reg_err_item('/lines/' || i || '/status', 'unknown_status', 'A status of the list DailyEquipmentStatus.');
      END IF;
      IF nullif(l ->> 'note', '') IS NOT NULL AND char_length(l ->> 'note') > 500 THEN
        errs := errs || public.reg_err_item('/lines/' || i || '/note', 'too_long', 'At most 500 characters.');
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  before := jsonb_build_object('equipment', public.sdr_equipment_json(p_record), 'version', r.version);
  DELETE FROM public.site_daily_report_equipment d WHERE d.record_id = p_record;
  INSERT INTO public.site_daily_report_equipment (record_id, line_no, equipment_record_id, equipment_name, qty, hours_used, status, note, updated_by)
    SELECT p_record, (x.ord)::int, nullif(x.l ->> 'equipment_record_id', '')::uuid, nullif(btrim(coalesce(x.l ->> 'equipment_name', '')), ''),
           coalesce(nullif(x.l ->> 'qty', '')::int, 1), nullif(x.l ->> 'hours_used', '')::numeric, x.l ->> 'status', nullif(x.l ->> 'note', ''), actor
      FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS x(l, ord);
  SELECT count(*) INTO cnt FROM public.reg_eligible(p_record, 'entry');
  pin := CASE WHEN r.ball_in_court_user_id IS NULL AND cnt > 1 THEN actor ELSE r.ball_in_court_user_id END;
  UPDATE public.register_records SET ball_in_court_user_id = pin, version = version + 1, updated_at = now() WHERE id = p_record RETURNING version INTO newv;
  PERFORM public.reg_step(p_record, 1, 'edit', actor, NULL, 'entry', 'entry', false, false);
  PERFORM public.reg_audit('register_record_equipment_save', p_record, before,
    jsonb_build_object('equipment', public.sdr_equipment_json(p_record), 'version', newv), NULL);
  RETURN jsonb_build_object('version', newv, 'state', 'entry', 'items', public.sdr_equipment_json(p_record));
END $$;

-- A new version of a report (RE-03) starts with the lines of the version it supersedes. The superseded version keeps its own lines untouched.
CREATE OR REPLACE FUNCTION public.sdr_equipment_carry()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.site_daily_report_equipment (record_id, line_no, equipment_record_id, equipment_name, qty, hours_used, status, note, updated_by)
    SELECT NEW.id, o.line_no, o.equipment_record_id, o.equipment_name, o.qty, o.hours_used, o.status, o.note, o.updated_by
      FROM public.site_daily_report_equipment o WHERE o.record_id = NEW.supersedes_id;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS z_sdr_equipment_carry ON public.register_records;
CREATE TRIGGER z_sdr_equipment_carry AFTER INSERT ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'site_daily_reports' AND NEW.supersedes_id IS NOT NULL) EXECUTE FUNCTION public.sdr_equipment_carry();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sdr_equipment_json(uuid)', 'site_daily_report_equipment_list(uuid)', 'site_daily_report_equipment_save(uuid,integer,jsonb)', 'sdr_equipment_carry()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.site_daily_report_equipment_list(uuid), public.site_daily_report_equipment_save(uuid,integer,jsonb) TO sham_app, pmis_app;
END $$;

-- Data reset (0152): the lines follow the exact same scope as their parent record. data_reset_plan() is an accumulating function: patched in place and idempotently
-- (the 9120 pattern), never redefined; data_reset_core lists every table once, children before parents, so the lines go before the document files.
DO $$
DECLARE def text;
  marker text := '(''register_steps'',            ''mixed'', ''*'', ''(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_daily_report_equipment''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the register_steps row was not found'; END IF;
    EXECUTE replace(def, marker, marker || ' (''site_daily_report_equipment'', ''mixed'', ''site_daily_reports'', ''(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)''),');
  END IF;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''site_daily_report_equipment''' IN def) > 0 THEN
      found := true;
    ELSIF position('''document_files'', ''document_record_snapshots'',' IN def) > 0 AND position('''baseline_entries'', ''baseline_versions'',' IN def) > 0 THEN
      EXECUTE replace(def, '''document_files'', ''document_record_snapshots'',', '''site_daily_report_equipment'', ''document_files'', ''document_record_snapshots'',');
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the delete-order anchors were not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.site_daily_report_equipment TO sham_reset_owner;
ALTER TABLE public.site_daily_report_equipment FORCE ROW LEVEL SECURITY;
