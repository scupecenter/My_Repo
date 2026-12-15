-- 9957_attendance_field_link (ISDP-07, Master Items 8682-8690): link a clock-in to its task, site,
-- corrective work order, EHS photo and team count, with a distance report.
-- Mirror: db/sql/9957_attendance_field_link.sql (kept byte-identical to the prisma migration).
--
-- WHAT IS ALREADY THERE (merged, not rebuilt): GPS clock-in/out with site + task + distance
-- (9416, #1915), shifts/holidays (9417, #1989), off-site approvals (9418, #1990), the central
-- notifications unit, the attachment engine (9934) and the corrective work orders register
-- (8102, carrier #3386). This migration only adds the missing link row and its doors.
-- SETTINGS: attendance.config gains a field_link object (no new settings key). Default OFF:
-- enabled=false; require_task/site/work_order/ehs_photo/team_count=true once enabled;
-- max_team_count=100, link_window_days=7, offline_enabled=true, notify_on_link=false,
-- notify_out_of_range=true, auto_flag_out_of_range=true, distance_report_enabled=true,
-- ai_draft_enabled=false. An admin changes it through attendance_field_link_config_set
-- (admin.settings, reason, If-Match version, audited); attendance_config_set keeps the object.
-- PERMISSIONS/PRIVACY: no new permission key. A person links only their own punch; reports need
-- admin.settings or attendance.read and are region-scoped by attendance_read_scope(). Reports
-- carry distances and counts only, never coordinates. The EHS photo is an attachment-engine row
-- (profile attendance_ehs: images only, EXIF stripped, virus scan required); bytes stay in the
-- one storage door. No continuous tracking: the punch readings remain the only coordinates.
-- RLS/GRANTS: the link table is definer-only (RLS forced, no policy, no grant to pmis_app);
-- every door is a SECURITY DEFINER function granted to pmis_app for EXECUTE only.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.attendance_field_links (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id              uuid NOT NULL UNIQUE REFERENCES public.attendance_entries (id) ON DELETE CASCADE,
  user_id               uuid NOT NULL REFERENCES public.users (id),
  site_id               uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  task_id               uuid REFERENCES public.task_instances (id) ON DELETE SET NULL,
  work_order_record_id  uuid REFERENCES public.register_records (id) ON DELETE SET NULL,
  work_order_entity_id  uuid,
  ehs_attachment_id     uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  team_count            integer CHECK (team_count BETWEEN 1 AND 500),
  distance_m            integer CHECK (distance_m >= 0),
  radius_m              integer CHECK (radius_m > 0),
  on_site               boolean,
  source                text NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'offline', 'mobile')),
  client_action_id      text CHECK (client_action_id IS NULL OR client_action_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  created_by            uuid NOT NULL REFERENCES public.users (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_field_links_wo_pair CHECK ((work_order_record_id IS NULL) = (work_order_entity_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_field_links_client_action
  ON public.attendance_field_links (user_id, client_action_id) WHERE client_action_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_field_links_site_day ON public.attendance_field_links (site_id, created_at);
CREATE INDEX IF NOT EXISTS attendance_field_links_task ON public.attendance_field_links (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_field_links_wo ON public.attendance_field_links (work_order_entity_id) WHERE work_order_entity_id IS NOT NULL;

ALTER TABLE public.attendance_field_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_field_links FORCE ROW LEVEL SECURITY;

-- Immutable like the punch it links; only the data reset (through the entry cascade) removes it.
CREATE OR REPLACE FUNCTION attendance_field_links_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'attendance field links cannot be deleted' USING ERRCODE = 'check_violation'; END IF;
  RAISE EXCEPTION 'attendance field links cannot be edited' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS attendance_field_links_guard ON public.attendance_field_links;
CREATE TRIGGER attendance_field_links_guard BEFORE UPDATE OR DELETE ON public.attendance_field_links
  FOR EACH ROW EXECUTE FUNCTION attendance_field_links_guard();

-- The EHS photo profile of the one attachment engine (9934). Images only, EXIF stripped,
-- scan required, download audited. Registering bytes still needs the attachment engine switch.
INSERT INTO public.attachment_profiles (key, label_en, label_ar, module, owner_types, mime_types, extensions, max_bytes, require_virus_scan, strip_exif, retention_days, download_audit, enabled)
VALUES ('attendance_ehs', 'Attendance EHS photo', 'صورة السلامة عند تسجيل الحضور', 'attendance', ARRAY['attendance_entry'],
        ARRAY['image/jpeg', 'image/png'], ARRAY['jpg', 'jpeg', 'png'], 26214400, true, true, 0, true, true)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION attendance_field_link_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled": false, "require_task": true, "require_site": true, "require_work_order": true,
           "require_ehs_photo": true, "require_team_count": true, "max_team_count": 100,
           "link_window_days": 7, "offline_enabled": true, "notify_on_link": false,
           "notify_out_of_range": true, "auto_flag_out_of_range": true,
           "distance_report_enabled": true, "ai_draft_enabled": false}'::jsonb
         || coalesce(public.attendance_cfg() -> 'field_link', '{}'::jsonb) $$;

CREATE OR REPLACE FUNCTION attendance_field_link_config_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  RETURN jsonb_build_object('version', coalesce((public.attendance_cfg() ->> 'version')::integer, 0),
                            'field_link', public.attendance_field_link_cfg());
END $$;

CREATE OR REPLACE FUNCTION attendance_field_link_config_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; fl jsonb; c jsonb; k text; n integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the setting must be an object' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('attendance.config', '{"version": 0}'::jsonb, 'M4 Attendance', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'attendance.config' FOR UPDATE;
  bef := public.attendance_cfg();
  IF p_version IS NOT NULL AND p_version <> coalesce((bef ->> 'version')::integer, 0) THEN
    RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001';
  END IF;
  fl := public.attendance_field_link_cfg();
  FOREACH k IN ARRAY ARRAY['enabled', 'require_task', 'require_site', 'require_work_order', 'require_ehs_photo',
                           'require_team_count', 'offline_enabled', 'notify_on_link', 'notify_out_of_range',
                           'auto_flag_out_of_range', 'distance_report_enabled', 'ai_draft_enabled'] LOOP
    IF p_cfg ? k THEN
      IF jsonb_typeof(p_cfg -> k) <> 'boolean' THEN RAISE EXCEPTION '% is true or false', k USING ERRCODE = 'check_violation'; END IF;
      fl := fl || jsonb_build_object(k, p_cfg -> k);
    END IF;
  END LOOP;
  IF p_cfg ? 'max_team_count' THEN
    n := CASE WHEN (p_cfg ->> 'max_team_count') ~ '^[0-9]{1,3}$' THEN (p_cfg ->> 'max_team_count')::integer END;
    IF n IS NULL OR n NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'max_team_count is 1 to 500' USING ERRCODE = 'check_violation'; END IF;
    fl := fl || jsonb_build_object('max_team_count', n);
  END IF;
  IF p_cfg ? 'link_window_days' THEN
    n := CASE WHEN (p_cfg ->> 'link_window_days') ~ '^[0-9]{1,2}$' THEN (p_cfg ->> 'link_window_days')::integer END;
    IF n IS NULL OR n NOT BETWEEN 1 AND 31 THEN RAISE EXCEPTION 'link_window_days is 1 to 31' USING ERRCODE = 'check_violation'; END IF;
    fl := fl || jsonb_build_object('link_window_days', n);
  END IF;
  c := bef || jsonb_build_object('field_link', fl, 'version', coalesce((bef ->> 'version')::integer, 0) + 1);
  UPDATE public.settings SET value = c, updated_at = now() WHERE key = 'attendance.config';
  PERFORM public.log_audit_write('attendance_field_link_config_update', 'setting', 'attendance.config', bef, c, p_reason);
  RETURN jsonb_build_object('version', (c ->> 'version')::integer, 'field_link', fl);
END $$;

CREATE OR REPLACE FUNCTION attendance_field_link_json(p public.attendance_field_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'entry_id', p.entry_id, 'user_id', p.user_id, 'site_id', p.site_id,
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = p.site_id), 'task_id', p.task_id,
    'work_order_record_id', p.work_order_record_id, 'work_order_entity_id', p.work_order_entity_id,
    'work_order_no', (SELECT r.data ->> 'wo_no' FROM public.register_records r WHERE r.id = p.work_order_record_id),
    'ehs_attachment_id', p.ehs_attachment_id, 'team_count', p.team_count, 'distance_m', p.distance_m,
    'radius_m', p.radius_m, 'on_site', p.on_site, 'source', p.source,
    'client_action_id', p.client_action_id, 'created_at', p.created_at) $$;

-- Link one of my own punches. Idempotent by client_action_id and by entry: a replay of the same
-- link returns it; a different link for an already linked punch is a duplicate.
CREATE OR REPLACE FUNCTION attendance_field_link(p_entry uuid, p_task uuid, p_work_order uuid,
  p_ehs_attachment uuid, p_team_count integer, p_client_action_id text DEFAULT NULL,
  p_source text DEFAULT 'online') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.attendance_field_link_cfg();
        e public.attendance_entries; rec public.attendance_field_links; wo public.register_records;
        att public.attachments; task uuid; wo_id uuid; wo_entity uuid; att_id uuid; src text := coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'online');
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  IF p_client_action_id IS NOT NULL THEN
    SELECT * INTO rec FROM public.attendance_field_links l WHERE l.user_id = me AND l.client_action_id = p_client_action_id;
    IF FOUND THEN
      IF rec.entry_id IS DISTINCT FROM p_entry THEN
        PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This client action id was already used for another punch.'));
      END IF;
      RETURN public.attendance_field_link_json(rec);
    END IF;
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Attendance field linking is switched off.'));
  END IF;
  IF src NOT IN ('online', 'offline', 'mobile') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'source is online, offline or mobile.'));
  END IF;
  IF src = 'offline' AND NOT coalesce((cfg ->> 'offline_enabled')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Offline field linking is switched off.'));
  END IF;
  SELECT * INTO e FROM public.attendance_entries x WHERE x.id = p_entry AND x.user_id = me;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The punch does not exist.')); END IF;
  SELECT * INTO rec FROM public.attendance_field_links l WHERE l.entry_id = e.id;
  IF FOUND THEN
    IF rec.task_id IS NOT DISTINCT FROM coalesce(p_task, e.task_id)
       AND rec.work_order_record_id IS NOT DISTINCT FROM p_work_order
       AND rec.ehs_attachment_id IS NOT DISTINCT FROM p_ehs_attachment
       AND rec.team_count IS NOT DISTINCT FROM p_team_count THEN
      RETURN public.attendance_field_link_json(rec);
    END IF;
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This punch is already linked.'));
  END IF;
  IF e.in_at < now() - make_interval(days => coalesce((cfg ->> 'link_window_days')::integer, 7)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'This punch is too old to link.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/entry_id', 'code', 'link_window_passed', 'message', 'Link the punch within the window in Settings.'))));
  END IF;
  IF coalesce((cfg ->> 'require_site')::boolean, true) AND e.site_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A site punch is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'site_required', 'message', 'Clock in at a site first.'))));
  END IF;
  task := coalesce(p_task, e.task_id);
  IF coalesce((cfg ->> 'require_task')::boolean, true) AND task IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A task is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'task_required', 'message', 'Choose the task of this visit.'))));
  END IF;
  IF task IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.task_instances t WHERE t.id = task
         AND (e.site_id IS NULL OR t.site_id = e.site_id)
         AND (task = e.task_id OR (t.state IN ('open', 'entry', 'in_review', 'in_approval')
              AND (t.ball_in_court_user_id = me
                   OR EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id
                                AND v.level = t.current_level AND v.round = t.level_round
                                AND v.user_id = me AND v.voted_at IS NULL))))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That task is not an open task of yours at this site.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'task_not_yours', 'message', 'Choose one of your open tasks at this site.'))));
  END IF;
  IF coalesce((cfg ->> 'require_work_order')::boolean, true) AND p_work_order IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A work order is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/work_order_record_id', 'code', 'work_order_required', 'message', 'Choose the corrective work order of this visit.'))));
  END IF;
  IF p_work_order IS NOT NULL THEN
    SELECT * INTO wo FROM public.register_records r
     WHERE r.id = p_work_order AND r.register_key = 'corrective_work_orders' AND r.state <> 'voided'
       AND (e.site_id IS NULL OR r.site_id = e.site_id)
       AND coalesce(r.data ->> 'status', '') <> 'Closed';
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That work order is not an open corrective work order at this site.',
        'errors', jsonb_build_array(jsonb_build_object('path', '/work_order_record_id', 'code', 'work_order_not_open', 'message', 'Choose an open corrective work order at this site.'))));
    END IF;
    wo_id := wo.id; wo_entity := wo.entity_id;
  END IF;
  IF coalesce((cfg ->> 'require_ehs_photo')::boolean, true) AND p_ehs_attachment IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An EHS photo is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/ehs_attachment_id', 'code', 'ehs_photo_required', 'message', 'Attach the EHS photo of this visit.'))));
  END IF;
  IF p_ehs_attachment IS NOT NULL THEN
    SELECT * INTO att FROM public.attachments a
     WHERE a.id = p_ehs_attachment AND a.profile_key = 'attendance_ehs'
       AND a.owner_type = 'attendance_entry'
       AND a.owner_id IN (e.id::text, coalesce(e.in_client_action_id, ''))
       AND a.mime_type IN ('image/jpeg', 'image/png')
       AND a.status IN ('ready', 'quarantined')
       AND (a.created_by IS NULL OR a.created_by = me);
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That EHS photo does not belong to this punch.',
        'errors', jsonb_build_array(jsonb_build_object('path', '/ehs_attachment_id', 'code', 'ehs_photo_not_yours', 'message', 'Attach an EHS photo taken for this punch.'))));
    END IF;
    att_id := att.id;
  END IF;
  IF coalesce((cfg ->> 'require_team_count')::boolean, true) AND p_team_count IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The team count is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/team_count', 'code', 'team_count_required', 'message', 'Say how many people are on site.'))));
  END IF;
  IF p_team_count IS NOT NULL AND (p_team_count < 1 OR p_team_count > coalesce((cfg ->> 'max_team_count')::integer, 100)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The team count is out of range.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/team_count', 'code', 'team_count_range', 'message', 'The team count is 1 to the maximum in Settings.'))));
  END IF;
  BEGIN
    INSERT INTO public.attendance_field_links (entry_id, user_id, site_id, task_id, work_order_record_id,
      work_order_entity_id, ehs_attachment_id, team_count, distance_m, radius_m, on_site, source, client_action_id, created_by)
    VALUES (e.id, me, e.site_id, task, wo_id, wo_entity, att_id, p_team_count,
            e.in_distance_m, e.in_radius_m, e.in_on_site, src, p_client_action_id, me)
    RETURNING * INTO rec;
  EXCEPTION WHEN unique_violation THEN
    SELECT * INTO rec FROM public.attendance_field_links l
     WHERE l.entry_id = e.id OR (p_client_action_id IS NOT NULL AND l.user_id = me AND l.client_action_id = p_client_action_id)
     ORDER BY (l.entry_id = e.id) DESC LIMIT 1;
    IF FOUND THEN RETURN public.attendance_field_link_json(rec); END IF;
    RAISE;
  END;
  PERFORM public.log_audit_write('attendance_field_link', 'attendance_entry', e.id::text, '{}'::jsonb,
                                 public.attendance_field_link_json(rec), 'field link');
  RETURN public.attendance_field_link_json(rec);
END $$;

-- One atomic door for the phone: the merged GPS clock-in (9416) plus the link, in one
-- transaction. If the link is refused, no punch is left behind.
CREATE OR REPLACE FUNCTION attendance_clock_in_field(p_site uuid, p_lat numeric, p_lon numeric,
  p_accuracy_m numeric, p_reason text, p_captured_at timestamptz, p_client_action_id text,
  p_task uuid, p_work_order uuid, p_ehs_attachment uuid, p_team_count integer,
  p_link_client_action_id text, p_source text DEFAULT 'mobile') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE punch jsonb; link jsonb;
BEGIN
  punch := public.attendance_clock_in(p_site, p_lat, p_lon, p_accuracy_m, p_reason, p_captured_at, p_client_action_id);
  link := public.attendance_field_link((punch ->> 'id')::uuid, p_task, p_work_order, p_ehs_attachment,
                                       p_team_count, p_link_client_action_id, p_source);
  RETURN punch || jsonb_build_object('field_link', link);
END $$;

-- Automation + central notifications on the link itself. A failure never blocks the link.
CREATE OR REPLACE FUNCTION attendance_field_link_on_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.attendance_field_link_cfg(); out_range boolean;
BEGIN
  out_range := NEW.distance_m IS NOT NULL AND NEW.radius_m IS NOT NULL AND NEW.distance_m > NEW.radius_m;
  BEGIN
    IF out_range AND coalesce((cfg ->> 'auto_flag_out_of_range')::boolean, true) THEN
      UPDATE public.attendance_entries SET approval = 'pending' WHERE id = NEW.entry_id AND approval = 'none';
    END IF;
    IF coalesce((cfg ->> 'notify_on_link')::boolean, false)
       OR (out_range AND coalesce((cfg ->> 'notify_out_of_range')::boolean, true)) THEN
      PERFORM public.notify(CASE WHEN out_range THEN 'approval_due' ELSE 'system' END,
        'attendance_entry', NEW.entry_id, ARRAY(SELECT public.notify_admin_ids()),
        CASE WHEN out_range THEN 'Field clock-in outside the site radius' ELSE 'Field clock-in linked' END,
        NULL, '/attendance');
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_attendance_field_link ON public.attendance_field_links;
CREATE TRIGGER z_attendance_field_link AFTER INSERT ON public.attendance_field_links
  FOR EACH ROW EXECUTE FUNCTION attendance_field_link_on_insert();

-- Distance report: per site (and the totals), distances and counts only, never coordinates.
CREATE OR REPLACE FUNCTION attendance_distance_report(p_from date, p_to date, p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; cfg jsonb := public.attendance_field_link_cfg();
BEGIN
  regs := public.attendance_read_scope();
  IF NOT coalesce((cfg ->> 'distance_report_enabled')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The distance report is switched off.'));
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'from and to are a range of at most 367 days' USING ERRCODE = 'check_violation';
  END IF;
  RETURN jsonb_build_object('from', p_from, 'to', p_to,
    'totals', (SELECT jsonb_build_object(
        'punches', count(*)::integer,
        'linked', count(l.id)::integer,
        'unlinked', (count(*) - count(l.id))::integer,
        'on_site', count(*) FILTER (WHERE e.in_on_site)::integer,
        'out_of_range', count(*) FILTER (WHERE e.in_distance_m IS NOT NULL AND e.in_distance_m > e.in_radius_m)::integer,
        'avg_distance_m', round(avg(e.in_distance_m))::integer,
        'max_distance_m', max(e.in_distance_m),
        'avg_out_distance_m', round(avg(e.out_distance_m))::integer,
        'team_people', coalesce(sum(l.team_count), 0)::integer,
        'ehs_photos', count(l.ehs_attachment_id)::integer,
        'work_orders', count(DISTINCT l.work_order_entity_id)::integer)
      FROM public.attendance_entries e
      LEFT JOIN public.sites st ON st.id = e.site_id
      LEFT JOIN public.attendance_field_links l ON l.entry_id = e.id
      WHERE e.local_date BETWEEN p_from AND p_to
        AND (p_site IS NULL OR e.site_id = p_site)
        AND (regs IS NULL OR st.region_id = ANY (regs))),
    'by_site', coalesce((SELECT jsonb_agg(x.j ORDER BY x.code) FROM (
        SELECT st.site_code AS code, jsonb_build_object(
          'site_id', e.site_id, 'site_code', st.site_code, 'punches', count(*)::integer,
          'linked', count(l.id)::integer,
          'out_of_range', count(*) FILTER (WHERE e.in_distance_m IS NOT NULL AND e.in_distance_m > e.in_radius_m)::integer,
          'avg_distance_m', round(avg(e.in_distance_m))::integer, 'max_distance_m', max(e.in_distance_m),
          'team_people', coalesce(sum(l.team_count), 0)::integer,
          'ehs_photos', count(l.ehs_attachment_id)::integer) AS j
        FROM public.attendance_entries e
        LEFT JOIN public.sites st ON st.id = e.site_id
        LEFT JOIN public.attendance_field_links l ON l.entry_id = e.id
        WHERE e.local_date BETWEEN p_from AND p_to
          AND (p_site IS NULL OR e.site_id = p_site)
          AND (regs IS NULL OR st.region_id = ANY (regs))
        GROUP BY e.site_id, st.site_code) x), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(y.j ORDER BY y.ts DESC) FROM (
        SELECT e.in_at AS ts, public.attendance_entry_json(e) || jsonb_build_object(
          'display_name', u.display_name,
          'field_link', CASE WHEN l.id IS NULL THEN NULL ELSE public.attendance_field_link_json(l) END) AS j
        FROM public.attendance_entries e
        JOIN public.users u ON u.id = e.user_id
        LEFT JOIN public.sites st ON st.id = e.site_id
        LEFT JOIN public.attendance_field_links l ON l.entry_id = e.id
        WHERE e.local_date BETWEEN p_from AND p_to
          AND (p_site IS NULL OR e.site_id = p_site)
          AND (regs IS NULL OR st.region_id = ANY (regs))
        ORDER BY e.in_at DESC LIMIT 500) y), '[]'::jsonb));
END $$;

-- Dashboard card data (today, live readings only).
CREATE OR REPLACE FUNCTION attendance_field_dashboard() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; today date := (now() AT TIME ZONE public.attendance_tz())::date;
BEGIN
  regs := public.attendance_read_scope();
  RETURN (SELECT jsonb_build_object('date', today, 'enabled', coalesce((public.attendance_field_link_cfg() ->> 'enabled')::boolean, false),
      'punches', count(*)::integer, 'linked', count(l.id)::integer,
      'open', count(*) FILTER (WHERE e.out_at IS NULL)::integer,
      'out_of_range', count(*) FILTER (WHERE e.in_distance_m IS NOT NULL AND e.in_distance_m > e.in_radius_m)::integer,
      'avg_distance_m', round(avg(e.in_distance_m))::integer,
      'team_people', coalesce(sum(l.team_count), 0)::integer,
      'ehs_photos', count(l.ehs_attachment_id)::integer)
    FROM public.attendance_entries e
    LEFT JOIN public.sites st ON st.id = e.site_id
    LEFT JOIN public.attendance_field_links l ON l.entry_id = e.id
    WHERE e.local_date = today AND (regs IS NULL OR st.region_id = ANY (regs)));
END $$;

-- AI/Ask draft only: a sourced summary a person reviews. No model call, no write, no coordinates.
CREATE OR REPLACE FUNCTION attendance_field_ask_draft(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.attendance_field_link_cfg(); rep jsonb;
BEGIN
  IF NOT coalesce((cfg ->> 'ai_draft_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The attendance Ask draft is switched off.'));
  END IF;
  rep := public.attendance_distance_report(p_from, p_to, NULL);
  RETURN jsonb_build_object('draft', true, 'requires_human_review', true, 'from', p_from, 'to', p_to,
    'totals', rep -> 'totals', 'by_site', rep -> 'by_site',
    'citations', coalesce((SELECT jsonb_agg(r ->> 'id') FROM jsonb_array_elements(rep -> 'rows') r), '[]'::jsonb),
    'suggested_questions', jsonb_build_array(
      'Which sites had the most out-of-range clock-ins?',
      'Which punches are still missing a work order, EHS photo or team count?'));
END $$;

-- Data reset: links go with their punch (entry cascade); name the table in the cascaded list too.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''attendance_field_links''' IN def) = 0 AND position('''attendance_entries''' IN def) > 0 THEN
    EXECUTE replace(def, '''attendance_entries'',', '''attendance_field_links'', ''attendance_entries'',');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE public.attendance_field_links OWNER TO pmis_definer;
  REVOKE ALL ON public.attendance_field_links FROM PUBLIC;
  GRANT SELECT, INSERT ON public.attendance_field_links TO pmis_definer;
  GRANT SELECT ON public.register_records, public.attachments, public.task_instances TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.attendance_field_links TO pmis_reset_owner;
  END IF;
  FOREACH f IN ARRAY ARRAY['attendance_field_links_guard()', 'attendance_field_link_cfg()',
      'attendance_field_link_config_get()', 'attendance_field_link_config_set(jsonb,integer,text)',
      'attendance_field_link_json(public.attendance_field_links)',
      'attendance_field_link(uuid,uuid,uuid,uuid,integer,text,text)',
      'attendance_clock_in_field(uuid,numeric,numeric,numeric,text,timestamptz,text,uuid,uuid,uuid,integer,text,text)',
      'attendance_field_link_on_insert()', 'attendance_distance_report(date,date,uuid)',
      'attendance_field_dashboard()', 'attendance_field_ask_draft(date,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION attendance_field_link_config_get(),
      attendance_field_link_config_set(jsonb, integer, text),
      attendance_field_link(uuid, uuid, uuid, uuid, integer, text, text),
      attendance_clock_in_field(uuid, numeric, numeric, numeric, text, timestamptz, text, uuid, uuid, uuid, integer, text, text),
      attendance_distance_report(date, date, uuid), attendance_field_dashboard(),
      attendance_field_ask_draft(date, date) TO pmis_app;
  END IF;
END $$;
