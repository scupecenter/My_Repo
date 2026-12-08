-- 6021_recurrence_carry_over (contract 0.15.6021, item 29): the "Recurrence of" link between drafts made by a schedule, and the carry-over of open meeting actions.
-- Mirror: db/sql/6021_recurrence_carry_over.sql (kept identical). Spec: docs/spec/recurrence-and-carry-over.md.
--
-- Additive. Nothing is changed or deleted; nothing is on until a System Admin turns it on (part 2) and the two grants named at the end are given.
-- Part 1, "Recurrence of": register_records.recurrence_of_entity_id (the entity of the previous draft of the same schedule). Written only by pm_schedule_mark_generated
--   (replaced in place), which sets it on the new record from the schedule's last_record_id before it moves last_record_id on. No other writer, no API field, no new RLS.
-- Part 2, carry-over of meeting actions. Meetings are register records; their actions are the child list `action_items_list`. So the spec's "meeting_actions.carried_from_id"
--   is the child column `carried_from` of that list (text, "<entity id of the previous meeting>#<row number>"); the old meeting_actions table is not used.
--   Switch: setting meetings.carry_over {enabled}, OFF by default, edited in Settings > Registers > Meetings through admin_save_meeting_carry_over (reason, If-Match, one audit row).
--   Action: meeting_carry_actions(p_meeting): copies the open actions (status not in the closed group of ActionStatus) of the previous meeting of the same series (same title and
--   region, the latest one dated before this one) as new open actions with the same owner and due date and `carried_from` set. Idempotent: a row is carried once. It saves through
--   reg_save_record, so the caller's edit right, region, entry state, lock and field rules apply unchanged. A closed or cancelled action, the owner and the due date are never changed.
-- Grants: the settings pair goes to pmis_app (the standing settings-door rule). meeting_carry_actions(uuid) is a write function used by a normal screen, so it is created but gets NO
--   EXECUTE grant to pmis_app here: it needs the owner's own yes first. Until then the button answers "not available" and nothing is written.
SELECT set_config('app.region_ids', '*', true);

-- 1. The "Recurrence of" column, no foreign key (entity_id is not unique across versions), no check, no default.
ALTER TABLE public.register_records ADD COLUMN IF NOT EXISTS recurrence_of_entity_id uuid;
CREATE INDEX IF NOT EXISTS register_records_recurrence_of_idx ON public.register_records (recurrence_of_entity_id) WHERE recurrence_of_entity_id IS NOT NULL;
GRANT UPDATE (recurrence_of_entity_id) ON public.register_records TO pmis_definer;

CREATE OR REPLACE FUNCTION pm_schedule_mark_generated(p_id text, p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; sched jsonb; nxt date; step interval; today date := public.cal_today(); out jsonb := '[]'::jsonb; e jsonb; after jsonb; before jsonb; prev uuid; lr text;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  PERFORM 1 FROM public.settings WHERE key = 'pm.schedules' FOR UPDATE;
  cur := public.pm_schedules_json();
  SELECT o INTO sched FROM jsonb_array_elements(cur -> 'schedules') o WHERE o ->> 'id' = p_id;
  IF sched IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  -- 6021: the new draft points at the previous draft of this schedule (its entity), before last_record_id moves on
  lr := sched ->> 'last_record_id';
  IF lr ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT x.entity_id INTO prev FROM public.register_records x WHERE x.id = lr::uuid;
    IF prev IS NOT NULL THEN
      UPDATE public.register_records SET recurrence_of_entity_id = prev WHERE id = p_record AND recurrence_of_entity_id IS NULL AND entity_id <> prev;
    END IF;
  END IF;
  step := CASE sched ->> 'unit' WHEN 'week' THEN make_interval(weeks => (sched ->> 'every')::int) ELSE make_interval(months => (sched ->> 'every')::int) END;
  nxt := (sched ->> 'next_due')::date;
  WHILE nxt <= today LOOP nxt := (nxt + step)::date; END LOOP;
  FOR e IN SELECT x FROM jsonb_array_elements(cur -> 'schedules') x LOOP
    IF e ->> 'id' = p_id THEN
      e := e || jsonb_build_object('next_due', nxt, 'last_generated_at', now(), 'last_record_id', p_record);
    END IF;
    out := out || e;
  END LOOP;
  before := cur - 'catalogue' - 'updated_at' - 'updated_by' - 'today';
  UPDATE public.settings SET value = jsonb_build_object('version', (cur ->> 'version')::int + 1, 'schedules', out), updated_by = public.app_actor(), updated_at = now() WHERE key = 'pm.schedules';
  after := public.pm_schedules_json();
  PERFORM public.log_audit_write('pm_schedule_generated', 'setting', 'pm.schedules', before, after - 'catalogue' - 'updated_at' - 'updated_by' - 'today', 'draft ' || p_record::text);
  RETURN after;
END $$;

-- 2. The child column of the meeting action list that remembers where a carried action came from. Added once; the list keeps every other column as it is.
UPDATE public.register_fields
   SET options = jsonb_set(options, '{columns}', (options -> 'columns') || jsonb_build_array(jsonb_build_object(
         'code', 'carried_from', 'label_en', 'Carried from', 'label_ar', 'منقول من', 'type', 'text')))
 WHERE register_key = 'meetings' AND code = 'action_items_list' AND field_type = 'child_list'
   AND jsonb_typeof(options -> 'columns') = 'array'
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(options -> 'columns') c WHERE c ->> 'code' = 'carried_from');

-- 3. The switch, off by default, and its two doors (the audited definer pattern of every settings door).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('meetings.carry_over', '{"enabled": false}'::jsonb, 'Item 29: the Carry open actions button on a meeting. Off by default. Changed only through admin_save_meeting_carry_over.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION meeting_carry_over_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'meetings.carry_over';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false),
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
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'On or off.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('meetings.carry_over', '{"enabled": false}'::jsonb, 'Item 29: the Carry open actions button on a meeting. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'meetings.carry_over' FOR UPDATE;
  cur := public.meeting_carry_over_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'meetings.carry_over';
  after := public.meeting_carry_over_json();
  PERFORM public.log_audit_write('meeting_carry_over_update', 'setting', 'meetings.carry_over', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

-- 4. The carry action. Calls reg_save_record as the caller, so every right and rule of a normal edit applies. Returns {carried, skipped, previous_entity_id}.
CREATE OR REPLACE FUNCTION meeting_carry_actions(p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  m public.register_records%ROWTYPE; prev public.register_records%ROWTYPE; mt text; md text; cur_rows jsonb; prev_rows jsonb; row jsonb; i int := 0; added jsonb := '[]'::jsonb;
  closed text[]; tag text; n int := 0; skipped int := 0; max_rows int := 200;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.meeting_carry_over_json() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Carrying open actions is switched off (Settings > Registers > Meetings).'));
  END IF;
  SELECT * INTO m FROM public.register_records WHERE id = p_meeting AND register_key = 'meetings' AND public.app_region_check(region_id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The meeting does not exist or is not visible to you.')); END IF;
  IF m.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Open actions can be carried only while the meeting is in entry (it is ' || m.state || ').'));
  END IF;
  PERFORM public.reg_require_grant('meetings', m.region_id, 'edit');
  mt := m.data ->> 'title'; md := m.data ->> 'meeting_date';
  IF coalesce(btrim(mt), '') = '' OR md IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/data/title', 'required', 'The meeting needs a title and a date first.')));
  END IF;
  SELECT p.* INTO prev FROM public.register_records p
   WHERE p.register_key = 'meetings' AND p.is_current AND p.state <> 'voided' AND p.entity_id <> m.entity_id
     AND p.region_id IS NOT DISTINCT FROM m.region_id AND p.data ->> 'title' = mt AND (p.data ->> 'meeting_date') < md
   ORDER BY p.data ->> 'meeting_date' DESC, p.created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('carried', 0, 'skipped', 0, 'previous_entity_id', NULL); END IF;
  closed := ARRAY(SELECT v.code FROM public.list_values v WHERE v.catalogue_code = 'ActionStatus' AND 'closed' = ANY (v.groups));
  cur_rows := coalesce(m.data -> 'action_items_list', '[]'::jsonb);
  prev_rows := coalesce(prev.data -> 'action_items_list', '[]'::jsonb);
  IF jsonb_typeof(cur_rows) <> 'array' THEN cur_rows := '[]'::jsonb; END IF;
  IF jsonb_typeof(prev_rows) <> 'array' THEN prev_rows := '[]'::jsonb; END IF;
  FOR row IN SELECT x FROM jsonb_array_elements(prev_rows) x LOOP
    i := i + 1;
    IF coalesce(row ->> 'status', 'Open') = ANY (closed) THEN CONTINUE; END IF;
    tag := prev.entity_id::text || '#' || i::text;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(cur_rows) c WHERE c ->> 'carried_from' = tag) THEN skipped := skipped + 1; CONTINUE; END IF;
    IF jsonb_array_length(cur_rows) + jsonb_array_length(added) >= max_rows THEN skipped := skipped + 1; CONTINUE; END IF;
    added := added || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'description', row -> 'description', 'owner', row -> 'owner', 'due_date', row -> 'due_date', 'status', 'Open', 'carried_from', tag)));
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.reg_save_record('meetings', m.id, m.version, NULL::uuid, NULL::text, jsonb_build_object('action_items_list', cur_rows || added), NULL::jsonb, NULL::uuid, false);
  END IF;
  RETURN jsonb_build_object('carried', n, 'skipped', skipped, 'previous_entity_id', prev.entity_id);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['meeting_carry_over_json()', 'admin_save_meeting_carry_over(boolean,text,integer)', 'meeting_carry_actions(uuid)', 'pm_schedule_mark_generated(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['meeting_carry_over_json()', 'admin_save_meeting_carry_over(boolean,text,integer)', 'pm_schedule_mark_generated(text,uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    -- meeting_carry_actions(uuid): no grant to pmis_app until the owner says yes.
  END IF;
END $$;
