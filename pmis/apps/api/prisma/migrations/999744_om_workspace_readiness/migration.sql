-- 999744_om_workspace_readiness (O&M PR8 of 8): Workspace Switcher, Site Hub
-- aggregate, mobile delta sync, QR site labels, internal sharing, and
-- Operational Readiness / Go-No-Go / Hypercare gates with acceptance.
-- OFF by default. Mirror: db/sql/999744_om_workspace_readiness.sql (identical).
--
-- REUSE, no parallel system: the switcher rides project_members.is_default
-- (7226, one default per user, membership is the boundary -- the switcher is
-- a convenience, never a security widening); Site Hub aggregates the same
-- site row with om_faults (999741), metrics snapshots (999748), FAC/custody
-- (999743) and qr_labels (999685, token never returned here; ensure/resolve
-- stay with the QR doors); sharing is internal and named-user only (no
-- anonymous public link is created here); mobile sync is a scoped delta over
-- om_fault_events with an acknowledgement ledger, offline writes still go
-- through the same transition door when connectivity returns.
-- Readiness gates: checklist items must all pass for GO; a NO-GO records the
-- blocking items; GO starts Hypercare for the configured days; exit needs
-- no open critical fault and a recorded decision. Every door passes
-- om_scope_check (999741) for its surface (connect for sharing, documents
-- for readiness evidence, search for Site Hub reads, notifications for
-- hypercare notices via the one Outbox). FORCE RLS + custody scope +
-- project scope unchanged; on-premise; project_id NOT NULL on every new
-- table; contractors named where custody moves; no tenant/SaaS; no trigger
-- dropped; AI can_execute hard false (AI may summarise, never decide GO).
-- Dependency: stacked on PR5-PR7 (999741-999743); O&M core PR1-PR4 not on
-- main, see 999741. Folded into #4476 with #4478/#4479 (999749/999746):
-- one normalised om_workspace_cfg() over om.workspace +
-- om.workspace, off by default from either door. 999744 verified free on main ab8e521fad8e and in
-- migration-reservations.md 2026-12-26; sorts after 999743, before 9997 sweep.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.workspace',
        '{"version": 0, "enabled": false, "qr_checkin_required": true, "share_via_existing_share_links": true, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "share_max_days": 90, "mobile_delta_max": 500, "ask_can_execute": false, "ai": {"can_execute": false}}'::jsonb,
        'O&M workspace (999744): switch (off by default), hypercare days, maximum internal share days and mobile delta page size. AI can_execute stays false. Changed only through admin_save_om_workspace.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_workspace' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_workspace BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.workspace') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_workspace_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_workspace_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.workspace' OR NEW.key = 'om.workspace') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_workspace_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_workspace_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.workspace') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.workspace', 'data', 'object',
   '{"version": 0, "enabled": false, "qr_checkin_required": true, "share_via_existing_share_links": true, "hypercare_days": 30, "dlp_months": 12, "retention_percent": 5, "require_spare_at_pac": true, "require_customer_site_for_fault": true, "customer_links_enabled": true, "share_max_days": 90, "mobile_delta_max": 500, "ask_can_execute": false, "ai": {"can_execute": false}}'::jsonb,
   'admin_save_om_workspace', '/admin/settings/screens/om-workspace',
   'O&M workspace (999744): switch (off by default), hypercare days, share ceiling, mobile delta size; AI can_execute hard false.',
   'om workspace (999744): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","qr_checkin_required","share_via_existing_share_links","hypercare_days","dlp_months","retention_percent","require_spare_at_pac","require_customer_site_for_fault","customer_links_enabled","share_max_days","mobile_delta_max","ask_can_execute","ai"]}'::jsonb,
   '{"control":"json","section":"screens/om-workspace","label_en":"O&M workspace","label_ar":"مساحة تشغيل الصيانة","order":122}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/om-workspace","en":"O&M workspace settings screen","ar":"شاشة إعدادات مساحة الصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.om_readiness_gates (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  site_id              uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  contractor_record_id uuid,
  custody_holder_id    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  gate_kind            text NOT NULL DEFAULT 'operational_readiness'
    CHECK (gate_kind IN ('operational_readiness','go_no_go','hypercare')),
  status               text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','go','no_go','in_hypercare','exited')),
  checklist            jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(checklist) = 'array'),
  decision_by          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  decision_at          timestamptz,
  decision_reason      text CHECK (decision_reason IS NULL OR char_length(btrim(decision_reason)) BETWEEN 3 AND 1000),
  hypercare_until      timestamptz,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('go','no_go','in_hypercare','exited')
         OR (decision_by IS NOT NULL AND decision_at IS NOT NULL)),
  CHECK (status <> 'in_hypercare' OR hypercare_until IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS om_readiness_project_idx
  ON public.om_readiness_gates (project_id, site_id, status);
COMMENT ON TABLE public.om_readiness_gates IS '999744: Operational Readiness / Go-No-Go / Hypercare gates; GO needs a fully passing checklist, a person decides.';

CREATE TABLE IF NOT EXISTS public.om_shares (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  resource_kind        text NOT NULL CHECK (resource_kind IN ('fault','metrics_snapshot','fac','readiness_gate','site_hub')),
  resource_id          uuid NOT NULL,
  shared_with          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  permission           text NOT NULL DEFAULT 'view' CHECK (permission = 'view'),
  expires_at           timestamptz NOT NULL,
  revoked_at           timestamptz,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  created_by           uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at),
  CHECK (shared_with <> created_by)
);
CREATE INDEX IF NOT EXISTS om_shares_with_idx ON public.om_shares (shared_with, expires_at)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS om_shares_project_idx ON public.om_shares (project_id, resource_kind, resource_id);
COMMENT ON TABLE public.om_shares IS '999744: internal named-user view sharing inside project scope; no anonymous public link.';

CREATE TABLE IF NOT EXISTS public.om_mobile_acks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  user_id        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  device_ref     text NOT NULL CHECK (char_length(btrim(device_ref)) BETWEEN 1 AND 200),
  acked_until    timestamptz NOT NULL,
  ai_can_execute boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id, device_ref)
);
CREATE INDEX IF NOT EXISTS om_mobile_acks_user_idx ON public.om_mobile_acks (user_id, project_id);
COMMENT ON TABLE public.om_mobile_acks IS '999744: mobile delta-sync acknowledgement ledger per project, user and device.';

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_readiness_gates','om_shares','om_mobile_acks'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'om_project_scope') THEN
      EXECUTE format('CREATE POLICY om_project_scope ON public.%I AS RESTRICTIVE TO sham_app, pmis_app USING (public.app_project_visible(project_id)) WITH CHECK (public.app_project_visible(project_id))', t);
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
END $$;

-- Shared O&M doors (also defined by the O&M core carriers; CREATE OR REPLACE
-- keeps this carrier replayable on its own and identical when they merge).
CREATE OR REPLACE FUNCTION public.om_require_actor() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om: signed-in actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_scope_check(
  p_surface text, p_project uuid, p_contractor uuid, p_custody uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_require_actor();
  IF p_surface NOT IN ('documents','exports','rules','audit','reports','search','connect') THEN RETURN false; END IF;
  IF p_project IS NULL OR NOT public.app_project_visible(p_project) THEN RETURN false; END IF;
  -- Custody scope: the holder must belong to the project, never merely exist; a named contractor record must be a real
  -- register record. An out-of-scope holder/record fails closed.
  IF p_custody IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.project_members m
        WHERE m.project_id = p_project AND m.user_id = p_custody) THEN
    RETURN false;
  END IF;
  IF p_contractor IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.register_records r
        WHERE r.id = p_contractor OR r.entity_id = p_contractor) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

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

CREATE OR REPLACE FUNCTION public.om_workspace_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_workspace_cfg();
BEGIN
  PERFORM public.om_require_actor();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M workspace is switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.om_workspace_emit(p_event text, p_subject jsonb, p_dedupe text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_workspace', 'om_' || p_event, p_subject, p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('om_workspace', 'om_' || p_event, p_subject, public.automation_event_subject_key(p_subject, p_dedupe), p_dedupe, 'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

CREATE OR REPLACE FUNCTION public.om_workspace_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  PERFORM public.om_require_actor();
  SELECT * INTO s FROM public.settings WHERE key = 'om.workspace';
  RETURN public.om_workspace_cfg() || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_workspace(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om workspace: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.workspace' FOR UPDATE;
  cur := public.om_workspace_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled','hypercare_days','share_max_days','mobile_delta_max','ai','qr_checkin_required','share_via_existing_share_links','dlp_months','retention_percent','require_spare_at_pac','require_customer_site_for_fault','customer_links_enabled','ask_can_execute') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce((p_config -> 'ai' ->> 'can_execute')::boolean, false) THEN
    errs := errs || public.reg_err_item('/ai/can_execute', 'invalid', 'AI can_execute stays false.');
  END IF;
  IF coalesce((p_config ->> 'hypercare_days')::int, 0) NOT BETWEEN 1 AND 365
     OR coalesce((p_config ->> 'share_max_days')::int, 0) NOT BETWEEN 1 AND 365
     OR coalesce((p_config ->> 'mobile_delta_max')::int, 0) NOT BETWEEN 1 AND 5000 THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'hypercare_days/share_max_days 1-365, mobile_delta_max 1-5000.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.settings
     SET value = (cur || p_config || jsonb_build_object('version', v + 1, 'ask_can_execute', false, 'ai', jsonb_build_object('can_execute', false))),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'om.workspace';
  PERFORM public.log_audit_write('om_workspace_saved', 'setting', 'om.workspace', cur,
    public.om_workspace_cfg(), p_reason);
  RETURN public.om_workspace_json();
END $$;

-- Workspace Switcher: membership decides, is_default only remembers.
CREATE OR REPLACE FUNCTION public.om_workspace_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.om_workspace_require_enabled();
  IF to_regclass('public.om_faults') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(jsonb_build_object(
             ''project_id'', p.id, ''code'', p.code, ''name_en'', p.name_en, ''name_ar'', p.name_ar,
             ''is_default'', m.is_default,
             ''open_faults'', (SELECT count(*) FROM public.om_faults f
                              WHERE f.project_id = p.id
                                AND f.status IN (''reported'',''assigned'',''dispatched'',''in_progress'')))
             ORDER BY m.is_default DESC, p.code), ''[]''::jsonb)
      FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
     WHERE m.user_id = public.app_actor()' INTO items;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'project_id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
             'is_default', m.is_default, 'open_faults', 0)
             ORDER BY m.is_default DESC, p.code), '[]'::jsonb)
      INTO items
      FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
     WHERE m.user_id = public.app_actor();
  END IF;
  RETURN jsonb_build_object('items', items, 'ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_workspace_switch(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_workspace_require_enabled();
  IF NOT EXISTS (SELECT 1 FROM public.project_members m
                  WHERE m.project_id = p_project AND m.user_id = public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Only a project member can switch to that workspace.'));
  END IF;
  UPDATE public.project_members SET is_default = (project_id = p_project)
   WHERE user_id = public.app_actor();
  PERFORM public.log_audit_write('om_workspace_switched', 'project', p_project::text, NULL,
    jsonb_build_object('project_id', p_project), NULL);
  RETURN public.om_workspace_list();
END $$;

-- Site Hub aggregate over the same site row: faults, FAC/custody, readiness,
-- QR label presence (never the token), latest metrics snapshot.
CREATE OR REPLACE FUNCTION public.om_site_hub(p_project uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE; faults jsonb := '[]'::jsonb; fac jsonb; custody jsonb := '[]'::jsonb;
  latest_metrics jsonb;
BEGIN
  PERFORM public.om_workspace_require_enabled();
  IF NOT public.om_scope_check('search', p_project, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND OR (s.project_id IS NOT NULL AND s.project_id <> p_project) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF to_regclass('public.om_faults') IS NOT NULL
     AND to_regprocedure('public.om_fault_json(public.om_faults)') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(public.om_fault_json(f) ORDER BY f.reported_at DESC), ''[]''::jsonb)
      FROM (SELECT * FROM public.om_faults WHERE project_id = $1 AND site_id = $2
              AND status IN (''reported'',''assigned'',''dispatched'',''in_progress'')
             ORDER BY reported_at DESC LIMIT 100) f' INTO faults USING p_project, p_site;
  END IF;
  IF to_regclass('public.om_fac_certificates') IS NOT NULL THEN
    EXECUTE 'SELECT to_jsonb(c) - ''ai_can_execute'' FROM public.om_fac_certificates c
             WHERE c.project_id = $1 AND c.site_id = $2
             ORDER BY c.created_at DESC LIMIT 1' INTO fac USING p_project, p_site;
  END IF;
  IF to_regclass('public.custody_transfers') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(jsonb_build_object(
              ''custody_kind'', t.custody_kind, ''custody_phase'', t.custody_phase,
              ''from_holder'', t.from_holder, ''to_holder'', t.to_holder,
              ''trigger_type'', t.trigger_type)), ''[]''::jsonb)
      FROM (SELECT * FROM public.custody_transfers
             WHERE project_id = $1 AND site_id = $2
             LIMIT 20) t' INTO custody USING p_project, p_site;
  END IF;
  IF to_regclass('public.om_metric_snapshots') IS NOT NULL THEN
    EXECUTE 'SELECT m.metrics FROM public.om_metric_snapshots m
             WHERE m.project_id = $1 ORDER BY m.period_to DESC LIMIT 1'
      INTO latest_metrics USING p_project;
  END IF;
  RETURN jsonb_build_object(
    'project_id', p_project, 'site_id', s.id, 'site_code', s.site_code,
    'open_faults', faults,
    'fac', fac,
    'custody', custody,
    'readiness', (SELECT to_jsonb(g) - 'ai_can_execute' FROM public.om_readiness_gates g
                   WHERE g.project_id = p_project AND g.site_id = p_site
                   ORDER BY g.created_at DESC LIMIT 1),
    'qr_label', (SELECT jsonb_build_object('label_id', q.id, 'status', q.status,
                   'generation', q.generation, 'scan_count', q.scan_count)
                  FROM public.qr_labels q
                 WHERE q.entity_type = 'site' AND q.entity_id = p_site::text AND q.status = 'active'
                 LIMIT 1),
    'latest_metrics', latest_metrics,
    'ai_can_execute', false);
END $$;

-- Mobile delta: scoped fault events since the device acknowledgement.
CREATE OR REPLACE FUNCTION public.om_mobile_delta(p_project uuid, p_device text, p_since timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_workspace_require_enabled();
  since timestamptz := coalesce(p_since,
    (SELECT acked_until FROM public.om_mobile_acks
      WHERE project_id = p_project AND user_id = public.app_actor() AND device_ref = p_device),
    '-infinity'::timestamptz);
BEGIN
  IF NOT public.om_scope_check('connect', p_project, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN jsonb_build_object(
    'project_id', p_project, 'since', since,
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object(
              'id', e.id, 'fault_id', e.fault_id, 'event', e.event,
              'payload', e.payload, 'created_at', e.created_at) ORDER BY e.created_at)
      FROM (SELECT * FROM public.om_fault_events
             WHERE project_id = p_project AND created_at > since
             ORDER BY created_at LIMIT (cfg ->> 'mobile_delta_max')::int) e), '[]'::jsonb),
    'ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_mobile_ack(p_project uuid, p_device text, p_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_workspace_require_enabled();
  IF NOT public.om_scope_check('connect', p_project, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  INSERT INTO public.om_mobile_acks (project_id, user_id, device_ref, acked_until)
  VALUES (p_project, public.app_actor(), p_device, p_until)
  ON CONFLICT (project_id, user_id, device_ref)
  DO UPDATE SET acked_until = greatest(public.om_mobile_acks.acked_until, EXCLUDED.acked_until);
  RETURN jsonb_build_object('project_id', p_project, 'device_ref', p_device,
    'acked_until', p_until, 'ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_share_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_workspace_require_enabled(); sh public.om_shares%ROWTYPE;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  days int := coalesce((p_input ->> 'days')::int, 30);
BEGIN
  IF proj IS NULL OR coalesce(p_input ->> 'resource_kind', '') NOT IN
       ('fault','metrics_snapshot','fac','readiness_gate','site_hub')
     OR nullif(p_input ->> 'resource_id', '') IS NULL
     OR nullif(p_input ->> 'shared_with', '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'project_id, resource_kind, resource_id and shared_with are required.'));
  END IF;
  IF NOT public.om_scope_check('connect', proj, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_members m
                  WHERE m.project_id = proj
                    AND m.user_id = (p_input ->> 'shared_with')::uuid) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Shares go only to members of the same project.'));
  END IF;
  IF days < 1 OR days > coalesce((cfg ->> 'share_max_days')::int, 90) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Share days exceed the Settings ceiling.'));
  END IF;
  INSERT INTO public.om_shares (project_id, resource_kind, resource_id, shared_with, expires_at, created_by)
  VALUES (proj, p_input ->> 'resource_kind', (p_input ->> 'resource_id')::uuid,
          (p_input ->> 'shared_with')::uuid, now() + make_interval(days => days), public.app_actor())
  RETURNING * INTO sh;
  PERFORM public.log_audit_write('om_share_created', 'om_share', sh.id::text, NULL,
    jsonb_build_object('project_id', proj, 'resource_kind', sh.resource_kind,
      'shared_with', sh.shared_with, 'expires_at', sh.expires_at), NULL);
  PERFORM public.om_workspace_emit('share_created',
    jsonb_build_object('event_name', 'om.share_created', 'record_id', sh.id::text,
      'project_id', proj, 'shared_with', sh.shared_with),
    'om:share_created:' || sh.id::text);
  RETURN to_jsonb(sh) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_shares_list(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_workspace_require_enabled();
  IF NOT public.om_scope_check('connect', p_project, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(sh) || jsonb_build_object('ai_can_execute', false)
             ORDER BY sh.created_at DESC)
      FROM (SELECT * FROM public.om_shares
             WHERE project_id = p_project AND revoked_at IS NULL AND expires_at > now()
               AND (created_by = public.app_actor() OR shared_with = public.app_actor()
                    OR public.app_actor_is_system_admin())
             ORDER BY created_at DESC LIMIT 200) sh), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.om_readiness_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.om_readiness_gates%ROWTYPE;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
BEGIN
  PERFORM public.om_workspace_require_enabled();
  IF proj IS NULL OR jsonb_typeof(coalesce(p_input -> 'checklist', '[]'::jsonb)) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id and a checklist array are required.'));
  END IF;
  IF NOT public.om_scope_check('documents', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF nullif(p_input ->> 'site_id', '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.sites s WHERE s.id = (p_input ->> 'site_id')::uuid
         AND (s.project_id IS NULL OR s.project_id = proj)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Site is outside the project scope.'));
  END IF;
  INSERT INTO public.om_readiness_gates
    (project_id, site_id, contractor_record_id, custody_holder_id, gate_kind, checklist, created_by)
  VALUES (proj, nullif(p_input ->> 'site_id', '')::uuid, contractor, custody,
     coalesce(nullif(p_input ->> 'gate_kind', ''), 'operational_readiness'),
     coalesce(p_input -> 'checklist', '[]'::jsonb), public.app_actor())
  RETURNING * INTO g;
  PERFORM public.log_audit_write('om_readiness_created', 'om_readiness_gate', g.id::text, NULL,
    jsonb_build_object('project_id', proj, 'gate_kind', g.gate_kind), NULL);
  RETURN to_jsonb(g) || jsonb_build_object('ai_can_execute', false);
END $$;

-- GO needs every checklist item passing; NO-GO records blockers; GO starts
-- Hypercare; exit needs hypercare elapsed (or waiver) and no critical fault.
CREATE OR REPLACE FUNCTION public.om_readiness_decide(p_gate uuid, p_action text, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_workspace_require_enabled();
  g public.om_readiness_gates%ROWTYPE; failing int; nxt text; crit_open boolean := false;
BEGIN
  SELECT * INTO g FROM public.om_readiness_gates WHERE id = p_gate FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('documents', g.project_id, g.contractor_record_id, g.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  SELECT count(*) INTO failing FROM jsonb_array_elements(g.checklist) item
   WHERE coalesce((item ->> 'passed')::boolean, false) IS NOT TRUE;
  nxt := CASE
    WHEN p_action = 'go' AND g.status = 'draft' THEN 'go'
    WHEN p_action = 'no_go' AND g.status = 'draft' THEN 'no_go'
    WHEN p_action = 'start_hypercare' AND g.status = 'go' THEN 'in_hypercare'
    WHEN p_action = 'exit_hypercare' AND g.status = 'in_hypercare' THEN 'exited'
    ELSE NULL END;
  IF nxt IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Cannot ' || coalesce(p_action, '?') || ' a readiness gate in status ' || g.status || '.'));
  END IF;
  IF p_action = 'go' AND (jsonb_array_length(g.checklist) = 0 OR failing > 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'GO requires a non-empty checklist with every item passing; ' || failing || ' item(s) failing.'));
  END IF;
  IF p_action = 'no_go' AND coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'NO-GO requires the blocking reason.'));
  END IF;
  IF p_action = 'exit_hypercare' THEN
    IF g.hypercare_until > now() AND coalesce(btrim(p_reason), '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'Hypercare has not elapsed; an exit waiver reason is required.'));
    END IF;
    IF to_regclass('public.om_faults') IS NOT NULL THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.om_faults x WHERE x.project_id = $1
                 AND ($2::uuid IS NULL OR x.site_id = $2) AND x.severity = ''critical''
                 AND x.status IN (''reported'',''assigned'',''dispatched'',''in_progress''))'
        INTO crit_open USING g.project_id, g.site_id;
      IF crit_open THEN
        PERFORM public.wf_err('open_snags', jsonb_build_object('detail', 'Open critical faults block hypercare exit.'));
      END IF;
    END IF;
  END IF;
  UPDATE public.om_readiness_gates SET
    status = nxt, decision_by = public.app_actor(), decision_at = now(),
    decision_reason = nullif(btrim(p_reason), ''),
    hypercare_until = CASE WHEN p_action = 'start_hypercare'
      THEN now() + make_interval(days => coalesce((cfg ->> 'hypercare_days')::int, 30))
      ELSE hypercare_until END,
    version = version + 1, updated_at = now()
  WHERE id = g.id RETURNING * INTO g;
  PERFORM public.log_audit_write('om_readiness_' || nxt, 'om_readiness_gate', g.id::text, NULL,
    jsonb_build_object('project_id', g.project_id, 'gate_kind', g.gate_kind,
      'hypercare_until', g.hypercare_until), p_reason);
  PERFORM public.om_workspace_emit('readiness_' || nxt,
    jsonb_build_object('event_name', 'om.readiness_' || nxt, 'record_id', g.id::text,
      'project_id', g.project_id, 'site_id', g.site_id, 'status', g.status),
    'om:readiness_' || nxt || ':' || g.id::text || ':' || g.version::text);
  RETURN to_jsonb(g) || jsonb_build_object('ai_can_execute', false);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_require_actor()','om_scope_check(text,uuid,uuid,uuid)','om_workspace_cfg()','om_workspace_require_enabled()','om_workspace_emit(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_workspace_json()','admin_save_om_workspace(jsonb,text,integer)',
    'om_workspace_list()','om_workspace_switch(uuid)','om_site_hub(uuid,uuid)',
    'om_mobile_delta(uuid,text,timestamptz)','om_mobile_ack(uuid,text,timestamptz)',
    'om_share_create(jsonb)','om_shares_list(uuid)',
    'om_readiness_create(jsonb)','om_readiness_decide(uuid,text,text)'] LOOP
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

DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_mobile_acks','om_shares','om_readiness_gates','om_site_lifecycle','om_site_lifecycle_events','om_field_checkins'] LOOP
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
SELECT 'om_workspace_applied', 'setting', 'om.workspace',
        jsonb_build_object('migration', 999744, 'enabled', false, 'ai_can_execute', false),
        'Migration 999744: Workspace Switcher, Site Hub, mobile delta, QR presence, internal sharing, Operational Readiness/Go-No-Go/Hypercare; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_workspace_applied');

-- Custody scope reapply for the tables above when the custody carrier's
-- helper is present (sequence-safe, idempotent, no parallel definition).
DO $$ BEGIN IF to_regprocedure('public.om_apply_custody_scope()') IS NOT NULL THEN PERFORM public.om_apply_custody_scope(); END IF; END $$;
