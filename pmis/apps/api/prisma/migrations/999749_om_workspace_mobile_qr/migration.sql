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
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.workspace',
        '{"version": 0, "enabled": false, "qr_checkin_required": true, "share_via_existing_share_links": true, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "share_max_days": 90, "mobile_delta_max": 500, "ask_can_execute": false, "ai": {"can_execute": false}}'::jsonb,
        'O&M workspace (999749): Portfolio/Delivery/O&M switcher and role routing, O&M dashboard inside the Dashboard engine, Site Hub mobile QR check-in, customer share links, lifecycle gates. Off by default; activation only from Settings. Ask can_execute is hard false and external accounts are blocked whatever is stored.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.workspace', 'om', 'object',
   '{"version": 0, "enabled": false, "qr_checkin_required": true, "share_via_existing_share_links": true, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "share_max_days": 90, "mobile_delta_max": 500, "ask_can_execute": false, "ai": {"can_execute": false}}'::jsonb,
   'admin_save_setting', '/settings/om-workspace',
   'O&M workspace (999749): switcher and role routing, O&M dashboard, Site Hub mobile QR, customer links, hypercare/DLP/retention defaults and lifecycle gates. Ask can_execute stays hard false and external accounts stay blocked; neither is configurable.',
   'om workspace (999749): key seeded and declared in the same carrier', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","qr_checkin_required","share_via_existing_share_links","hypercare_days","dlp_months","retention_percent","require_spare_at_pac","require_customer_site_for_fault","customer_links_enabled","share_max_days","mobile_delta_max","ask_can_execute","ai"]}'::jsonb,
   '{"control":"json","section":"om","label_en":"O&M workspace","label_ar":"مساحة التشغيل والصيانة","order":127}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/dashboard?workspace=om","en":"O&M dashboard inside the Dashboard engine","ar":"داشبورد التشغيل والصيانة داخل محرك الداشبورد"},{"surface":"web","route":"/sites?layout=hub&scope=om","en":"Site Hub O&M scope","ar":"نطاق التشغيل والصيانة في مركز المواقع"},{"surface":"api","route":"dashboard/om-workspace","en":"O&M workspace, lifecycle, check-in and escalation doors","ar":"أبواب مساحة ودورة حياة وتسجيل حضور وتصعيد التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.om_workspace_lifecycle (
  site_id           uuid PRIMARY KEY REFERENCES public.sites (id) ON DELETE CASCADE,
  region_id         integer NOT NULL,
  project_id        uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  discipline        text NOT NULL DEFAULT 'grid_power'
                    CHECK (discipline IN ('grid_power', 'optical_fiber')),
  stage             text NOT NULL DEFAULT 'IN_EXECUTION'
                    CHECK (stage IN ('IN_EXECUTION', 'READINESS', 'PAC', 'HYPERCARE_DLP',
                                     'FAULT', 'CUSTOMER_SITE', 'FAC', 'RETENTION')),
  spare_status      text CHECK (spare_status IS NULL OR spare_status IN ('available', 'reserved', 'missing')),
  spare_ref         text CHECK (spare_ref IS NULL OR char_length(btrim(spare_ref)) BETWEEN 1 AND 200),
  fault_ref         text CHECK (fault_ref IS NULL OR char_length(btrim(fault_ref)) BETWEEN 1 AND 200),
  customer_site_ref text CHECK (customer_site_ref IS NULL OR char_length(btrim(customer_site_ref)) BETWEEN 1 AND 200),
  sub_wo_ref        text CHECK (sub_wo_ref IS NULL OR char_length(btrim(sub_wo_ref)) BETWEEN 1 AND 200),
  evidence_ref      text CHECK (evidence_ref IS NULL OR char_length(btrim(evidence_ref)) BETWEEN 1 AND 500),
  retention_percent numeric(5,2) CHECK (retention_percent IS NULL OR (retention_percent > 0 AND retention_percent <= 100)),
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_workspace_lifecycle_stage_idx
  ON public.om_workspace_lifecycle (stage, region_id);
CREATE INDEX IF NOT EXISTS om_workspace_lifecycle_project_idx
  ON public.om_workspace_lifecycle (project_id) WHERE project_id IS NOT NULL;
COMMENT ON TABLE public.om_workspace_lifecycle IS
  '999749: one O&M lifecycle state per site, inside the Dashboard/Site Hub engines; definer doors only.';

CREATE TABLE IF NOT EXISTS public.om_workspace_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id     uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('transition', 'escalation', 'control_out',
                                            'control_in', 'checkin')),
  from_stage  text,
  to_stage    text,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id    uuid,
  reason      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_workspace_events_site_idx
  ON public.om_workspace_events (site_id, created_at DESC);
COMMENT ON TABLE public.om_workspace_events IS
  '999749: append-only O&M lifecycle/control/escalation events; definer doors only.';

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
  FOREACH t IN ARRAY ARRAY['om_workspace_lifecycle', 'om_workspace_events', 'om_field_checkins'] LOOP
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
GRANT SELECT, INSERT, UPDATE ON public.om_workspace_lifecycle TO pmis_definer;
GRANT SELECT, INSERT ON public.om_workspace_events TO pmis_definer;
GRANT SELECT, INSERT ON public.om_field_checkins TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.om_workspace_lifecycle TO pmis_reset_owner';
    EXECUTE 'GRANT SELECT, DELETE ON public.om_workspace_events TO pmis_reset_owner';
    EXECUTE 'GRANT SELECT, DELETE ON public.om_field_checkins TO pmis_reset_owner';
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
-- The setting, normalised. can_execute and the external block are hard:
-- whatever an admin stores, Ask never executes and never opens externally.
CREATE OR REPLACE FUNCTION public.om_workspace_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  om jsonb; dash jsonb; om_at timestamptz; dash_at timestamptz; en boolean;
  d jsonb := '{"version": 0, "enabled": false, "qr_checkin_required": true, "share_via_existing_share_links": true, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "share_max_days": 90, "mobile_delta_max": 500, "ask_can_execute": false, "ai": {"can_execute": false}}'::jsonb;
BEGIN
  -- One normalised config for the folded workspace (999744/999746/999749):
  -- om.workspace and dashboard.om_workspace are two doors on the same
  -- switch; the most recently saved row decides `enabled`, so enabling or
  -- disabling from either Settings screen takes effect. Ask can_execute
  -- and the external block are hard, whatever is stored.
  SELECT s.value, s.updated_at INTO om, om_at FROM public.settings s WHERE s.key = 'om.workspace';
  SELECT s.value, s.updated_at INTO dash, dash_at FROM public.settings s WHERE s.key = 'dashboard.om_workspace';
  IF om IS NULL OR jsonb_typeof(om) <> 'object' THEN om := '{}'::jsonb; END IF;
  IF dash IS NULL OR jsonb_typeof(dash) <> 'object' THEN dash := '{}'::jsonb; END IF;
  en := CASE
    WHEN dash_at IS NOT NULL AND (om_at IS NULL OR dash_at > om_at)
      THEN coalesce((dash ->> 'enabled')::boolean, false)
    ELSE coalesce((om ->> 'enabled')::boolean, false) END;
  RETURN (d || dash || om) || jsonb_build_object(
    'enabled', en,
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
            FROM public.om_workspace_lifecycle l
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
-- One lifecycle step at a time, with the stage gates. A FAULT step also
-- emits the corrective-work draft request through the Outbox (the existing
-- corrective_work_orders register stays the only work-order surface; this
-- door never approves anything).
CREATE OR REPLACE FUNCTION public.om_workspace_transition(
  p_site uuid, p_to text, p_payload jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_require_enabled();
  s record;
  cur public.om_workspace_lifecycle;
  payload jsonb := coalesce(p_payload, '{}'::jsonb);
  prev_stage text;
BEGIN
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'reason required' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT public.om_actor_can(p_site, 'edit') THEN
    RAISE EXCEPTION 'not allowed on this site' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id, region_id, project_id INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'site not found' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.om_workspace_lifecycle (site_id, region_id, project_id, discipline, updated_by)
  VALUES (p_site, s.region_id, s.project_id,
          CASE WHEN payload ->> 'discipline' = 'optical_fiber' THEN 'optical_fiber'
               ELSE 'grid_power' END,
          public.app_actor())
  ON CONFLICT (site_id) DO NOTHING;
  SELECT * INTO cur FROM public.om_workspace_lifecycle WHERE site_id = p_site FOR UPDATE;
  prev_stage := cur.stage;
  IF public.om_next_stage(cur.stage) IS DISTINCT FROM p_to THEN
    RAISE EXCEPTION 'illegal lifecycle step % -> %', cur.stage, p_to
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_to = 'PAC'
     AND coalesce((cfg ->> 'require_spare_at_pac')::boolean, true)
     AND coalesce(payload ->> 'spare_status', cur.spare_status) IS DISTINCT FROM 'available'
     AND coalesce(payload ->> 'spare_status', cur.spare_status) IS DISTINCT FROM 'reserved' THEN
    RAISE EXCEPTION 'PAC requires an available or reserved spare' USING ERRCODE = 'check_violation';
  END IF;
  IF p_to = 'FAULT' AND nullif(btrim(coalesce(payload ->> 'fault_ref', '')), '') IS NULL THEN
    RAISE EXCEPTION 'FAULT requires fault_ref' USING ERRCODE = 'check_violation';
  END IF;
  IF p_to = 'CUSTOMER_SITE'
     AND coalesce((cfg ->> 'require_customer_site_for_fault')::boolean, true)
     AND (nullif(btrim(coalesce(payload ->> 'customer_site_ref', '')), '') IS NULL
          OR nullif(btrim(coalesce(payload ->> 'sub_wo_ref', '')), '') IS NULL) THEN
    RAISE EXCEPTION 'CUSTOMER_SITE requires customer_site_ref and sub_wo_ref (Sub-WO)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_to = 'FAC' AND nullif(btrim(coalesce(payload ->> 'evidence_ref', '')), '') IS NULL THEN
    RAISE EXCEPTION 'FAC requires evidence_ref' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.om_workspace_lifecycle SET
    stage = p_to,
    spare_status = coalesce(payload ->> 'spare_status', spare_status),
    spare_ref = coalesce(nullif(btrim(payload ->> 'spare_ref'), ''), spare_ref),
    fault_ref = coalesce(nullif(btrim(payload ->> 'fault_ref'), ''), fault_ref),
    customer_site_ref = coalesce(nullif(btrim(payload ->> 'customer_site_ref'), ''), customer_site_ref),
    sub_wo_ref = coalesce(nullif(btrim(payload ->> 'sub_wo_ref'), ''), sub_wo_ref),
    evidence_ref = coalesce(nullif(btrim(payload ->> 'evidence_ref'), ''), evidence_ref),
    retention_percent = CASE WHEN p_to = 'RETENTION'
      THEN coalesce((payload ->> 'retention_percent')::numeric,
                    (cfg ->> 'retention_percent')::numeric, 5)
      ELSE retention_percent END,
    version = version + 1, updated_by = public.app_actor(), updated_at = now()
  WHERE site_id = p_site
  RETURNING * INTO cur;
  INSERT INTO public.om_workspace_events (site_id, kind, from_stage, to_stage, payload, actor_id, reason)
  VALUES (p_site, 'transition', prev_stage, p_to, payload - 'qr_token',
          public.app_actor(), btrim(p_reason));
  PERFORM public.log_audit_write('om_workspace_transition', 'site', p_site::text,
    jsonb_build_object('stage', p_to), to_jsonb(cur), btrim(p_reason));
  PERFORM public.om_emit('lifecycle_' || lower(p_to), p_site,
    jsonb_build_object('stage', p_to, 'project_id', cur.project_id,
                       'occurrence_key', cur.version::text));
  IF p_to = 'FAULT' THEN
    PERFORM public.om_emit('fault_corrective_draft', p_site,
      jsonb_build_object('fault_ref', cur.fault_ref, 'project_id', cur.project_id,
                         'register_key', 'corrective_work_orders',
                         'occurrence_key', cur.fault_ref));
  END IF;
  -- Folded union (#4478 into #4476): mirror the same state into the
  -- 999746 lifecycle table so both doors read one stage, never two.
  IF to_regclass('public.om_site_lifecycle') IS NOT NULL THEN
    INSERT INTO public.om_site_lifecycle AS l
      (site_id, region_id, project_id, stage, spare_status, spare_ref, fault_ref,
       customer_site_ref, sub_wo_ref, evidence_ref, retention_percent, version, updated_by)
    VALUES (cur.site_id, cur.region_id, cur.project_id, cur.stage, cur.spare_status,
            cur.spare_ref, cur.fault_ref, cur.customer_site_ref, cur.sub_wo_ref,
            cur.evidence_ref, cur.retention_percent, cur.version, public.app_actor())
    ON CONFLICT (site_id) DO UPDATE SET
      region_id = EXCLUDED.region_id, project_id = EXCLUDED.project_id,
      stage = EXCLUDED.stage, spare_status = EXCLUDED.spare_status,
      spare_ref = EXCLUDED.spare_ref, fault_ref = EXCLUDED.fault_ref,
      customer_site_ref = EXCLUDED.customer_site_ref, sub_wo_ref = EXCLUDED.sub_wo_ref,
      evidence_ref = EXCLUDED.evidence_ref, retention_percent = EXCLUDED.retention_percent,
      version = EXCLUDED.version, updated_by = EXCLUDED.updated_by, updated_at = now();
    INSERT INTO public.om_site_lifecycle_events (site_id, from_stage, to_stage, payload, actor_id, reason)
    VALUES (p_site, prev_stage, p_to, payload - 'qr_token', public.app_actor(), btrim(p_reason));
  END IF;
  RETURN to_jsonb(cur);
END $$;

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
  INSERT INTO public.om_workspace_events (site_id, kind, payload, actor_id, reason)
  VALUES (p_site, CASE WHEN p_direction = 'out' THEN 'escalation' ELSE 'control_in' END,
          payload || jsonb_build_object('committee_id', p_committee, 'direction', p_direction),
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
  INSERT INTO public.om_workspace_events (site_id, kind, payload, actor_id, reason)
  VALUES (p_site, 'checkin',
          jsonb_build_object('checkin_id', row.id, 'source', row.source, 'work_ref', row.work_ref),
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
    'om_workspace_json()', 'om_workspace_transition(uuid, text, jsonb, text)',
    'om_workspace_escalate(uuid, text, uuid, jsonb, text)',
    'om_field_checkin(uuid, text, numeric, numeric, text, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app, pmis_app', f);
    END IF;
  END LOOP;
END $$;
