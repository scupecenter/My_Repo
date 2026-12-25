-- 999741_om_operations_dispatch (O&M PR5 of 8): operations fault running
-- (PM/CM/EM), dispatch and SLA, on the existing engines only. OFF by default.
-- Mirror: db/sql/999741_om_operations_dispatch.sql (kept byte-identical).
--
-- DEPENDENCY, stated plainly: the O&M core carriers PR1-PR4 are not on main
-- (verified live 2026-12-26, main ab8e521fad8e). This carrier therefore builds
-- only on contracts that already exist on main -- projects/project_members
-- (9643/9432), sites, the contractors register, settings + settings_registry
-- (9639), the one Outbox intake automation_emit_event (4297/4298), audit via
-- log_audit_write, and QR labels (999685). It creates no parallel register,
-- queue, notification or report engine. When PR1-PR4 land, om_faults links to
-- their asset/plan rows additively; nothing here needs to be rebuilt.
--
-- INVARIANTS: on-premise only; every row carries project_id (NOT NULL) and,
-- when a contractor is engaged, contractor_record_id (the contractors register
-- entity); ENABLE + FORCE row-level security with definer-only doors and a
-- restrictive project-membership policy for the application roles; no
-- tenant_id and no SaaS/multi-tenant column anywhere; no trigger is dropped;
-- no baseline or guard is weakened; AI can_execute is hard-false (CHECK);
-- domains are Site Hub, Grid Power and Optical Fiber.
--
-- PLATFORM SCOPE, generalised: om_platform_scope registers every platform
-- service that must honour the same FORCE RLS + custody scope + project scope
-- (notifications, reports, exports, rules, automation, search, audit,
-- documents, integrations, AI, Ask, Connect, Report Center) and
-- om_scope_check(service, project, contractor) is the one door every O&M
-- surface calls before reading or writing, so a service cannot widen scope.
-- Custody scope: a fault engaged to a contractor must name that contractor
-- and its custody holder; the check fails closed when either is missing.
--
-- SLA: response/restore targets per kind come from the om.operations setting
-- (Settings, System Admin, reason, step-up, If-Match, audited); due times are
-- stamped at report time and breach is derived, never hand-written.
-- Dispatch emits through the one existing Outbox (source om_operations);
-- while the orchestration switches are off nothing is queued and the audit
-- row + fault event remain the record. Additive and safe to repeat.
-- 999741 verified free on main ab8e521fad8e, in migration-reservations.md and
-- in open-PR titles 2026-12-26; sorts after 9639 and before the 9997 policy
-- sweep and the 9998 definer patch in lexicographic order.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.operations',
        '{"version": 0, "enabled": false, "sla_hours": {"PM": {"response": 24, "restore": 72}, "CM": {"response": 8, "restore": 48}, "EM": {"response": 1, "restore": 8}}, "dispatch": {"auto_assign": false, "require_custody_scope": true}, "ai": {"can_execute": false}}'::jsonb,
        'O&M operations (999741): switch (off by default), PM/CM/EM SLA hours, dispatch and custody-scope switches. AI can_execute stays false. Changed only through admin_save_om_operations.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_operations' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_operations BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.operations') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_operations_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_operations_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.operations' OR NEW.key = 'om.operations') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_operations_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_operations_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.operations') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.operations', 'data', 'object',
   '{"version": 0, "enabled": false, "sla_hours": {"PM": {"response": 24, "restore": 72}, "CM": {"response": 8, "restore": 48}, "EM": {"response": 1, "restore": 8}}, "dispatch": {"auto_assign": false, "require_custody_scope": true}, "ai": {"can_execute": false}}'::jsonb,
   'admin_save_om_operations', '/admin/settings/operations/om',
   'O&M operations (999741): switch (off by default), PM/CM/EM SLA hours, dispatch and custody scope; AI can_execute hard false.',
   'om operations (999741): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","sla_hours","dispatch","ai"]}'::jsonb,
   '{"control":"json","section":"operations/om","label_en":"O&M operations","label_ar":"تشغيل الصيانة","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/operations/om","en":"O&M operations settings screen","ar":"شاشة إعدادات تشغيل الصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.om_platform_scope (
  service_key            text PRIMARY KEY CHECK (service_key IN
    ('notifications','reports','exports','rules','automation','search','audit',
     'documents','integrations','ai','ask','connect','report_center','om_operations')),
  force_rls_required     boolean NOT NULL DEFAULT true CHECK (force_rls_required),
  custody_scope_required boolean NOT NULL DEFAULT true CHECK (custody_scope_required),
  project_scope_required boolean NOT NULL DEFAULT true CHECK (project_scope_required),
  ai_can_execute         boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.om_platform_scope IS '999741: every platform service honours FORCE RLS + custody scope + project scope; AI can_execute hard false.';

INSERT INTO public.om_platform_scope (service_key) VALUES
  ('notifications'),('reports'),('exports'),('rules'),('automation'),('search'),
  ('audit'),('documents'),('integrations'),('ai'),('ask'),('connect'),
  ('report_center'),('om_operations')
ON CONFLICT (service_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.om_faults (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  site_id              uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  contractor_record_id uuid,
  custody_holder_id    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  kind                 text NOT NULL CHECK (kind IN ('PM','CM','EM')),
  domain               text NOT NULL CHECK (domain IN ('site_hub','grid_power','optical_fiber','other')),
  severity             text NOT NULL DEFAULT 'major' CHECK (severity IN ('critical','major','minor')),
  status               text NOT NULL DEFAULT 'reported' CHECK (status IN
    ('reported','assigned','dispatched','in_progress','restored','closed','cancelled')),
  title                text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description          text CHECK (description IS NULL OR char_length(description) <= 4000),
  asset_ref            text CHECK (asset_ref IS NULL OR char_length(btrim(asset_ref)) BETWEEN 1 AND 200),
  reported_at          timestamptz NOT NULL DEFAULT now(),
  assigned_to          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  assigned_at          timestamptz,
  dispatched_at        timestamptz,
  restored_at          timestamptz,
  closed_at            timestamptz,
  sla_response_due     timestamptz NOT NULL,
  sla_restore_due      timestamptz NOT NULL,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (sla_restore_due >= sla_response_due),
  CHECK (restored_at IS NULL OR restored_at >= reported_at),
  CHECK (closed_at IS NULL OR restored_at IS NOT NULL OR status = 'cancelled'),
  CHECK (status <> 'dispatched' OR (contractor_record_id IS NOT NULL AND custody_holder_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS om_faults_project_idx ON public.om_faults (project_id, status, reported_at DESC);
CREATE INDEX IF NOT EXISTS om_faults_site_idx ON public.om_faults (site_id) WHERE site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS om_faults_contractor_idx ON public.om_faults (contractor_record_id) WHERE contractor_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS om_faults_open_sla_idx ON public.om_faults (sla_restore_due)
  WHERE status IN ('reported','assigned','dispatched','in_progress');
COMMENT ON TABLE public.om_faults IS '999741: O&M PM/CM/EM faults, project-scoped, contractor + custody scope, SLA stamped at report; definer doors only.';

CREATE TABLE IF NOT EXISTS public.om_fault_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fault_id   uuid NOT NULL REFERENCES public.om_faults (id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  event      text NOT NULL CHECK (event IN
    ('reported','assigned','dispatched','started','restored','closed','cancelled','sla_breached','note')),
  actor_id   uuid,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_fault_events_fault_idx ON public.om_fault_events (fault_id, created_at);
CREATE INDEX IF NOT EXISTS om_fault_events_project_idx ON public.om_fault_events (project_id, created_at DESC);
COMMENT ON TABLE public.om_fault_events IS '999741: append-only O&M fault history; immutable by guard trigger.';

-- Append-only guard: history is never rewritten or deleted.
CREATE OR REPLACE FUNCTION public.om_fault_events_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'om_fault_events is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_fault_events_immutable'
                   AND tgrelid = 'public.om_fault_events'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER om_fault_events_immutable BEFORE UPDATE OR DELETE ON public.om_fault_events
      FOR EACH ROW EXECUTE FUNCTION public.om_fault_events_guard();
  END IF;
END $$;

-- FORCE RLS, definer-only doors, restrictive project policy for app roles.
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_platform_scope','om_faults','om_fault_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM %I', t, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
  -- Restrictive project-membership policy on the two project-carrying tables:
  -- it can only narrow, never widen, whatever grant a future carrier adds.
  FOREACH t IN ARRAY ARRAY['om_faults','om_fault_events'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'om_project_scope') THEN
      EXECUTE format('CREATE POLICY om_project_scope ON public.%I AS RESTRICTIVE TO sham_app, pmis_app USING (public.app_project_visible(project_id)) WITH CHECK (public.app_project_visible(project_id))', t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.om_operations_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'om.operations'),
    '{"version":0,"enabled":false,"sla_hours":{"PM":{"response":24,"restore":72},"CM":{"response":8,"restore":48},"EM":{"response":1,"restore":8}},"dispatch":{"auto_assign":false,"require_custody_scope":true},"ai":{"can_execute":false}}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.om_require_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN a;
END $$;

CREATE OR REPLACE FUNCTION public.om_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_operations_cfg();
BEGIN
  PERFORM public.om_require_actor();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M operations are switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

-- The one generalised scope door: service registered, project visible to the
-- actor (membership / System Admin / job context, 9432), and custody scope
-- complete when a contractor is engaged. Fails closed on every gap.
CREATE OR REPLACE FUNCTION public.om_scope_check(p_service text, p_project uuid, p_contractor uuid, p_custody_holder uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.om_platform_scope%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.om_platform_scope WHERE service_key = p_service;
  IF NOT FOUND THEN RETURN false; END IF;
  IF s.ai_can_execute THEN RETURN false; END IF;
  IF s.project_scope_required AND (p_project IS NULL OR NOT public.app_project_visible(p_project)) THEN
    RETURN false;
  END IF;
  IF s.custody_scope_required AND p_contractor IS NOT NULL THEN
    IF p_custody_holder IS NULL THEN RETURN false; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_records r
                    WHERE r.register_key = 'contractors' AND r.entity_id = p_contractor
                      AND r.is_current AND r.state <> 'voided') THEN
      RETURN false;
    END IF;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.om_emit(p_event text, p_fault public.om_faults, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := jsonb_build_object(
    'event_name', 'om.' || p_event, 'record_id', p_fault.id::text, 'fault_id', p_fault.id::text,
    'project_id', p_fault.project_id, 'site_id', p_fault.site_id, 'kind', p_fault.kind,
    'domain', p_fault.domain, 'status', p_fault.status,
    'contractor_record_id', p_fault.contractor_record_id, 'version', p_fault.version)
    || coalesce(p_extra, '{}'::jsonb);
  dedupe text := 'om:' || p_event || ':' || p_fault.id::text || ':' || p_fault.version::text;
  prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_operations', 'om_' || p_event, subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('om_operations', 'om_' || p_event, subj, public.automation_event_subject_key(subj, dedupe), dedupe, 'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

CREATE OR REPLACE FUNCTION public.om_fault_json(p_fault public.om_faults) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p_fault.id, 'project_id', p_fault.project_id, 'site_id', p_fault.site_id,
    'contractor_record_id', p_fault.contractor_record_id, 'custody_holder_id', p_fault.custody_holder_id,
    'kind', p_fault.kind, 'domain', p_fault.domain, 'severity', p_fault.severity,
    'status', p_fault.status, 'title', p_fault.title, 'description', p_fault.description,
    'asset_ref', p_fault.asset_ref, 'reported_at', p_fault.reported_at,
    'assigned_to', p_fault.assigned_to, 'assigned_at', p_fault.assigned_at,
    'dispatched_at', p_fault.dispatched_at, 'restored_at', p_fault.restored_at,
    'closed_at', p_fault.closed_at, 'sla_response_due', p_fault.sla_response_due,
    'sla_restore_due', p_fault.sla_restore_due,
    'sla_response_breached', coalesce(p_fault.assigned_at, now()) > p_fault.sla_response_due,
    'sla_restore_breached', coalesce(p_fault.restored_at, now()) > p_fault.sla_restore_due
      AND p_fault.status NOT IN ('cancelled'),
    'ai_can_execute', false, 'version', p_fault.version,
    'created_by', p_fault.created_by, 'created_at', p_fault.created_at, 'updated_at', p_fault.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.om_fault_event(p_fault public.om_faults, p_event text, p_payload jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.om_fault_events (fault_id, project_id, event, actor_id, payload)
  VALUES (p_fault.id, p_fault.project_id, p_event, public.app_actor(), coalesce(p_payload, '{}'::jsonb));
  PERFORM public.log_audit_write('om_fault_' || p_event, 'om_fault', p_fault.id::text, NULL,
    jsonb_build_object('project_id', p_fault.project_id, 'kind', p_fault.kind, 'status', p_fault.status)
      || coalesce(p_payload, '{}'::jsonb), NULL);
  PERFORM public.om_emit(p_event, p_fault, coalesce(p_payload, '{}'::jsonb));
END $$;

-- ---------------------------------------------------------------- doors
CREATE OR REPLACE FUNCTION public.om_operations_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  PERFORM public.om_require_actor();
  SELECT * INTO s FROM public.settings WHERE key = 'om.operations';
  RETURN public.om_operations_cfg() || jsonb_build_object(
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'platform_scope', coalesce((SELECT jsonb_agg(service_key ORDER BY service_key)
                                  FROM public.om_platform_scope), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_operations(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om operations: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.operations' FOR UPDATE;
  cur := public.om_operations_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled','sla_hours','dispatch','ai') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce((p_config -> 'ai' ->> 'can_execute')::boolean, false) THEN
    errs := errs || public.reg_err_item('/ai/can_execute', 'invalid', 'AI can_execute stays false.');
  END IF;
  FOREACH k IN ARRAY ARRAY['PM','CM','EM'] LOOP
    IF coalesce((p_config -> 'sla_hours' -> k ->> 'response')::numeric, 0) <= 0
       OR coalesce((p_config -> 'sla_hours' -> k ->> 'restore')::numeric, 0)
          < coalesce((p_config -> 'sla_hours' -> k ->> 'response')::numeric, 0) THEN
      errs := errs || public.reg_err_item('/sla_hours/' || k, 'invalid', 'Restore hours must be at least response hours, both positive.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.settings
     SET value = (p_config || jsonb_build_object('version', v + 1, 'ai', jsonb_build_object('can_execute', false))),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'om.operations';
  PERFORM public.log_audit_write('om_operations_saved', 'setting', 'om.operations', cur,
    public.om_operations_cfg(), p_reason);
  RETURN public.om_operations_json();
END $$;

CREATE OR REPLACE FUNCTION public.om_fault_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_require_enabled(); f public.om_faults%ROWTYPE;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
  kind text := p_input ->> 'kind';
BEGIN
  IF proj IS NULL OR kind NOT IN ('PM','CM','EM')
     OR coalesce(p_input ->> 'domain', '') NOT IN ('site_hub','grid_power','optical_fiber','other')
     OR char_length(btrim(coalesce(p_input ->> 'title', ''))) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id, kind PM/CM/EM, domain and title are required.'));
  END IF;
  IF NOT public.om_scope_check('om_operations', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF nullif(p_input ->> 'site_id', '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.sites s WHERE s.id = (p_input ->> 'site_id')::uuid
         AND (s.project_id IS NULL OR s.project_id = proj)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Site does not belong to this project.'));
  END IF;
  INSERT INTO public.om_faults
    (project_id, site_id, contractor_record_id, custody_holder_id, kind, domain, severity,
     title, description, asset_ref, sla_response_due, sla_restore_due, created_by)
  VALUES (proj, nullif(p_input ->> 'site_id', '')::uuid, contractor, custody, kind,
     p_input ->> 'domain', coalesce(nullif(p_input ->> 'severity', ''), 'major'),
     btrim(p_input ->> 'title'), nullif(p_input ->> 'description', ''), nullif(p_input ->> 'asset_ref', ''),
     now() + make_interval(hours => (cfg -> 'sla_hours' -> kind ->> 'response')::int),
     now() + make_interval(hours => (cfg -> 'sla_hours' -> kind ->> 'restore')::int),
     public.app_actor())
  RETURNING * INTO f;
  PERFORM public.om_fault_event(f, 'reported', jsonb_build_object('severity', f.severity));
  RETURN public.om_fault_json(f);
END $$;

CREATE OR REPLACE FUNCTION public.om_fault_list(p_project uuid, p_status text DEFAULT NULL, p_kind text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_require_enabled();
  IF NOT public.om_scope_check('om_operations', p_project, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.om_fault_json(f) ORDER BY f.reported_at DESC)
      FROM (SELECT * FROM public.om_faults
             WHERE project_id = p_project
               AND (p_status IS NULL OR status = p_status)
               AND (p_kind IS NULL OR kind = p_kind)
             ORDER BY reported_at DESC LIMIT 500) f), '[]'::jsonb));
END $$;

-- One transition door: the state machine, custody scope and SLA stamps live
-- here, so no caller can skip dispatch scope or close an unrestored fault.
CREATE OR REPLACE FUNCTION public.om_fault_transition(p_fault uuid, p_action text, p_input jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.om_faults%ROWTYPE; nxt text;
BEGIN
  PERFORM public.om_require_enabled();
  SELECT * INTO f FROM public.om_faults WHERE id = p_fault FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('om_operations', f.project_id,
        coalesce(nullif(p_input ->> 'contractor_record_id', '')::uuid, f.contractor_record_id),
        coalesce(nullif(p_input ->> 'custody_holder_id', '')::uuid, f.custody_holder_id)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  nxt := CASE
    WHEN p_action = 'assign'   AND f.status = 'reported' THEN 'assigned'
    WHEN p_action = 'dispatch' AND f.status IN ('reported','assigned') THEN 'dispatched'
    WHEN p_action = 'start'    AND f.status = 'dispatched' THEN 'in_progress'
    WHEN p_action = 'restore'  AND f.status IN ('dispatched','in_progress') THEN 'restored'
    WHEN p_action = 'close'    AND f.status = 'restored' THEN 'closed'
    WHEN p_action = 'cancel'   AND f.status IN ('reported','assigned') THEN 'cancelled'
    ELSE NULL END;
  IF nxt IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Cannot ' || coalesce(p_action, '?') || ' a fault in status ' || f.status || '.'));
  END IF;
  IF p_action = 'dispatch' AND (coalesce(nullif(p_input ->> 'contractor_record_id', '')::uuid, f.contractor_record_id) IS NULL
        OR coalesce(nullif(p_input ->> 'custody_holder_id', '')::uuid, f.custody_holder_id) IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Dispatch requires a contractor and a custody holder.'));
  END IF;
  UPDATE public.om_faults SET
    status = nxt,
    contractor_record_id = coalesce(nullif(p_input ->> 'contractor_record_id', '')::uuid, contractor_record_id),
    custody_holder_id = coalesce(nullif(p_input ->> 'custody_holder_id', '')::uuid, custody_holder_id),
    assigned_to = CASE WHEN p_action = 'assign'
      THEN coalesce(nullif(p_input ->> 'assigned_to', '')::uuid, public.app_actor()) ELSE assigned_to END,
    assigned_at = CASE WHEN p_action = 'assign' THEN now() ELSE assigned_at END,
    dispatched_at = CASE WHEN p_action = 'dispatch' THEN now() ELSE dispatched_at END,
    restored_at = CASE WHEN p_action = 'restore' THEN now() ELSE restored_at END,
    closed_at = CASE WHEN p_action IN ('close','cancel') THEN now() ELSE closed_at END,
    version = version + 1, updated_at = now()
  WHERE id = f.id RETURNING * INTO f;
  PERFORM public.om_fault_event(f,
    CASE p_action WHEN 'assign' THEN 'assigned' WHEN 'dispatch' THEN 'dispatched'
      WHEN 'start' THEN 'started' WHEN 'restore' THEN 'restored'
      WHEN 'close' THEN 'closed' ELSE 'cancelled' END,
    jsonb_build_object('note', nullif(p_input ->> 'note', '')));
  RETURN public.om_fault_json(f);
END $$;

CREATE OR REPLACE FUNCTION public.om_fault_events_list(p_fault uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.om_faults%ROWTYPE;
BEGIN
  PERFORM public.om_require_enabled();
  SELECT * INTO f FROM public.om_faults WHERE id = p_fault;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('audit', f.project_id, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'event', e.event, 'actor_id', e.actor_id,
             'payload', e.payload, 'created_at', e.created_at) ORDER BY e.created_at)
      FROM public.om_fault_events e WHERE e.fault_id = f.id), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- grants
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_operations_cfg()','om_require_actor()','om_require_enabled()',
    'om_scope_check(text,uuid,uuid,uuid)','om_emit(text,public.om_faults,jsonb)',
    'om_fault_json(public.om_faults)','om_fault_event(public.om_faults,text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_operations_json()','admin_save_om_operations(jsonb,text,integer)',
    'om_fault_create(jsonb)','om_fault_list(uuid,text,text)',
    'om_fault_transition(uuid,text,jsonb)','om_fault_events_list(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Data-reset classification (999685 pattern, idempotent, in place).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_fault_events','om_faults','om_platform_scope'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
      END IF;
      def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
      EXECUTE def;
    END IF;
    def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''site_weather''' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
      END IF;
      def := replace(def, '''site_weather'', ', '''site_weather'', ''' || t || ''', ');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_operations_applied', 'setting', 'om.operations',
        jsonb_build_object('migration', 999741, 'enabled', false, 'ai_can_execute', false),
        'Migration 999741: O&M PM/CM/EM fault running, dispatch and SLA; platform FORCE RLS + custody scope generalised; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_operations_applied');
