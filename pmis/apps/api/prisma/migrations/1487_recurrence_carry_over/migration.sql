-- 1487_recurrence_carry_over (contract 0.15.1487, item 29): the "recurrence of" link of schedule drafts and the carry-over of open meeting actions.
-- Mirror: db/sql/1487_recurrence_carry_over.sql (kept identical).
--
-- Owner approval: Ahmed's voice note 2026-12-01 19:03:14 (relayed by Main 19:03:35); the carry link lives inside the action item (no column on meeting_actions), Main 19:16:44.
--   1. register_records.recurrence_of_entity_id (uuid, NULL): the entity of the previous draft of the same schedule. No foreign key, check or default. Partial index.
--      pm_schedule_mark_generated is patched in place (once-only guard, anchor checked): it sets the column on the new record from the schedule's last_record_id.
--   2. The child list action_items_list of the Meetings register gets the optional text column `carried_from` (the id of the action it was carried from).
--   3. Setting meetings.carry_over ({"enabled": false}): reader meeting_carry_over_json(), guarded writer admin_save_meeting_carry_over(enabled, reason, version).
--   4. meeting_carry_actions(record): on a meeting in entry, copies the open actions (no closed date) of the previous meeting of the same title and region as new actions with
--      `carried_from`; an action already carried (anywhere) is skipped. The write is the normal entry save (reg_save_record), so the caller needs the same rights as to edit the meeting.

ALTER TABLE register_records ADD COLUMN IF NOT EXISTS recurrence_of_entity_id uuid;
CREATE INDEX IF NOT EXISTS register_records_recurrence_of_idx ON register_records (recurrence_of_entity_id) WHERE recurrence_of_entity_id IS NOT NULL;

DO $do$
DECLARE def text; patched text; anchor text := E'  before := cur - ''catalogue''';
BEGIN
  def := pg_get_functiondef('public.pm_schedule_mark_generated(text,uuid)'::regprocedure);
  IF def LIKE '%recurrence_of_entity_id%' THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'pm_schedule_mark_generated: the patch anchor was not found'; END IF;
  patched := replace(def, anchor,
    E'  IF p_record IS NOT NULL THEN\n'
    || E'    UPDATE public.register_records SET recurrence_of_entity_id = (SELECT x.entity_id FROM public.register_records x WHERE x.id = nullif(sched ->> ''last_record_id'', '''')::uuid)\n'
    || E'     WHERE id = p_record AND recurrence_of_entity_id IS NULL;\n'
    || E'  END IF;\n' || anchor);
  EXECUTE patched;
END $do$;

UPDATE register_fields
   SET options = jsonb_set(options, '{columns}', (options -> 'columns') || jsonb_build_array(
     jsonb_build_object('code', 'carried_from', 'label_en', 'Carried from', 'label_ar', 'مُرحَّل من', 'type', 'text')))
 WHERE register_key = 'meetings' AND code = 'action_items_list' AND field_type = 'child_list'
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options -> 'columns') c WHERE c ->> 'code' = 'carried_from');

CREATE OR REPLACE FUNCTION meeting_carry_over_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'meetings.carry_over';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_meeting_carry_over(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'On or off.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('meetings.carry_over', '{"enabled": false}'::jsonb, 'Item 29: carry the open actions of the previous meeting into a new meeting (off by default).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'meetings.carry_over' FOR UPDATE;
  cur := public.meeting_carry_over_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'meetings.carry_over';
  after := public.meeting_carry_over_json();
  PERFORM public.log_audit_write('meeting_carry_over_update', 'setting', 'meetings.carry_over', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION meeting_carry_actions(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE; prev public.register_records%ROWTYPE; cur jsonb; it jsonb; n integer := 0; skipped integer := 0; ver integer; ttl text; dt text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.meeting_carry_over_json() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Carrying open actions is switched off in Settings.'));
  END IF;
  SELECT version INTO ver FROM public.register_records WHERE id = p_record;
  r := public.reg_lock(p_record, ver);
  IF r.register_key <> 'meetings' THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Only a meeting has actions to carry.')); END IF;
  IF r.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Carry the actions while the meeting is in entry.'));
  END IF;
  ttl := lower(btrim(coalesce(r.data ->> 'title', '')));
  dt := r.data ->> 'meeting_date';
  IF ttl = '' OR dt IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Enter the title and the date of the meeting first.'));
  END IF;
  SELECT * INTO prev FROM public.register_records p
   WHERE p.register_key = 'meetings' AND p.entity_id <> r.entity_id AND p.state <> 'voided' AND p.region_id IS NOT DISTINCT FROM r.region_id
     AND lower(btrim(coalesce(p.data ->> 'title', ''))) = ttl AND (p.data ->> 'meeting_date') < dt
   ORDER BY (p.data ->> 'meeting_date') DESC, p.version_no DESC LIMIT 1;
  IF prev.id IS NULL THEN
    RETURN jsonb_build_object('record_id', p_record, 'source_record_id', NULL, 'carried', 0, 'skipped', 0);
  END IF;
  cur := coalesce(r.data -> 'action_items_list', '[]'::jsonb);
  FOR it IN SELECT x FROM jsonb_array_elements(coalesce(prev.data -> 'action_items_list', '[]'::jsonb)) x LOOP
    IF jsonb_typeof(it) <> 'object' OR it ? 'closed_date' OR (it ->> 'id') IS NULL
       OR EXISTS (SELECT 1 FROM public.register_records x, jsonb_array_elements(coalesce(x.data -> 'action_items_list', '[]'::jsonb)) y
                   WHERE x.register_key = 'meetings' AND y ->> 'carried_from' = it ->> 'id') THEN
      skipped := skipped + 1;
      CONTINUE;
    END IF;
    cur := cur || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('description', it -> 'description', 'owner', it -> 'owner', 'due_date', it -> 'due_date',
      'status', it -> 'status', 'carried_from', it ->> 'id')));
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.reg_save_record('meetings', p_record, r.version, NULL, NULL, jsonb_build_object('action_items_list', cur), NULL, NULL, false);
  END IF;
  PERFORM public.log_audit_write('meeting_carry_actions', 'register_record', r.entity_id::text, NULL,
    jsonb_build_object('source_record', prev.id, 'carried', n, 'skipped', skipped), NULL);
  RETURN jsonb_build_object('record_id', p_record, 'source_record_id', prev.id, 'carried', n, 'skipped', skipped);
END
$$;

-- The old side of a carry: which later meeting each action of this meeting was carried to. Read only, runs as the caller (row security shows only the meetings the caller may read).
-- The "carried to" state is derived (an approved meeting is not edited): a later action whose carried_from is the id of this action.
CREATE OR REPLACE FUNCTION meeting_carried_to(p_record uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(j.o ORDER BY j.d NULLS LAST, j.aid), '[]'::jsonb)
    FROM (SELECT jsonb_build_object('action_id', it ->> 'id', 'record_id', x.id, 'title', x.data ->> 'title', 'meeting_date', x.data ->> 'meeting_date') AS o,
                 x.data ->> 'meeting_date' AS d, it ->> 'id' AS aid
            FROM public.register_records r
            CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.data -> 'action_items_list', '[]'::jsonb)) it
            JOIN public.register_records x ON x.register_key = 'meetings' AND x.state <> 'voided' AND x.entity_id <> r.entity_id
            CROSS JOIN LATERAL jsonb_array_elements(coalesce(x.data -> 'action_items_list', '[]'::jsonb)) y
           WHERE r.id = p_record AND r.register_key = 'meetings' AND jsonb_typeof(it) = 'object' AND (it ->> 'id') IS NOT NULL AND y ->> 'carried_from' = it ->> 'id') j
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['meeting_carry_over_json()', 'admin_save_meeting_carry_over(boolean,text,integer)', 'meeting_carry_actions(uuid)', 'meeting_carried_to(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
