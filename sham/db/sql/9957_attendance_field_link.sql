-- 9957_attendance_field_link (ISDP-07, Master row 8688): link a clock-in to the explicitly chosen
-- task, its site, an active Permit to Work (4136), the contractors team, an EHS photo and the team
-- count/members, with an aggregated distance report. Carrier #3030 (the PTW carrier), inside the
-- existing attendance owner (9416-9418); nothing is rebuilt.
-- Mirror: db/sql/9957_attendance_field_link.sql (kept byte-identical to the prisma migration).
--
-- WHAT IS ALREADY THERE (not rebuilt): GPS clock-in/out with site + auto task + distance
-- (9416), shifts/holidays (9417), off-site approvals (9418), the central notifications unit, the
-- attachment engine (9934), the permit_to_work register (4136, this carrier) and the contractors
-- register with company/team/contract record types. This migration only adds the missing explicit
-- link row and its doors. The link task is the person's explicit choice and is authoritative for
-- reporting; the punch row itself stays immutable.
-- SETTINGS: attendance.config gains a field_link object (no new settings key). Default OFF:
-- enabled=false; require_task/site/ptw/ehs_photo/contractor_team/team_count=true once enabled;
-- require_ptw_valid_on_punch_date and require_team_active default true;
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
  ptw_record_id         uuid REFERENCES public.register_records (id) ON DELETE SET NULL,
  ptw_entity_id         uuid,
  team_record_id        uuid REFERENCES public.register_records (id) ON DELETE SET NULL,
  team_entity_id        uuid,
  team_member_user_ids  uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ehs_attachment_id     uuid REFERENCES public.attachments (id) ON DELETE SET NULL,
  team_count            integer CHECK (team_count BETWEEN 1 AND 500),
  distance_m            integer CHECK (distance_m >= 0),
  radius_m              integer CHECK (radius_m > 0),
  on_site               boolean,
  source                text NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'offline', 'mobile')),
  client_action_id      text CHECK (client_action_id IS NULL OR client_action_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  created_by            uuid NOT NULL REFERENCES public.users (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_field_links_ptw_pair CHECK ((ptw_record_id IS NULL) = (ptw_entity_id IS NULL)),
  CONSTRAINT attendance_field_links_team_pair CHECK ((team_record_id IS NULL) = (team_entity_id IS NULL)),
  CONSTRAINT attendance_field_links_members_cap CHECK (cardinality(team_member_user_ids) <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_field_links_client_action
  ON public.attendance_field_links (user_id, client_action_id) WHERE client_action_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_field_links_site_day ON public.attendance_field_links (site_id, created_at);
CREATE INDEX IF NOT EXISTS attendance_field_links_task ON public.attendance_field_links (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_field_links_ptw ON public.attendance_field_links (ptw_entity_id) WHERE ptw_entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_field_links_team ON public.attendance_field_links (team_entity_id) WHERE team_entity_id IS NOT NULL;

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
  SELECT '{"enabled": false, "require_task": true, "require_site": true, "require_ptw": true,
           "require_ehs_photo": true, "require_contractor_team": true, "require_team_count": true,
           "require_ptw_valid_on_punch_date": true, "require_team_active": true, "max_team_count": 100,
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
  FOREACH k IN ARRAY ARRAY['enabled', 'require_task', 'require_site', 'require_ptw', 'require_ehs_photo',
                           'require_contractor_team', 'require_team_count', 'require_ptw_valid_on_punch_date',
                           'require_team_active', 'offline_enabled', 'notify_on_link', 'notify_out_of_range',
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
    'ptw_record_id', p.ptw_record_id, 'ptw_entity_id', p.ptw_entity_id,
    'ptw_no', (SELECT r.data ->> 'ptw_no' FROM public.register_records r WHERE r.id = p.ptw_record_id),
    'team_record_id', p.team_record_id, 'team_entity_id', p.team_entity_id,
    'team_name', (SELECT r.data ->> 'team_name' FROM public.register_records r WHERE r.id = p.team_record_id),
    'contractor_name', (SELECT r.data ->> 'contractor' FROM public.register_records r WHERE r.id = p.team_record_id),
    'team_member_user_ids', to_jsonb(p.team_member_user_ids),
    'ehs_attachment_id', p.ehs_attachment_id, 'team_count', p.team_count, 'distance_m', p.distance_m,
    'radius_m', p.radius_m, 'on_site', p.on_site, 'source', p.source,
    'client_action_id', p.client_action_id, 'created_at', p.created_at) $$;

-- The explicit choices for one site: my open tasks planned for today, the current Approved/Active
-- Permits to Work at the site whose validity covers today, and the current active contractors
-- teams. PTW/team labels are shown only inside the caller's view regions for those registers
-- (wf_actor_regions: NULL = every region, empty = none); tasks are the caller's own only.
CREATE OR REPLACE FUNCTION attendance_field_options(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.attendance_field_link_cfg();
        today date := (now() AT TIME ZONE public.attendance_tz())::date;
        ptw_regs integer[]; team_regs integer[];
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  IF p_site IS NULL OR NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.'));
  END IF;
  ptw_regs := public.wf_actor_regions('permit_to_work', 'view');
  team_regs := public.wf_actor_regions('contractors', 'view');
  RETURN jsonb_build_object(
    'enabled', coalesce((cfg ->> 'enabled')::boolean, false),
    'field_link', cfg,
    'site_id', p_site,
    'tasks', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'task_id', t.id, 'code', d.code, 'name_en', d.name_en, 'name_ar', d.name_ar,
        'state', t.state, 'planned_start', t.planned_start, 'planned_date', t.planned_date,
        'due_date', t.due_date) ORDER BY t.due_date NULLS LAST, d.sort_order, t.id)
      FROM public.task_instances t
      JOIN public.task_definitions d ON d.id = t.task_def_id
      WHERE t.site_id = p_site AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
        AND t.planned_start <= today AND t.planned_date >= today
        AND (t.ball_in_court_user_id = me
             OR EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id
                          AND v.level = t.current_level AND v.round = t.level_round
                          AND v.user_id = me AND v.voted_at IS NULL))), '[]'::jsonb),
    'permits_to_work', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'record_id', r.id, 'entity_id', r.entity_id, 'ptw_no', r.data ->> 'ptw_no',
        'work_type', r.data ->> 'work_type', 'hazard_level', r.data ->> 'hazard_level',
        'status', r.data ->> 'status', 'valid_from', r.data ->> 'valid_from',
        'valid_to', r.data ->> 'valid_to', 'crew_size', r.data ->> 'crew_size',
        'team_ref', r.data ->> 'team_ref') ORDER BY r.data ->> 'valid_to', r.data ->> 'ptw_no')
      FROM public.register_records r
      WHERE r.register_key = 'permit_to_work' AND r.is_current AND r.state <> 'voided'
        AND r.site_id = p_site
        AND coalesce(r.data ->> 'status', '') IN ('Approved', 'Active')
        AND coalesce(r.data ->> 'stop_work', '') <> 'true'
        AND (r.data ->> 'valid_from') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'valid_from')::date <= today
        AND (r.data ->> 'valid_to') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'valid_to')::date >= today
        AND (ptw_regs IS NULL OR r.region_id = ANY (ptw_regs))), '[]'::jsonb),
    'contractor_teams', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'record_id', r.id, 'entity_id', r.entity_id, 'team_name', r.data ->> 'team_name',
        'team_type', r.data ->> 'team_type', 'contractor_name', r.data ->> 'contractor',
        'team_status', coalesce(nullif(r.data ->> 'team_status', ''), 'active'),
        'team_lead_user', nullif(r.data ->> 'team_lead_user', '')) ORDER BY r.data ->> 'contractor', r.data ->> 'team_name')
      FROM public.register_records r
      WHERE r.register_key = 'contractors' AND r.record_type = 'team'
        AND r.is_current AND r.state <> 'voided'
        AND lower(coalesce(nullif(r.data ->> 'team_status', ''), 'active')) NOT IN ('inactive', 'closed')
        AND (team_regs IS NULL OR r.region_id IS NULL OR r.region_id = ANY (team_regs))), '[]'::jsonb));
END $$;

-- Link one of my own punches to the explicitly chosen task, Permit to Work and contractors team.
-- The task choice is explicit: the punch's auto-picked task never satisfies require_task.
-- Idempotent by client_action_id and by entry: a replay of the same link returns it; a different
-- link for an already linked punch is a duplicate.
CREATE OR REPLACE FUNCTION attendance_field_link(p_entry uuid, p_task uuid, p_ptw uuid, p_team uuid,
  p_ehs_attachment uuid, p_team_count integer, p_team_members uuid[] DEFAULT '{}'::uuid[],
  p_client_action_id text DEFAULT NULL, p_source text DEFAULT 'online') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.attendance_field_link_cfg();
        e public.attendance_entries; rec public.attendance_field_links;
        ptw public.register_records; team public.register_records; att public.attachments;
        members uuid[] := coalesce(p_team_members, '{}'::uuid[]);
        src text := coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'online');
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
    IF rec.task_id IS NOT DISTINCT FROM p_task
       AND rec.ptw_record_id IS NOT DISTINCT FROM p_ptw
       AND rec.team_record_id IS NOT DISTINCT FROM p_team
       AND rec.ehs_attachment_id IS NOT DISTINCT FROM p_ehs_attachment
       AND rec.team_count IS NOT DISTINCT FROM p_team_count
       AND rec.team_member_user_ids = members THEN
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
  IF coalesce((cfg ->> 'require_task')::boolean, true) AND p_task IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Choose the task explicitly.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'task_required', 'message', 'Choose the task of this visit; the auto-picked task does not count.'))));
  END IF;
  IF p_task IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.task_instances t WHERE t.id = p_task
         AND (e.site_id IS NULL OR t.site_id = e.site_id)
         AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
         AND t.planned_start <= e.local_date AND t.planned_date >= e.local_date
         AND (t.ball_in_court_user_id = me
              OR EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id
                           AND v.level = t.current_level AND v.round = t.level_round
                           AND v.user_id = me AND v.voted_at IS NULL))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That task is not an open task of yours planned for the punch day at this site.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'task_not_yours', 'message', 'Choose one of your open tasks planned for this day at this site.'))));
  END IF;
  IF coalesce((cfg ->> 'require_ptw')::boolean, true) AND p_ptw IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A Permit to Work is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/ptw_record_id', 'code', 'ptw_required', 'message', 'Choose the Approved or Active Permit to Work of this visit.'))));
  END IF;
  IF p_ptw IS NOT NULL THEN
    SELECT * INTO ptw FROM public.register_records r
     WHERE r.id = p_ptw AND r.register_key = 'permit_to_work' AND r.is_current AND r.state <> 'voided'
       AND (e.site_id IS NULL OR r.site_id = e.site_id)
       AND coalesce(r.data ->> 'status', '') IN ('Approved', 'Active')
       AND coalesce(r.data ->> 'stop_work', '') <> 'true'
       AND (NOT coalesce((cfg ->> 'require_ptw_valid_on_punch_date')::boolean, true)
            OR ((r.data ->> 'valid_from') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'valid_from')::date <= e.local_date
                AND (r.data ->> 'valid_to') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'valid_to')::date >= e.local_date));
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That Permit to Work is not Approved or Active at this site for the punch day.',
        'errors', jsonb_build_array(jsonb_build_object('path', '/ptw_record_id', 'code', 'ptw_not_active', 'message', 'Choose an Approved or Active Permit to Work at this site covering the punch day, with no stop-work.'))));
    END IF;
  END IF;
  IF coalesce((cfg ->> 'require_contractor_team')::boolean, true) AND p_team IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A contractors team is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/team_record_id', 'code', 'team_required', 'message', 'Choose the contractors team on site.'))));
  END IF;
  IF p_team IS NOT NULL THEN
    SELECT * INTO team FROM public.register_records r
     WHERE r.id = p_team AND r.register_key = 'contractors' AND r.record_type = 'team'
       AND r.is_current AND r.state <> 'voided'
       AND (NOT coalesce((cfg ->> 'require_team_active')::boolean, true)
            OR lower(coalesce(nullif(r.data ->> 'team_status', ''), 'active')) NOT IN ('inactive', 'closed'));
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That contractors team is not a current active team.',
        'errors', jsonb_build_array(jsonb_build_object('path', '/team_record_id', 'code', 'team_not_active', 'message', 'Choose a current active contractors team.'))));
    END IF;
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
  END IF;
  IF coalesce((cfg ->> 'require_team_count')::boolean, true) AND p_team_count IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The team count is required.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/team_count', 'code', 'team_count_required', 'message', 'Say how many people are on site.'))));
  END IF;
  IF p_team_count IS NOT NULL AND (p_team_count < 1 OR p_team_count > coalesce((cfg ->> 'max_team_count')::integer, 100)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The team count is out of range.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/team_count', 'code', 'team_count_range', 'message', 'The team count is 1 to the maximum in Settings.'))));
  END IF;
  IF cardinality(members) > coalesce((cfg ->> 'max_team_count')::integer, 100)
     OR (p_team_count IS NOT NULL AND cardinality(members) > p_team_count)
     OR EXISTS (SELECT 1 FROM unnest(members) m WHERE NOT EXISTS (
          SELECT 1 FROM public.users u WHERE u.id = m AND u.status = 'active' AND u.deleted_at IS NULL)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The team members are not valid.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/team_member_user_ids', 'code', 'team_members_invalid', 'message', 'Team members are active users, at most the team count.'))));
  END IF;
  BEGIN
    INSERT INTO public.attendance_field_links (entry_id, user_id, site_id, task_id, ptw_record_id,
      ptw_entity_id, team_record_id, team_entity_id, ehs_attachment_id, team_count, team_member_user_ids,
      distance_m, radius_m, on_site, source, client_action_id, created_by)
    VALUES (e.id, me, e.site_id, p_task, ptw.id, ptw.entity_id, team.id, team.entity_id, att.id,
            p_team_count, members, e.in_distance_m, e.in_radius_m, e.in_on_site, src, p_client_action_id, me)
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
  p_task uuid, p_ptw uuid, p_team uuid, p_ehs_attachment uuid, p_team_count integer,
  p_team_members uuid[] DEFAULT '{}'::uuid[],
  p_link_client_action_id text DEFAULT NULL, p_source text DEFAULT 'mobile') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE punch jsonb; link jsonb;
BEGIN
  punch := public.attendance_clock_in(p_site, p_lat, p_lon, p_accuracy_m, p_reason, p_captured_at, p_client_action_id);
  link := public.attendance_field_link((punch ->> 'id')::uuid, p_task, p_ptw, p_team, p_ehs_attachment,
                                       p_team_count, p_team_members, p_link_client_action_id, p_source);
  RETURN punch || jsonb_build_object('field_link', link);
END $$;

-- Automation + central notifications on the link itself. A failure never blocks the link.
CREATE OR REPLACE FUNCTION attendance_field_link_on_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.attendance_field_link_cfg(); out_range boolean; d record;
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
    -- Outbound automation (ids and distance only, never coordinates or names).
    IF public.outbound_enabled_now() THEN
      FOR d IN SELECT * FROM public.outbound_destinations
                WHERE active AND archived_at IS NULL AND 'attendance_field_linked' = ANY (events) LOOP
        INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
        VALUES (d.id, 'attendance_field_linked', gen_random_uuid(),
                jsonb_build_object('event', 'attendance_field_linked', 'entry_id', NEW.entry_id,
                  'site_id', NEW.site_id, 'task_id', NEW.task_id, 'ptw_entity_id', NEW.ptw_entity_id,
                  'team_entity_id', NEW.team_entity_id, 'distance_m', NEW.distance_m,
                  'on_site', NEW.on_site, 'link', '/attendance'));
        IF d.kind = 'email' THEN
          PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL,
            'attendance: field link', 'attendance: field link' || E'\n/attendance',
            'outbound:' || NEW.id::text, false, jsonb_build_object('outbound_delivery', NEW.id));
        END IF;
      END LOOP;
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN NEW;
END $$;
DO $$
DECLARE k text[];
BEGIN
  k := public.outbound_event_kinds();
  IF NOT ('attendance_field_linked' = ANY (k)) THEN
    k := k || ARRAY['attendance_field_linked'];
    EXECUTE format('CREATE OR REPLACE FUNCTION public.outbound_event_kinds() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS %L',
                   'SELECT ARRAY[' || (SELECT string_agg(quote_literal(x), ', ' ORDER BY ord) FROM unnest(k) WITH ORDINALITY AS u(x, ord)) || ']::text[]');
  END IF;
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
        'permits_to_work', count(DISTINCT l.ptw_entity_id)::integer,
        'contractor_teams', count(DISTINCT l.team_entity_id)::integer,
        'tasks', count(DISTINCT l.task_id)::integer)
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
    'by_day', coalesce((SELECT jsonb_agg(x.j ORDER BY x.d) FROM (
        SELECT e.local_date AS d, jsonb_build_object(
          'date', e.local_date, 'punches', count(*)::integer, 'linked', count(l.id)::integer,
          'out_of_range', count(*) FILTER (WHERE e.in_distance_m IS NOT NULL AND e.in_distance_m > e.in_radius_m)::integer,
          'avg_distance_m', round(avg(e.in_distance_m))::integer, 'max_distance_m', max(e.in_distance_m),
          'team_people', coalesce(sum(l.team_count), 0)::integer) AS j
        FROM public.attendance_entries e
        LEFT JOIN public.sites st ON st.id = e.site_id
        LEFT JOIN public.attendance_field_links l ON l.entry_id = e.id
        WHERE e.local_date BETWEEN p_from AND p_to
          AND (p_site IS NULL OR e.site_id = p_site)
          AND (regs IS NULL OR st.region_id = ANY (regs))
        GROUP BY e.local_date) x), '[]'::jsonb),
    'by_task', coalesce((SELECT jsonb_agg(x.j ORDER BY x.nm) FROM (
        SELECT coalesce(d.name_en, l.task_id::text) AS nm, jsonb_build_object(
          'task_id', l.task_id, 'code', d.code, 'name_en', d.name_en, 'name_ar', d.name_ar,
          'linked', count(*)::integer,
          'out_of_range', count(*) FILTER (WHERE l.distance_m IS NOT NULL AND l.radius_m IS NOT NULL AND l.distance_m > l.radius_m)::integer,
          'avg_distance_m', round(avg(l.distance_m))::integer, 'max_distance_m', max(l.distance_m),
          'team_people', coalesce(sum(l.team_count), 0)::integer) AS j
        FROM public.attendance_field_links l
        JOIN public.attendance_entries e ON e.id = l.entry_id
        LEFT JOIN public.sites st ON st.id = e.site_id
        LEFT JOIN public.task_instances ti ON ti.id = l.task_id
        LEFT JOIN public.task_definitions d ON d.id = ti.task_def_id
        WHERE e.local_date BETWEEN p_from AND p_to AND l.task_id IS NOT NULL
          AND (p_site IS NULL OR e.site_id = p_site)
          AND (regs IS NULL OR st.region_id = ANY (regs))
        GROUP BY l.task_id, d.code, d.name_en, d.name_ar) x), '[]'::jsonb),
    'by_ptw', coalesce((SELECT jsonb_agg(x.j ORDER BY x.nm) FROM (
        SELECT coalesce(r.data ->> 'ptw_no', l.ptw_entity_id::text) AS nm, jsonb_build_object(
          'ptw_entity_id', l.ptw_entity_id, 'ptw_no', r.data ->> 'ptw_no',
          'work_type', r.data ->> 'work_type', 'status', r.data ->> 'status',
          'linked', count(*)::integer,
          'out_of_range', count(*) FILTER (WHERE l.distance_m IS NOT NULL AND l.radius_m IS NOT NULL AND l.distance_m > l.radius_m)::integer,
          'avg_distance_m', round(avg(l.distance_m))::integer, 'max_distance_m', max(l.distance_m),
          'team_people', coalesce(sum(l.team_count), 0)::integer,
          'ehs_photos', count(l.ehs_attachment_id)::integer) AS j
        FROM public.attendance_field_links l
        JOIN public.attendance_entries e ON e.id = l.entry_id
        LEFT JOIN public.sites st ON st.id = e.site_id
        LEFT JOIN public.register_records r ON r.id = l.ptw_record_id
        WHERE e.local_date BETWEEN p_from AND p_to AND l.ptw_entity_id IS NOT NULL
          AND (p_site IS NULL OR e.site_id = p_site)
          AND (regs IS NULL OR st.region_id = ANY (regs))
        GROUP BY l.ptw_entity_id, r.data ->> 'ptw_no', r.data ->> 'work_type', r.data ->> 'status') x), '[]'::jsonb),
    'by_team', coalesce((SELECT jsonb_agg(x.j ORDER BY x.nm) FROM (
        SELECT coalesce(r.data ->> 'team_name', l.team_entity_id::text) AS nm, jsonb_build_object(
          'team_entity_id', l.team_entity_id, 'team_name', r.data ->> 'team_name',
          'contractor_name', r.data ->> 'contractor', 'team_type', r.data ->> 'team_type',
          'linked', count(*)::integer,
          'out_of_range', count(*) FILTER (WHERE l.distance_m IS NOT NULL AND l.radius_m IS NOT NULL AND l.distance_m > l.radius_m)::integer,
          'avg_distance_m', round(avg(l.distance_m))::integer, 'max_distance_m', max(l.distance_m),
          'team_people', coalesce(sum(l.team_count), 0)::integer) AS j
        FROM public.attendance_field_links l
        JOIN public.attendance_entries e ON e.id = l.entry_id
        LEFT JOIN public.sites st ON st.id = e.site_id
        LEFT JOIN public.register_records r ON r.id = l.team_record_id
        WHERE e.local_date BETWEEN p_from AND p_to AND l.team_entity_id IS NOT NULL
          AND (p_site IS NULL OR e.site_id = p_site)
          AND (regs IS NULL OR st.region_id = ANY (regs))
        GROUP BY l.team_entity_id, r.data ->> 'team_name', r.data ->> 'contractor', r.data ->> 'team_type') x), '[]'::jsonb),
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
      'ehs_photos', count(l.ehs_attachment_id)::integer,
      'permits_to_work', count(DISTINCT l.ptw_entity_id)::integer,
      'contractor_teams', count(DISTINCT l.team_entity_id)::integer,
      'tasks', count(DISTINCT l.task_id)::integer)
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
    'totals', rep -> 'totals', 'by_site', rep -> 'by_site', 'by_day', rep -> 'by_day',
    'by_task', rep -> 'by_task', 'by_ptw', rep -> 'by_ptw', 'by_team', rep -> 'by_team',
    'citations', coalesce((SELECT jsonb_agg(r ->> 'id') FROM jsonb_array_elements(rep -> 'rows') r), '[]'::jsonb),
    'suggested_questions', jsonb_build_array(
      'Which sites had the most out-of-range clock-ins?',
      'Which punches are still missing an explicit task, Permit to Work, contractors team, EHS photo or team count?'));
END $$;


-- CI completeness (exact-head API failures on this carrier): the PTW kinds 4136 writes join
-- mail_kind_catalogue() here, not in 4136, because 0824 re-creates the catalogue after 4136 in
-- lexicographic order and would drop them; the ehs.ptw settings key 4136 seeds is declared in the
-- central settings registry (9639, which also lands after 4136); and the link table, being
-- site-bound, carries the restrictive project_isolation policy like every other such table.
DO $$
DECLARE def text; before text; k text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  FOREACH k IN ARRAY ARRAY['ptw_approval_requested', 'ptw_status_changed', 'ptw_extended', 'ptw_stop_work'] LOOP
    IF position(quote_literal(k) IN def) = 0 THEN
      before := def;
      def := replace(def, ']) WITH ORDINALITY', ', ' || quote_literal(k) || ']) WITH ORDINALITY');
      IF def = before THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    END IF;
  END LOOP;
  EXECUTE def;
  FOREACH k IN ARRAY ARRAY['ptw_approval_requested', 'ptw_status_changed', 'ptw_extended', 'ptw_stop_work'] LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.mail_kind_catalogue()) c WHERE c ->> 'kind' = k) THEN
      RAISE EXCEPTION 'mail_kind_catalogue: % is still missing after the patch', k;
    END IF;
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ehs.ptw', 'ehs', 'object', '{"require_separation": true, "require_executor_separation": true, "max_validity_days": 7, "require_toolbox": true, "require_certificates": true, "require_ppe": true, "allow_extension": true, "max_extensions": 2, "expiry_lead_days": [30, 14, 7]}'::jsonb, 'admin_save_setting', '/settings/registry', 'Permit to Work (4136): requester/approver and executor separation, longest validity in days, which checks must be Done before approval, extensions and expiry lead days. The PTW guard reads it on every write.',
   'attendance field link (9957): key seeded by 4136, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["require_separation","max_validity_days"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Permit to Work settings","label_ar":"إعدادات تصاريح العمل","order":140}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"},{"surface":"db","route":"ehs_ptw_guard()","en":"Permit to Work guard","ar":"حارس تصاريح العمل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS project_isolation ON public.attendance_field_links';
    EXECUTE 'CREATE POLICY project_isolation ON public.attendance_field_links AS RESTRICTIVE FOR ALL USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))';
  END IF;
END $$;

-- Data reset: links go with their punch (entry cascade); name the table in the cascaded list too, and
-- classify it in data_reset_plan() (delete/sites, before the entries it cascades from) like 9416 did
-- for attendance_entries, so the reset completeness check has a decision for the table.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''attendance_field_links''' IN def) = 0 AND position('''attendance_entries''' IN def) > 0 THEN
    EXECUTE replace(def, '''attendance_entries'',', '''attendance_field_links'', ''attendance_entries'',');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '(''attendance_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''attendance_field_links''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the attendance_entries row was not found'; END IF;
    EXECUTE replace(def, anchor, '(''attendance_field_links'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), ' || anchor);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE public.attendance_field_links OWNER TO pmis_definer;
  REVOKE ALL ON public.attendance_field_links FROM PUBLIC;
  GRANT SELECT, INSERT ON public.attendance_field_links TO pmis_definer;
  GRANT SELECT ON public.register_records, public.attachments, public.task_instances, public.task_definitions, public.task_level_voters, public.users, public.sites TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.attendance_field_links TO pmis_reset_owner;
  END IF;
  FOREACH f IN ARRAY ARRAY['attendance_field_links_guard()', 'attendance_field_link_cfg()',
      'attendance_field_link_config_get()', 'attendance_field_link_config_set(jsonb,integer,text)',
      'attendance_field_link_json(public.attendance_field_links)',
      'attendance_field_options(uuid)',
      'attendance_field_link(uuid,uuid,uuid,uuid,uuid,integer,uuid[],text,text)',
      'attendance_clock_in_field(uuid,numeric,numeric,numeric,text,timestamptz,text,uuid,uuid,uuid,uuid,integer,uuid[],text,text)',
      'attendance_field_link_on_insert()', 'attendance_distance_report(date,date,uuid)',
      'attendance_field_dashboard()', 'attendance_field_ask_draft(date,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION attendance_field_link_config_get(),
      attendance_field_link_config_set(jsonb, integer, text),
      attendance_field_options(uuid),
      attendance_field_link(uuid, uuid, uuid, uuid, uuid, integer, uuid[], text, text),
      attendance_clock_in_field(uuid, numeric, numeric, numeric, text, timestamptz, text, uuid, uuid, uuid, uuid, integer, uuid[], text, text),
      attendance_distance_report(date, date, uuid), attendance_field_dashboard(),
      attendance_field_ask_draft(date, date) TO pmis_app;
  END IF;
END $$;
