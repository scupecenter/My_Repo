-- 999746_om_workspace_lifecycle (O&M workspace, owner order 2026-12-26):
-- Portfolio / Delivery / O&M are three perspectives over the existing
-- engines only: the Dashboard engine (this read), Site Hub (scope=om, QR),
-- the registers (readiness_handover, acceptance_tests, warranty_dlp,
-- issues, corrective_work_orders), dashboard share links + the customer
-- portal, Ask (can_execute=false hard, external accounts blocked) and
-- Settings (dashboard.om_workspace in the one settings registry).
-- No parallel surface, register, dashboard or permission is created.
-- The one new state is the site lifecycle itself, attached to the site:
-- IN_EXECUTION -> READINESS -> PAC (+spare) -> HYPERCARE_DLP -> FAULT ->
-- CUSTOMER_SITE (+SubWO) -> FAC -> RETENTION, one step at a time, with an
-- append-only event row and an audit row per transition. A FAULT also
-- opens one entry draft in the existing corrective_work_orders register
-- (deduped by site + fault reference); it never approves anything.
-- Mirror: db/sql/999746_om_workspace_lifecycle.sql (kept byte-identical).
-- Renumbered 999990 -> 999746 on folding into #4476 (999990 is #4464,
-- one number one owner; 999746 verified free in the reservation registry,
-- on main and in open-PR titles/branches 2026-12-26). Off by default in
-- the union, like 999744/999749; activation only from Settings. It sorts after the settings registry (9639) and QR labels
-- (999685), so every object it reads already exists on a fresh database.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('dashboard.om_workspace',
        '{"enabled": false, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "ask_can_execute": false}'::jsonb,
        'O&M workspace (999746): Portfolio/Delivery/O&M switcher, O&M dashboard inside the Dashboard engine, Site Hub QR, customer links, lifecycle gates. Ask can_execute is hard false and external accounts are blocked whatever is stored. Changed only through the one settings engine door.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('dashboard.om_workspace', 'screens', 'object',
   '{"enabled": false, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "ask_can_execute": false}'::jsonb,
   'admin_save_setting', '/admin/settings/screens/om-workspace',
   'O&M workspace (999746): switcher and role routing, O&M dashboard, Site Hub mobile QR, customer links, hypercare/DLP/retention defaults and lifecycle gates. Ask can_execute stays hard false and external accounts stay blocked; neither is configurable.',
   'om workspace (999746): key seeded and declared in the same carrier', now(), ARRAY['global'],
   '{"required_keys":["enabled","hypercare_days","dlp_months","retention_percent","require_spare_at_pac","require_customer_site_for_fault","customer_links_enabled","ask_can_execute"]}'::jsonb,
   '{"control":"json","section":"screens/om-workspace","label_en":"O&M workspace","label_ar":"مساحة التشغيل والصيانة","order":119}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/om-workspace","en":"O&M workspace settings screen","ar":"شاشة إعدادات مساحة التشغيل والصيانة"},{"surface":"web","route":"/dashboard?workspace=om","en":"O&M dashboard inside the Dashboard engine","ar":"داشبورد التشغيل والصيانة داخل محرك الداشبورد"},{"surface":"api","route":"dashboard/om-workspace","en":"O&M workspace and lifecycle doors","ar":"أبواب مساحة ودورة حياة التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.om_site_lifecycle (
  site_id           uuid PRIMARY KEY REFERENCES public.sites (id) ON DELETE CASCADE,
  region_id         integer NOT NULL,
  project_id        uuid REFERENCES public.projects (id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS om_site_lifecycle_stage_idx ON public.om_site_lifecycle (stage, region_id);
CREATE INDEX IF NOT EXISTS om_site_lifecycle_project_idx ON public.om_site_lifecycle (project_id) WHERE project_id IS NOT NULL;
COMMENT ON TABLE public.om_site_lifecycle IS '999746: one O&M lifecycle state per site, inside the Dashboard/Site Hub engines; definer doors only.';

CREATE TABLE IF NOT EXISTS public.om_site_lifecycle_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id     uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  from_stage  text,
  to_stage    text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id    uuid,
  reason      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_site_lifecycle_events_site_idx
  ON public.om_site_lifecycle_events (site_id, created_at DESC);
COMMENT ON TABLE public.om_site_lifecycle_events IS '999746: append-only O&M lifecycle transitions; definer doors only.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_site_lifecycle', 'om_site_lifecycle_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON public.om_site_lifecycle TO pmis_definer;
GRANT SELECT, INSERT ON public.om_site_lifecycle_events TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.om_site_lifecycle TO pmis_reset_owner';
    EXECUTE 'GRANT SELECT, DELETE ON public.om_site_lifecycle_events TO pmis_reset_owner';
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

-- An external account: the GUEST role, or an active external guest channel.
CREATE OR REPLACE FUNCTION public.om_actor_is_external(p_actor uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_actor IS NULL THEN RETURN true; END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_role_assignments a JOIN public.roles r ON r.id = a.role_id
     WHERE a.user_id = p_actor AND r.code = 'GUEST'
       AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
  ) THEN RETURN true; END IF;
  IF to_regprocedure('public.msg_external_guest_active(uuid)') IS NOT NULL THEN
    RETURN coalesce(public.msg_external_guest_active(p_actor), false);
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.om_stage_index(p_stage text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE p_stage
    WHEN 'IN_EXECUTION' THEN 0 WHEN 'READINESS' THEN 1 WHEN 'PAC' THEN 2
    WHEN 'HYPERCARE_DLP' THEN 3 WHEN 'FAULT' THEN 4 WHEN 'CUSTOMER_SITE' THEN 5
    WHEN 'FAC' THEN 6 WHEN 'RETENTION' THEN 7 END
$$;

-- May the actor move this site to p_to? The owning register module of the
-- stage decides, in the site region; external accounts never write.
CREATE OR REPLACE FUNCTION public.om_actor_can_transition(p_site public.sites, p_to text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE mods text[]; m text; regs integer[];
BEGIN
  IF public.app_actor() IS NULL OR public.om_actor_is_external(public.app_actor()) THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  mods := CASE
    WHEN p_to IN ('IN_EXECUTION') THEN ARRAY['sites']
    WHEN p_to IN ('READINESS') THEN ARRAY['readiness', 'sites']
    WHEN p_to IN ('PAC', 'FAC') THEN ARRAY['acceptance_tests', 'readiness']
    ELSE ARRAY['warranty_dlp', 'corrective_work_orders'] END;
  FOREACH m IN ARRAY mods LOOP
    regs := public.wf_actor_regions(m, 'edit'::"PermissionAction");
    IF regs IS NULL OR p_site.region_id = ANY (regs) THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;

-- ---------------------------------------------------------------- read door
-- The O&M dashboard inside the Dashboard engine: workspace options by role
-- and permission, live stage/register counts in the caller's dashboard
-- regions, the sites with their lifecycle state, customer links, and the
-- hard Ask posture. p_regions NULL = every region (the service resolved
-- dashboard.view regions before calling; [] never reaches here).
CREATE OR REPLACE FUNCTION public.om_workspace_json(p_regions integer[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  cfg jsonb := public.om_workspace_cfg();
  external boolean := public.om_actor_is_external(a);
  tabs text[] := coalesce(public.app_dashboard_tabs(a), ARRAY['cw', 'pmo', 'te']);
  teams text[];
  role_codes text[];
  primary_role text;
  can_portfolio boolean;
  can_delivery boolean;
  can_om boolean;
  default_ws text;
  stages jsonb;
  registers jsonb;
  site_rows jsonb;
BEGIN
  IF a IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(array_agg(DISTINCT a2.team::text), '{}'),
         coalesce(array_agg(DISTINCT upper(r.code)), '{}')
    INTO teams, role_codes
    FROM public.user_role_assignments a2 JOIN public.roles r ON r.id = a2.role_id
   WHERE a2.user_id = a AND a2.valid_from <= now() AND (a2.valid_to IS NULL OR a2.valid_to > now());
  SELECT upper(r.code) INTO primary_role
    FROM public.user_role_assignments a2 JOIN public.roles r ON r.id = a2.role_id
   WHERE a2.user_id = a AND a2.is_primary
     AND a2.valid_from <= now() AND (a2.valid_to IS NULL OR a2.valid_to > now())
   LIMIT 1;

  can_portfolio := NOT external AND (public.app_actor_is_system_admin()
    OR (public.app_has_permission(a, 'dashboard', 'view'::"PermissionAction") AND 'pmo' = ANY (tabs))
    OR cardinality(public.pmo_member_project_ids(a)) > 0);
  can_delivery := NOT external AND (public.app_actor_is_system_admin()
    OR (public.app_has_permission(a, 'sites', 'view'::"PermissionAction")
        AND (tabs && ARRAY['cw', 'te'] OR teams && ARRAY['cw', 'te', 'both'])));
  can_om := NOT external AND (cfg ->> 'enabled')::boolean AND (public.app_actor_is_system_admin()
    OR public.app_has_permission(a, 'warranty_dlp', 'view'::"PermissionAction")
    OR public.app_has_permission(a, 'corrective_work_orders', 'view'::"PermissionAction")
    OR public.app_has_permission(a, 'readiness', 'view'::"PermissionAction")
    OR EXISTS (SELECT 1 FROM unnest(role_codes) c
                WHERE c LIKE '%OM%' OR c LIKE '%OPERATION%' OR c LIKE '%MAINTENANCE%'));

  default_ws := CASE
    WHEN external THEN 'portfolio'
    WHEN primary_role LIKE '%OM%' OR primary_role LIKE '%OPERATION%' OR primary_role LIKE '%MAINTENANCE%'
      THEN CASE WHEN can_om THEN 'om' ELSE 'portfolio' END
    WHEN can_om AND NOT can_portfolio AND NOT can_delivery THEN 'om'
    WHEN can_delivery AND NOT can_portfolio THEN 'delivery'
    ELSE 'portfolio' END;

  SELECT coalesce(jsonb_object_agg(st.stage, st.n), '{}'::jsonb) INTO stages
    FROM (
      SELECT s.stage, count(*)::int AS n
        FROM public.om_site_lifecycle s
       WHERE p_regions IS NULL OR s.region_id = ANY (p_regions)
       GROUP BY s.stage
    ) st;

  SELECT jsonb_build_object(
    'readiness_handover', count(*) FILTER (WHERE r.register_key = 'readiness_handover'),
    'acceptance_tests', count(*) FILTER (WHERE r.register_key = 'acceptance_tests'),
    'warranty_dlp', count(*) FILTER (WHERE r.register_key = 'warranty_dlp'),
    'issues', count(*) FILTER (WHERE r.register_key = 'issues'),
    'corrective_work_orders', count(*) FILTER (WHERE r.register_key = 'corrective_work_orders'))
    INTO registers
    FROM public.register_records r
   WHERE r.is_current AND r.state = 'approved'
     AND r.register_key IN ('readiness_handover', 'acceptance_tests', 'warranty_dlp', 'issues', 'corrective_work_orders')
     AND (p_regions IS NULL OR r.region_id = ANY (p_regions));

  SELECT coalesce(jsonb_agg(row ORDER BY row ->> 'site_code'), '[]'::jsonb) INTO site_rows
    FROM (
      SELECT jsonb_build_object(
        'site_id', s.id, 'site_code', s.site_code, 'name', s.name, 'name_ar', s.name_ar,
        'region_id', s.region_id, 'project_id', s.project_id,
        'stage', coalesce(l.stage, 'IN_EXECUTION'),
        'spare_status', l.spare_status, 'spare_ref', l.spare_ref,
        'fault_ref', l.fault_ref, 'customer_site_ref', l.customer_site_ref,
        'sub_wo_ref', l.sub_wo_ref, 'evidence_ref', l.evidence_ref,
        'retention_percent', l.retention_percent,
        'version', coalesce(l.version, 0), 'updated_at', l.updated_at,
        'site_path', '/sites/' || s.id::text || '?workspace=om&view=OM',
        'hub_path', '/sites?layout=hub&scope=om') AS row
        FROM public.sites s
        LEFT JOIN public.om_site_lifecycle l ON l.site_id = s.id
       WHERE s.is_active AND (p_regions IS NULL OR s.region_id = ANY (p_regions))
       ORDER BY l.updated_at DESC NULLS LAST, s.site_code
       LIMIT 100
    ) x;

  RETURN jsonb_build_object(
    'enabled', (cfg ->> 'enabled')::boolean,
    'settings', cfg,
    'external', external,
    'workspaces', jsonb_build_array(
      jsonb_build_object('key', 'portfolio', 'allowed', can_portfolio, 'path', '/portfolio'),
      jsonb_build_object('key', 'delivery', 'allowed', can_delivery, 'path', '/sites?layout=hub'),
      jsonb_build_object('key', 'om', 'allowed', can_om, 'path', '/dashboard?workspace=om')),
    'default_workspace', default_ws,
    'dashboard', jsonb_build_object(
      'stages', stages,
      'registers', registers,
      'sites', site_rows,
      'hypercare_days', (cfg ->> 'hypercare_days')::int,
      'dlp_months', (cfg ->> 'dlp_months')::int),
    'customer_links', CASE
      WHEN NOT (cfg ->> 'customer_links_enabled')::boolean THEN '[]'::jsonb
      WHEN external THEN jsonb_build_array(jsonb_build_object('kind', 'portal', 'path', '/portal'))
      ELSE jsonb_build_array(
        jsonb_build_object('kind', 'portal', 'path', '/portal'),
        jsonb_build_object('kind', 'dashboard_share', 'path', '/dashboard?workspace=om'),
        jsonb_build_object('kind', 'site_hub', 'path', '/sites?layout=hub&scope=om'))
      END,
    'ask', jsonb_build_object('can_execute', false, 'external_blocked', true,
                              'visible', NOT external),
    'settings_visibility', jsonb_build_object(
      'visible', NOT external AND (public.app_actor_is_system_admin()
        OR public.app_has_permission(a, 'admin.settings', 'view'::"PermissionAction")),
      'path', '/admin/settings/screens/om-workspace'));
END $$;

-- ---------------------------------------------------------------- write door
-- One lifecycle step. Sequential only; PAC needs the spare, FAULT needs a
-- fault reference and opens one corrective_work_orders entry draft,
-- CUSTOMER_SITE needs the customer site and the SubWO reference, FAC needs
-- acceptance evidence, RETENTION carries the retention percent.
CREATE OR REPLACE FUNCTION public.om_lifecycle_transition(
  p_site uuid, p_to text, p_payload jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_workspace_cfg();
  site public.sites%ROWTYPE;
  cur public.om_site_lifecycle%ROWTYPE;
  from_stage text;
  payload jsonb := coalesce(p_payload, '{}'::jsonb);
  wo_id uuid;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The O&M workspace is switched off in Settings.'));
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'errors', public.reg_err_item('/reason', 'required', 'A reason of at least 3 characters.')));
  END IF;
  IF public.om_stage_index(p_to) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'errors', public.reg_err_item('/to_stage', 'invalid', 'Unknown O&M stage.')));
  END IF;
  SELECT * INTO site FROM public.sites WHERE id = p_site;
  IF site.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_actor_can_transition(site, p_to) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'You may not move this site in the O&M lifecycle.'));
  END IF;

  SELECT * INTO cur FROM public.om_site_lifecycle WHERE site_id = p_site FOR UPDATE;
  from_stage := cur.stage;
  IF from_stage IS NULL THEN
    IF p_to <> 'IN_EXECUTION' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object(
        'detail', 'The O&M lifecycle starts at IN_EXECUTION.'));
    END IF;
  ELSIF public.om_stage_index(p_to) <> public.om_stage_index(from_stage) + 1 THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'The O&M lifecycle moves one step at a time: ' || from_stage || ' cannot go to ' || p_to || '.'));
  END IF;

  IF p_to = 'PAC' AND (cfg ->> 'require_spare_at_pac')::boolean
     AND (coalesce(payload ->> 'spare_status', '') <> 'available'
          OR btrim(coalesce(payload ->> 'spare_ref', '')) = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'errors', public.reg_err_item('/spare_ref', 'required', 'PAC needs an available spare reference.')));
  END IF;
  IF p_to = 'FAULT' AND btrim(coalesce(payload ->> 'fault_ref', '')) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'errors', public.reg_err_item('/fault_ref', 'required', 'A fault reference is required.')));
  END IF;
  IF p_to = 'CUSTOMER_SITE' AND (cfg ->> 'require_customer_site_for_fault')::boolean
     AND (btrim(coalesce(payload ->> 'customer_site_ref', '')) = ''
          OR btrim(coalesce(payload ->> 'sub_wo_ref', '')) = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'errors', public.reg_err_item('/customer_site_ref', 'required',
        'CUSTOMER_SITE needs the customer site and the SubWO reference.')));
  END IF;
  IF p_to = 'FAC' AND btrim(coalesce(payload ->> 'evidence_ref', '')) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'errors', public.reg_err_item('/evidence_ref', 'required', 'FAC needs acceptance evidence.')));
  END IF;
  IF p_to = 'RETENTION' AND payload ? 'retention_percent'
     AND (jsonb_typeof(payload -> 'retention_percent') <> 'number'
          OR (payload ->> 'retention_percent')::numeric <= 0
          OR (payload ->> 'retention_percent')::numeric > 100) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'errors', public.reg_err_item('/retention_percent', 'invalid', 'Retention percent must be in (0, 100].')));
  END IF;

  INSERT INTO public.om_site_lifecycle AS l
    (site_id, region_id, project_id, stage, spare_status, spare_ref, fault_ref,
     customer_site_ref, sub_wo_ref, evidence_ref, retention_percent, updated_by)
  VALUES (site.id, site.region_id, site.project_id, p_to,
          nullif(payload ->> 'spare_status', ''), nullif(btrim(payload ->> 'spare_ref'), ''),
          nullif(btrim(payload ->> 'fault_ref'), ''),
          nullif(btrim(payload ->> 'customer_site_ref'), ''),
          nullif(btrim(payload ->> 'sub_wo_ref'), ''),
          nullif(btrim(payload ->> 'evidence_ref'), ''),
          CASE WHEN p_to = 'RETENTION'
               THEN coalesce((payload ->> 'retention_percent')::numeric,
                             (cfg ->> 'retention_percent')::numeric) END,
          public.app_actor())
  ON CONFLICT (site_id) DO UPDATE SET
    region_id = EXCLUDED.region_id,
    project_id = EXCLUDED.project_id,
    stage = EXCLUDED.stage,
    spare_status = coalesce(EXCLUDED.spare_status, l.spare_status),
    spare_ref = coalesce(EXCLUDED.spare_ref, l.spare_ref),
    fault_ref = coalesce(EXCLUDED.fault_ref, l.fault_ref),
    customer_site_ref = coalesce(EXCLUDED.customer_site_ref, l.customer_site_ref),
    sub_wo_ref = coalesce(EXCLUDED.sub_wo_ref, l.sub_wo_ref),
    evidence_ref = coalesce(EXCLUDED.evidence_ref, l.evidence_ref),
    retention_percent = coalesce(EXCLUDED.retention_percent, l.retention_percent),
    version = l.version + 1,
    updated_by = public.app_actor(),
    updated_at = now()
  RETURNING * INTO cur;

  INSERT INTO public.om_site_lifecycle_events (site_id, from_stage, to_stage, payload, actor_id, reason)
  VALUES (site.id, from_stage, p_to, payload, public.app_actor(), btrim(p_reason));

  -- The fault opens ONE entry draft in the existing Field Work Orders
  -- register (deduped by site + fault reference); a human completes and
  -- approves it there. Nothing is approved by this door.
  IF p_to = 'FAULT' AND NOT EXISTS (
    SELECT 1 FROM public.register_records c
     WHERE c.register_key = 'corrective_work_orders' AND c.site_id = site.id
       AND c.data ->> 'source_register' = 'om_lifecycle'
       AND c.data ->> 'fault_ref' = btrim(payload ->> 'fault_ref')
       AND c.state <> 'voided') THEN
    INSERT INTO public.register_records
      (entity_id, register_key, site_id, region_id, is_global, is_current, state, created_by, data, source)
    VALUES (gen_random_uuid(), 'corrective_work_orders', site.id, site.region_id, false, true, 'entry',
            public.app_actor(),
            jsonb_build_object(
              'wo_no', 'OM-' || site.site_code || '-' || left(btrim(payload ->> 'fault_ref'), 40),
              'title', 'O&M fault ' || btrim(payload ->> 'fault_ref') || ' at ' || site.site_code,
              'source', 'Defect', 'priority', 'Medium', 'status', 'Reported',
              'reported_date', to_char(current_date, 'YYYY-MM-DD'),
              'source_register', 'om_lifecycle',
              'source_entity_id', site.id::text,
              'fault_ref', btrim(payload ->> 'fault_ref')),
            'automation')
    RETURNING id INTO wo_id;
  END IF;

  -- Folded union (#4478 into #4476): mirror the same state into the
  -- 999749 lifecycle table so both doors read one stage, never two.
  INSERT INTO public.om_workspace_lifecycle AS l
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
  INSERT INTO public.om_workspace_events (site_id, kind, from_stage, to_stage, payload, actor_id, reason)
  VALUES (site.id, 'transition', from_stage, p_to, payload, public.app_actor(), btrim(p_reason));

  PERFORM public.log_audit_write('om_lifecycle_transition', 'site', site.id::text,
    jsonb_build_object('stage', from_stage),
    jsonb_build_object('stage', p_to, 'version', cur.version, 'work_order_record_id', wo_id),
    btrim(p_reason));

  RETURN jsonb_build_object(
    'site_id', site.id, 'site_code', site.site_code,
    'from_stage', from_stage, 'stage', cur.stage, 'version', cur.version,
    'spare_status', cur.spare_status, 'spare_ref', cur.spare_ref,
    'fault_ref', cur.fault_ref, 'customer_site_ref', cur.customer_site_ref,
    'sub_wo_ref', cur.sub_wo_ref, 'evidence_ref', cur.evidence_ref,
    'retention_percent', cur.retention_percent,
    'work_order_record_id', wo_id,
    'ask', jsonb_build_object('can_execute', false, 'external_blocked', true));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_workspace_cfg()', 'om_actor_is_external(uuid)', 'om_stage_index(text)',
    'om_actor_can_transition(public.sites,text)', 'om_workspace_json(integer[])',
    'om_lifecycle_transition(uuid,text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  -- The two doors the API calls; helpers stay definer-only.
  FOREACH f IN ARRAY ARRAY['om_workspace_json(integer[])',
                           'om_lifecycle_transition(uuid,text,jsonb,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app, pmis_app', f);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Customer links ride the existing dashboard share links: the envelope may
-- now carry the workspace perspective (portfolio/delivery/om). Opening a
-- link still needs a session and the opener's own role/regions decide.
CREATE OR REPLACE FUNCTION public.dashboard_share_params_ok(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT p IS NOT NULL AND jsonb_typeof(p) = 'object'
     AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN
           ('ref_date','region_id','cluster_code','scenario','stream','view','exclude_overrides','workspace'))
     AND (p ->> 'ref_date' IS NULL OR p ->> 'ref_date' ~ '^\d{4}-\d{2}-\d{2}$')
     AND (p ->> 'region_id' IS NULL OR p ->> 'region_id' ~ '^[1-7]$')
     AND (p ->> 'cluster_code' IS NULL OR char_length(p ->> 'cluster_code') BETWEEN 1 AND 40)
     AND (p ->> 'scenario' IS NULL OR p ->> 'scenario' = ANY (ARRAY['new_build','expansion','hot_swap','cold_swap','relocation']))
     AND (p ->> 'stream' IS NULL OR p ->> 'stream' ~ '^[A-Z][A-Z0-9_]{1,30}$')
     AND (p ->> 'view' IS NULL OR char_length(p ->> 'view') BETWEEN 1 AND 40)
     AND (p ->> 'exclude_overrides' IS NULL OR p ->> 'exclude_overrides' = ANY (ARRAY['true','false','1','0']))
     AND (p ->> 'workspace' IS NULL OR p ->> 'workspace' = ANY (ARRAY['portfolio','delivery','om']))
$$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('om_workspace_lifecycle_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999746,
          'note', 'O&M workspace over the existing Dashboard, Site Hub, registers, share links, Ask and Settings engines; no parallel surface.'),
        'O&M workspace: switcher, dashboard, Site Hub QR, customer links, Ask can_execute=false external-blocked, settings by permission, lifecycle E2E.');
