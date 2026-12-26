-- 999749_om_workspace_mobile_qr (O&M carrier 8/8, owner order 2026-12-26):
-- Workspace Switcher [Portfolio | Delivery | O&M] with role routing, the O&M
-- dashboard inside the existing Dashboard engine, Site Hub (scope=om) /
-- mobile / QR field check-in / customer share links, bidirectional control
-- through the one Outbox with steering/authority escalation, om.* settings
-- visible by permission, and the site lifecycle
-- IN_EXECUTION -> READINESS -> PAC (+spare) -> HYPERCARE_DLP -> FAULT ->
-- CUSTOMER_SITE (+Sub-WO) -> FAC -> RETENTION.
-- Mirror: db/sql/999749_om_workspace_mobile_qr.sql (kept byte-identical).
--
-- No parallel surface: Portfolio/Delivery/O&M are perspectives over the
-- existing engines only (Dashboard, Site Hub, registers, QR labels 999685,
-- dashboard share links, steering_committees, the one Outbox). The only new
-- state is the per-site O&M lifecycle, its append-only events and the field
-- check-ins, all attached to the existing site/project identities
-- (project_id fixed). UX never replaces FORCE RLS: every table below is
-- ENABLE + FORCE row-level security, definer-only, revoked from the app
-- roles; the doors re-check actor, region, project membership and external
-- status in the database. AI/Ask is hidden from external accounts and
-- can_execute is hard false whatever is stored. Disciplines are Grid Power
-- and Optical Fiber only.
-- Setting om.workspace ships OFF; activation only from Settings. While OFF
-- every write door refuses (fail closed) and the switcher is not shown.
-- Renumbered 999727 -> 999749 on folding #4478/#4479 into #4476,
-- then renumbered again off the custody number owned by #4466
-- (one number one owner; 999749 sorts after 999746, whose lifecycle
-- door mirrors into the tables below at runtime, and the shared
-- om_workspace_cfg() definition is identical in 999744/999746/999749)
-- (999727 is #4475, one number one owner; 999749 verified free in
-- docs/reference/migration-reservations.md, on main and in open-PR
-- titles/branches 2026-12-26); it sorts after the settings
-- registry (9639), QR labels (999685) and the Outbox intake (99958), and
-- before the 9997 policy sweep and the 9998 definer patch, so both stay
-- final. Additive and safe to repeat; no trigger is dropped.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- setting
-- Sole om.workspace seed/registry: 999744.


-- ---------------------------------------------------------------- tables
-- Sole lifecycle state: public.om_site_lifecycle from 999746; no parallel table here.

-- Sole lifecycle events: public.om_site_lifecycle_events from 999746.

CREATE TABLE IF NOT EXISTS public.om_field_checkins (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  site_id      uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users (id) ON UPDATE CASCADE,
  work_ref     text CHECK (work_ref IS NULL OR char_length(btrim(work_ref)) BETWEEN 1 AND 200),
  qr_token_ref text CHECK (qr_token_ref IS NULL OR char_length(qr_token_ref) BETWEEN 8 AND 200),
  latitude     numeric CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude    numeric CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  source       text NOT NULL DEFAULT 'mobile' CHECK (source IN ('web', 'mobile', 'offline')),
  captured_at  timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX IF NOT EXISTS om_field_checkins_site_idx
  ON public.om_field_checkins (site_id, captured_at DESC);
COMMENT ON TABLE public.om_field_checkins IS
  '999749: QR/mobile field check-in against the existing site identity; definer doors only. The QR token itself is never stored, only its reference.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_field_checkins'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies
                    WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON public.om_field_checkins TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.om_field_checkins TO pmis_reset_owner';
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
-- The setting, normalised. can_execute and the external block are hard:
-- whatever an admin stores, Ask never executes and never opens externally.
CREATE OR REPLACE FUNCTION public.om_workspace_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  om jsonb;
  d jsonb := '{"version": 0, "enabled": false, "qr_checkin_required": true, "share_via_existing_share_links": true, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "share_max_days": 90, "mobile_delta_max": 500, "ask_can_execute": false, "ai": {"can_execute": false}}'::jsonb;
BEGIN
  -- Sole settings key om.workspace, sole save door admin_save_om_workspace.
  SELECT s.value INTO om FROM public.settings s WHERE s.key = 'om.workspace';
  IF om IS NULL OR jsonb_typeof(om) <> 'object' THEN om := '{}'::jsonb; END IF;
  RETURN (d || om) || jsonb_build_object(
    'enabled', coalesce((om ->> 'enabled')::boolean, false),
    'ask_can_execute', false, 'ask_external_blocked', true,
    'ai', jsonb_build_object('can_execute', false));
END $$;

-- An external account: an active GUEST role assignment (872). External
-- accounts never see AI/Ask or the om.* settings, and never write here.
CREATE OR REPLACE FUNCTION public.om_actor_external() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_role_assignments a
      JOIN public.roles r ON r.id = a.role_id
     WHERE a.user_id = public.app_actor() AND r.code = 'GUEST'
       AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now()))
$$;

-- May the signed-in actor act on this site? System Admin, or the sites
-- module right in the site region plus project membership when the site
-- belongs to a project. External accounts may only view, never write.
CREATE OR REPLACE FUNCTION public.om_actor_can(p_site uuid, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  s record;
  regs integer[];
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  IF p_action <> 'view' AND public.om_actor_external() THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  SELECT id, region_id, project_id INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN RETURN false; END IF;
  regs := public.wf_actor_regions('sites', p_action::"PermissionAction");
  IF regs IS NOT NULL THEN
    IF s.region_id IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN RETURN false; END IF;
    IF s.region_id IS NULL AND cardinality(regs) = 0 THEN RETURN false; END IF;
  END IF;
  IF s.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_members pm
     WHERE pm.project_id = s.project_id AND pm.user_id = a
  ) THEN RETURN false; END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.om_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_workspace_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'om workspace is off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN cfg;
END $$;

-- Outbox emission through the one existing intake; identifiers only.
-- Bidirectional control: control_out leaves through the Outbox, control_in
-- (the steering/authority answer) is recorded back through the same door.
CREATE OR REPLACE FUNCTION public.om_emit(p_event text, p_site uuid, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := jsonb_build_object(
    'event_name', 'om.' || p_event, 'record_id', p_site::text, 'site_id', p_site::text)
    || coalesce(p_extra, '{}'::jsonb);
  dedupe text := 'om:' || p_event || ':' || p_site::text || ':'
                 || coalesce(p_extra ->> 'occurrence_key', md5(subj::text));
  prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_workspace', 'om_' || p_event, subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('om_workspace', 'om_' || p_event, subj,
            public.automation_event_subject_key(subj, dedupe), dedupe,
            'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

-- The one legal next stage; NULL at the end of the chain.
CREATE OR REPLACE FUNCTION public.om_next_stage(p_stage text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_stage
    WHEN 'IN_EXECUTION' THEN 'READINESS'
    WHEN 'READINESS' THEN 'PAC'
    WHEN 'PAC' THEN 'HYPERCARE_DLP'
    WHEN 'HYPERCARE_DLP' THEN 'FAULT'
    WHEN 'FAULT' THEN 'CUSTOMER_SITE'
    WHEN 'CUSTOMER_SITE' THEN 'FAC'
    WHEN 'FAC' THEN 'RETENTION'
    ELSE NULL END
$$;

-- ---------------------------------------------------------------- read door
-- Switcher + role routing + O&M dashboard counts + om.* settings visibility
-- + Ask gate, in one read. Counts cover only sites the caller may view.
CREATE OR REPLACE FUNCTION public.om_workspace_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_workspace_cfg();
  a uuid := public.app_actor();
  ext boolean := public.om_actor_external();
  admin boolean := public.app_actor_is_system_admin();
  regs integer[] := public.wf_actor_regions('sites', 'view'::"PermissionAction");
  counts jsonb;
  settings_list jsonb;
  default_ws text;
BEGIN
  IF a IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(jsonb_object_agg(stage, n), '{}'::jsonb) INTO counts
    FROM (SELECT l.stage, count(*)::int AS n
            FROM public.om_site_lifecycle l
           WHERE admin OR regs IS NULL OR l.region_id = ANY (regs)
           GROUP BY l.stage) c;
  -- om.* settings: visible by permission. Admin sees every om.* key with its
  -- value; a non-external sites viewer sees the keys and only the enabled
  -- flag; external accounts see none.
  IF ext THEN
    settings_list := '[]'::jsonb;
  ELSIF admin THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'key', r.key, 'screen', r.screen, 'value', s.value) ORDER BY r.key), '[]'::jsonb)
      INTO settings_list
      FROM public.settings_registry r
      LEFT JOIN public.settings s ON s.key = r.key
     WHERE r.key LIKE 'om.%';
  ELSIF regs IS NULL OR cardinality(regs) > 0 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'key', r.key, 'screen', r.screen,
             'enabled', coalesce((s.value ->> 'enabled')::boolean, false)) ORDER BY r.key), '[]'::jsonb)
      INTO settings_list
      FROM public.settings_registry r
      LEFT JOIN public.settings s ON s.key = r.key
     WHERE r.key LIKE 'om.%';
  ELSE
    settings_list := '[]'::jsonb;
  END IF;
  -- Role routing: external/customer accounts land on O&M (their sites),
  -- steering/PMO viewers on Portfolio, everyone else on Delivery.
  default_ws := CASE
    WHEN ext THEN 'om'
    WHEN admin THEN 'portfolio'
    WHEN cardinality(coalesce(public.wf_actor_regions('pmo', 'view'::"PermissionAction"), ARRAY[0])) > 0
      THEN 'portfolio'
    WHEN regs IS NOT NULL AND cardinality(regs) > 0
         AND NOT EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.user_id = a)
      THEN 'om'
    ELSE 'delivery' END;
  RETURN cfg || jsonb_build_object(
    'enabled', coalesce((cfg ->> 'enabled')::boolean, false),
    'workspaces', jsonb_build_array(
      jsonb_build_object('key', 'portfolio', 'label_en', 'Portfolio', 'label_ar', 'المحفظة',
                         'route', '/portfolio'),
      jsonb_build_object('key', 'delivery', 'label_en', 'Delivery', 'label_ar', 'التنفيذ',
                         'route', '/dashboard'),
      jsonb_build_object('key', 'om', 'label_en', 'O&M', 'label_ar', 'التشغيل والصيانة',
                         'route', '/dashboard?workspace=om')),
    'default_workspace', default_ws,
    'external', ext,
    'ask', jsonb_build_object('visible', NOT ext, 'can_execute', false),
    'dashboard', jsonb_build_object(
      'stage_counts', counts,
      'site_hub_route', '/sites?layout=hub&scope=om',
      'mobile_route', '/field',
      'qr_route', '/qr',
      'share_via_existing_share_links',
        coalesce((cfg ->> 'share_via_existing_share_links')::boolean, true),
      'customer_links_enabled',
        coalesce((cfg ->> 'customer_links_enabled')::boolean, true)),
    'settings', settings_list,
    'cfg', cfg - 'ask_can_execute' || jsonb_build_object('ask_can_execute', false),
    'updated_at', (SELECT updated_at FROM public.settings WHERE key = 'om.workspace'),
    'updated_by', (SELECT updated_by FROM public.settings WHERE key = 'om.workspace'));
END $$;

-- ---------------------------------------------------------------- write doors
-- The one lifecycle door is om_lifecycle_transition (999746); there is no
-- parallel transition function here. Its Outbox emit rides the API service
-- on that sole door.
-- Escalation to steering/authority, and the authority answer back
-- (bidirectional control): direction 'out' needs sites edit, direction
-- 'in' (the steering decision) needs sites approve or System Admin.
CREATE OR REPLACE FUNCTION public.om_workspace_escalate(
  p_site uuid, p_direction text, p_committee uuid, p_payload jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  payload jsonb := coalesce(p_payload, '{}'::jsonb);
  ev uuid;
BEGIN
  PERFORM public.om_require_enabled();
  IF p_direction NOT IN ('out', 'in') THEN
    RAISE EXCEPTION 'direction must be out or in' USING ERRCODE = 'check_violation';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'reason required' USING ERRCODE = 'check_violation';
  END IF;
  IF p_direction = 'out' AND NOT public.om_actor_can(p_site, 'edit') THEN
    RAISE EXCEPTION 'not allowed on this site' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_direction = 'in' AND NOT public.om_actor_can(p_site, 'approve') THEN
    RAISE EXCEPTION 'only steering/authority answers an escalation'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_committee IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.steering_committees c WHERE c.id = p_committee AND c.enabled
  ) THEN
    RAISE EXCEPTION 'steering committee not found or disabled' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.om_site_lifecycle_events (site_id, payload, actor_id, reason)
  VALUES (p_site, payload || jsonb_build_object('kind', CASE WHEN p_direction = 'out' THEN 'escalation' ELSE 'control_in' END, 'committee_id', p_committee, 'direction', p_direction),
          public.app_actor(), btrim(p_reason))
  RETURNING id INTO ev;
  PERFORM public.log_audit_write(
    CASE WHEN p_direction = 'out' THEN 'om_workspace_escalation' ELSE 'om_workspace_control_in' END,
    'site', p_site::text, NULL,
    jsonb_build_object('event_id', ev, 'committee_id', p_committee, 'direction', p_direction),
    btrim(p_reason));
  PERFORM public.om_emit(
    CASE WHEN p_direction = 'out' THEN 'escalation' ELSE 'control_in' END, p_site,
    jsonb_build_object('committee_id', p_committee, 'direction', p_direction,
                       'occurrence_key', ev::text));
  RETURN jsonb_build_object('event_id', ev, 'site_id', p_site, 'direction', p_direction,
                            'committee_id', p_committee);
END $$;

-- QR/mobile field check-in. The QR label (999685) grants nothing by itself:
-- the actor, region and project checks above decide, exactly as resolve.
CREATE OR REPLACE FUNCTION public.om_field_checkin(
  p_site uuid, p_qr_token_ref text, p_latitude numeric, p_longitude numeric,
  p_source text, p_work_ref text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_require_enabled();
  s record;
  row public.om_field_checkins;
BEGIN
  IF NOT public.om_actor_can(p_site, 'edit') THEN
    RAISE EXCEPTION 'not allowed on this site' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((cfg ->> 'qr_checkin_required')::boolean, true)
     AND (p_qr_token_ref IS NULL OR char_length(p_qr_token_ref) < 8) THEN
    RAISE EXCEPTION 'QR check-in required' USING ERRCODE = 'check_violation';
  END IF;
  IF (p_latitude IS NULL) <> (p_longitude IS NULL)
     OR (p_latitude IS NOT NULL AND (p_latitude < -90 OR p_latitude > 90))
     OR (p_longitude IS NOT NULL AND (p_longitude < -180 OR p_longitude > 180)) THEN
    RAISE EXCEPTION 'invalid coordinates' USING ERRCODE = 'check_violation';
  END IF;
  SELECT id, project_id INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'site not found' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.om_field_checkins
    (project_id, site_id, user_id, work_ref, qr_token_ref, latitude, longitude, source)
  VALUES (s.project_id, p_site, public.app_actor(),
          nullif(btrim(coalesce(p_work_ref, '')), ''),
          nullif(p_qr_token_ref, ''), p_latitude, p_longitude,
          CASE WHEN p_source IN ('web', 'mobile', 'offline') THEN p_source ELSE 'mobile' END)
  RETURNING * INTO row;
  INSERT INTO public.om_site_lifecycle_events (site_id, payload, actor_id, reason)
  VALUES (p_site, jsonb_build_object('kind','checkin','checkin_id', row.id, 'source', row.source, 'work_ref', row.work_ref),
          public.app_actor(), 'field check-in');
  PERFORM public.log_audit_write('om_field_checkin', 'site', p_site::text, NULL,
    jsonb_build_object('checkin_id', row.id, 'source', row.source), 'field check-in');
  PERFORM public.om_emit('field_checkin', p_site,
    jsonb_build_object('checkin_id', row.id, 'project_id', s.project_id,
                       'occurrence_key', row.id::text));
  RETURN to_jsonb(row) - 'qr_token_ref';
END $$;

-- ---------------------------------------------------------------- grants
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_workspace_cfg()', 'om_actor_external()', 'om_actor_can(uuid, text)',
    'om_require_enabled()', 'om_emit(text, uuid, jsonb)', 'om_next_stage(text)',
    'om_workspace_json()',
    'om_workspace_escalate(uuid, text, uuid, jsonb, text)',
    'om_field_checkin(uuid, text, numeric, numeric, text, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app, pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Custody scope reapply (sequence: after 999723) + data-reset classification is in 999744 plan expansion below.
DO $$ BEGIN IF to_regprocedure('public.om_apply_custody_scope()') IS NOT NULL THEN PERFORM public.om_apply_custody_scope(); END IF; END $$;

-- ---------------------------------------------------------------- items 45/47
-- Offline Sync drafts + Command Palette/Saved Views settings. Existing
-- queue (connect_mobile_sync_actions), existing draft store (user_drafts)
-- and existing search/views only; no parallel queue, register or engine.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
 ('mobile.offline_sync','{"version":0,"enabled":false,"max_photo_bytes":2097152,"draft_retention_days":30,"conflict_policy":"server_first_human_review"}'::jsonb,'Offline drafts only (item 45): OFF by default; sovereign operations online only.',now()),
 ('ui.command_palette','{"version":0,"enabled":false,"search_only":true,"allow_write_commands":false}'::jsonb,'Command Palette (item 47): OFF by default; search, navigation and opening forms only.',now()),
 ('ui.saved_views','{"version":0,"enabled":false,"save_filters":true,"save_columns":true,"save_sort":true,"save_group_by":true}'::jsonb,'Saved Views (item 47): OFF by default; filters, columns, sort and groupBy under RLS.',now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('mobile.offline_sync','data','object','{"version":0,"enabled":false,"max_photo_bytes":2097152,"draft_retention_days":30,"conflict_policy":"server_first_human_review"}'::jsonb,'settings_registry','/admin/settings/connect/mobile','Offline drafts only, OFF by default (item 45).','item 45 in 999749',now(),ARRAY['global'],'{"required_keys":["version","enabled","max_photo_bytes","draft_retention_days","conflict_policy"]}'::jsonb,'{"control":"json","section":"connect/mobile","label_en":"Offline sync","label_ar":"المزامنة دون اتصال","order":123}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"mobile","route":"/connect/mobile","en":"Connect Mobile","ar":"تطبيق الجوال"}]'::jsonb),
  ('ui.command_palette','data','object','{"version":0,"enabled":false,"search_only":true,"allow_write_commands":false}'::jsonb,'settings_registry','/admin/settings/ui/command-palette','Palette search/navigation only, OFF by default (item 47).','item 47 in 999749',now(),ARRAY['global'],'{"required_keys":["version","enabled","search_only","allow_write_commands"]}'::jsonb,'{"control":"json","section":"ui/command-palette","label_en":"Command palette","label_ar":"لوحة الأوامر","order":124}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/","en":"Command palette","ar":"لوحة الأوامر"}]'::jsonb),
  ('ui.saved_views','data','object','{"version":0,"enabled":false,"save_filters":true,"save_columns":true,"save_sort":true,"save_group_by":true}'::jsonb,'settings_registry','/admin/settings/ui/saved-views','Saved views filters/columns/sort/groupBy, OFF by default (item 47).','item 47 in 999749',now(),ARRAY['global'],'{"required_keys":["version","enabled","save_filters","save_columns","save_sort","save_group_by"]}'::jsonb,'{"control":"json","section":"ui/saved-views","label_en":"Saved views","label_ar":"العروض المحفوظة","order":125}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/","en":"Saved views","ar":"العروض المحفوظة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Expand the one offline door: draft kinds land in user_drafts (never as
-- executed sovereign writes); sovereign kinds are attention/online_only;
-- a stale base_version is attention/conflict and the field copy stays in
-- the ledger payload for human review (server-first, never silent overwrite).
CREATE OR REPLACE FUNCTION public.mobile_sync_action(p_client_action_id text, p_kind text, p_group_id text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); f jsonb; old public.connect_mobile_sync_actions%ROWTYPE;
        v_state text; v_reason text; v_nid uuid; v_key text; v_base integer; v_cur integer; v_enabled boolean;
BEGIN
  f := public.mobile_require_open();
  IF NOT coalesce((f ->> 'offline_enabled')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Offline work is switched off.'));
  END IF;
  IF char_length(coalesce(p_client_action_id, '')) NOT BETWEEN 1 AND 128
     OR char_length(coalesce(p_kind, '')) NOT BETWEEN 1 AND 80
     OR jsonb_typeof(coalesce(p_payload, '{}'::jsonb)) <> 'object'
     OR pg_column_size(coalesce(p_payload, '{}'::jsonb)) > 65536 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/action', 'code', 'invalid', 'message', 'A client action id, a kind and an object payload of at most 64 KB are required.'))));
  END IF;
  SELECT * INTO old FROM public.connect_mobile_sync_actions
   WHERE user_id = v_actor AND client_action_id = p_client_action_id;
  IF old.id IS NOT NULL THEN
    RETURN jsonb_build_object('id', old.client_action_id, 'kind', old.kind, 'state', old.state,
      'reason', old.reason, 'replayed', true);
  END IF;
  IF p_kind IN ('approval_decide','role_change','security_setting_change','project_membership_change',
                'pac_accept','fac_accept','custody_transfer','retention_release','financial_approve',
                'ptw_lift','loto_remove','handover_accept') THEN
    v_state := 'attention'; v_reason := 'online_only';
  ELSIF p_kind IN ('qr_scan_draft','inspection_draft','readiness_draft','note_draft','photo_draft',
                   'ticket_draft','progress_draft') THEN
    SELECT coalesce((value ->> 'enabled')::boolean, false) INTO v_enabled
      FROM public.settings WHERE key = 'mobile.offline_sync';
    IF NOT coalesce(v_enabled, false) THEN
      v_state := 'attention'; v_reason := 'offline_sync_off';
    ELSIF p_kind = 'photo_draft'
          AND (p_payload ->> 'photo_bytes' IS NOT NULL AND p_payload ->> 'photo_bytes' !~ '^[0-9]{1,12}$'
               OR (CASE WHEN p_payload ->> 'photo_bytes' ~ '^[0-9]{1,12}$' THEN (p_payload ->> 'photo_bytes')::bigint ELSE 0 END) >
              coalesce((SELECT (value ->> 'max_photo_bytes')::bigint FROM public.settings
                         WHERE key = 'mobile.offline_sync'), 2097152)) THEN
      v_state := 'attention'; v_reason := 'photo_too_large';
    ELSIF (p_payload ->> 'site_id' IS NOT NULL AND (
             p_payload ->> 'site_id' !~ '^[0-9a-fA-F-]{36}$'
             OR NOT public.om_actor_can((p_payload ->> 'site_id')::uuid, 'edit')))
       OR (p_payload ->> 'project_id' IS NOT NULL AND (
             p_payload ->> 'project_id' !~ '^[0-9a-fA-F-]{36}$'
             OR NOT public.app_project_visible((p_payload ->> 'project_id')::uuid))) THEN
      -- Scope: a draft may only name a site/project the actor may work in;
      -- the client-claimed scope is re-checked here, never trusted.
      v_state := 'attention'; v_reason := 'out_of_scope';
    ELSE
      v_key := 'form.offline.' || p_kind || '.' ||
               left(regexp_replace(coalesce(p_payload ->> 'record_id', p_payload ->> 'site_id', p_client_action_id),
                                   '[^A-Za-z0-9_.-]', '-', 'g'), 160);
      v_base := CASE WHEN p_payload ->> 'base_version' ~ '^-?[0-9]{1,9}$'
                     THEN (p_payload ->> 'base_version')::integer END;
      SELECT version INTO v_cur FROM public.user_drafts WHERE user_id = v_actor AND draft_key = v_key;
      IF v_cur IS NOT NULL AND (v_base IS NULL OR v_base <> v_cur) THEN
        -- Conflict: an existing draft is never silently overwritten; the
        -- client must name the base version it saw (server-first review).
        v_state := 'attention'; v_reason := 'conflict';
      ELSE
        DELETE FROM public.user_drafts WHERE user_id = v_actor
          AND saved_at < now() - make_interval(days => coalesce(
            (SELECT (value ->> 'draft_retention_days')::int FROM public.settings
              WHERE key = 'mobile.offline_sync'), 30));
        INSERT INTO public.user_drafts (user_id, draft_key, payload)
        VALUES (v_actor, v_key, p_payload)
        ON CONFLICT (user_id, draft_key) DO UPDATE
          SET payload = EXCLUDED.payload, version = public.user_drafts.version + 1, saved_at = now();
        v_state := 'done'; v_reason := 'draft_saved';
      END IF;
    END IF;
  ELSIF p_kind = 'notification_read' THEN
    BEGIN v_nid := (p_payload ->> 'notification_id')::uuid;
    EXCEPTION WHEN others THEN v_nid := NULL; END;
    IF v_nid IS NULL THEN v_state := 'attention'; v_reason := 'invalid_payload';
    ELSE
      UPDATE public.notifications SET read_at = coalesce(read_at, now())
       WHERE id = v_nid AND user_id = v_actor AND channel = 'in_app';
      IF FOUND THEN v_state := 'done'; v_reason := NULL;
      ELSE v_state := 'attention'; v_reason := 'not_found'; END IF;
    END IF;
  ELSIF p_kind = 'device_heartbeat' THEN
    UPDATE public.connect_mobile_devices SET last_seen_at = now(), updated_at = now()
     WHERE user_id = v_actor AND device_id = (p_payload ->> 'device_id') AND revoked_at IS NULL;
    v_state := 'done'; v_reason := NULL;
  ELSE
    v_state := 'attention'; v_reason := 'unknown_kind';
  END IF;
  IF v_reason = 'offline_sync_off' THEN
    -- Transient refusal: no ledger row, so the same queued action can be
    -- resent unchanged once an admin enables offline sync. (A ledgered
    -- replay would answer attention forever.)
    PERFORM public.log_audit_write('connect_mobile_sync_action', 'connect_mobile_sync_action', p_client_action_id, NULL,
      jsonb_build_object('kind', p_kind, 'state', v_state, 'reason', v_reason), NULL);
    RETURN jsonb_build_object('id', p_client_action_id, 'kind', p_kind, 'state', v_state, 'reason', v_reason, 'replayed', false);
  END IF;
  INSERT INTO public.connect_mobile_sync_actions (user_id, client_action_id, kind, group_id, state, reason, payload)
  VALUES (v_actor, p_client_action_id, p_kind, left(p_group_id, 128), v_state, v_reason, coalesce(p_payload, '{}'::jsonb))
  ON CONFLICT (user_id, client_action_id) DO NOTHING;
  PERFORM public.log_audit_write('connect_mobile_sync_action', 'connect_mobile_sync_action', p_client_action_id, NULL,
    jsonb_build_object('kind', p_kind, 'state', v_state, 'reason', v_reason), NULL);
  RETURN jsonb_build_object('id', p_client_action_id, 'kind', p_kind, 'state', v_state, 'reason', v_reason, 'replayed', false);
END $$;
