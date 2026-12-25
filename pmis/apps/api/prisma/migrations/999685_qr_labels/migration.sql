-- 999685_qr_labels (Master item 178, decision 601): printable QR labels with an opaque token,
-- rotate/revoke, scan log, audit and Outbox, over the current engines only. OFF by default.
-- Mirror: db/sql/999685_qr_labels.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * Setting `qr.labels` = {"version":0,"enabled":false,"entities":[...],"label_size":"medium",
--     "include_name":true,"allow_offline_scan_cache":false}. While enabled is false every QR
--     door refuses (fail closed) and the screens show no label button. The key is guarded by
--     settings_guarded_keys (triggers created only when absent; this migration drops no
--     trigger) and declared in the central settings registry. Changed only through
--     admin_save_qr_labels (System Admin, reason, step-up, If-Match, audited).
--   * Entities (real current surfaces only): site (sites), warehouse_lot (wh_movement_lots),
--     warehouse_serial (warehouse_serials), tools_equipment / as_built / deliverables
--     (current register_records of those registers), vehicle (car_dispatcher vehicle records).
--     No parallel surface and nothing in api/src/labels (personal labels stay separate).
--   * qr_labels: one ACTIVE label per (entity_type, entity_id) (partial unique index; a
--     duplicate ensure returns the existing label and creates nothing). The token is opaque
--     and non-sequential (two random UUIDs, 64 hex chars), generated automatically by
--     qr_label_ensure, stored only in this definer-only table so an authorised reprint shows
--     the same code, and returned only by the authorised ensure/print doors. It is never in
--     the scan log, the audit row or the Outbox subject. Rotate replaces it immediately (the
--     old token resolves as denied from that moment); revoke disables it immediately.
--   * qr_scan_log: append-only, one row per resolve attempt (allowed / denied / revoked /
--     unknown), with actor, project, entity and source (web / mobile / offline). A denied,
--     revoked or unknown token answers one uniform 403 and reveals no name, code or project.
--   * Resolve (qr_label_resolve) grants nothing by itself: it needs a signed-in actor, the
--     caller's project_id matching the label project (when the label has one), project
--     membership, and the entity module view right in the entity region. A label whose
--     record is assigned to an external party (register_records.external_party_id) also
--     needs the module edit right, so a view-only external account fails closed; there is
--     no user-to-party link on main yet, so the party identity itself is not proven here
--     (named gap, docs/ops/qr-labels.md).
--   * Every ensure / rotate / revoke / print batch / allowed or denied scan writes an audit
--     row (log_audit_write) and emits through the one existing Outbox intake
--     (automation_emit_event into automation_event_outbox, source qr_labels), identifiers
--     only, never the token. While the orchestration switches are off nothing is queued and
--     the door still answers; its audit and scan-log rows remain the record.
--   * Label content is code plus, only when include_name is on, the display name. Commercial
--     and sensitive fields are never read by qr_entity_info and never printed.
--
-- GRANTS (complete and disclosed; nothing else is granted by this migration)
--   * pmis_definer: SELECT, INSERT, UPDATE on qr_labels; SELECT, INSERT on qr_scan_log;
--     EXECUTE on every qr_* / admin_save_qr_labels function below (owner pmis_definer).
--   * pmis_reset_owner: SELECT, DELETE on qr_labels and qr_scan_log (project data: a data
--     reset deletes both; they are not in the KEEP list, docs/ops/data-reset.md).
--   * sham_app and pmis_app (when present): EXECUTE on the doors only. No table grant:
--     both tables are REVOKE ALL from PUBLIC, sham_app and pmis_app, with ENABLE + FORCE
--     row-level security and one definer-only policy, so a direct write by the app role
--     reads and writes no row (9178 pattern). No grant on settings is added: the doors run
--     as pmis_definer, which already holds its settings rights from the settings engine.
-- Renumbered from 99968 on 2026-12-25 (wave1): 99968 is push_subscriptions_job_monitor
-- in open #4319 (one number one owner); 999685 verified free on main e38d30f1e0a3, in
-- docs/reference/migration-reservations.md and in open-PR search (999681 #4412,
-- 999682 #4414, 999683 #4417).
-- It sorts after 9639 (settings registry) and before the 9997 policy sweep and the 9998
-- definer patch, so both stay final. Additive and safe to repeat.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('qr.labels',
        '{"version": 0, "enabled": false, "entities": ["site", "warehouse_lot", "warehouse_serial", "tools_equipment", "vehicle", "as_built", "deliverables"], "label_size": "medium", "include_name": true, "allow_offline_scan_cache": false}'::jsonb,
        'QR labels (999685): the switch (off by default), the entity kinds, label size, name on the label and the offline scan cache. Changed only through admin_save_qr_labels.',
        now())
ON CONFLICT (key) DO NOTHING;

-- Guarded key, created only when absent (no trigger is dropped by this migration).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_qr_labels' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_qr_labels BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'qr.labels') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_qr_labels_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_qr_labels_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'qr.labels' OR NEW.key = 'qr.labels') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_qr_labels_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_qr_labels_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'qr.labels') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('qr.labels', 'data', 'object',
   '{"version": 0, "enabled": false, "entities": ["site", "warehouse_lot", "warehouse_serial", "tools_equipment", "vehicle", "as_built", "deliverables"], "label_size": "medium", "include_name": true, "allow_offline_scan_cache": false}'::jsonb,
   'admin_save_qr_labels', '/admin/settings/registers/qr-labels',
   'QR labels (999685): switch (off by default), entity kinds, label size, name on the label, offline scan cache.',
   'qr labels (999685): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","entities","label_size","include_name","allow_offline_scan_cache"]}'::jsonb,
   '{"control":"json","section":"registers/qr-labels","label_en":"QR labels","label_ar":"ملصقات QR","order":118}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/registers/qr-labels","en":"QR labels settings screen","ar":"شاشة إعدادات ملصقات QR"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.qr_labels (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type       text NOT NULL CHECK (entity_type IN ('site', 'warehouse_lot', 'warehouse_serial', 'tools_equipment', 'vehicle', 'as_built', 'deliverables')),
  entity_id         text NOT NULL CHECK (char_length(btrim(entity_id)) BETWEEN 1 AND 200),
  project_id        uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  site_id           uuid,
  region_id         integer,
  assigned_party_id uuid,
  token             text NOT NULL CHECK (token ~ '^[0-9a-f]{64}$'),
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  generation        integer NOT NULL DEFAULT 1 CHECK (generation >= 1),
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  rotated_at        timestamptz,
  revoked_at        timestamptz,
  revoked_by        uuid,
  last_scanned_at   timestamptz,
  scan_count        integer NOT NULL DEFAULT 0 CHECK (scan_count >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS qr_labels_token_key ON public.qr_labels (token);
CREATE UNIQUE INDEX IF NOT EXISTS qr_labels_one_active ON public.qr_labels (entity_type, entity_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS qr_labels_project_idx ON public.qr_labels (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS qr_labels_entity_idx ON public.qr_labels (entity_type, entity_id);
COMMENT ON TABLE public.qr_labels IS '999685: one active QR label per entity; opaque token, rotate/revoke immediate; definer doors only.';

CREATE TABLE IF NOT EXISTS public.qr_scan_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label_id    uuid REFERENCES public.qr_labels (id) ON DELETE SET NULL,
  entity_type text,
  entity_id   text,
  project_id  uuid,
  actor_id    uuid,
  result      text NOT NULL CHECK (result IN ('allowed', 'denied', 'revoked', 'unknown')),
  source      text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'mobile', 'offline')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qr_scan_log_label_idx ON public.qr_scan_log (label_id, created_at DESC);
CREATE INDEX IF NOT EXISTS qr_scan_log_actor_idx ON public.qr_scan_log (actor_id, created_at DESC);
COMMENT ON TABLE public.qr_scan_log IS '999685: append-only QR resolve attempts; never carries the token.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['qr_labels', 'qr_scan_log'] LOOP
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
-- qr_labels is site-bound (uuid site_id): the restrictive project_isolation policy every
-- such RLS table carries (9432 pattern), guarded for carriers applying before 9432.
-- Named roles only, never PUBLIC (9997): the list is built from pg_roles because at this
-- point of lexicographic migration order the sham_* spellings may not exist yet on a fresh
-- database (the 8853 rename keeps the OID, so a policy naming pmis_* follows it). Every
-- role that legitimately reaches the table is bound by the restriction; any other role
-- has no grant on it and no permissive policy, so it stays closed.
DO $$
DECLARE
  roles text;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                      AND tablename = 'qr_labels' AND policyname = 'project_isolation') THEN
    SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
      FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                        'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                        'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
     WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
    IF roles IS NULL THEN
      RAISE EXCEPTION '999685: no application/owner role exists; refusing to create the qr_labels isolation policy';
    END IF;
    EXECUTE format('CREATE POLICY project_isolation ON public.qr_labels AS RESTRICTIVE FOR ALL TO %s USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))', roles);
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON public.qr_labels TO pmis_definer;
GRANT SELECT, INSERT ON public.qr_scan_log TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.qr_labels TO pmis_reset_owner';
    EXECUTE 'GRANT SELECT, DELETE ON public.qr_scan_log TO pmis_reset_owner';
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
-- The setting, normalised. Internal: no grant to the app role.
CREATE OR REPLACE FUNCTION public.qr_labels_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'qr.labels';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'entities', coalesce(v -> 'entities', '[]'::jsonb),
    'label_size', coalesce(v ->> 'label_size', 'medium'),
    'include_name', coalesce((v ->> 'include_name')::boolean, true),
    'allow_offline_scan_cache', coalesce((v ->> 'allow_offline_scan_cache')::boolean, false),
    'version', coalesce((v ->> 'version')::int, 0));
END $$;

-- One entity of a supported kind, as label facts. Code and display name only: commercial and
-- sensitive fields are never selected here, so they can never reach a label.
CREATE OR REPLACE FUNCTION public.qr_entity_info(p_type text, p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF p_id IS NULL OR p_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN NULL;
  END IF;
  IF p_type = 'site' THEN
    SELECT jsonb_build_object('entity_type', 'site', 'entity_id', s.id::text, 'code', s.site_code,
      'name', s.name, 'name_ar', s.name_ar, 'project_id', s.project_id, 'site_id', s.id,
      'region_id', s.region_id, 'module', 'sites', 'assigned_party_id', NULL,
      'target_path', '/sites/' || s.id::text)
    INTO r FROM public.sites s WHERE s.id = p_id::uuid;
  ELSIF p_type = 'warehouse_lot' THEN
    SELECT jsonb_build_object('entity_type', 'warehouse_lot', 'entity_id', lo.id::text,
      'code', i.item_code || ' / ' || lo.lot_no, 'name', i.name, 'name_ar', NULL,
      'project_id', s.project_id, 'site_id', m.site_id, 'region_id', m.region_id,
      'module', 'warehouse', 'assigned_party_id', NULL, 'target_path', '/warehouse')
    INTO r FROM public.wh_movement_lots lo
      JOIN public.warehouse_items i ON i.id = lo.item_id
      JOIN public.wh_movements m ON m.id = lo.movement_id
      LEFT JOIN public.sites s ON s.id = m.site_id
     WHERE lo.id = p_id::uuid;
  ELSIF p_type = 'warehouse_serial' THEN
    SELECT jsonb_build_object('entity_type', 'warehouse_serial', 'entity_id', ws.id::text,
      'code', ws.serial_no, 'name', i.name, 'name_ar', NULL,
      'project_id', s.project_id, 'site_id', ws.site_id, 'region_id', ws.region_id,
      'module', 'warehouse', 'assigned_party_id', NULL, 'target_path', '/warehouse')
    INTO r FROM public.warehouse_serials ws
      JOIN public.warehouse_items i ON i.id = ws.item_id
      LEFT JOIN public.sites s ON s.id = ws.site_id
     WHERE ws.id = p_id::uuid;
  ELSIF p_type IN ('tools_equipment', 'as_built', 'deliverables', 'vehicle') THEN
    SELECT jsonb_build_object('entity_type', p_type, 'entity_id', rr.entity_id::text,
      'code', coalesce(nullif(rr.data ->> 'equipment_no', ''), nullif(rr.data ->> 'plate_no', ''),
                       nullif(rr.data ->> 'code', ''), nullif(rr.data ->> 'reference', ''), rr.entity_id::text),
      'name', coalesce(nullif(rr.data ->> 'name', ''), nullif(rr.data ->> 'title', ''), nullif(rr.data ->> 'model', '')),
      'name_ar', nullif(rr.data ->> 'name_ar', ''),
      'project_id', s.project_id, 'site_id', rr.site_id, 'region_id', rr.region_id,
      'module', CASE WHEN p_type = 'vehicle' THEN 'car_dispatcher' ELSE p_type END,
      'assigned_party_id', rr.external_party_id,
      'target_path', '/registers/' || rr.register_key || '?record=' || rr.entity_id::text)
    INTO r FROM public.register_records rr
      LEFT JOIN public.sites s ON s.id = rr.site_id
     WHERE rr.is_current AND rr.state <> 'voided'
       AND rr.register_key = CASE WHEN p_type = 'vehicle' THEN 'car_dispatcher' ELSE p_type END
       AND (p_type <> 'vehicle' OR rr.record_type = 'vehicle')
       AND (rr.id = p_id::uuid OR rr.entity_id = p_id::uuid)
     ORDER BY rr.version_no DESC LIMIT 1;
  END IF;
  RETURN r;
END $$;

-- May the signed-in actor act on this entity? System Admin, or the module right in the
-- entity region plus project membership when the entity belongs to a project. A party-
-- assigned record needs the edit right (fail closed for view-only external accounts).
CREATE OR REPLACE FUNCTION public.qr_actor_can(p_info jsonb, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  regs integer[];
  region integer := nullif(p_info ->> 'region_id', '')::integer;
  project uuid := nullif(p_info ->> 'project_id', '')::uuid;
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF p_info ->> 'assigned_party_id' IS NOT NULL AND p_action = 'view' THEN
    -- Assigned to an external party: view alone never opens it.
    IF NOT public.qr_actor_can(p_info - 'assigned_party_id', 'edit') THEN RETURN false; END IF;
  END IF;
  regs := public.wf_actor_regions(p_info ->> 'module', p_action::"PermissionAction");
  IF regs IS NOT NULL THEN
    IF region IS NOT NULL AND NOT (region = ANY (regs)) THEN RETURN false; END IF;
    IF region IS NULL AND cardinality(regs) = 0 THEN RETURN false; END IF;
  END IF;
  IF project IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_members pm WHERE pm.project_id = project AND pm.user_id = a
  ) THEN RETURN false; END IF;
  RETURN true;
END $$;

-- Outbox emission through the one existing intake; identifiers only, never the token.
CREATE OR REPLACE FUNCTION public.qr_emit(p_event text, p_label public.qr_labels, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := jsonb_build_object(
    'event_name', 'qr.' || p_event, 'record_id', p_label.id::text, 'label_id', p_label.id::text,
    'entity_type', p_label.entity_type, 'entity_id', p_label.entity_id,
    'project_id', p_label.project_id, 'generation', p_label.generation) || coalesce(p_extra, '{}'::jsonb);
  dedupe text := 'qr:' || p_event || ':' || p_label.id::text || ':' || p_label.generation::text
                 || ':' || coalesce(p_extra ->> 'occurrence_key', md5(subj::text));
  prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('qr_labels', 'qr_' || p_event, subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('qr_labels', 'qr_' || p_event, subj, public.automation_event_subject_key(subj, dedupe), dedupe, 'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

-- The label as the screens see it. The token is included only for the authorised
-- ensure/print doors (p_with_token); resolve and settings answers never carry it.
CREATE OR REPLACE FUNCTION public.qr_label_json(p_label public.qr_labels, p_info jsonb, p_with_token boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p_label.id, 'entity_type', p_label.entity_type, 'entity_id', p_label.entity_id,
    'code', p_info ->> 'code',
    'name', CASE WHEN (public.qr_labels_cfg() ->> 'include_name')::boolean THEN p_info ->> 'name' END,
    'name_ar', CASE WHEN (public.qr_labels_cfg() ->> 'include_name')::boolean THEN p_info ->> 'name_ar' END,
    'project_id', p_label.project_id, 'status', p_label.status, 'generation', p_label.generation,
    'label_size', public.qr_labels_cfg() ->> 'label_size',
    'include_name', (public.qr_labels_cfg() ->> 'include_name')::boolean,
    'scan_path', CASE WHEN p_with_token THEN '/qr/' || p_label.token END,
    'target_path', p_info ->> 'target_path',
    'scan_count', p_label.scan_count, 'last_scanned_at', p_label.last_scanned_at,
    'created_at', p_label.created_at, 'rotated_at', p_label.rotated_at, 'revoked_at', p_label.revoked_at)
$$;

CREATE OR REPLACE FUNCTION public.qr_require_enabled(p_type text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.qr_labels_cfg();
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'QR labels are switched off in Settings.'));
  END IF;
  IF p_type IS NOT NULL AND NOT (cfg -> 'entities' @> to_jsonb(p_type)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'QR labels are not enabled for this entity kind.'));
  END IF;
  RETURN cfg;
END $$;

-- ---------------------------------------------------------------- settings doors
CREATE OR REPLACE FUNCTION public.qr_labels_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'qr.labels';
  RETURN public.qr_labels_cfg() || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_qr_labels(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; e text; before jsonb; after jsonb;
  kinds text[] := ARRAY['site', 'warehouse_lot', 'warehouse_serial', 'tools_equipment', 'vehicle', 'as_built', 'deliverables'];
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'qr labels: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'qr.labels' FOR UPDATE;
  cur := public.qr_labels_cfg();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'entities', 'label_size', 'include_name', 'allow_offline_scan_cache') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'include_name') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/include_name', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'allow_offline_scan_cache') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/allow_offline_scan_cache', 'required', 'true or false.'); END IF;
  IF coalesce(p_config ->> 'label_size', '') NOT IN ('small', 'medium', 'large', 'thermal_58', 'thermal_80') THEN
    errs := errs || public.reg_err_item('/label_size', 'invalid', 'small, medium, large, thermal_58 or thermal_80.');
  END IF;
  IF jsonb_typeof(p_config -> 'entities') IS DISTINCT FROM 'array' OR jsonb_array_length(p_config -> 'entities') > 7 THEN
    errs := errs || public.reg_err_item('/entities', 'invalid', 'A list of entity kinds.');
  ELSE
    FOR e IN SELECT jsonb_array_elements_text(p_config -> 'entities') LOOP
      IF NOT (e = ANY (kinds)) THEN errs := errs || public.reg_err_item('/entities', 'invalid', 'Unknown entity kind: ' || e); END IF;
    END LOOP;
    IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_config -> 'entities') x) <> jsonb_array_length(p_config -> 'entities') THEN
      errs := errs || public.reg_err_item('/entities', 'duplicate', 'An entity kind is listed twice.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('qr.labels', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled', 'entities', p_config -> 'entities',
          'label_size', p_config -> 'label_size', 'include_name', p_config -> 'include_name',
          'allow_offline_scan_cache', p_config -> 'allow_offline_scan_cache'),
          'QR labels (999685): the switch (off by default), the entity kinds, label size, name on the label and the offline scan cache. Changed only through admin_save_qr_labels.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.qr_labels_json();
  PERFORM public.log_audit_write('qr_labels_settings_update', 'setting', 'qr.labels', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------------- label doors
-- Auto-generate (or return the existing active label). Duplicate requests create nothing.
CREATE OR REPLACE FUNCTION public.qr_label_ensure(p_type text, p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE info jsonb; lab public.qr_labels%ROWTYPE; created boolean := false;
BEGIN
  PERFORM public.qr_require_enabled(p_type);
  info := public.qr_entity_info(p_type, p_id);
  IF info IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.qr_actor_can(info, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not print a QR label for this record.'));
  END IF;
  SELECT * INTO lab FROM public.qr_labels
   WHERE entity_type = p_type AND entity_id = info ->> 'entity_id' AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.qr_labels (entity_type, entity_id, project_id, site_id, region_id, assigned_party_id, token, created_by)
    VALUES (p_type, info ->> 'entity_id', nullif(info ->> 'project_id', '')::uuid,
            nullif(info ->> 'site_id', '')::uuid, nullif(info ->> 'region_id', '')::integer,
            nullif(info ->> 'assigned_party_id', '')::uuid,
            replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
            public.app_actor())
    ON CONFLICT (entity_type, entity_id) WHERE status = 'active' DO NOTHING
    RETURNING * INTO lab;
    IF lab.id IS NULL THEN
      SELECT * INTO lab FROM public.qr_labels
       WHERE entity_type = p_type AND entity_id = info ->> 'entity_id' AND status = 'active';
    ELSE
      created := true;
    END IF;
  END IF;
  IF created THEN
    PERFORM public.log_audit_write('qr_label_created', 'qr_label', lab.id::text, NULL,
      jsonb_build_object('entity_type', lab.entity_type, 'entity_id', lab.entity_id, 'project_id', lab.project_id, 'generation', lab.generation), NULL);
    PERFORM public.qr_emit('label_created', lab);
  END IF;
  RETURN public.qr_label_json(lab, info, true) || jsonb_build_object('created', created);
END $$;

CREATE OR REPLACE FUNCTION public.qr_label_rotate(p_label uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lab public.qr_labels%ROWTYPE; info jsonb;
BEGIN
  SELECT * INTO lab FROM public.qr_labels WHERE id = p_label FOR UPDATE;
  IF NOT FOUND OR lab.status <> 'active' THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.qr_require_enabled(lab.entity_type);
  PERFORM public.calc_require_reason(p_reason);
  info := public.qr_entity_info(lab.entity_type, lab.entity_id);
  IF info IS NULL OR NOT public.qr_actor_can(info, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not rotate this QR label.'));
  END IF;
  UPDATE public.qr_labels SET
    token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
    generation = generation + 1, rotated_at = now(), updated_at = now()
   WHERE id = lab.id RETURNING * INTO lab;
  PERFORM public.log_audit_write('qr_label_rotated', 'qr_label', lab.id::text, NULL,
    jsonb_build_object('entity_type', lab.entity_type, 'entity_id', lab.entity_id, 'generation', lab.generation), btrim(p_reason));
  PERFORM public.qr_emit('label_rotated', lab);
  RETURN public.qr_label_json(lab, info, true);
END $$;

CREATE OR REPLACE FUNCTION public.qr_label_revoke(p_label uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lab public.qr_labels%ROWTYPE; info jsonb;
BEGIN
  SELECT * INTO lab FROM public.qr_labels WHERE id = p_label FOR UPDATE;
  IF NOT FOUND OR lab.status <> 'active' THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  info := public.qr_entity_info(lab.entity_type, lab.entity_id);
  IF info IS NULL OR NOT public.qr_actor_can(info, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not revoke this QR label.'));
  END IF;
  UPDATE public.qr_labels SET status = 'revoked', revoked_at = now(), revoked_by = public.app_actor(), updated_at = now()
   WHERE id = lab.id RETURNING * INTO lab;
  PERFORM public.log_audit_write('qr_label_revoked', 'qr_label', lab.id::text, NULL,
    jsonb_build_object('entity_type', lab.entity_type, 'entity_id', lab.entity_id, 'generation', lab.generation), btrim(p_reason));
  PERFORM public.qr_emit('label_revoked', lab);
  RETURN public.qr_label_json(lab, info, false);
END $$;

-- Batch print data: ensure each label (auto-generate), one answer for the sheet/PDF/thermal
-- render. Any item the caller may not print refuses the whole batch (no partial leak).
CREATE OR REPLACE FUNCTION public.qr_label_print_batch(p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE item jsonb; out jsonb := '[]'::jsonb; one jsonb;
BEGIN
  PERFORM public.qr_require_enabled(NULL);
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'invalid', '1 to 200 items.')));
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    one := public.qr_label_ensure(item ->> 'entity_type', item ->> 'entity_id');
    out := out || one;
  END LOOP;
  PERFORM public.log_audit_write('qr_label_print_batch', 'qr_label', NULL, NULL,
    jsonb_build_object('count', jsonb_array_length(out)), NULL);
  RETURN jsonb_build_object('items', out, 'label_size', public.qr_labels_cfg() ->> 'label_size',
                            'include_name', (public.qr_labels_cfg() ->> 'include_name')::boolean);
END $$;

-- Scan resolve. The token alone grants nothing: signed-in actor, matching project_id,
-- project membership and the module view right decide. Denied / revoked / unknown all
-- answer the same 403 with no name, code or project, and every attempt is logged.
CREATE OR REPLACE FUNCTION public.qr_label_resolve(p_token text, p_project uuid, p_source text DEFAULT 'web') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lab public.qr_labels%ROWTYPE; info jsonb; result text; src text := coalesce(nullif(p_source, ''), 'web');
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF src NOT IN ('web', 'mobile', 'offline') THEN src := 'web'; END IF;
  SELECT * INTO lab FROM public.qr_labels WHERE token = coalesce(p_token, '');
  IF NOT FOUND THEN
    INSERT INTO public.qr_scan_log (actor_id, project_id, result, source)
    VALUES (public.app_actor(), p_project, 'unknown', src);
    PERFORM public.log_audit_write('qr_scan_denied', 'qr_label', NULL, NULL,
      jsonb_build_object('result', 'unknown', 'source', src), NULL);
    -- Returned, not raised: raising would roll back the scan log and audit above.
    -- The API answers the same 403 for every refusal, revealing nothing.
    RETURN jsonb_build_object('status', 'denied');
  END IF;
  info := public.qr_entity_info(lab.entity_type, lab.entity_id);
  IF lab.status <> 'active' THEN result := 'revoked';
  ELSIF NOT (public.qr_labels_cfg() ->> 'enabled')::boolean THEN result := 'denied';
  ELSIF info IS NULL THEN result := 'denied';
  ELSIF lab.project_id IS NOT NULL AND p_project IS DISTINCT FROM lab.project_id THEN result := 'denied';
  ELSIF NOT public.qr_actor_can(info, 'view') THEN result := 'denied';
  ELSE result := 'allowed';
  END IF;
  INSERT INTO public.qr_scan_log (label_id, entity_type, entity_id, project_id, actor_id, result, source)
  VALUES (lab.id, lab.entity_type, lab.entity_id, lab.project_id, public.app_actor(), result, src);
  IF result <> 'allowed' THEN
    PERFORM public.log_audit_write('qr_scan_denied', 'qr_label', lab.id::text, NULL,
      jsonb_build_object('entity_type', lab.entity_type, 'result', result, 'source', src), NULL);
    PERFORM public.qr_emit('scan_denied', lab, jsonb_build_object('result', result, 'source', src,
      'occurrence_key', md5(lab.id::text || clock_timestamp()::text)));
    RETURN jsonb_build_object('status', 'denied');
  END IF;
  UPDATE public.qr_labels SET scan_count = scan_count + 1, last_scanned_at = now(), updated_at = now()
   WHERE id = lab.id RETURNING * INTO lab;
  PERFORM public.log_audit_write('qr_scan_allowed', 'qr_label', lab.id::text, NULL,
    jsonb_build_object('entity_type', lab.entity_type, 'entity_id', lab.entity_id, 'source', src), NULL);
  PERFORM public.qr_emit('scanned', lab, jsonb_build_object('source', src,
    'occurrence_key', md5(lab.id::text || clock_timestamp()::text)));
  RETURN public.qr_label_json(lab, info, false) || jsonb_build_object(
    'allow_offline_scan_cache', (public.qr_labels_cfg() ->> 'allow_offline_scan_cache')::boolean);
END $$;

-- Scan history of one label, for a caller who may edit the entity (audit view).
CREATE OR REPLACE FUNCTION public.qr_label_scans(p_label uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lab public.qr_labels%ROWTYPE; info jsonb;
BEGIN
  SELECT * INTO lab FROM public.qr_labels WHERE id = p_label;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  info := public.qr_entity_info(lab.entity_type, lab.entity_id);
  IF info IS NULL OR NOT public.qr_actor_can(info, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not see this scan history.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'result', x.result, 'source', x.source,
             'actor_id', x.actor_id, 'created_at', x.created_at) ORDER BY x.created_at DESC)
    FROM (SELECT * FROM public.qr_scan_log WHERE label_id = lab.id ORDER BY created_at DESC LIMIT 200) x
  ), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- function grants
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'qr_labels_cfg()', 'qr_entity_info(text,text)', 'qr_actor_can(jsonb,text)',
    'qr_emit(text,public.qr_labels,jsonb)', 'qr_label_json(public.qr_labels,jsonb,boolean)',
    'qr_require_enabled(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'qr_labels_json()', 'admin_save_qr_labels(jsonb,text,integer)',
    'qr_label_ensure(text,text)', 'qr_label_rotate(uuid,text)', 'qr_label_revoke(uuid,text)',
    'qr_label_print_batch(jsonb)', 'qr_label_resolve(text,uuid,text)', 'qr_label_scans(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Data-reset decisions (docs/ops/data-reset.md already classifies both tables): project
-- data, deleted with the sites part, patched into the accumulating plan/core functions
-- in place and idempotently (5067/99952 pattern), never redefined from an old base.
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['qr_labels','qr_scan_log'] LOOP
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
SELECT 'qr_labels_applied', 'setting', 'qr.labels',
        jsonb_build_object('migration', 999685, 'item', 178, 'enabled', false),
        'Migration 999685: QR labels with opaque token, rotate/revoke, scan log, audit and Outbox; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'qr_labels_applied');
